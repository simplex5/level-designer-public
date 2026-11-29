# Reads the look of an NVIDIA MDL material as plain numbers: colour, roughness, metal, textures.
# An approximation for stand-ins: MDL is a programming language, and only its stated values are read here.
# No Blender in this file; tests: python -m unittest discover -s test -p "test_*.py"
import os
import re

COLOR_NAMES = ("diffuse_color_constant", "diffuse_color", "base_color", "albedo_color", "material_color", "fabric_color")
NOT_THE_COLOR = re.compile(r"flake|emissi|specular|clearcoat|highlight|retro|coat|reflect|sheen|dirt|scratch|noise|deviation")
ROUGH_NAMES = ("reflection_roughness_constant", "roughness", "reflection_roughness", "clearcoat_rough")
METAL_NAMES = ("metallic_constant", "metallic", "metalness")
# Linear colours, for metals whose MDL computes its colour instead of stating it.
METALS = (("copper", (0.93, 0.50, 0.33)), ("brass", (0.83, 0.62, 0.26)), ("bronze", (0.62, 0.42, 0.22)),
          ("gold", (1.0, 0.71, 0.29)), ("silver", (0.91, 0.90, 0.87)), ("alumin", (0.80, 0.81, 0.82)),
          ("stainless", (0.56, 0.57, 0.58)), ("steel", (0.56, 0.57, 0.58)), ("chrome", (0.55, 0.56, 0.56)),
          ("titan", (0.54, 0.50, 0.45)), ("zinc", (0.60, 0.62, 0.64)), ("iron", (0.53, 0.51, 0.49)))
OMNIPBR = {"diffuse_color_constant": (0.2, 0.2, 0.2), "reflection_roughness_constant": 0.5, "metallic_constant": 0.0}
GRAY = (0.5, 0.5, 0.5)

_NUM = r"[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?"


def _strip(text):
    """Comments out, text in quotes kept (a path may hold //)."""
    return re.sub(r'("(?:\\.|[^"\\])*")|//[^\n]*|/\*.*?\*/', lambda m: m.group(1) or " ", text, flags=re.S)


def _balanced(text, start):
    """The inside of the bracket that opens at text[start], and the index after it."""
    pairs, depth, i = {"(": ")", "[": "]", "{": "}"}, [], start
    while i < len(text):
        c = text[i]
        if c == '"':
            m = re.compile(r'"(?:\\.|[^"\\])*"').match(text, i)
            i = m.end() if m else len(text)
            continue
        if c in pairs:
            depth.append(pairs[c])
        elif depth and c == depth[-1]:
            depth.pop()
            if not depth:
                return text[start + 1:i], i + 1
        i += 1
    return text[start + 1:], len(text)


def _split(text):
    """Top-level commas only."""
    out, start, i = [], 0, 0
    while i < len(text):
        c = text[i]
        if c == '"':
            m = re.compile(r'"(?:\\.|[^"\\])*"').match(text, i)
            i = m.end() if m else len(text)
            continue
        if c in "([{":
            _, i = _balanced(text, i)
            continue
        if c == ",":
            out.append(text[start:i])
            start = i + 1
        i += 1
    out.append(text[start:])
    return [p.strip() for p in out if p.strip()]


def _value(expr):
    expr = expr.strip()
    m = re.match(r'(?:::)?texture_2d\s*\(\s*"([^"]+)"', expr)
    if m:
        return {"texture": m.group(1)}
    if re.fullmatch(r"true|false", expr):
        return expr == "true"
    m = re.fullmatch(rf"(?:float\s*\(\s*)?({_NUM})f?\s*\)?", expr)
    if m:
        return float(m.group(1))
    m = re.fullmatch(r"(?:::)?color\s*\((.*)\)", expr, flags=re.S)
    if m:
        parts = [re.fullmatch(rf"({_NUM})f?", p.strip()) for p in m.group(1).split(",")]
        if all(parts) and len(parts) in (1, 3):
            n = [float(p.group(1)) for p in parts]
            return tuple(n * 3 if len(n) == 1 else n)
    return None


def parameters(text, name):
    """The stated values of `export material <name>` in an MDL source, presets on top of what they build on."""
    text = _strip(text)
    return _parameters(text, name, set())


def _parameters(text, name, seen):
    short = name.split("::")[-1]
    m = re.search(rf"export\s+material\s+{re.escape(short)}\s*(?=\()", text)
    if not m or short in seen:
        return dict(OMNIPBR) if short.startswith("OmniPBR") else {}
    seen.add(short)
    head, after = _balanced(text, m.end())
    out = {}
    if head.strip() != "*":
        for p in _split(head):
            p = p.split("[[")[0]
            k = re.match(r"(?:uniform\s+|varying\s+)?[\w:]+\s+(\w+)\s*=\s*(.*)$", p, flags=re.S)
            if k:
                v = _value(k.group(2))
                if v is not None:
                    out[k.group(1)] = v
    rest = text[after:]
    k = re.match(r"\s*\[\[", rest)
    if k:
        _, j = _balanced(rest, k.end() - 2)
        rest = rest[j:]
    k = re.match(r"\s*=\s*([\w:]+)\s*(?=\()", rest)
    if k and k.group(1) not in ("let", "material"):
        args, _ = _balanced(rest, k.end())
        given = {}
        for a in _split(args):
            q = re.match(r"(\w+)\s*:(?!:)\s*(.*)$", a, flags=re.S)
            if q:
                v = _value(q.group(2))
                if v is not None:
                    given[q.group(1)] = v
                elif q.group(2).strip() in out:  # passes its own parameter on
                    given[q.group(1)] = out[q.group(2).strip()]
        out = {**_parameters(text, k.group(1), seen), **out, **given}
    return out


def look(params, name, folder=""):
    """Parameters -> {color, roughness, metallic, textures, how}. `how` says where the colour came from."""
    low = name.lower()
    metal = next((c for word, c in METALS if word in low), None)

    def texture(key):
        t = params.get(key)
        if not isinstance(t, dict):
            return None
        path = os.path.normpath(os.path.join(folder, t["texture"]))
        return path if os.path.isfile(path) else None

    first = lambda names: next((params[n] for n in names if isinstance(params.get(n), float)), None)
    textures = {"color": texture("diffuse_texture"), "normal": texture("normalmap_texture"),
                "orm": texture("ORM_texture") if params.get("enable_ORM_texture") else None}
    textures = {k: v for k, v in textures.items() if v}
    missing = [k for k in ("diffuse_texture",) if isinstance(params.get(k), dict) and not texture(k)]
    stated = next((n for n in COLOR_NAMES if isinstance(params.get(n), tuple)), None)
    if not stated:
        stated = next((n for n, v in params.items() if isinstance(v, tuple) and "color" in n and not NOT_THE_COLOR.search(n)), None)
    if "color" in textures:
        color, how = (1.0, 1.0, 1.0), "texture"
    elif metal and (missing or not stated):
        color, how = metal, "metal guessed from the name"
    elif stated and not missing:
        color, how = params[stated], "stated"
    elif stated:
        color, how = params[stated], "stated, its texture is missing"
    else:
        color, how = GRAY, "unknown, gray"
    metallic = first(METAL_NAMES)
    if how == "metal guessed from the name" or (metallic is None and metal and not stated):
        metallic = 1.0
    roughness = first(ROUGH_NAMES)
    clamp = lambda v: max(0.0, min(1.0, v))
    return {"color": tuple(clamp(c) for c in color), "roughness": clamp(0.5 if roughness is None else roughness),
            "metallic": clamp(metallic or 0.0), "textures": textures, "how": how}
