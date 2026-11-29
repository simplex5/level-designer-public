// Changing the floors of a level file, as the page asks for it: only what has to change in the text is changed, so that a
// file written by hand or by an agent keeps its look. No three.js and no files here: the server and the tests use this.
import { parseWithLines, readLevel, topOf } from './level.js';

const round = (v) => Math.round(v * 1e6) / 1e6;
export const LIMIT = { floors: 64 };
/** How high a floor is until something is put on it. */
export const NEW = 3;

/** A short mark of a text: another text has another one. Says whether a file is still the one that is on the page. */
export function mark(text) { // cyrb53
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** text with [start, end, instead] done to it. */
const edit = (text, edits) => [...edits].sort((a, b) => b[0] - a[0]).reduce((t, [s, e, x]) => t.slice(0, s) + x + t.slice(e), text);
const open = (text) => {
  const { data, spans, keys } = parseWithLines(text);
  return { data, spans, keys, raw: (path) => text.slice(...spans.get(path)) };
};
const array = (items, pad) => (items.length ? `[\n${items.map((t) => pad + t).join(',\n')}\n${pad.slice(2)}]` : '[]');
/** The text of the object at a path, with some of its values replaced: { "position.1": 3 }. */
function with_({ spans, raw }, path, values) {
  const from = spans.get(path)[0];
  return edit(raw(path), Object.entries(values).map(([k, v]) => { const [s, e] = spans.get(`${path}.${k}`); return [s - from, e - from, JSON.stringify(v)]; }));
}
/** What to cut so that a field of the level is gone, with its comma. */
function cutField(text, { spans, keys }, name) {
  let start = keys.get(name), end = spans.get(name)[1];
  const after = /^\s*,\s*/.exec(text.slice(end));
  if (after) end += after[0].length;
  else start -= /,?\s*$/.exec(text.slice(0, start))[0].length;
  return [start, end, ''];
}
const fmt = (n) => String(Math.round(n * 100) / 100);
/**
 * The highest point of a level that was read: { y, name }, of an object or of the ground; { y: 0, name: null } when there
 * is nothing above 0. sizeOf(object): the size of its asset when it gives none itself.
 */
export function highest(level, sizeOf = () => undefined) {
  let y = 0, name = null;
  for (const o of level.objects ?? []) {
    const top = round(topOf(o, sizeOf(o)));
    if (top > y) { y = top; name = o.label ?? o.id; }
  }
  for (const row of level.ground?.heights ?? []) for (const h of row) if (h > y) { y = h; name = 'the ground'; }
  return { y, name };
}
/**
 * Where one more floor goes: on top of the highest thing in the level, so that it is never inside what is there.
 * { y, name: what it stands on, top: the highest thing as highest() gives it, end: where the top floor ends now (none: no floors) }
 */
export function next(level, sizeOf) {
  const top = highest(level, sizeOf), n = level.floors?.length ?? 0, end = n ? level.floors[n - 1].end : undefined;
  if (n) return top.y > end + 1e-6 ? { y: top.y, name: top.name ?? 'the ground', top, end } : { y: end, name: `Floor ${n}`, top, end };
  return top.name ? { y: top.y, name: top.name, top, end } : { y: NEW, name: null, top, end };
}

const DO = {
  /**
   * One more floor, on top of the highest thing in the level. Nothing is asked and nothing is moved: every object stays
   * where it is and as high as it is.
   * A level without floors gets two: all there is becomes floor 1 (its objects stay in the level's own list), the new one stands on it.
   * With floors, and something higher than the top one's ceiling: that floor is made to reach it when this changes nothing
   * else; when something stands on its ceiling ("roof") or ends at it, what is above becomes a floor of its own instead.
   */
  add(text, _, newId, sizeOf) {
    const f = open(text), { data, spans } = f, level = readLevel(text).level, at = next(level, sizeOf), n = level.floors?.length ?? 0;
    const block = (id, height, more = '', objects = '[]') => `{"id": "${id}",${more} "height": ${height}, "objects": ${objects}}`;
    const where = `starts at ${fmt(at.y)} m${at.name ? `, on top of ${at.name}` : ''}`;
    if (!n) {
      const ids = [newId(), newId()], end = spans.get('bounds')[1];
      return {
        text: edit(text, [[end, end, `,\n  "floors": ${array([block(ids[0], at.y, ' "start": 0,'), block(ids[1], NEW)], '    ')}`]]),
        said: `Floor 2 ${where}. ${at.name ? 'Everything that was there is Floor 1' : 'Nothing is in this level yet'}; nothing was moved.`,
      };
    }
    if (n >= LIMIT.floors) throw new Error(`A level can have at most ${LIMIT.floors} floors.`);
    const last = data.floors[n - 1], [, e] = spans.get(`floors.${n - 1}`), made = newId(), edits = [];
    let said = `Floor ${n + 1} ${where}.`, blocks = [block(made, NEW)];
    if (at.y > at.end + 1e-6) {
      const lists = [data.objects, data.roof, ...data.floors.map((x) => x.objects)];
      const ends = lists.some((list) => (list ?? []).some((o) => Array.isArray(o.size?.[1]) && o.size[1][0] === last.id));
      if (!data.roof?.length && !ends) {
        edits.push([...spans.get(`floors.${n - 1}.height`), String(round(last.height + at.y - at.end))]);
        said = `Floor ${n + 1} ${where}: Floor ${n} now reaches up to there.`;
      } else {
        if (n + 1 >= LIMIT.floors) throw new Error(`A level can have at most ${LIMIT.floors} floors.`);
        blocks = [block(newId(), round(at.y - at.end), '', array((data.roof ?? []).map((_o, i) => f.raw(`roof.${i}`)), '      ')), blocks[0]];
        if (Object.hasOwn(data, 'roof')) edits.push(cutField(text, f, 'roof'));
        said = `Floor ${n + 2} ${where}. What is above Floor ${n} is Floor ${n + 1} now; nothing was moved.`;
      }
    }
    edits.push([e, e, blocks.map((b) => `,\n    ${b}`).join('')]);
    return { text: edit(text, edits), said };
  },
  /** Takes the top floor out, with all that is on it: the others stay where they are. */
  remove(text) {
    const { data, spans } = open(text), all = data.floors ?? [], n = all.length, i = n - 1, id = all[i]?.id;
    if (!n) throw new Error('This level has no floors.');
    if (n === 1) throw new Error('This is the only floor: use "No floors".');
    const edits = [[spans.get(`floors.${i - 1}`)[1], spans.get(`floors.${i}`)[1], '']];
    if (Object.hasOwn(all[i], 'start')) { // it said where they all are: the one under it says so now, and stays where it is
      const at = spans.get(`floors.${i - 1}`)[0] + 1;
      edits.push([at, at, `"start": ${round(all[i].start - all[i - 1].height)}, `]);
    }
    // What ended at its ceiling ends at that of the floor under it.
    const lists = [['objects', data.objects], ['roof', data.roof], ...all.slice(0, i).map((f, k) => [`floors.${k}.objects`, f.objects])];
    for (const [path, list] of lists) (list ?? []).forEach((o, k) => {
      if (Array.isArray(o.size?.[1]) && o.size[1][0] === id) edits.push([...spans.get(`${path}.${k}.size.1.0`), JSON.stringify(all[i - 1].id)]);
    });
    return { text: edit(text, edits) };
  },
  /** No floors any more: everything stays where it is. */
  clear(text) {
    const f = open(text), { data, spans } = f;
    if (!data.floors) throw new Error('This level has no floors.');
    const now = new Map(readLevel(text).level.objects.map((o) => [o.id, o])), out = [];
    const lists = [['objects', data.objects], ...data.floors.map((x, k) => [`floors.${k}.objects`, x.objects]), ['roof', data.roof]];
    for (const [path, list] of lists) (list ?? []).forEach((o, k) => {
      const at = `${path}.${k}`, { position, size } = now.get(o.id), values = {};
      if (position[1] !== o.position[1]) values['position.1'] = position[1];
      if (Array.isArray(o.size?.[1])) values['size.1'] = size[1];
      out.push(with_(f, at, values));
    });
    const edits = [cutField(text, f, 'floors')];
    if (data.objects) edits.push([...spans.get('objects'), array(out, '    ')]);
    let t = edit(text, edits);
    if (data.roof) t = edit(t, [cutField(t, open(t), 'roof')]);
    if (!data.objects) { const at = open(t).spans.get('bounds')[1]; t = edit(t, [[at, at, `,\n  "objects": ${array(out, '    ')}`]]); }
    return { text: t };
  },
};
/** The level is made high enough for its floors. */
function fit(text) {
  const { data, spans } = open(text), all = data.floors;
  if (!all) return text;
  const i = all.findIndex((f) => Object.hasOwn(f, 'start')), top = round(all.slice(i).reduce((y, f) => y + f.height, all[i].start));
  return top > data.bounds.height ? edit(text, [[...spans.get('bounds.height'), String(top)]]) : text;
}

/**
 * One change -> { text, said: what was done, in words for the page, if anything is to be said }. The view on the page stays as it is.
 * Throws an Error that says what is wrong.
 * change: { do: "add" } (one more, on top of the highest thing) | { do: "remove" } (the top one) | { do: "clear" };
 * newId(): an id never used before; sizeOf(object): the size of its asset
 */
export function changeFloors(text, change, newId, sizeOf) {
  const before = readLevel(text);
  if (!before.level) throw new Error(`The level file has a problem, line ${before.errors[0].line}: ${before.errors[0].message}`);
  if (!change || typeof change.do !== 'string' || !Object.hasOwn(DO, change.do)) throw new Error(`"do" must be one of: ${Object.keys(DO).join(', ')}`);
  const out = DO[change.do](text, change, newId, sizeOf), fitted = fit(out.text), { errors } = readLevel(fitted);
  if (errors.length) throw new Error(`That does not fit: ${errors.slice(0, 3).map((e) => e.message).join('; ')}${errors.length > 3 ? `; and ${errors.length - 3} more` : ''}`);
  return { ...out, text: fitted };
}
