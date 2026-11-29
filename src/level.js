// The level file: reading it with line numbers, and checking it. No three.js here: the page, the
// command-line check and the tests all use this file. The format is described in levels/README.md.

export class LevelError extends Error {
  constructor(message, line) { super(message); this.line = line; }
}

/** JSON.parse that also remembers, by path ("objects.3.size"), the line of every value and where in the text it and its name are. */
export function parseWithLines(text) {
  let i = 0, line = 1;
  const lines = new Map(), spans = new Map(), keys = new Map();
  const fail = (m) => { throw new LevelError(m, line); };
  const ws = () => {
    while (i < text.length && ' \t\r\n﻿'.includes(text[i])) { if (text[i] === '\n') line++; i++; }
  };
  const show = () => (i >= text.length ? 'the end of the file' : `"${text[i]}"`);
  function string() {
    const start = i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === '\n') fail('text is missing its closing quote');
      i += text[i] === '\\' ? 2 : 1;
    }
    if (i >= text.length) fail('text is missing its closing quote');
    i++;
    try { return JSON.parse(text.slice(start, i)); } catch { return fail('text holds a character that needs escaping'); }
  }
  function value(path) {
    ws();
    lines.set(path, line);
    const from = i, v = read(path);
    spans.set(path, [from, i]);
    return v;
  }
  function read(path) {
    const c = text[i];
    if (c === '{') {
      const out = {};
      i++; ws();
      if (text[i] === '}') { i++; return out; }
      for (;;) {
        ws();
        if (text[i] !== '"') fail(`expected a "name" in quotes, found ${show()}`);
        const keyLine = line, keyAt = i, key = string();
        keys.set(path ? `${path}.${key}` : key, keyAt);
        if (Object.hasOwn(out, key)) throw new LevelError(`"${key}" is given twice`, keyLine);
        ws();
        if (text[i] !== ':') fail(`expected ":" after "${key}", found ${show()}`);
        i++;
        const v = value(path ? `${path}.${key}` : key);
        Object.defineProperty(out, key, { value: v, enumerable: true, writable: true, configurable: true });
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return out; }
        fail(`expected "," or "}" after "${key}", found ${show()}`);
      }
    }
    if (c === '[') {
      const out = [];
      i++; ws();
      if (text[i] === ']') { i++; return out; }
      for (;;) {
        out.push(value(`${path}.${out.length}`));
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; return out; }
        fail(`expected "," or "]" in a list, found ${show()}`);
      }
    }
    if (c === '"') return string();
    const m = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w.])/.exec(text.slice(i, i + 64));
    if (!m) fail(`expected a value, found ${show()}`);
    i += m[0].length;
    return JSON.parse(m[0]);
  }
  const data = value('');
  ws();
  if (i < text.length) fail(`unexpected ${show()} after the end of the level`);
  return { data, lines, spans, keys };
}

export const SHAPES = ['box', 'wall', 'floor', 'stairs', 'ramp', 'column', 'roof', 'ball', 'ring', 'strip'];

// Each check returns null when the value is fine, or what is wrong with it.
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const block = (v) => (isObj(v) ? null : 'must be a { } block');
const array = (v) => (Array.isArray(v) ? null : 'must be a [ ] list');
const pos = (v) => (isNum(v) && v > 0 ? null : 'must be a number above 0');
const nonNeg = (v) => (isNum(v) && v >= 0 ? null : 'must be a number, 0 or more');
const text = (v) => (typeof v === 'string' && v.trim() ? null : 'must be text');
const color = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? null : 'must be a color like "#8fa37a"');
const vec3 = (v) => (Array.isArray(v) && v.length === 3 && v.every(isNum) ? null : 'must be three numbers [x, y, z]');
/** A height given as ["floor id", metres]: up to that floor's ceiling, and that much above it. */
const upTo = (v) => Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && isNum(v[1]);
const size3 = (v) => (Array.isArray(v) && v.length === 3 && v.every((n, i) => (isNum(n) && n > 0) || (i === 1 && upTo(n)))
  ? null : 'must be three numbers above 0: [width, height, depth]');
const rotation = (v) => (isNum(v) || !vec3(v) ? null : 'must be degrees (one number) or [x, y, z] degrees');
const steps = (v) => (Number.isInteger(v) && v >= 1 && v <= 500 ? null : 'must be a whole number from 1 to 500');
const flag = (v) => (typeof v === 'boolean' ? null : 'must be true or false');
const colors = (v) => (Array.isArray(v) && v.length > 1 && v.every((c) => !color(c)) ? null : 'must be a list of two or more colors');
const points = (v) => (Array.isArray(v) && v.length > 1 && v.every((p) => Array.isArray(p) && (p.length === 2 || p.length === 3) && p.every(isNum))
  ? null : 'must be a list of two or more points, each [x, z] or [x, y, z]');
const heights = (v) => (Array.isArray(v) && v.length > 1 && v.every((r) => Array.isArray(r) && r.length > 1 && r.length === v[0].length && r.every(isNum))
  ? null : 'must be two or more rows, each a list of as many numbers (two or more)');
const num = (v) => (isNum(v) ? null : 'must be a number');
const oneOf = (list) => (v) => (list.includes(v) ? null : `must be one of: ${list.join(', ')}`);

const TOP = { name: text, light: oneOf(['day', 'night']), bounds: block, floors: array, roof: array, ground: block, sky: block, viewpoints: array, objects: array };
const OBJECT = { id: text, label: text, position: vec3, rotation, size: size3, color, asset: text, shape: oneOf(SHAPES), glow: nonNeg };
const STRIP = { points, width: pos, height: pos, closed: flag, colors, dash: pos };

// Heights are sums of what the file gives: without this, 6.4 + 3.2 is 9.600000000000001.
const round = (v) => Math.round(v * 1e6) / 1e6;
/** Where the floors of a level that was read start, lowest first, and last where the top one ends; null when it has none. */
export const floorHeights = (level) => (level?.floors ? [...level.floors.map((f) => f.start), level.floors.at(-1).end] : null);
/** Their permanent ids, in the same order. A number is only a place in that order: it changes when a floor is put in below. */
export const floorIds = (level) => level?.floors?.map((f) => f.id) ?? null;
/** Height of the ground under x, z; 0 for a flat one. Outside the bounds: the height of the nearest edge. */
export function groundAt({ bounds, ground }, x, z) {
  const H = ground?.heights;
  if (!H) return 0;
  const place = (v, size, n) => {
    const at = Math.min(1, Math.max(0, v / size + 0.5)) * (n - 1), i = Math.min(n - 2, Math.floor(at));
    return [i, at - i];
  };
  const [i, u] = place(x, bounds.width, H[0].length), [j, v] = place(z, bounds.depth, H.length);
  const a = H[j][i], b = H[j][i + 1], c = H[j + 1][i], d = H[j + 1][i + 1];
  // The same two triangles per cell as groundGeometry.
  return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
}
/** The lowest point of an object. */
export function baseOf(o) {
  return o.position[1] + (o.shape === 'strip' ? Math.min(...o.points.map((p) => (p.length === 3 ? p[1] : 0))) : 0);
}
/** The number of the floor a height is on, from 1; one more than there are floors for a roof; null without floors. */
export function floorOf(floors, y) {
  if (!floors) return null;
  let n = 1;
  while (n < floors.length && y >= floors[n] - 0.01) n++;
  return n;
}
/** The highest point of an object; size: that of its asset when it gives none itself. */
export function topOf(o, size) {
  if (o.shape === 'strip') return o.position[1] + o.height + Math.max(...o.points.map((p) => (p.length === 3 ? p[1] : 0)));
  const [w, h, d] = o.size ?? size ?? [1, 1, 1];
  if (!Array.isArray(o.rotation)) return o.position[1] + h;
  const [x, , z] = o.rotation.map((v) => (v * Math.PI) / 180); // turned about up last, which changes no height
  let top = -Infinity;
  for (const a of [-w / 2, w / 2]) for (const b of [0, h]) for (const c of [-d / 2, d / 2]) {
    top = Math.max(top, Math.cos(x) * (Math.sin(z) * a + Math.cos(z) * b) - Math.sin(x) * c);
  }
  return o.position[1] + top;
}
/** The floors an object reaches through, [first, last]: the one it stands on, and up to the one its top is in. null without floors. */
export function floorsOf(floors, o, size) {
  if (!floors) return null;
  const first = o.floor ?? floorOf(floors, baseOf(o)), n = floors.length - 1; // the floor it is listed in, or by its height
  if (first > n) return [first, first];
  // A wall that ends where the next floor starts does not reach into it.
  return [first, Math.max(first, Math.min(n, floorOf(floors, topOf(o, size) - 0.02)))];
}
/** The number of the floor a note was written on, as it is now; 0 when that is not known, or that floor is gone. */
const notedOn = (ids, note) => (note.floor && ids ? ids.indexOf(note.floor.id) + 1 : 0);
/** The floor a note was written on has been taken out of the level. */
export const floorGone = (ids, note) => !!note.floor && !!ids && !ids.includes(note.floor.id);
/** The height of an area or a spot now: it keeps its height above its floor when that floor is moved, and stays on it. */
export function noteHeight(floors, ids, note) {
  const was = note.kind === 'area' ? note.y : note.position[1], n = notedOn(ids, note);
  return n && note.floor.up !== undefined ? Math.min(floors[n - 1] + note.floor.up, floors[n] - 0.02) : was;
}
/** The floors a note is about, [first, last]; o: its object when that is still in the level. null without floors. */
export function noteFloors(floors, ids, note, o, size) {
  if (!floors) return null;
  const n = notedOn(ids, note);
  if (note.kind === 'object' && o) {
    const [first, last] = floorsOf(floors, o, size), one = Math.min(last, Math.max(first, n));
    return n ? [one, one] : [first, last];
  }
  // Not known, or gone: by its height. An object's is that of its top, which belongs to the floor under it.
  const k = n || floorOf(floors, noteHeight(floors, ids, note) - (note.kind === 'object' ? 0.02 : 0));
  return [k, k];
}
/** "Floor 2", "Floor 1 to 3" or "above Floor 3"; "" without floors. */
export function floorsName(floors, span) {
  if (!floors) return '';
  const [first, last] = span;
  if (first >= floors.length) return `above Floor ${floors.length - 1}`;
  return first === last ? `Floor ${first}` : `Floor ${first} to ${last}`;
}

/** Text of a level file -> { level, errors: [{line, message}] }. level is null when there is any error. */
export function readLevel(source) {
  let parsed;
  try { parsed = parseWithLines(source); } catch (e) {
    if (e instanceof LevelError) return { level: null, errors: [{ line: e.line, message: e.message }] };
    throw e;
  }
  const { data, lines } = parsed;
  const errors = [];
  const at = (path, message) => errors.push({ line: lines.get(path) ?? 1, message });
  const fields = (obj, path, what, spec, required = []) => {
    for (const key of required) if (!Object.hasOwn(obj, key)) at(path, `${what} needs "${key}"`);
    for (const [key, v] of Object.entries(obj)) {
      const p = path ? `${path}.${key}` : key;
      if (!Object.hasOwn(spec, key)) {
        at(p, `${what}: "${key}" is not a known field (known: ${Object.keys(spec).join(', ')})`);
        continue;
      }
      const wrong = spec[key](v);
      if (wrong) at(p, `${what}: "${key}" ${wrong}`);
    }
  };
  if (!isObj(data)) return { level: null, errors: [{ line: 1, message: 'the level must be a { } block' }] };
  fields(data, '', 'level', TOP, ['bounds']);
  if (isObj(data.bounds)) fields(data.bounds, 'bounds', 'bounds', { width: pos, depth: pos, height: pos }, ['width', 'depth', 'height']);
  // Floors stand on each other, each as high as it says; the one with a "start" says where they all are.
  let stack = null; // the floors as { id, start, end }, and last the roof, which ends where it starts
  if (Array.isArray(data.floors)) {
    const all = data.floors, seen = new Set(), before = errors.length, fixed = [];
    all.forEach((f, i) => {
      const path = `floors.${i}`, what = `floor ${i + 1}`;
      if (!isObj(f)) { at(path, `${what} must be a { } block like {"id": "a", "height": 3, "objects": []}`); return; }
      fields(f, path, what, { id: text, height: pos, start: num, objects: array }, ['id', 'height']);
      if (seen.has(f.id)) at(`${path}.id`, `${what}: id "${f.id}" is already used`);
      seen.add(f.id);
      if (Object.hasOwn(f, 'start')) fixed.push(i);
    });
    if (!all.length) at('floors', 'level: "floors" holds no floor; leave it out');
    else if (!fixed.length) at('floors', 'floors: one of them needs a "start", the height it starts at (0 for the one on the ground); the others stand on it and under it');
    else if (fixed.length > 1) at(`floors.${fixed[1]}.start`, `floor ${fixed[1] + 1}: floor ${fixed[0] + 1} has a "start" already; only one has, the others stand on it and under it`);
    if (errors.length === before) {
      const starts = [];
      starts[fixed[0]] = all[fixed[0]].start;
      for (let i = fixed[0] + 1; i < all.length; i++) starts[i] = round(starts[i - 1] + all[i - 1].height);
      for (let i = fixed[0] - 1; i >= 0; i--) starts[i] = round(starts[i + 1] - all[i].height);
      stack = all.map((f, i) => ({ id: f.id, start: starts[i], end: round(starts[i] + f.height) }));
      const top = stack.at(-1).end;
      stack.push({ start: top, end: top });
      if (isObj(data.bounds) && !pos(data.bounds.height) && top > data.bounds.height) at('floors', `floors: they end at ${top} m, above the level's height of ${data.bounds.height} m`);
    }
  } else if (Object.hasOwn(data, 'roof')) at('roof', 'level: "roof" is what stands on the top floor, and the level has no "floors"');
  if (isObj(data.ground)) {
    const { heights: H, paint } = data.ground, before = errors.length;
    fields(data.ground, 'ground', 'ground', { color, heights, paint: block });
    if (isObj(paint)) {
      const rows = (v) => (Array.isArray(v) && v.every((r) => typeof r === 'string') ? null : 'must be a list of texts, one digit for each height');
      const palette = (v) => colors(v) ?? (v.length <= 10 ? null : 'holds at most 10 colors');
      fields(paint, 'ground.paint', 'paint', { colors: palette, rows }, ['colors', 'rows']);
      if (!H) at('ground.paint', 'ground: "paint" needs "heights"');
      else if (errors.length === before) {
        if (paint.rows.length !== H.length) at('ground.paint.rows', `paint: has ${paint.rows.length} rows, the heights have ${H.length}`);
        else {
          paint.rows.forEach((r, n) => {
            const path = `ground.paint.rows.${n}`;
            if (r.length !== H[n].length) at(path, `paint: row ${n + 1} has ${r.length} digits, its heights ${H[n].length}`);
            else if ([...r].some((k) => !(k >= '0' && k <= '9' && Number(k) < paint.colors.length))) {
              at(path, `paint: row ${n + 1} may only hold digits from 0 to ${paint.colors.length - 1}`);
            }
          });
        }
      }
    }
  }
  if (isObj(data.sky)) fields(data.sky, 'sky', 'sky', { color });

  const ids = new Map(), placed = [];
  const list = (key, items, name, each) => {
    if (!Array.isArray(items)) return;
    items.forEach((o, n) => {
      const path = `${key}.${n}`;
      if (!isObj(o)) { at(path, `${name} number ${n + 1} must be a { } block`); return; }
      const what = typeof o.id === 'string' ? `"${o.id}"` : `${name} number ${n + 1}`;
      each(o, path, what);
      if (typeof o.id !== 'string') return;
      if (ids.has(o.id)) at(`${path}.id`, `id "${o.id}" is already used on line ${ids.get(o.id)}`);
      else ids.set(o.id, lines.get(`${path}.id`));
    });
  };
  list('viewpoints', data.viewpoints, 'viewpoints', (o, path, what) =>
    fields(o, path, what, { id: text, label: text, position: vec3, target: vec3 }, ['id', 'position', 'target']));
  /** on: the place in "floors" of the floor it is listed in, one more for the roof; none for the objects of the level itself, measured from 0. */
  const object = (on) => (o, path, what) => {
    const spec = { ...OBJECT };
    if (o.shape === 'wall') spec.openings = array;
    if (o.shape === 'stairs') spec.steps = steps;
    if (o.shape === 'box') spec.windows = flag;
    if (o.shape === 'strip') { Object.assign(spec, STRIP); delete spec.size; }
    if (!Object.hasOwn(o, 'shape')) delete spec.glow;
    fields(o, path, what, spec, o.shape === 'strip' ? ['id', 'position', 'points', 'width', 'height'] : ['id', 'position']);
    if (o.shape === 'strip') {
      if (Object.hasOwn(o, 'dash') !== Object.hasOwn(o, 'colors')) at(path, `${what}: "dash" and "colors" go together`);
      if (Object.hasOwn(o, 'points') && !points(o.points)) {
        const n = o.points.length;
        for (let k = 0; k + 1 < n + (o.closed === true ? 1 : 0); k++) {
          const a = o.points[k], b = o.points[(k + 1) % n];
          if (Math.hypot(b[0] - a[0], b.at(-1) - a.at(-1)) < 1e-4) at(`${path}.points`, `${what}: points ${k + 1} and ${((k + 1) % n) + 1} are the same place seen from above`);
        }
      }
    }
    if (Object.hasOwn(o, 'asset') === Object.hasOwn(o, 'shape')) at(path, `${what} needs exactly one of "asset" or "shape"`);
    if (Object.hasOwn(o, 'shape') && o.shape !== 'strip' && !Object.hasOwn(o, 'size')) at(path, `${what} needs "size" [width, height, depth]`);
    // Listed in a floor: it stands in it, and its height is measured from that floor's start.
    const mine = stack?.[on], lift = mine?.start ?? 0, where = mine?.id === undefined ? 'the roof' : `floor ${on + 1}`;
    let { size } = o;
    if (mine && !vec3(o.position) && (o.shape !== 'strip' || !points(o.points))) {
      const low = round(baseOf(o)), high = round(mine.end - mine.start);
      if (low < 0) at(`${path}.position`, `${what} stands ${-low} m under the start of ${where}: list it in a floor below`);
      else if (high && low >= high) at(`${path}.position`, `${what} stands ${low} m above the start of ${where}, which is ${high} m high: list it in ${on + 2 === stack.length ? '"roof"' : 'a floor above'}`);
    }
    if (!size3(size) && Array.isArray(size[1])) { // up to a floor's ceiling
      const [id, more] = size[1], to = stack?.find((f) => f.id === id);
      const from = vec3(o.position) ? NaN : round(lift + o.position[1]), high = to ? round(to.end + more - from) : NaN;
      if (!data.floors) at(`${path}.size`, `${what}: its height names floor "${id}", and the level has no floors`);
      else if (stack && !to) at(`${path}.size`, `${what}: its height names "${id}", and no floor has that id`);
      else if (high <= 0) at(`${path}.size`, `${what} would end at ${round(to.end + more)} m, which is not above where it stands (${from} m)`);
      size = high > 0 ? [size[0], high, size[2]] : null;
    }
    placed.push(mine || size !== o.size ? { ...o, position: vec3(o.position) ? o.position : [o.position[0], round(lift + o.position[1]), o.position[2]], ...(size && { size }), ...(mine && { floor: on + 1 }) } : o);
    if (o.shape !== 'wall' || !Array.isArray(o.openings)) return;
    o.openings.forEach((h, k) => {
      const p = `${path}.openings.${k}`;
      if (!isObj(h)) { at(p, `${what}: opening ${k + 1} must be a { } block`); return; }
      const before = errors.length;
      fields(h, p, `${what} opening ${k + 1}`, { at: nonNeg, width: pos, height: pos, sill: nonNeg }, ['at', 'width', 'height']);
      if (errors.length > before || !size || size3(size)) return;
      const top = (h.sill ?? 0) + h.height;
      if (h.at + h.width > size[0] + 1e-6) at(p, `${what}: opening ${k + 1} ends at ${h.at + h.width} m, past the wall's ${size[0]} m`);
      if (top > size[1] + 1e-6) at(p, `${what}: opening ${k + 1} reaches ${top} m, above the wall's ${size[1]} m`);
      o.openings.slice(0, k).forEach((g, j) => {
        if (isObj(g) && h.at < g.at + g.width - 1e-6 && g.at < h.at + h.width - 1e-6
          && (h.sill ?? 0) < (g.sill ?? 0) + g.height - 1e-6 && (g.sill ?? 0) < top - 1e-6) {
          at(p, `${what}: openings ${j + 1} and ${k + 1} overlap`);
        }
      });
    });
  };
  list('objects', data.objects, 'objects', object());
  (Array.isArray(data.floors) ? data.floors : []).forEach((f, i) => { if (isObj(f)) list(`floors.${i}.objects`, f.objects, `floor ${i + 1}'s objects`, object(i)); });
  if (Array.isArray(data.floors)) list('roof', data.roof, 'roof', object(data.floors.length));
  errors.sort((a, b) => a.line - b.line);
  if (errors.length) return { level: null, errors };
  // With floors, what the page and the tools get is flat: every object in "objects" at its height in the level, and
  // "floor": the number of the floor it is listed in (one more than there are floors for what is on the roof).
  return { level: stack ? { ...data, floors: stack.slice(0, -1), objects: placed } : data, errors };
}
