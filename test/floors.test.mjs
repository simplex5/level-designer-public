import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readLevel, parseWithLines, floorHeights, topOf } from '../src/level.js';
import { changeFloors, highest, mark, next } from '../src/floors.js';
import { Changed, changeLevel, undoLeft } from '../tools/level-file.mjs';

const LEVELS = readdirSync('levels').filter((f) => f.endsWith('.json')).map((f) => readFileSync(`levels/${f}`, 'utf8'));
const ids = () => { let n = 0; return () => `n${n++}`; };
const of = (text) => { const { level, errors } = readLevel(text); assert.deepEqual(errors, []); return level; };
/** Every object where it is in the level, whatever list it is in. */
const where = (text) => of(text).objects.map(({ floor, ...o }) => o).sort((a, b) => (a.id < b.id ? -1 : 1));
const HOUSE = `{
  "bounds": {"width": 10, "depth": 8, "height": 7},
  "objects": [
    {"id": "tree", "shape": "box", "position": [4, -0.5, 0], "size": [1, 4, 1]},
    {"id": "slab", "shape": "floor", "position": [0, 0, 0], "size": [8, 0.2, 6]},
    {"id": "wall",   "shape": "wall", "position": [0, 0.2, 0], "size": [8, 2.8, 0.2]},
    {"id": "upper", "shape": "floor", "position": [0, 3, 0], "size": [8, 0.2, 6]},
    {"id": "roof", "shape": "roof", "position": [0, 6, 0], "size": [8, 1, 6]}
  ]
}
`;
const TOWER = `{
  "bounds": {"width": 14, "depth": 10, "height": 12},
  "floors": [
    {"id": "a", "start": 0, "height": 3, "objects": [
      {"id": "wall-1", "shape": "wall", "position": [0, 0.2, -4], "size": [12, ["a", 0], 0.2]},
      {"id": "stairs-1", "shape": "stairs", "position": [-5, 0.2, 0], "size": [1.4, ["a", 0.2], 4]},
      {"id": "column-1", "shape": "column", "position": [1, 0.2, 0], "size": [0.6, ["c", 0], 0.6]}
    ]},
    {"id": "b", "height": 3, "objects": [{"id": "slab-2", "shape": "floor", "position": [0, 0, 0], "size": [12, 0.2, 8]}]},
    {"id": "c", "height": 3, "objects": [{"id": "wall-3", "shape": "wall", "position": [0, 0.2, 4], "size": [12, ["c", 0], 0.2]}]}
  ],
  "roof": [
    {"id":"hut", "label": "Hut",  "shape": "box", "position": [-3, 0.2, -2], "size": [2.6, 1.8, 2.4]}
  ]
}
`;
test('values and names are found in the text', () => {
  const text = '{"a": [1, {"b" : "x\\"y"}],\r\n "c": -2.5 }', { spans, keys, data } = parseWithLines(text);
  for (const [p, v] of [['', data], ['a', data.a], ['a.0', 1], ['a.1', data.a[1]], ['a.1.b', 'x"y'], ['c', -2.5]]) assert.deepEqual(JSON.parse(text.slice(...spans.get(p))), v);
  assert.ok(text.slice(keys.get('c')).startsWith('"c"'));
});


const CATALOGUE = JSON.parse(readFileSync('assets/catalogue.json', 'utf8'));
const sizeOf = (o) => (Object.hasOwn(CATALOGUE, o.asset ?? '') ? CATALOGUE[o.asset].size : undefined);
let made = 0;
const fresh = () => `f${made++}`; // never the same id twice, whatever level it goes into
const add = (text, newId = fresh) => changeFloors(text, { do: 'add' }, newId, sizeOf);
/** One more floor: nothing that was there has moved or changed size, and none of it reaches into the new floor. */
function untouched(before, after) {
  assert.deepEqual(where(after), where(before));
  const level = of(after), start = level.floors.at(-1).start;
  for (const o of of(before).objects) assert.ok(topOf(o, sizeOf(o)) <= start + 1e-6, `${o.id} reaches into the new floor`);
  for (const row of level.ground?.heights ?? []) assert.ok(Math.max(...row) <= start + 1e-6, 'the ground reaches into the new floor');
  assert.ok(level.bounds.height >= level.floors.at(-1).end, 'the level is made high enough');
}

test('a level without floors: all there is becomes floor 1, the new one stands on the highest thing', () => {
  const { text, focus, said } = add(HOUSE, ids()), level = of(text);
  assert.deepEqual(highest(of(HOUSE)), { y: 7, name: 'roof' });
  assert.deepEqual(floorHeights(level), [0, 7, 10]);
  assert.equal(focus, undefined, 'the view stays as it is: no floor is named to look at');
  assert.equal(said, 'Floor 2 starts at 7 m, on top of roof. Everything that was there is Floor 1; nothing was moved.');
  assert.ok(level.objects.every((o) => !o.floor), 'no object is put on a floor');
  assert.equal(level.bounds.height, 10);
  assert.ok(text.includes('{"id": "wall",   "shape": "wall", "position": [0, 0.2, 0]'), 'what did not change keeps its look');
  untouched(HOUSE, text);
  const empty = add('{"bounds": {"width": 1, "depth": 1, "height": 1}}');
  assert.deepEqual([floorHeights(of(empty.text)), of(empty.text).objects], [[0, 3, 6], []]);
  assert.match(empty.said, /^Floor 2 starts at 3 m\. Nothing is in this level yet/);
});

test('a template level, and a building with a roof: where the floor goes, worked out by hand', () => {
  const room = readFileSync('levels/room-10x10.json', 'utf8'), street = add(room);
  assert.deepEqual([floorHeights(of(street.text)), of(street.text).bounds.height], [[0, 3.5, 6.5], 6.5]);
  assert.ok(street.said.startsWith('Floor 2 starts at 3.5 m, on top of Street light.'), street.said);
  untouched(room, street.text);
  // What stands on the roof becomes a floor, written as it was, and the new one is on top of it.
  const { text, said } = add(TOWER), after = of(text);
  assert.deepEqual(floorHeights(after), [0, 3, 6, 9, 11, 14]);
  assert.equal(said, 'Floor 5 starts at 11 m, on top of Hut. What is above Floor 3 is Floor 4 now; nothing was moved.');
  assert.deepEqual([after.roof, after.objects.find((o) => o.id === 'hut').floor, after.bounds.height], [undefined, 4, 14]);
  assert.ok(text.includes('{"id":"hut", "label": "Hut",  "shape": "box"'), 'as it was written');
  untouched(TOWER, text);
});

test('a level with floors: on the top floor, or on what is higher', () => {
  const house = add(HOUSE, ids()).text, put = (text, at, what) => { assert.ok(text.includes(at), at); return text.replace(at, () => what); };
  // Nothing on the new floor yet: the next one stands on it.
  const two = add(house);
  assert.deepEqual([floorHeights(of(two.text)), two.said], [[0, 7, 10, 13], 'Floor 3 starts at 10 m, on top of Floor 2.']);
  assert.deepEqual(next(of(house)), { y: 10, name: 'Floor 2', top: { y: 7, name: 'roof' }, end: 10 });
  untouched(house, two.text);
  // Something on the top floor that is higher than it: that floor is made to reach it.
  const rack = put(house, '"n1", "height": 3, "objects": []', '"n1", "height": 3, "objects": [{"id": "rack", "shape": "box", "position": [0, 0, 0], "size": [1, 4.5, 1]}]');
  const grown = add(rack);
  assert.deepEqual([floorHeights(of(grown.text)), grown.said], [[0, 7, 11.5, 14.5], 'Floor 3 starts at 11.5 m, on top of rack: Floor 2 now reaches up to there.']);
  untouched(rack, grown.text);
  // A tall thing outside, in no floor.
  const mast = put(house, '{"id": "tree"', '{"id": "mast", "label": "Radio mast", "shape": "column", "position": [4, 0, 3], "size": [0.3, 20, 0.3]},\n    {"id": "tree"');
  assert.deepEqual(floorHeights(of(add(mast).text)), [0, 7, 20, 23]);
  untouched(mast, add(mast).text);
  // Something ends at the top floor's ceiling: that ceiling stays, and what is above is a floor of its own.
  const ends = put(mast, '"size": [8, 2.8, 0.2]', '"size": [8, ["n1", 0], 0.2]');
  const own = add(ends);
  assert.deepEqual(floorHeights(of(own.text)), [0, 7, 10, 20, 23]);
  assert.equal(own.said, 'Floor 4 starts at 20 m, on top of Radio mast. What is above Floor 2 is Floor 3 now; nothing was moved.');
  untouched(ends, own.text);
  // Things on the roof, the highest of them the top: they are the floor between, measured as they were.
  const roofed = put(house, '\n  "objects": [', '\n  "roof": [\n    {"id": "tank", "shape": "column", "position": [1, 0.5, 1], "size": [1, 2, 1]}\n  ],\n  "objects": [');
  const over = add(roofed), tank = of(over.text).objects.find((o) => o.id === 'tank');
  assert.deepEqual([floorHeights(of(over.text)), tank.floor, tank.position[1], of(over.text).roof], [[0, 7, 10, 12.5, 15.5], 3, 10.5, undefined]);
  untouched(roofed, over.text);
  // An empty roof list is no reason for a floor between.
  const bare = put(mast, '\n  "objects": [', '\n  "roof": [],\n  "objects": [');
  assert.deepEqual(floorHeights(of(add(bare).text)), [0, 7, 20, 23]);
  // Hills: the land itself is the highest thing.
  const hills = '{"bounds": {"width": 40, "depth": 40, "height": 16}, "ground": {"heights": [[0, 2, 9], [0, 2, 4]]},\n  "objects": [{"id": "hut", "shape": "box", "position": [0, 2, 0], "size": [3, 3, 3]}]}';
  assert.deepEqual([floorHeights(of(add(hills).text)), add(hills).said.slice(0, 48)], [[0, 9, 12], 'Floor 2 starts at 9 m, on top of the ground. Eve']);
  untouched(hills, add(hills).text);
  // Floors that are all under the ground, and nothing on it: the ground is the highest thing, and the next floor stands on it.
  const cellar = '{"bounds": {"width": 4, "depth": 4, "height": 2}, "floors": [{"id": "a", "start": -6, "height": 3, "objects": []}]}';
  assert.deepEqual([floorHeights(of(add(cellar).text)), add(cellar).said], [[-6, 0, 3], 'Floor 2 starts at 0 m, on top of the ground: Floor 1 now reaches up to there.']);
});

test('taking the top floor out, and all floors', () => {
  const house = add(HOUSE, ids()).text, go = (change, from = house) => changeFloors(from, change, fresh, sizeOf);
  assert.deepEqual(floorHeights(of(go({ do: 'remove' }, add(house).text).text)), [0, 7, 10]);
  const one = go({ do: 'remove' }).text;
  assert.deepEqual(floorHeights(of(one)), [0, 7]);
  assert.deepEqual(where(one), where(HOUSE));
  // What is listed on the top floor goes with it; what ended at its ceiling ends at that of the floor under it.
  const full = house.replace('"n1", "height": 3, "objects": []', '"n1", "height": 3, "objects": [{"id": "desk", "shape": "box", "position": [0, 0, 0], "size": [1, 1, 1]}]')
    .replace('"size": [8, 2.8, 0.2]', '"size": [8, ["n1", -1], 0.2]');
  const less = of(go({ do: 'remove' }, full).text), wall = less.objects.find((o) => o.id === 'wall');
  assert.deepEqual([less.objects.some((o) => o.id === 'desk'), wall.position[1] + wall.size[1]], [false, 6]);
  // The top floor is the one with the start: the one under it stays where it is.
  const cellar = '{"bounds": {"width": 4, "depth": 4, "height": 4}, "floors": [{"id": "a", "height": 3, "objects": []}, {"id": "b", "start": 0, "height": 3, "objects": []}]}';
  assert.deepEqual(floorHeights(of(go({ do: 'remove' }, cellar).text)), [-3, 0]);
  // No floors any more: all where it was, heights as numbers.
  for (const text of [house, full, add(house).text, TOWER, add(TOWER).text]) {
    const none = go({ do: 'clear' }, text).text;
    assert.deepEqual([of(none).floors, of(none).roof], [undefined, undefined]);
    assert.deepEqual(where(none), where(text));
  }
});

test('what cannot be done is refused with the reason', () => {
  const house = add(HOUSE).text, no = (change, why, from = house) => assert.throws(() => changeFloors(from, change, ids(), sizeOf), why);
  no({ do: 'clear' }, /has no floors/, HOUSE);
  no({ do: 'remove' }, /has no floors/, HOUSE);
  no({ do: 'remove' }, /only floor/, changeFloors(house, { do: 'remove' }, fresh).text);
  // The form is gone: no floor is put where a number says.
  for (const d of ['create', 'height', 'toString']) no({ do: d, id: 'n0', count: 2, height: 3, start: 0, keep: true }, /must be one of: add, remove, clear/);
  no(null, /must be one of/);
  no({ do: 'add' }, /has a problem, line 1/, '{');
  let many = house;
  for (let k = 2; k < 64; k++) many = add(many).text;
  assert.equal(of(many).floors.length, 64);
  no({ do: 'add' }, /at most 64 floors/, many);
});

test('every level: a floor added moves nothing, and taken away again leaves it as it was', () => {
  for (const text of LEVELS) {
    const newId = ids(), one = changeFloors(text, { do: 'add' }, newId, sizeOf).text, two = changeFloors(one, { do: 'add' }, newId, sizeOf).text;
    untouched(text, one);
    untouched(one, two);
    assert.deepEqual(where(changeFloors(two, { do: 'clear' }, newId).text), where(text));
    if (!of(text).floors) assert.deepEqual(where(changeFloors(two, { do: 'remove' }, newId).text), where(text));
  }
});

test('many changes one after another: nothing moves but what is taken out', () => {
  let seed = 5;
  const rnd = (n) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
  for (let t = 0; t < 40; t++) {
    const newId = ids();
    let text = t % 2 ? TOWER : HOUSE;
    for (let k = 0; k < 12; k++) {
      const act = ['add', 'add', 'remove', 'clear'][rnd(4)], was = of(text);
      let next_;
      try { next_ = changeFloors(text, { do: act }, newId, sizeOf).text; } catch (e) { assert.match(e.message, /only floor|has no floors/); continue; }
      if (act === 'add') untouched(text, next_);
      else if (act === 'clear') assert.deepEqual(where(next_), where(text));
      else { // the top floor went with what is listed on it; what stood on its ceiling came down with it; the rest is where it was
        const n = was.floors.length, now = new Map(of(next_).objects.map((o) => [o.id, o]));
        for (const o of was.objects) {
          if (o.floor === n) assert.ok(!now.has(o.id), o.id);
          else if (o.floor !== n + 1 && !Array.isArray(JSON.stringify(o).match(/"size":\[[^\]]*\[/))) assert.deepEqual(now.get(o.id).position, o.position, `${act}: ${o.id}`);
        }
      }
      text = next_;
    }
  }
});

test('on disk: an older version is refused, changes are undone, and an asset is as high as the catalogue says', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'floors-')), file = path.join(root, 'levels', 'h.json'), text = () => readFileSync(file, 'utf8');
  mkdirSync(path.join(root, 'levels'));
  writeFileSync(file, HOUSE);
  const go = (change, was = mark(text())) => changeLevel(root, 'h', { ...change, was });
  const { undo, said } = await go({ do: 'add' });
  assert.equal(undo, 1);
  assert.match(said, /^Floor 2 starts at 7 m, on top of roof\./);
  assert.deepEqual([undoLeft('h', text()), undoLeft('h', HOUSE), undoLeft('other', text())], [1, 0, 0], 'a page that reads the level is told what it can undo');
  assert.deepEqual(JSON.parse(text()).floors.map((f) => [/^[a-z]{4}$/.test(f.id), f.start, f.height, f.objects]), [[true, 0, 7, []], [true, undefined, 3, []]]);
  const first = text();
  await assert.rejects(go({ do: 'clear' }, mark(HOUSE)), Changed);
  assert.equal(text(), first, 'nothing is written');
  // Two at once, both on the same version: one of them is refused.
  const both = await Promise.allSettled([1, 2].map(() => go({ do: 'add' }, mark(first))));
  assert.deepEqual(both.map((r) => r.status), ['fulfilled', 'rejected']);
  assert.equal((await go({ do: 'undo' })).undo, 1);
  assert.equal(text(), first);
  assert.equal((await go({ do: 'undo' })).undo, 0);
  assert.equal(text(), HOUSE);
  await assert.rejects(go({ do: 'undo' }), /nothing to undo/);
  // Edited by someone else since: not undone over it.
  await go({ do: 'add' });
  const theirs = text().replace('"tree"', '"oak"');
  writeFileSync(file, theirs);
  assert.equal(undoLeft('h', theirs), 0, 'and the page does not offer it');
  await assert.rejects(go({ do: 'undo' }), /changed since/);
  assert.equal(text(), theirs);
  // What was made before their edit is not offered after a later change either: one undo, then none.
  assert.equal((await go({ do: 'clear' })).undo, 1);
  assert.equal((await go({ do: 'undo' })).undo, 0);
  assert.equal(text(), theirs);
  await assert.rejects(go({ do: 'create', count: 2, height: 3, start: 0, keep: true }), /must be one of/);
  assert.deepEqual(readdirSync(path.join(root, 'levels')), ['h.json'], 'no temporary file is left');
  // An asset that gives no size is as high as the catalogue says it is.
  mkdirSync(path.join(root, 'assets'));
  writeFileSync(path.join(root, 'assets', 'catalogue.json'), '{"tower": {"size": [2, 9.5, 2]}}');
  writeFileSync(path.join(root, 'levels', 't.json'), '{"bounds": {"width": 9, "depth": 9, "height": 9}, "objects": [{"id": "t", "asset": "tower", "position": [0, 0, 0]}]}');
  const tower = await changeLevel(root, 't', { do: 'add', was: mark(readFileSync(path.join(root, 'levels', 't.json'), 'utf8')) });
  assert.equal(tower.said, 'Floor 2 starts at 9.5 m, on top of t. Everything that was there is Floor 1; nothing was moved.');
});
