// The page: shows one level, redraws when its file is saved, keeps your camera.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CSM } from 'three/addons/csm/CSM.js';
import { readLevel, baseOf, floorHeights, floorIds, floorOf, floorsOf, floorGone, noteFloors, noteHeight, floorsName } from './level.js';
import { buildShape, stripPieces, windowPanes, paneGeometry } from './shapes.js';
import { groundGeometry, heightAt } from './ground.js';
import { createViews } from './views.js';
import { createMarks } from './marks.js';
import { createFloorPanel } from './floor-panel.js';
import { mark } from './floors.js';
import { VIEW, levelBox, frame, clipRange, gridStep } from './framing.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => String(Math.round(n * 100) / 100);
const canvas = $('stage');
// The far side of a 2 km level and a door handle share one depth range: hence the logarithmic buffer.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, stencil: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NeutralToneMapping;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(VIEW.fov, 1, 0.1, 100);
// Orbit: adapted from vendor/diorama/templates/orbit.js (MIT); panning is on and the distance limit follows the level.
const controls = new OrbitControls(camera, canvas);
Object.assign(controls, {
  enableDamping: false, screenSpacePanning: false, zoomToCursor: true,
  minDistance: 0.3, maxPolarAngle: Math.PI / 2 - 0.01,
});

// Light: adapted from vendor/diorama/templates/lighting.js (MIT); its fixed 26 m shadow box is replaced by
// cascades that follow the view.
const SUN = new THREE.Vector3(15, -19.5, -11).normalize();
// Sky light: a plain daylight dome, so that metal reflects a sky and not a dark room.
const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), new THREE.ShaderMaterial({
  side: THREE.BackSide,
  vertexShader: 'varying vec3 p; void main() { p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `varying vec3 p; void main() {
    float y = normalize(p).y;
    vec3 sky = mix(vec3(0.95, 0.97, 1.0), vec3(0.5, 0.68, 0.95), smoothstep(0.0, 0.9, y));
    gl_FragColor = vec4(mix(vec3(0.36, 0.35, 0.32), sky, smoothstep(-0.08, 0.08, y)), 1.0);
  }`,
}));
const domeScene = new THREE.Scene().add(dome);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(domeScene, 0.02).texture;
scene.environmentIntensity = 0.95;
pmrem.dispose();
const MAP = 2048;
const csm = new CSM({
  camera, parent: scene, cascades: 4, shadowMapSize: MAP, lightDirection: SUN, lightIntensity: 3.3, maxFar: 1e9,
  mode: 'custom',
  customSplitsCallback(n, near, far, out) {
    for (let i = 1; i < n; i++) {
      const uniform = near + ((far - near) * i) / n, log = near * (far / near) ** (i / n);
      out.push((uniform * 0.2 + log * 0.8) / far);
    }
    out.push(1);
  },
});

const world = new THREE.Group();
scene.add(world);
const state = {
  name: null, level: null, box: null, clipBox: null, objects: new Map(), selected: null, catalogue: {},
  load: 0, built: 0, pending: 0, draws: 0, ground: null,
  mark: null, // of the text of the level on the page
  old: false, // npm start is from before this page: it changes floors in another way, or does not say what can be undone
  floors: null, floorIds: null, focus: 0, // where floors start (last: the top one's end), their ids, the one in focus (from 1; 0 for all)
};
let dirty = true;
const redraw = () => { dirty = true; };
let viewsDirty = true;
const redrawAll = () => { dirty = viewsDirty = true; };
controls.addEventListener('change', redraw);

// three's cascade shader divides by (far - near) while its splits are fractions of far; with the near plane pulled
// up to the level that loses the far shadows. cameraNear 0 makes both agree.
const shadowFar = { value: 1 };
// Night: every shape with a "glow" above 0 lights its surroundings. All of them are painted into one map of the level
// seen from above, so a street of lamps costs one texture read and not one light each. Lamps listed in a floor have a
// map for each floor: they light that floor only, not the ones over and under it through the slabs.
const LAMP_FLOORS = 64;
const lampUniforms = {
  uLamps: { value: null }, uLampArea: { value: new THREE.Vector2(1, 1) }, uLampOn: { value: 0 },
  uFloorLamps: { value: null }, uLampFloors: { value: new Float32Array(LAMP_FLOORS) }, uLampCount: { value: 0 },
};
/** One map for each list of lamps, as half floats: [data, width, height]. cell: metres for each point of it. */
function lampMaps(lists, { width, depth }, cell) {
  const some = lists.some((l) => l.length);
  const w = some ? Math.max(1, Math.ceil(width / cell)) : 1, h = some ? Math.max(1, Math.ceil(depth / cell)) : 1;
  const data = new Uint16Array(w * h * 4 * lists.length), one = THREE.DataUtils.toHalfFloat(1), c = new THREE.Color();
  lists.forEach((lamps, n) => {
    const sum = new Float32Array(w * h * 3);
    for (const o of lamps) {
      const r = o.glow, x = o.position[0] + width / 2, z = o.position[2] + depth / 2;
      c.set(o.color ?? '#ffd6a0');
      for (let j = Math.max(0, Math.floor(((z - r) / depth) * h)); j < Math.min(h, ((z + r) / depth) * h); j++) {
        for (let i = Math.max(0, Math.floor(((x - r) / width) * w)); i < Math.min(w, ((x + r) / width) * w); i++) {
          const d = Math.hypot(((i + 0.5) / w) * width - x, ((j + 0.5) / h) * depth - z) / r;
          if (d >= 1) continue;
          const k = (1 - d * d) ** 2, at = (j * w + i) * 3;
          sum[at] += c.r * k; sum[at + 1] += c.g * k; sum[at + 2] += c.b * k;
        }
      }
    }
    for (let i = 0, to = n * w * h * 4; i < w * h; i++, to += 4) {
      for (let k = 0; k < 3; k++) data[to + k] = THREE.DataUtils.toHalfFloat(sum[i * 3 + k]);
      data[to + 3] = one;
    }
  });
  return [data, w, h];
}
function paintLamps(level) {
  lampUniforms.uLamps.value?.dispose();
  lampUniforms.uFloorLamps.value?.dispose();
  const lamps = level.light === 'night' ? (level.objects ?? []).filter((o) => o.shape && o.glow > 0) : [];
  const { width, depth } = level.bounds, cell = Math.max(0.25, Math.max(width, depth) / 2048);
  const smooth = (t) => { t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
  const inside = (o) => !!o.floor && state.floors.length <= LAMP_FLOORS; // more floors than that: all lamps light as those outside do
  lampUniforms.uLamps.value = smooth(new THREE.DataTexture(...lampMaps([lamps.filter((o) => !inside(o))], level.bounds, cell), THREE.RGBAFormat, THREE.HalfFloatType));
  lampUniforms.uLampArea.value.set(width, depth);
  // Where each floor starts, and last where the top one ends: what is at or above the n-th of these is lit by the n-th map.
  const heights = lamps.some(inside) ? state.floors : [];
  lampUniforms.uLampCount.value = heights.length;
  lampUniforms.uLampFloors.value.set(heights);
  const maps = heights.length ? new THREE.DataArrayTexture(...lampMaps(heights.map((_, n) => lamps.filter((o) => o.floor === n + 1)),
    level.bounds, Math.max(cell, Math.sqrt(width * depth * heights.length) / 2048)), heights.length) : null;
  lampUniforms.uFloorLamps.value = maps && smooth(Object.assign(maps, { format: THREE.RGBAFormat, type: THREE.HalfFloatType }));
}
function setLight(night) {
  for (const l of csm.lights) { l.intensity = night ? 0.35 : 3.3; l.color.set(night ? '#8fa8ff' : '#ffffff'); }
  scene.environmentIntensity = night ? 0.16 : 0.95;
  lampUniforms.uLampOn.value = night ? 1.4 : 0;
}
// The floor in focus: the floors above it are not drawn, and what reaches higher is cut at its ceiling.
const cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0), CUTS = [cut];
// Land with heights is cut a little lower: where it is as high as the ceiling it lies over that floor, as a flat ground at 0 does.
const landCut = cut.clone(), LAND_CUTS = [landCut];
/** The height of that cut. The centimetre spares the tops of walls that end exactly there. */
const cutAt = () => (state.focus ? state.floors[state.focus] + 0.01 : Infinity);
const onFloors = (node) => !state.focus || (node.userData.floor ?? 1) <= state.focus;
function lit(material) {
  Object.assign(material, { clippingPlanes: CUTS, clipShadows: true });
  csm.setupMaterial(material);
  const hook = material.onBeforeCompile;
  material.onBeforeCompile = (shader) => {
    hook(shader);
    shader.uniforms.cameraNear.value = 0;
    shader.uniforms.shadowFar = shadowFar; // one value for all, so a flat view can change it
    Object.assign(shader.uniforms, lampUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vLampAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLampAt = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vLampAt;
        uniform sampler2D uLamps;
        uniform highp sampler2DArray uFloorLamps;
        uniform float uLampFloors[${LAMP_FLOORS}];
        uniform int uLampCount;
        uniform vec2 uLampArea;
        uniform float uLampOn;`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        if (uLampOn > 0.0) {
          vec2 q = vLampAt.xz / uLampArea + 0.5;
          if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
            reflectedLight.indirectDiffuse += diffuseColor.rgb * texture2D(uLamps, q).rgb * uLampOn * exp(-max(vLampAt.y - 4.0, 0.0) / 6.0);
            int lampFloor = 0;
            for (int i = 0; i < uLampCount; i++) if (vLampAt.y >= uLampFloors[i] - 0.01) lampFloor = i + 1;
            if (lampFloor > 0) reflectedLight.indirectDiffuse += diffuseColor.rgb * texture(uFloorLamps, vec3(q, float(lampFloor - 1))).rgb * uLampOn;
          }
        }`);
  };
  return material;
}
function solid(color) { return lit(new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0 })); }
const uncut = (material) => Object.assign(material, { clippingPlanes: null, clipShadows: false });
// Where a shape is cut, its inside is closed with one flat dark color, as in a plan: what is cut is counted in the
// stencil (backs up, fronts down), and the lid is drawn where a back is left over.
const COUNTS = [[THREE.BackSide, THREE.IncrementWrapStencilOp], [THREE.FrontSide, THREE.DecrementWrapStencilOp]].map(([side, op]) => {
  return new THREE.MeshBasicMaterial({
    side, clippingPlanes: CUTS, depthTest: false, depthWrite: false, colorWrite: false,
    stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, stencilFail: op, stencilZFail: op, stencilZPass: op,
  });
});
const lid = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
  color: '#2b3036', toneMapped: false, stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
  stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
}));
lid.renderOrder = 2;
lid.visible = false;
// The edge of the floor in focus, so that one with nothing on it yet is seen too.
const brim = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), new THREE.LineBasicMaterial({ color: 0x2b5d7d }));
brim.visible = false;
scene.add(lid, brim);

// ---- ground, with the metre grid drawn in its own shader so nothing flickers against it -------------------
const gridUniforms = { uStep: { value: 1 } };
const asLand = (material) => Object.assign(material, { clippingPlanes: LAND_CUTS });
/** hills: a ground with heights is cut at the ceiling like the rest, so that it never covers the floor in focus. */
function groundMaterial(color, painted, hills) {
  const m = hills ? asLand(solid(color)) : uncut(solid(color));
  m.vertexColors = painted;
  const csmHook = m.onBeforeCompile;
  m.onBeforeCompile = (shader) => {
    csmHook(shader);
    shader.uniforms.uStep = gridUniforms.uStep;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vGround;
        uniform float uStep;
        float gridLine(float s) {
          vec2 q = vGround.xz / s, w = max(fwidth(q), vec2(1e-6));
          vec2 l = abs(fract(q - 0.5) - 0.5) / w;
          return (1.0 - min(min(l.x, l.y), 1.0)) * clamp(0.5 / max(w.x, w.y) - 1.0, 0.0, 1.0);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= 1.0 - 0.22 * gridLine(uStep) - 0.3 * gridLine(uStep * 10.0);`);
  };
  m.customProgramCacheKey = () => 'ground';
  return m;
}

// ---- assets ------------------------------------------------------------------------------------------------
const gltf = new GLTFLoader();
const assetCache = new Map();
const shared = new Set(); // geometries and materials of loaded assets, kept between rebuilds
function loadAsset(entry) {
  if (!assetCache.has(entry.glb)) {
    const p = gltf.loadAsync('/' + entry.glb).then(({ scene: s }) => {
      s.traverse((n) => {
        if (!n.isMesh) return;
        n.castShadow = n.receiveShadow = true;
        shared.add(n.geometry);
        for (const m of [n.material].flat()) if (!shared.has(m)) { lit(m); shared.add(m); }
      });
      const box = new THREE.Box3().setFromObject(s);
      return { scene: s, box, size: box.getSize(new THREE.Vector3()) };
    });
    p.catch(() => assetCache.delete(entry.glb)); // the next save tries again
    assetCache.set(entry.glb, p);
  }
  return assetCache.get(entry.glb);
}

// An asset with a "color": copies of its materials in that color, textures kept, shared by every object that asks for it.
const tints = new Map();
function tinted(material, color) {
  const key = `${material.uuid} ${color}`;
  if (!tints.has(key)) {
    const m = material.clone();
    m.color?.set(color);
    shared.add(lit(m));
    tints.set(key, m);
  }
  return tints.get(key);
}

function textSprite(text, height) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const font = '600 44px system-ui, sans-serif';
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width) + 40;
  c.height = 72;
  g.font = font;
  g.fillStyle = 'rgba(20,24,28,.82)';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  g.fillText(text, 20, 37);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, toneMapped: false }));
  s.scale.set((height * c.width) / c.height, height, 1);
  s.renderOrder = 10;
  s.raycast = () => {};
  return s;
}

/** A labelled box of the right size, for an asset that is missing, loading or failed. */
function placeholder(o, size, why) {
  const g = new THREE.Group();
  const mesh = new THREE.Mesh(buildShape({ shape: 'box', size }), solid(why === 'loading' ? '#9aa4ad' : '#c98a6b'));
  mesh.castShadow = mesh.receiveShadow = true;
  const label = textSprite(`${o.label ?? o.id}: ${why}`, Math.max(0.15, Math.max(...size) * 0.14));
  label.position.y = size[1] + label.scale.y * 0.7;
  g.add(mesh, label);
  return g;
}

function release(root) {
  root.traverse((n) => {
    if (n.geometry && !n.isSprite && !shared.has(n.geometry)) n.geometry.dispose();
    for (const m of [n.material].flat()) {
      if (!m || shared.has(m)) continue;
      m.map?.dispose();
      csm.shaders.delete(m);
      m.dispose();
    }
  });
}
function clear(group) { for (const c of [...group.children]) { group.remove(c); release(c); } }

const assetSize = (o) => (Object.hasOwn(state.catalogue, o.asset ?? '') ? state.catalogue[o.asset].size : undefined);
function place(o, token) {
  const g = new THREE.Group();
  g.position.fromArray(o.position);
  const r = Array.isArray(o.rotation) ? o.rotation : [0, o.rotation ?? 0, 0];
  g.rotation.set(...r.map(THREE.MathUtils.degToRad), 'YXZ');
  g.userData.object = o;
  g.userData.floor = o.floor ?? floorOf(state.floors, baseOf(o)); // the floor it is listed in; by its height when in none
  if (o.shape) {
    const m = new THREE.Mesh(buildShape(o), unseen); // for pointing and measuring; drawShapes draws it
    m.visible = false;
    g.add(m);
    return g;
  }
  const entry = Object.hasOwn(state.catalogue, o.asset) ? state.catalogue[o.asset] : null;
  const size = o.size ?? entry?.size ?? [1, 1, 1];
  if (!entry) { g.add(placeholder(o, size, `no asset "${o.asset}"`)); return g; }
  g.add(placeholder(o, size, 'loading'));
  const swap = (content) => {
    if (token !== state.built) return;
    clear(g);
    g.add(content());
    fitClip();
    showFloors();
    if (state.selected === o.id) select(o.id);
    marks.refresh();
    redrawAll();
  };
  state.pending++;
  loadAsset(entry).then((a) => swap(() => {
    const copy = a.scene.clone(true), holder = new THREE.Group();
    if (o.color) {
      copy.traverse((n) => {
        if (n.isMesh) n.material = Array.isArray(n.material) ? n.material.map((m) => tinted(m, o.color)) : tinted(n.material, o.color);
      });
    }
    // Middle of the footprint and lowest point go to the object's position.
    const c = a.box.getCenter(new THREE.Vector3());
    copy.position.sub(new THREE.Vector3(c.x, a.box.min.y, c.z));
    if (o.size) holder.scale.set(o.size[0] / a.size.x, o.size[1] / a.size.y, o.size[2] / a.size.z);
    holder.add(copy);
    return holder;
  }), (e) => {
    console.warn(`asset ${o.asset}: ${e.message}`);
    swap(() => placeholder(o, size, 'asset failed'));
  }).finally(() => { state.pending--; });
  return g;
}

// ---- level -------------------------------------------------------------------------------------------------
/** Objects placed outside the bounds are not cut off either. */
function fitClip() {
  world.updateMatrixWorld(true);
  state.clipBox = state.box.clone();
  if (state.ground) state.clipBox.union(meshBox(state.ground));
  for (const n of state.objects.values()) state.clipBox.union(meshBox(n));
}
function meshBox(node) {
  const b = new THREE.Box3();
  node.traverse((n) => { if (n.isMesh) b.expandByObject(n); });
  return b;
}

// All shapes are drawn as one mesh per kind of surface: thousands of them cost a handful of draws.
const unseen = new THREE.MeshBasicMaterial();
for (const m of [unseen, ...COUNTS]) shared.add(m);
const GLASS = { dark: '#232c36', cool: '#b9dcff', warm: '#ffc477' };
function merged(parts, material, shadows, floor) {
  if (!parts.length) return null;
  const total = parts.reduce((n, p) => n + (p.geometry.index ?? p.geometry.attributes.position).count, 0);
  const P = new Float32Array(total * 3), N = new Float32Array(total * 3), C = new Float32Array(total * 3);
  const v = new THREE.Vector3(), turn = new THREE.Matrix3(), c = new THREE.Color();
  let at = 0;
  for (const { geometry: g, color, matrix } of parts) {
    const { position, normal } = g.attributes, count = (g.index ?? position).count;
    turn.getNormalMatrix(matrix);
    c.set(color);
    for (let i = 0; i < count; i++, at += 3) {
      const k = g.index ? g.index.getX(i) : i;
      v.fromBufferAttribute(position, k).applyMatrix4(matrix).toArray(P, at);
      v.fromBufferAttribute(normal, k).applyMatrix3(turn).normalize().toArray(N, at);
      C[at] = c.r; C[at + 1] = c.g; C[at + 2] = c.b;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.BufferAttribute(C, 3));
  const m = new THREE.Mesh(g, material);
  m.castShadow = shadows;
  m.receiveShadow = !material.isMeshBasicMaterial;
  m.userData.floor = floor;
  world.add(m);
  return m;
}
function drawShapes(level) {
  const floors = new Map(), night = level.light === 'night';
  world.updateMatrixWorld(true);
  for (const node of state.objects.values()) {
    const o = node.userData.object, matrix = node.matrixWorld;
    if (!o.shape) continue;
    const { floor } = node.userData;
    if (!floors.has(floor)) floors.set(floor, { plain: [], bright: [], panes: [], tall: [] });
    const { plain, bright, panes, tall } = floors.get(floor);
    if (floor && meshBox(node).max.y > state.floors[floor] + 0.01) tall.push({ geometry: node.children[0].geometry, color: '#000000', matrix });
    const to = Object.hasOwn(o, 'glow') ? bright : plain, color = o.color ?? '#c9c4b8';
    if (o.shape === 'strip') for (const p of stripPieces({ ...o, color })) to.push({ ...p, matrix });
    else to.push({ geometry: node.children[0].geometry, color, matrix });
    if (!o.windows) continue;
    const all = windowPanes(o.id, o.size);
    for (const kind of Object.keys(GLASS)) {
      const some = all.filter((p) => p.kind === kind);
      if (some.length) (night && kind !== 'dark' ? bright : panes).push({ geometry: paneGeometry(some), color: night ? GLASS[kind] : GLASS.dark, matrix });
    }
  }
  const surface = () => { const m = solid('#ffffff'); m.vertexColors = true; return m; };
  const body = surface(), glass = surface();
  const glow = new THREE.MeshBasicMaterial({ vertexColors: true, clippingPlanes: CUTS });
  for (const [floor, { plain, bright, panes, tall }] of floors) {
    merged(plain, body, true, floor);
    merged(panes, glass, false, floor);
    merged(bright, glow, false, floor);
    for (const count of COUNTS) {
      const m = merged(tall, count, false, floor);
      if (m) Object.assign(m, { renderOrder: 1 }).userData.count = true;
    }
  }
}

function show(level) {
  const token = ++state.built;
  clear(world);
  state.objects.clear();
  state.level = level;
  keepFocus(level);
  state.box = levelBox(level.bounds, Math.min(0, state.floors?.[0] ?? 0));
  const { width, depth, height } = level.bounds, color = level.ground?.color ?? '#9a9f8c', painted = !!level.ground?.paint;
  scene.background = new THREE.Color(level.sky?.color ?? '#bcd3e0');
  const { top, skirt, rim } = groundGeometry(level);
  const ground = new THREE.Mesh(top, groundMaterial(painted ? '#ffffff' : color, painted, !!skirt));
  ground.receiveShadow = true;
  ground.castShadow = !!skirt;
  const edge = new THREE.LineSegments(rim, new THREE.LineBasicMaterial({ color: 0x2b3238, clippingPlanes: skirt ? LAND_CUTS : null }));
  // Over a floor that lies under all of it, the ground is a lid: it goes with the floor its lowest point is on.
  const sides = skirt ? [new THREE.Mesh(skirt, asLand(solid(color)))] : [];
  const lowest = skirt ? level.ground.heights.reduce((low, row) => Math.min(low, ...row), Infinity) : 0;
  for (const part of [ground, edge, ...sides]) part.userData.floor = floorOf(state.floors, lowest);
  world.add(ground, edge, ...sides);
  state.ground = skirt ? ground : null; // only one with heights is pointed at; a flat one is a plane
  for (const o of level.objects ?? []) {
    const node = place(o, token);
    state.objects.set(o.id, node);
    world.add(node);
  }
  paintLamps(level);
  setLight(level.light === 'night');
  drawShapes(level);
  listViewpoints(level);
  fitClip();
  controls.maxDistance = frame(state.box, Math.min(1, camera.aspect)).distance * 3;
  const n = floorCount(), kept = state.objects.get(state.selected);
  $('size').textContent = `${fmt(width)} × ${fmt(depth)} m, ${fmt(height)} m high${n ? `, ${n} floor${n > 1 ? 's' : ''}` : ''}`;
  listFloors();
  showFloors();
  select(kept && onFloors(kept) ? state.selected : null);
  marks.refresh();
  redrawAll();
}

function resetView() {
  if (!state.box) return;
  const k = state.focus;
  const f = frame(k ? levelBox(state.level.bounds, state.floors[k - 1], state.floors[k]) : state.box, camera.aspect);
  camera.position.copy(f.position);
  controls.target.copy(f.target);
  controls.update();
  redraw();
}

// ---- floors ------------------------------------------------------------------------------------------------
const floorCount = () => (state.floors ? state.floors.length - 1 : 0);
/** The level was saved: the focus stays on the same floor, wherever that is now; all of them when it is gone. */
function keepFocus(level) {
  const was = state.focus ? state.floorIds[state.focus - 1] : null;
  state.floors = floorHeights(level);
  state.floorIds = floorIds(level);
  if (state.focus) state.focus = (state.floorIds ?? []).indexOf(was) + 1;
}
function listFloors() {
  const n = floorCount(), option = (value, textContent) => Object.assign(document.createElement('option'), { value, textContent });
  $('floors').hidden = $('floor-help').hidden = !n;
  $('floor').replaceChildren(option(0, 'All floors'), ...Array.from({ length: n }, (_, i) => option(n - i, `Floor ${n - i}`)));
}
/** Draws the floors up to the one in focus; whole: all of them. Nothing is rebuilt. */
function showFloors(whole = false) {
  const some = !whole && !!state.focus;
  for (const c of world.children) c.visible = c.userData.count ? some && onFloors(c) : whole || onFloors(c);
  lid.visible = brim.visible = some;
  if (some) {
    const { min, max } = state.clipBox;
    lid.scale.set(max.x - min.x + 1, 1, max.z - min.z + 1);
    brim.scale.set(state.level.bounds.width, 1, state.level.bounds.depth);
    brim.position.y = state.floors[state.focus - 1];
    lid.position.set((min.x + max.x) / 2, cutAt(), (min.z + max.z) / 2);
  }
  cut.constant = whole || !state.focus ? 1e9 : cutAt();
  landCut.constant = cut.constant - 0.02;
  if (whole) return;
  renderer.localClippingEnabled = !!state.focus;
  unseen.side = state.focus ? THREE.DoubleSide : THREE.FrontSide; // a ray that comes in through the cut meets the inside
  $('floor').value = state.focus;
  $('floor-up').disabled = !state.focus;
  $('floor-down').disabled = state.focus === 1;
}
function focusOn(k) {
  if (!state.level || k === state.focus || k < 0 || k > floorCount()) return;
  state.focus = k;
  if (k) { // the same look, at that floor
    const lift = state.floors[k - 1] - controls.target.y;
    camera.position.y += lift;
    controls.target.y += lift;
    controls.update();
  }
  showFloors();
  const node = state.objects.get(state.selected);
  if (node && !onFloors(node)) select(null);
  floorPanel.render();
  marks.floorChanged();
  redrawAll();
}
/** Up from the top floor: all of them, as if the roof was put back. */
function stepFloor(by) {
  const n = floorCount();
  if (!n) return;
  const at = (state.focus || n + 1) + by;
  if (at >= 1) focusOn(at > n ? 0 : at);
}

const OLD = 'Not saved: npm start was running before floors were changed this way. Stop it and start it again.';
/** Saves a change to the floors of the level on the page. */
async function changeFloors(change) {
  const about = state.name;
  if (state.old) throw new Error(OLD);
  let r, said;
  try {
    r = await fetch(`/floors/${encodeURIComponent(about)}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...change, was: state.mark }),
    });
  } catch { throw new Error('Not saved: is npm start running?'); }
  if (r.status === 405) throw new Error(OLD);
  try { said = await r.json(); } catch { said = {}; }
  if (about !== state.name) return said;
  if (r.ok || r.status === 409) await load(about);
  if (!r.ok) throw new Error(said.error ?? `Not saved: the server answered ${r.status}`);
  return said;
}

function listViewpoints(level) {
  const some = level.viewpoints ?? [], pick = $('viewpoint');
  pick.hidden = !some.length;
  pick.replaceChildren(Object.assign(document.createElement('option'), { value: '', textContent: 'Go to…' }),
    ...some.map((v) => Object.assign(document.createElement('option'), { value: v.id, textContent: v.label ?? v.id })));
}
function goTo(id) {
  const v = state.level?.viewpoints?.find((p) => p.id === id);
  if (!v) return;
  camera.position.fromArray(v.position);
  controls.target.fromArray(v.target);
  controls.update();
  redraw();
}

function problem(title, errors = []) {
  $('problem').hidden = !title;
  $('problem').textContent = title
    ? [title, ...errors.slice(0, 8).map((e) => `line ${e.line}: ${e.message}`),
      ...(errors.length > 8 ? [`… and ${errors.length - 8} more`] : [])].join('\n')
    : '';
}

/** Loads a level file. The camera moves only when this is another level than the one on screen. */
async function load(name) {
  const token = ++state.load;
  let source, catalogue, undo, way;
  try {
    const get = (url) => fetch(url, { cache: 'no-store' });
    const [r, c] = await Promise.all([get(`/levels/${encodeURIComponent(name)}.json`), get('/assets/catalogue.json')]);
    if (!r.ok) throw new Error(r.status === 404 ? 'the file is not there' : `the server answered ${r.status}`);
    source = await r.text();
    undo = r.headers.get('x-floors-undo');
    way = r.headers.get('x-floors');
    catalogue = c.ok ? await c.json().catch(() => state.catalogue) : {};
  } catch (e) {
    if (token === state.load) problem(`levels/${name}.json could not be read: ${e.message}`);
    return;
  }
  if (token !== state.load) return;
  state.catalogue = catalogue;
  const { level, errors } = readLevel(source);
  if (!level) {
    problem(`levels/${name}.json has ${errors.length} problem${errors.length > 1 ? 's' : ''}`
      + (state.level ? `; showing the last good version${state.name === name ? '' : ` of ${state.name}`}` : ''), errors);
    return;
  }
  problem('');
  const other = state.name !== name;
  state.name = name;
  if (other) { state.selected = null; state.focus = 0; }
  state.mark = mark(source);
  state.old = undo === null || way !== 'top';
  show(level);
  floorPanel.shown(name, Number(undo) || 0);
  if (other) { resetView(); history.replaceState(null, '', `#${encodeURIComponent(name)}`); }
  $('level').value = name;
  marks.load(name);
}

async function listLevels() {
  const names = await (await fetch('/levels', { cache: 'no-store' })).json();
  $('level').replaceChildren(...names.map((n) => Object.assign(document.createElement('option'), { value: n, textContent: n })));
  if (state.name) $('level').value = state.name;
  return names;
}

// ---- pointing ----------------------------------------------------------------------------------------------
const outline = new THREE.Box3Helper(new THREE.Box3(), 0xff7a1a);
outline.visible = false;
outline.material.depthTest = false;
outline.renderOrder = 9;
scene.add(outline);
const ray = new THREE.Raycaster();

function select(id) {
  const node = state.objects.get(id);
  state.selected = node ? id : null;
  outline.visible = !!node;
  $('info').hidden = !node;
  if (node) {
    const o = node.userData.object;
    // The object's own size, not that of its outline once turned.
    const turn = node.rotation.clone();
    node.rotation.set(0, 0, 0);
    node.updateMatrixWorld(true);
    const s = meshBox(node).getSize(new THREE.Vector3());
    node.rotation.copy(turn);
    node.updateMatrixWorld(true);
    outline.box.copy(meshBox(node));
    $('info-label').textContent = o.label ?? o.id;
    $('info-id').textContent = o.id;
    $('info-what').textContent = o.asset ? `asset ${o.asset}` : o.shape;
    $('info-size').textContent = `${fmt(s.x)} × ${fmt(s.y)} × ${fmt(s.z)} m (width × height × depth)`;
    $('info-floor').textContent = floorsName(state.floors, floorsOf(state.floors, o, assetSize(o)));
    $('info-floor').hidden = $('info-floor-name').hidden = !state.floors;
    const up = o.floor ? ` (${fmt(o.position[1] - state.floors[o.floor - 1])} above its floor's start)` : '';
    $('info-pos').textContent = `x ${fmt(o.position[0])}, y ${fmt(o.position[1])}${up}, z ${fmt(o.position[2])}`;
  }
  redrawAll();
}

/** Where a ray meets a ground with heights; null when it does not, or the ground is flat. */
function onLand(r) {
  if (!state.ground) return null;
  const land = new THREE.Raycaster(r.origin, r.direction).intersectObject(state.ground, false).find((hit) => hit.point.y <= landCut.constant); // not what is cut away
  return land ? land.point : null;
}
/** What is under the pointer. Only the ray when that is enough. */
function aim(e, rayOnly = false) {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
  const out = { ray: ray.ray, object: null, point: null, up: false };
  if (rayOnly) return out;
  for (const hit of ray.intersectObjects([...state.objects.values()].filter(onFloors), true)) {
    if (hit.point.y > cutAt()) continue;
    let n = hit.object;
    while (n && !n.userData.object) n = n.parent;
    if (!n) continue;
    out.object = n.userData.object.id;
    out.point = hit.point.clone();
    if (state.focus) out.point.y = Math.min(out.point.y, state.floors[state.focus] - 0.02); // the top of a wall is not the next floor
    out.up = !!hit.face && hit.face.normal.clone().transformDirection(hit.object.matrixWorld).y > 0.7;
    break;
  }
  const land = onLand(ray.ray);
  if (land && (!out.point || land.distanceTo(ray.ray.origin) < out.point.distanceTo(ray.ray.origin))) {
    Object.assign(out, { object: null, point: land, up: true, land: true }); // a hill hides what is behind it
  }
  return out;
}
const marks = createMarks({
  scene, camera, controls, canvas, aim, onLand, changed: redrawAll,
  land: (x, z) => (state.ground ? heightAt(state.level, x, z) : null),
  bounds: () => state.level.bounds, node: (id) => state.objects.get(id), boxOf: (n) => meshBox(n),
  floor: () => state.focus, base: () => (state.focus ? state.floors[state.focus - 1] : 0),
  range: (k) => (k <= floorCount() ? [state.floors[k - 1], state.floors[k]] : null),
  floors: (note, o) => noteFloors(state.floors, state.floorIds, note, o, o && assetSize(o)), named: (span) => floorsName(state.floors, span),
  heightOf: (note) => noteHeight(state.floors, state.floorIds, note), gone: (note) => floorGone(state.floorIds, note),
  floorAt(y) {
    const k = floorOf(state.floors, y);
    return k && k <= floorCount() ? { id: state.floorIds[k - 1], start: state.floors[k - 1] } : null;
  },
  ui: {
    layer: $('bubbles'), hint: $('hint'), problem: $('notes-problem'),
    buttons: { area: $('draw-area'), box: $('box-area'), note: $('add-note'), show: $('notes-toggle'), done: $('notes-done') },
  },
});
const floorPanel = createFloorPanel({
  panel: $('floor-panel'), button: $('floors-edit'), level: () => state.level, focus: () => state.focus,
  send: changeFloors, focusOn, sizeOf: assetSize,
});
$('info-note').addEventListener('click', () => marks.noteObject(state.selected));

let down = null;
canvas.addEventListener('pointerdown', (e) => {
  if (marks.tool && state.level) { down = null; marks.down(e); return; }
  down = e.isPrimary && e.button === 0 ? [e.clientX, e.clientY] : null;
}, true);
canvas.addEventListener('pointermove', (e) => { if (marks.tool) marks.move(e); }, true);
canvas.addEventListener('pointerup', (e) => {
  if (marks.tool && state.level) { marks.up(e); return; }
  const from = down;
  down = null;
  if (!from || e.button !== 0 || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 5) return;
  const at = aim(e);
  select(at.object);
  if (!at.object) marks.tap(at);
}, true);

// ---- page --------------------------------------------------------------------------------------------------
$('level').addEventListener('change', (e) => { load(e.target.value); e.target.blur(); });
$('viewpoint').addEventListener('change', (e) => { goTo(e.target.value); e.target.value = ''; e.target.blur(); });
$('reset').addEventListener('click', resetView);
$('floor').addEventListener('change', (e) => { focusOn(Number(e.target.value)); e.target.blur(); });
for (const [id, by] of [['floor-up', 1], ['floor-down', -1]]) $(id).addEventListener('click', (e) => { stepFloor(by); e.target.blur(); });
window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || ['SELECT', 'TEXTAREA', 'INPUT'].includes(e.target.tagName)) return;
  if (e.key.toLowerCase() === 'r') resetView();
  if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); stepFloor(e.key === 'PageUp' ? 1 : -1); }
  if (e.key !== 'Escape') return;
  if (marks.tool) marks.cancel();
  else if (marks.bubbles.open !== null) marks.bubbles.shut();
  else select(null);
});

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  if (!w || !h) return;
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  redrawAll();
}
window.addEventListener('resize', resize);

// ---- the flat views ------------------------------------------------------------------------------------------
const viewSky = new THREE.Color('#eef2f4');
function renderFlat(flat, w, h, step, whole) {
  if (whole) showFloors(true);
  // One shadow map over the whole level, whatever the main camera sees.
  const l = csm.lights[0], cam = l.shadow.camera, r = state.clipBox.min.distanceTo(state.clipBox.max) / 2 + 1;
  Object.assign(cam, { left: -r, right: r, top: r, bottom: -r, near: 0, far: r * 2 });
  cam.updateProjectionMatrix();
  l.shadow.bias = (-0.5 * ((2 * r) / MAP)) / cam.far;
  l.shadow.normalBias = ((2 * r) / MAP) * 0.7;
  state.clipBox.getCenter(l.target.position);
  l.position.copy(l.target.position).addScaledVector(SUN, -r);
  shadowFar.value = 1e9; // everything falls in that first shadow map
  gridUniforms.uStep.value = step;
  setLight(false); // a map is read by day, whatever the hour of the level
  const sky = scene.background, sprites = [];
  scene.background = viewSky;
  world.traverse((n) => { if (n.isSprite && n.visible) { n.visible = false; sprites.push(n); } });
  renderer.setViewport(0, 0, w, h);
  renderer.render(scene, flat);
  renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
  for (const s of sprites) s.visible = true;
  setLight(state.level?.light === 'night');
  if (whole) showFloors();
  scene.background = sky;
}
const views = createViews({
  panels: {
    top: { button: $('top-toggle'), panel: $('top-panel'), canvas: $('top-canvas') },
    side: { button: $('side-toggle'), panel: $('side-panel'), canvas: $('side-canvas'), select: $('side-from') },
  },
  source: canvas, pixelRatio: () => renderer.getPixelRatio(), render: renderFlat, flat: () => !state.ground,
  boxes: () => ({ box: state.clipBox, bounds: state.box }), labels: () => marks.labels(),
  floors: () => ({ starts: state.floors, focus: state.focus }), changed: redrawAll,
});

function draw() {
  if (!state.box) return;
  if (viewsDirty) { viewsDirty = false; views.draw(); } // before the main picture, which paints over it
  camera.updateMatrixWorld();
  Object.assign(camera, clipRange(camera.position, state.clipBox));
  // Shadows follow the view: the cascades split exactly what the camera can see of the level.
  csm.lightMargin = state.clipBox.min.distanceTo(state.clipBox.max) + 1;
  csm.updateFrustums();
  for (const s of csm.shaders.values()) if (s) s.uniforms.cameraNear.value = 0;
  shadowFar.value = camera.far;
  for (const l of csm.lights) {
    const cam = l.shadow.camera, texel = (cam.right - cam.left) / MAP;
    cam.near = 0;
    cam.far = csm.lightMargin + (cam.right - cam.left) * 2;
    cam.updateProjectionMatrix();
    l.shadow.bias = (-0.5 * texel) / cam.far;
    l.shadow.normalBias = texel * 0.7;
  }
  csm.update();
  const step = gridStep(camera.position.distanceTo(controls.target));
  gridUniforms.uStep.value = step;
  $('grid').textContent = `grid: thin lines ${fmt(step)} m, dark lines ${fmt(step * 10)} m`;
  renderer.render(scene, camera);
  marks.layout();
  state.draws++;
}
function tick() {
  if (dirty) { dirty = false; draw(); }
  requestAnimationFrame(tick);
}

function listen() {
  const es = new EventSource('/events');
  let lost = false;
  es.onopen = () => {
    $('link').textContent = '';
    if (lost) { lost = false; start(); }
  };
  es.onerror = () => { lost = true; $('link').textContent = 'not connected: is npm start running?'; };
  es.onmessage = async (e) => {
    const m = JSON.parse(e.data);
    if (m.reload) { location.reload(); return; }
    if (!state.name) { start(); return; }
    if (m.catalogue || m.level === state.name) load(state.name);
    if (m.notes && m.notes === state.name) marks.load(state.name);
    if (m.level) listLevels();
  };
}
async function start() {
  try {
    const names = await listLevels();
    const wanted = state.name ?? decodeURIComponent(location.hash.slice(1));
    const name = names.includes(wanted) ? wanted : names[0];
    if (name) await load(name); else problem('There are no levels yet: levels/ is empty');
  } catch (e) { problem(`The page could not start: ${e.message}`); }
}

resize();
listen();
start();
requestAnimationFrame(tick);
// For the agent's own checks.
window.__level = { THREE, scene, camera, controls, renderer, csm, state, load, resetView, goTo, select, focusOn, redraw, views, marks };
