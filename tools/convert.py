# Converts one USD asset to GLB, run inside Blender:
#   blender --background --factory-startup --python tools/convert.py -- <in.usd> <out.glb> [maxTexture]
# Keeps real size in metres; the result is Y up (glTF). Prints one line starting RESULT with a JSON report.
import sys, os, json
import bpy
from mathutils import Vector
from pxr import Usd, UsdShade

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mdl  # noqa: E402

src, out = sys.argv[sys.argv.index("--") + 1:][:2]
rest = sys.argv[sys.argv.index("--") + 3:]
MAXTEX = int(rest[0]) if rest else 1024
report = {"source": os.path.basename(src), "warnings": []}

for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
# Purpose "guide"/"proxy" (colliders) is left out. MTL_FULL falls back to the UsdPreviewSurface network.
bpy.ops.wm.usd_import(filepath=src, import_guide=False, import_proxy=False, import_render=True,
                      import_cameras=False, import_lights=False, support_scene_instancing=False,
                      import_textures_mode='IMPORT_NONE', property_import_mode='NONE',
                      create_world_material=False)


def split_udim(obj):
    """glTF has no UDIM: one material per tile, uvs moved back to 0..1."""
    me = obj.data
    if not me.uv_layers.active:
        return
    uv = me.uv_layers.active.data
    tiles = {}
    made = {}
    for p in me.polygons:
        mat = me.materials[p.material_index] if p.material_index < len(me.materials) else None
        if not mat or not mat.use_nodes:
            continue
        imgs = [n for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image and n.image.source == 'TILED']
        if not imgs:
            continue
        n = len(p.loop_indices)
        cu = sum(uv[l].uv[0] for l in p.loop_indices) / n
        cv = sum(uv[l].uv[1] for l in p.loop_indices) / n
        u, v = int(cu // 1), int(cv // 1)
        tile = 1001 + u + 10 * v
        key = (mat.name, tile)
        if key not in made:
            m2 = mat.copy()
            m2.name = f"{mat.name}_{tile}"
            for node in m2.node_tree.nodes:
                if node.type == 'TEX_IMAGE' and node.image and node.image.source == 'TILED':
                    path = bpy.path.abspath(node.image.filepath_raw).replace('<UDIM>', str(tile))
                    if not os.path.exists(path):
                        report["warnings"].append(f"missing tile {os.path.basename(path)}")
                        continue
                    cs = node.image.colorspace_settings.name
                    img = bpy.data.images.load(path, check_existing=True)
                    img.colorspace_settings.name = cs
                    node.image = img
            me.materials.append(m2)
            made[key] = len(me.materials) - 1
        p.material_index = made[key]
        tiles[tile] = tiles.get(tile, 0) + 1
        for l in p.loop_indices:
            uv[l].uv[0] -= u
            uv[l].uv[1] -= v
    if tiles:
        report["udim_tiles"] = {**report.get("udim_tiles", {}), **{str(k): v for k, v in tiles.items()}}


meshes = [o for o in bpy.data.objects if o.type == 'MESH']
for me_users in {o.data for o in meshes}:
    split_udim(next(o for o in meshes if o.data == me_users))

used = set()
for o in meshes:
    for i in {p.material_index for p in o.data.polygons}:
        if i < len(o.data.materials) and o.data.materials[i]:
            used.add(o.data.materials[i])


def mdl_only():
    """Materials with no plain USD surface, only NVIDIA MDL: Blender imports those empty (gray)."""
    out = {}
    stage = Usd.Stage.Open(src)  # held: its prims die with it
    for prim in stage.Traverse(Usd.TraverseInstanceProxies()):
        if not prim.IsA(UsdShade.Material):
            continue
        mat = UsdShade.Material(prim)
        if mat.ComputeSurfaceSource("")[0]:
            continue
        shader = mat.ComputeSurfaceSource("mdl")[0]
        if not shader:
            continue
        at = lambda n: (lambda x: x.Get() if x else None)(shader.GetPrim().GetAttribute(n))
        asset, sub = at("info:mdl:sourceAsset"), at("info:mdl:sourceAsset:subIdentifier")
        path = asset.resolvedPath if asset else ""
        name = str(sub or (os.path.splitext(os.path.basename(asset.path))[0] if asset else prim.GetName())).split("(")[0]
        text = open(path, encoding="utf-8", errors="replace").read() if path and os.path.isfile(path) else ""
        params = mdl.parameters(text, name)
        for i in shader.GetInputs():  # values set on the asset win; their texture paths are already absolute
            v, key = i.Get(), i.GetBaseName()
            if hasattr(v, "resolvedPath"):
                if v.path:
                    params[key] = {"texture": v.resolvedPath or v.path}
            elif isinstance(v, (bool, float)):
                params[key] = v
            elif v is not None and hasattr(v, "__len__") and not isinstance(v, str) and len(v) == 3:
                params[key] = tuple(float(c) for c in v)
        out.setdefault(prim.GetName(), []).append(mdl.look(params, name, os.path.dirname(path)))
    return out


def apply_look(mat, look):
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    end = tree.nodes.new('ShaderNodeOutputMaterial')
    p = tree.nodes.new('ShaderNodeBsdfPrincipled')
    tree.links.new(p.outputs[0], end.inputs[0])
    p.inputs['Base Color'].default_value = (*look["color"], 1)
    p.inputs['Roughness'].default_value = look["roughness"]
    p.inputs['Metallic'].default_value = look["metallic"]

    def image(path, data):
        n = tree.nodes.new('ShaderNodeTexImage')
        n.image = bpy.data.images.load(path, check_existing=True)
        n.image.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
        return n.outputs['Color']
    tex = look["textures"]
    if "color" in tex:
        tree.links.new(image(tex["color"], False), p.inputs['Base Color'])
    if "orm" in tex:
        sep = tree.nodes.new('ShaderNodeSeparateColor')
        tree.links.new(image(tex["orm"], True), sep.inputs[0])
        tree.links.new(sep.outputs[1], p.inputs['Roughness'])
        tree.links.new(sep.outputs[2], p.inputs['Metallic'])
    if "normal" in tex:
        n = tree.nodes.new('ShaderNodeNormalMap')
        tree.links.new(image(tex["normal"], True), n.inputs['Color'])
        tree.links.new(n.outputs[0], p.inputs['Normal'])


looks = mdl_only()
report["mdl_only"] = {}
for m in used:
    base = m.name if m.name in looks else m.name.rsplit(".", 1)[0]
    if base not in looks:
        continue
    if any(x != looks[base][0] for x in looks[base]):
        report["warnings"].append(f"several different materials are named {base}; the first is used for all")
    apply_look(m, looks[base][0])
    report["mdl_only"][m.name] = looks[base][0]["how"]

seen = set()
for m in used:
    for node in (m.node_tree.nodes if m.use_nodes else []):
        if node.type == 'TEX_IMAGE' and node.image and node.image.name not in seen:
            im = node.image
            seen.add(im.name)
            w, h = im.size
            if not im.has_data and w == 0:
                report["warnings"].append(f"image did not load: {im.filepath}")
            elif max(w, h) > MAXTEX:
                k = MAXTEX / max(w, h)
                im.scale(max(1, int(w * k)), max(1, int(h * k)))

bpy.context.view_layer.update()
lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
tris = 0
for o in meshes:
    o.data.calc_loop_triangles()
    tris += len(o.data.loop_triangles)
    for c in o.data.vertices:
        w = o.matrix_world @ c.co
        for i in range(3):
            lo[i] = min(lo[i], w[i]); hi[i] = max(hi[i], w[i])
size = hi - lo
# Blender is Z up: report as three.js sees it (x, y up, z).
report.update(size=[round(size.x, 3), round(size.z, 3), round(size.y, 3)],
              base=round(lo.z, 3), triangles=tris, meshes=len(meshes),
              materials=sorted(m.name for m in used), images=sorted(seen))
os.makedirs(os.path.dirname(out), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_yup=True, export_animations=False,
                          export_skins=False, export_morph=False, export_extras=False)
report["glb_bytes"] = os.path.getsize(out)
print("RESULT " + json.dumps(report))
