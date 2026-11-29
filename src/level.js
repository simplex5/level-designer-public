// The level file: reading it with line numbers, and checking it. No three.js here: the page, the
// command-line check and the tests all use this file. The format is described in levels/README.md.

export class LevelError extends Error {
  constructor(message, line) { super(message); this.line = line; }
}

/** JSON.parse that also remembers the line of every value, keyed by path ("objects.3.size"). */
export function parseWithLines(text) {
  let i = 0, line = 1;
  const lines = new Map();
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
    const c = text[i];
    if (c === '{') {
      const out = {};
      i++; ws();
      if (text[i] === '}') { i++; return out; }
      for (;;) {
        ws();
        if (text[i] !== '"') fail(`expected a "name" in quotes, found ${show()}`);
        const keyLine = line, key = string();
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
  return { data, lines };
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
const size3 = (v) => (Array.isArray(v) && v.length === 3 && v.every((n) => isNum(n) && n > 0)
  ? null : 'must be three numbers above 0: [width, height, depth]');
const rotation = (v) => (isNum(v) || !vec3(v) ? null : 'must be degrees (one number) or [x, y, z] degrees');
const steps = (v) => (Number.isInteger(v) && v >= 1 && v <= 500 ? null : 'must be a whole number from 1 to 500');
const flag = (v) => (typeof v === 'boolean' ? null : 'must be true or false');
const colors = (v) => (Array.isArray(v) && v.length > 1 && v.every((c) => !color(c)) ? null : 'must be a list of two or more colors');
const points = (v) => (Array.isArray(v) && v.length > 1 && v.every((p) => Array.isArray(p) && (p.length === 2 || p.length === 3) && p.every(isNum))
  ? null : 'must be a list of two or more points, each [x, z] or [x, y, z]');
const oneOf = (list) => (v) => (list.includes(v) ? null : `must be one of: ${list.join(', ')}`);

const TOP = { name: text, light: oneOf(['day', 'night']), bounds: block, ground: block, sky: block, viewpoints: array, objects: array };
const OBJECT = { id: text, label: text, position: vec3, rotation, size: size3, color, asset: text, shape: oneOf(SHAPES), glow: nonNeg };
const STRIP = { points, width: pos, height: pos, closed: flag, colors, dash: pos };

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
  if (isObj(data.ground)) fields(data.ground, 'ground', 'ground', { color });
  if (isObj(data.sky)) fields(data.sky, 'sky', 'sky', { color });

  const ids = new Map();
  const list = (key, each) => {
    if (!Array.isArray(data[key])) return;
    data[key].forEach((o, n) => {
      const path = `${key}.${n}`;
      if (!isObj(o)) { at(path, `${key} number ${n + 1} must be a { } block`); return; }
      const what = typeof o.id === 'string' ? `"${o.id}"` : `${key} number ${n + 1}`;
      each(o, path, what);
      if (typeof o.id !== 'string') return;
      if (ids.has(o.id)) at(`${path}.id`, `id "${o.id}" is already used on line ${ids.get(o.id)}`);
      else ids.set(o.id, lines.get(`${path}.id`));
    });
  };
  list('viewpoints', (o, path, what) =>
    fields(o, path, what, { id: text, label: text, position: vec3, target: vec3 }, ['id', 'position', 'target']));
  list('objects', (o, path, what) => {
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
    if (o.shape !== 'wall' || !Array.isArray(o.openings)) return;
    o.openings.forEach((h, k) => {
      const p = `${path}.openings.${k}`;
      if (!isObj(h)) { at(p, `${what}: opening ${k + 1} must be a { } block`); return; }
      const before = errors.length;
      fields(h, p, `${what} opening ${k + 1}`, { at: nonNeg, width: pos, height: pos, sill: nonNeg }, ['at', 'width', 'height']);
      if (errors.length > before || size3(o.size)) return;
      const top = (h.sill ?? 0) + h.height;
      if (h.at + h.width > o.size[0] + 1e-6) at(p, `${what}: opening ${k + 1} ends at ${h.at + h.width} m, past the wall's ${o.size[0]} m`);
      if (top > o.size[1] + 1e-6) at(p, `${what}: opening ${k + 1} reaches ${top} m, above the wall's ${o.size[1]} m`);
      o.openings.slice(0, k).forEach((g, j) => {
        if (isObj(g) && h.at < g.at + g.width - 1e-6 && g.at < h.at + h.width - 1e-6
          && (h.sill ?? 0) < (g.sill ?? 0) + g.height - 1e-6 && (g.sill ?? 0) < top - 1e-6) {
          at(p, `${what}: openings ${j + 1} and ${k + 1} overlap`);
        }
      });
    });
  });
  errors.sort((a, b) => a.line - b.line);
  return { level: errors.length ? null : data, errors };
}
