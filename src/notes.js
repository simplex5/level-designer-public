// Notes on a level: reading and checking a notes file, changing it, and what a mark covers. No three.js and no files
// here: the page, the server, the command and the tests all use this. The format is described in levels/README.md.
import { parseWithLines, LevelError } from './level.js';

export const EMPTY = { next: 1, notes: [] };
export const KINDS = ['area', 'object', 'spot'];
export const LIMIT = { text: 4000, by: 40, points: 400 };

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const whole = (v) => (Number.isInteger(v) && v >= 1 ? null : 'must be a whole number, 1 or more');
const num = (v) => (isNum(v) ? null : 'must be a number');
const flag = (v) => (typeof v === 'boolean' ? null : 'must be true or false');
const list = (v) => (Array.isArray(v) ? null : 'must be a [ ] list');
const vec3 = (v) => (Array.isArray(v) && v.length === 3 && v.every(isNum) ? null : 'must be three numbers [x, y, z]');
const outline = (v) => (Array.isArray(v) && v.length >= 3 && v.length <= LIMIT.points
  && v.every((p) => Array.isArray(p) && p.length === 2 && p.every(isNum)) ? null : `must be 3 to ${LIMIT.points} points, each [x, z]`);
const text = (most) => (v) => (typeof v === 'string' && v.trim() && v.length <= most ? null : `must be text of at most ${most} characters`);
const kind = (v) => (KINDS.includes(v) ? null : `must be one of: ${KINDS.join(', ')}`);
const time = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? null : 'must be a time like "2030-01-31T12:00:00Z"');

// The floor it was made on, by id, and how high above its start: both hold when floors are moved, added or taken out.
const floor = (v) => (isObj(v) && !text(200)(v.id) && Object.keys(v).every((k) => k === 'id' || k === 'up') && (v.up === undefined || isNum(v.up))
  ? null : 'must be a { } block with the "id" of a floor and, if it has one, a number "up"');
const MARK = { area: { points: outline, y: num, floor }, object: { object: text(200), position: vec3, floor }, spot: { position: vec3, floor } };
const COMMENT = { by: text(LIMIT.by), at: time, text: text(LIMIT.text) };

/** Text of a notes file -> { notes, errors: [{line, message}] }. notes is null when there is any error. */
export function readNotes(source) {
  let parsed;
  try { parsed = parseWithLines(source); } catch (e) {
    if (e instanceof LevelError) return { notes: null, errors: [{ line: e.line, message: e.message }] };
    throw e;
  }
  const { data, lines } = parsed, errors = [];
  const at = (path, message) => errors.push({ line: lines.get(path) ?? 1, message });
  const fields = (obj, path, what, spec, optional = []) => {
    for (const key of Object.keys(spec)) if (!Object.hasOwn(obj, key) && !optional.includes(key)) at(path, `${what} needs "${key}"`);
    for (const [key, v] of Object.entries(obj)) {
      const p = path ? `${path}.${key}` : key;
      if (!Object.hasOwn(spec, key)) { at(p, `${what}: "${key}" is not a known field (known: ${Object.keys(spec).join(', ')})`); continue; }
      const wrong = spec[key](v);
      if (wrong) at(p, `${what}: "${key}" ${wrong}`);
    }
  };
  if (!isObj(data)) return { notes: null, errors: [{ line: 1, message: 'the notes must be a { } block' }] };
  fields(data, '', 'notes file', { next: whole, notes: list });
  const seen = new Set();
  (Array.isArray(data.notes) ? data.notes : []).forEach((n, i) => {
    const path = `notes.${i}`;
    if (!isObj(n)) { at(path, `note in place ${i + 1} must be a { } block`); return; }
    const what = Number.isInteger(n.number) ? `note ${n.number}` : `note in place ${i + 1}`;
    const mark = typeof n.kind === 'string' && Object.hasOwn(MARK, n.kind) ? MARK[n.kind] : {};
    fields(n, path, what, { number: whole, kind, ...mark, done: flag, comments: list }, ['done', 'floor']);
    if (seen.has(n.number)) at(`${path}.number`, `${what}: the number is already used`);
    seen.add(n.number);
    if (isNum(n.number) && isNum(data.next) && n.number >= data.next) at('next', `"next" must be above every note's number (${n.number})`);
    if (!Array.isArray(n.comments)) return;
    if (!n.comments.length) at(`${path}.comments`, `${what} needs at least one comment`);
    n.comments.forEach((c, k) => {
      if (isObj(c)) fields(c, `${path}.comments.${k}`, `${what}, comment ${k + 1}`, COMMENT);
      else at(`${path}.comments.${k}`, `${what}: comment ${k + 1} must be a { } block`);
    });
  });
  errors.sort((a, b) => a.line - b.line);
  return { notes: errors.length ? null : data, errors };
}

const round = (v) => {
  if (Array.isArray(v)) return v.map(round);
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)]));
  return isNum(v) ? Math.round(v * 100) / 100 + 0 : v;
};

/**
 * One change to the notes -> { notes, number }; the notes given are left alone. Throws an Error that says what is wrong.
 * change: { do: "add", mark: { kind, ... }, text } | { do: "comment", number, text } | { do: "done"|"reopen"|"delete", number }
 */
export function applyChange(notes, change, { by, at }) {
  if (!isObj(change)) throw new Error('the change must be a { } block');
  const out = structuredClone(notes);
  const comment = () => {
    const said = { by, at, text: typeof change.text === 'string' ? change.text.trim() : change.text };
    for (const key of ['by', 'text']) {
      const wrong = COMMENT[key](said[key]);
      if (wrong) throw new Error(`"${key}" ${wrong}`);
    }
    return said;
  };
  let { number } = change;
  if (change.do === 'add') {
    if (!isObj(change.mark)) throw new Error('a new note needs a "mark"');
    const spec = typeof change.mark.kind === 'string' && Object.hasOwn(MARK, change.mark.kind) ? MARK[change.mark.kind] : null;
    if (!spec) throw new Error(`"kind" ${kind(change.mark.kind)}`);
    const mark = { kind: change.mark.kind };
    for (const key of Object.keys(spec)) if (change.mark[key] !== undefined) mark[key] = round(change.mark[key]);
    number = out.next++;
    out.notes.push({ number, ...mark, comments: [comment()] });
  } else {
    const i = out.notes.findIndex((n) => n.number === number);
    if (i < 0) throw new Error(`there is no note ${number}`);
    if (change.do === 'comment') out.notes[i].comments.push(comment());
    else if (change.do === 'done') out.notes[i].done = true;
    else if (change.do === 'reopen') delete out.notes[i].done;
    else if (change.do === 'delete') out.notes.splice(i, 1);
    else throw new Error('"do" must be one of: add, comment, done, reopen, delete');
  }
  const { errors } = readNotes(format(out));
  if (errors.length) throw new Error(errors[0].message);
  return { notes: out, number };
}

/** The notes as file text: one line per mark and per comment, so that a person or an agent can read and edit it. */
export function format({ next, notes }) {
  const one = ({ comments, ...mark }) => [
    `    ${JSON.stringify(mark).slice(0, -1)},"comments":[`,
    comments.map((c) => `      ${JSON.stringify(c)}`).join(',\n'),
    '    ]}',
  ].join('\n');
  const body = notes.length ? `\n${notes.map(one).join(',\n')}\n  ` : '';
  return `{\n  "next": ${next},\n  "notes": [${body}]\n}\n`;
}

/** Size, square metres and middle of an outline. */
export function areaFacts(points) {
  const xs = points.map((p) => p[0]), zs = points.map((p) => p[1]);
  const min = [Math.min(...xs), Math.min(...zs)], max = [Math.max(...xs), Math.max(...zs)];
  let twice = 0, cx = 0, cz = 0;
  points.forEach(([x, z], i) => {
    const [a, b] = points[(i + 1) % points.length];
    const k = (x - min[0]) * (b - min[1]) - (a - min[0]) * (z - min[1]);
    twice += k;
    cx += (x + a - 2 * min[0]) * k;
    cz += (z + b - 2 * min[1]) * k;
  });
  let middle = Math.abs(twice) > 1e-9 ? [min[0] + cx / (3 * twice), min[1] + cz / (3 * twice)] : null;
  // A loop that crosses itself can put that far away.
  if (!middle || middle.some((v, i) => v < min[i] || v > max[i])) middle = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];
  return { width: max[0] - min[0], depth: max[1] - min[1], square: Math.abs(twice) / 2, middle, min, max };
}

export function inArea(points, x, z) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, az] = points[i], [bx, bz] = points[j];
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

/** Fewer points for the same line: none of those left out is further than `most` from it. Ends are kept. */
export function thin(points, most) {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length), work = [[0, points.length - 1]];
  keep[0] = 1;
  keep[points.length - 1] = 1;
  while (work.length) {
    const [a, b] = work.pop(), [ax, az] = points[a];
    const dx = points[b][0] - ax, dz = points[b][1] - az, ll = dx * dx + dz * dz;
    let far = most, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = points[i][0] - ax, pz = points[i][1] - az;
      const t = ll ? Math.min(1, Math.max(0, (px * dx + pz * dz) / ll)) : 0;
      const d = Math.hypot(px - t * dx, pz - t * dz);
      if (d > far) { far = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; work.push([a, at], [at, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

/** Does any part of the object, seen from above, lie in the area? Sampled, so a sliver can be missed. */
export function touches(points, o, catalogue = {}) {
  const turn = ((Array.isArray(o.rotation) ? o.rotation[1] : o.rotation ?? 0) * Math.PI) / 180;
  const cos = Math.cos(turn), sin = Math.sin(turn), [px, , pz] = o.position;
  const inside = (x, z) => inArea(points, px + x * cos + z * sin, pz - x * sin + z * cos);
  if (o.shape === 'strip') {
    const { width, depth } = areaFacts(points), step = Math.max(0.1, Math.min(width, depth) / 8);
    const line = o.points.map((p) => [p[0], p.at(-1)]);
    if (o.closed) line.push(line[0]);
    return line.some(([x, z], i) => {
      if (!i) return inside(x, z);
      const [ax, az] = line[i - 1], n = Math.max(1, Math.min(5000, Math.ceil(Math.hypot(x - ax, z - az) / step)));
      for (let k = 1; k <= n; k++) if (inside(ax + ((x - ax) * k) / n, az + ((z - az) * k) / n)) return true;
      return false;
    });
  }
  const size = o.size ?? (Object.hasOwn(catalogue, o.asset ?? '') ? catalogue[o.asset].size : null) ?? [0, 0, 0];
  const w = size[0] / 2, d = size[2] / 2;
  for (let i = -4; i <= 4; i++) for (let k = -4; k <= 4; k++) if (inside((w * i) / 4, (d * k) / 4)) return true;
  // A floor far larger than the area has none of those points in it, but it has the area's.
  return points.some(([x, z]) => {
    const dx = x - px, dz = z - pz;
    return Math.abs(dx * cos - dz * sin) <= w && Math.abs(dx * sin + dz * cos) <= d;
  });
}
