import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { readLevel, parseWithLines, baseOf, topOf, floorHeights, floorIds, floorOf, floorsOf, floorGone, noteFloors, noteHeight, floorsName } from '../src/level.js';
import { VIEW, levelBox, corners, frame, clipRange, gridStep } from '../src/framing.js';
import { tickStep, ticks, layout } from '../src/views.js';
import { groundGeometry, heightAt } from '../src/ground.js';
import { wallCells, buildShape, stripPieces, windowPanes } from '../src/shapes.js';

const B = '"bounds": {"width": 10, "depth": 10, "height": 4}';
const only = (src) => { const { level, errors } = readLevel(src); assert.equal(level, null); return errors; };

test('a broken file names the line', () => {
  assert.equal(only(`{\n ${B},\n "objects": [\n  {"id": "a" "position": [0,0,0]}\n ]}`)[0].line, 4);
  assert.equal(only(`{\n ${B},\n "objects": [\n  {"id": "a", "position": [0,0], "shape": "box", "size": [1,1,1]}\n ]}`)[0].line, 4);
  assert.match(only('{"bounds": {"width": 10, "depth": 10}}')[0].message, /height/);
  assert.equal(only('')[0].line, 1);
});

test('wrong levels are refused with the reason', () => {
  const obj = (s) => only(`{${B}, "objects": [${s}]}`).map((e) => e.message).join('; ');
  assert.match(obj('{"id":"a","position":[0,0,0],"shape":"box","size":[1,1,1]},{"id":"a","position":[0,0,0],"asset":"x"}'), /already used/);
  assert.match(obj('{"id":"a","position":[0,0,0]}'), /exactly one of/);
  assert.match(obj('{"id":"a","position":[0,0,0],"shape":"cube","size":[1,1,1]}'), /one of: box/);
  assert.match(obj('{"id":"a","position":[0,0,0],"shape":"box","size":[1,-1,1]}'), /above 0/);
  assert.match(obj('{"id":"a","pos":[0,0,0],"position":[0,0,0],"asset":"x"}'), /not a known field/);
  assert.match(obj('{"id":"a","position":[0,0,0],"asset":"x","constructor":1}'), /not a known field/);
  const wall = (holes) => obj(`{"id":"w","position":[0,0,0],"shape":"wall","size":[4,3,0.2],"openings":[${holes}]}`);
  assert.match(wall('{"at":3.5,"width":1,"height":2}'), /past the wall/);
  assert.match(wall('{"at":1,"width":1,"height":2},{"at":1.5,"width":1,"height":2}'), /overlap/);
});

test('floors: checked, and which one a height is on', () => {
  const floors = (s) => only(`{${B},
 "floors": ${s}}`);
  const A = '{"id": "a", "start": 0, "height": 2}', top = (more) => `{"id": "b", "height": 2${more ?? ''}}`;
  for (const [bad, why] of [['3', /list/], ['[]', /no floor/], ['[0, 3]', /block/], ['[{"id": "a", "start": 0}]', /floor 1 needs "height"/], ['[{"start": 0, "height": 3}]', /needs "id"/],
    [`[${A}, {"id": "a", "height": 2}]`, /already used/], [`[{"id": "a", "height": 2}, ${top()}]`, /one of them needs a "start"/],
    [`[${A}, ${top(', "start": 2')}]`, /floor 1 has a "start" already/], [`[{"id": "a", "start": 0}, ${top()}]`, /floor 1 needs "height"/],
    [`[{"id": "a", "start": 0, "height": 0}]`, /above 0/], [`[${A}, {"id": "b", "height": 2.5}]`, /end at 4.5 m, above the level's height of 4 m/],
    [`[${A}, ${top(', "end": 4')}]`, /not a known field/], [`[${A}, {"id": "b"}]`, /floor 2 needs "height"/], [`[${A}, ${top(', "objects": 3')}]`, /list/]]) {
    assert.match(floors(bad).map((e) => e.message).join('; '), why, bad);
    assert.equal(floors(bad)[0].line, 2);
  }
  // The floor with the start stays where it is: one put in under it goes down, and the rest stand on it.
  const { level: good, errors } = readLevel(`{${B}, "floors": [{"id": "c", "height": 3}, ${A}, ${top()}]}`);
  assert.deepEqual(errors, []);
  assert.deepEqual([floorHeights(good), floorIds(good), good.objects], [[-3, 0, 2, 4], ['c', 'a', 'b'], []]);
  assert.deepEqual([floorHeights({}), floorIds({})], [null, null]);
  assert.match(only(`{${B}, "roof": []}`)[0].message, /"roof" is what stands on the top floor, and the level has no "floors"/);
  // Sums of heights are exact: 6.4 + 3.2 is 9.6, which is not above 9.6.
  const sums = readLevel('{"bounds": {"width": 9, "depth": 9, "height": 9.6}, "floors": [{"id": "a", "start": 0, "height": 3.2}, {"id": "b", "height": 3.2}, {"id": "c", "height": 3.2}]}');
  assert.deepEqual([sums.errors, floorHeights(sums.level)], [[], [0, 3.2, 6.4, 9.6]]);
  const F = [0, 3, 6];
  assert.deepEqual([-1, 0, 2.98, 2.995, 3, 5.9, 6, 9].map((y) => floorOf(F, y)), [1, 1, 1, 2, 2, 2, 3, 3]);
  assert.deepEqual([[1, 1], [1, 2], [3, 3]].map((s) => floorsName(F, s)), ['Floor 1', 'Floor 1 to 2', 'above Floor 2']);
  assert.equal(floorOf(undefined, 3), null);
  assert.equal(floorsName(undefined, null), '');
  assert.equal(baseOf({ shape: 'box', position: [0, 3, 0] }), 3);
  assert.equal(baseOf({ shape: 'strip', position: [0, 3, 0], points: [[0, 1, 0], [4, -2, 0]] }), 1);
  assert.equal(baseOf({ shape: 'strip', position: [0, 3, 0], points: [[0, 0], [4, 0]] }), 3);
  const box = levelBox({ width: 10, depth: 8, height: 9 }, 3, 6);
  assert.deepEqual([box.min.toArray(), box.max.toArray()], [[-5, 3, -4], [5, 6, 4]]);
});

// A house of three floors and a roof, and a tree beside it: what each change to the floors does to what is in them.
const HOUSE = {
  a: { height: 3, objects: [
    { id: 'slab-a', shape: 'floor', position: [0, 0, 0], size: [8, 0.2, 8] },
    { id: 'wall-a', shape: 'wall', position: [0, 0.2, -4], size: [8, ['a', 0], 0.2], openings: [{ at: 1, width: 1, height: 2.1 }] },
    { id: 'stairs-a', shape: 'stairs', position: [-3, 0.2, 0], size: [1, ['a', 0.2], 3] },
    { id: 'column', shape: 'column', position: [2, 0.2, 2], size: [0.5, ['c', 0], 0.5] },
    { id: 'counter', shape: 'box', position: [1, 0.2, 1], size: [2, 1, 1] }] },
  b: { height: 3, objects: [
    { id: 'slab-b', shape: 'floor', position: [0, 0, 0], size: [8, 0.2, 8] },
    { id: 'wall-b', shape: 'wall', position: [0, 0.2, -4], size: [8, ['b', 0], 0.2] },
    { id: 'door', asset: 'interior_door', position: [1, 0.2, 1] },
    { id: 'cable', shape: 'strip', position: [0, 2, 0], points: [[0, 0, 0], [2, 0.5, 0]], width: 0.1, height: 0.1 }] },
  c: { height: 3, objects: [{ id: 'slab-c', shape: 'floor', position: [0, 0, 0], size: [8, 0.2, 8] }, { id: 'shelf', shape: 'box', position: [1, 2.995, 1], size: [1, 1, 1] }] },
  roof: { objects: [{ id: 'roof', shape: 'floor', position: [0, 0, 0], size: [8, 0.2, 8] }] }, // not a floor: the level's "roof" list
};
const TREE = { id: 'tree', shape: 'column', position: [8, 0, 0], size: [1, 5, 1] };
/** order: floor ids, lowest first; the one that names its start does so as "a=0". heights: other heights than HOUSE gives. */
function house(order, heights = {}, more = {}) {
  const floors = order.filter((name) => name !== 'roof').map((name) => {
    const [id, start] = name.split('='), f = { id, ...HOUSE[id], ...more[id] };
    if (heights[id]) f.height = heights[id];
    return start === undefined ? f : { id, start: Number(start), ...f };
  });
  const roof = order.includes('roof') ? { roof: (more.roof ?? HOUSE.roof).objects } : {};
  return readLevel(JSON.stringify({ bounds: { width: 20, depth: 20, height: 30 }, floors, ...roof, objects: [TREE] }, null, 1));
}
/** id -> [the id of the floor it is listed in, how high it stands above that floor's start (above 0 when in none), its height in the level, its top]. */
function places({ level, errors }) {
  assert.deepEqual(errors, []);
  const F = floorHeights(level), I = [...floorIds(level), 'roof'];
  return Object.fromEntries(level.objects.map((o) => {
    const n = floorsOf(F, o, [1, 2.4, 1])[0];
    return [o.id, [o.floor ? I[n - 1] : null, o.floor ? Math.round((baseOf(o) - F[n - 1]) * 1e6) / 1e6 : baseOf(o), baseOf(o), topOf(o, [1, 2.4, 1])]];
  }));
}

test('floors: what is listed in a floor goes with it, whatever is done to the floors', () => {
  const was = places(house(['a=0', 'b', 'c', 'roof']));
  assert.deepEqual(was['slab-b'], ['b', 0, 3, 3.2]);
  assert.deepEqual(was.shelf.slice(0, 2), ['c', 2.995]); // half a centimetre under its ceiling is still on its floor
  assert.deepEqual([was['wall-a'][3], was['stairs-a'][3], was.column[3], was.roof[2]], [3, 3.2, 9, 9]);
  for (const [what, level, starts] of [
    ['floor 1 taller', house(['a=0', 'b', 'c', 'roof'], { a: 3.7 }), { a: 0, b: 3.7, c: 6.7, roof: 9.7 }],
    ['floor 1 lower', house(['a=0', 'b', 'c', 'roof'], { a: 2.5 }), { a: 0, b: 2.5, c: 5.5, roof: 8.5 }],
    ['floor 2 taller', house(['a=0', 'b', 'c', 'roof'], { b: 4.1 }), { a: 0, b: 3, c: 7.1, roof: 10.1 }],
    ['the top floor taller', house(['a=0', 'b', 'c', 'roof'], { c: 4 }), { a: 0, b: 3, c: 6, roof: 10 }],
    ['one put in under it', house(['e', 'a=0', 'b', 'c', 'roof'], {}, { e: { height: 2.6 } }), { a: 0, b: 3, c: 6, roof: 9 }],
    ['one put in between', house(['a=0', 'e', 'b', 'c', 'roof'], {}, { e: { height: 2.6 } }), { a: 0, b: 5.6, c: 8.6, roof: 11.6 }],
    ['one put on top', house(['a=0', 'b', 'c', 'e', 'roof'], {}, { e: { height: 2.6 } }), { a: 0, b: 3, c: 6, roof: 11.6 }],
    ['the start given by another floor', house(['a', 'b=10', 'c', 'roof']), { a: 7, b: 10, c: 13, roof: 16 }],
  ]) {
    const now = places(level);
    for (const [id, [floor, up]] of Object.entries(was)) {
      assert.deepEqual(now[id].slice(0, 2), [floor, up], `${what}: ${id}`);
      if (floor) assert.ok(Math.abs(now[id][2] - (starts[floor] + up)) < 1e-9, `${what}: ${id} is at ${now[id][2]}`);
    }
    assert.deepEqual(now.tree, was.tree, what); // listed in no floor: measured from 0, it stays
    // What names a floor as its height ends at that floor's ceiling: the wall under the next slab, the stairs on that slab, and the
    // column under the ceiling of floor c (a floor put on top of c is not its business).
    const end = (id) => level.level.floors.find((f) => f.id === id).end;
    assert.ok(Math.abs(now['wall-a'][3] - end('a')) < 1e-9 && Math.abs(now['stairs-a'][3] - end('a') - 0.2) < 1e-9, what);
    assert.ok(Math.abs(now.column[3] - end('c')) < 1e-9 && now.roof[2] === starts.roof, what);
  }
  // Taken out, or the order changed: the others close up, and what named the floor that is gone or now under it is refused.
  const without = (level) => { assert.equal(level.level, null); return level.errors.map((e) => e.message).join('; '); };
  assert.deepEqual(places(house(['a=0', 'c', 'roof'], {}, { a: { objects: HOUSE.a.objects.slice(0, 3) } })).shelf.slice(0, 3), ['c', 2.995, 5.995]);
  assert.match(without(house(['a=0', 'b', 'roof'])), /"column": its height names "c", and no floor has that id/);
  assert.match(without(house(['c=0', 'b', 'a', 'roof'])), /"column" would end at 3 m, which is not above where it stands \(6.2 m\)/);
  assert.match(without(house(['a=0', 'b', 'c', 'roof'], {}, { c: { objects: [{ ...HOUSE.c.objects[1], size: [1, ['roof', 0], 1] }] } })), /its height names "roof", and no floor has that id/);
});

test('floors: an object that does not stand in the floor it is listed in is refused', () => {
  const said = (level) => { assert.equal(level.level, null); return level.errors; };
  const put = (id, o) => said(house(['a=0', 'b', 'c', 'roof'], {}, { [id]: { objects: [...HOUSE[id].objects, o] } }));
  const box = (y, more) => ({ id: 'x', shape: 'box', position: [0, y, 0], size: [1, 1, 1], ...more });
  assert.match(put('a', box(3.2))[0].message, /"x" stands 3.2 m above the start of floor 1, which is 3 m high: list it in a floor above/);
  assert.match(put('a', box(3))[0].message, /list it in a floor above/); // exactly at the ceiling: that is the next floor's slab
  assert.match(put('b', box(-0.5))[0].message, /"x" stands 0.5 m under the start of floor 2: list it in a floor below/);
  assert.match(put('roof', box(-0.5))[0].message, /"x" stands 0.5 m under the start of the roof: list it in a floor below/);
  assert.match(put('b', { id: 'x', shape: 'strip', position: [0, 0.5, 0], points: [[0, 0, 0], [2, -1, 0]], width: 1, height: 1 })[0].message, /0.5 m under the start/);
  assert.deepEqual(house(['a=0', 'b', 'c', 'roof'], {}, { roof: { objects: [box(40)] } }).errors, []); // the roof has no ceiling
  // A floor made lower than what stands in it, or than a door in its wall: said, not shown wrong.
  assert.match(said(house(['a=0', 'b', 'c', 'roof'], { c: 2.9 }))[0].message, /"shelf" stands 2.995 m above the start of floor 3, which is 2.9 m high: list it in "roof"/);
  assert.match(said(house(['a=0', 'b', 'c', 'roof'], { a: 2.2 }))[0].message, /"wall-a": opening 1 reaches 2.1 m, above the wall's 2 m/);
  // The line is that of the object, also inside a floor; an id is used once in the whole level.
  const text = `{${B},
 "floors": [
  {"id": "a", "start": 0, "height": 2, "objects": [
   {"id": "one", "shape": "box", "position": [0, 0, 0], "size": [1, 1, 1]},
   {"id": "two", "shape": "box", "position": [0, 2, 0], "size": [1, 1, 1]}]},
  {"id": "b", "height": 2, "objects": [
   {"id": "one", "shape": "box", "position": [0, 0, 0], "size": [1, ["z", 0], 1]},
   7]}],
 "objects": [{"id": "three", "shape": "box", "position": [0, 0, 0], "size": [1, ["a", 0], 1]}]}`;
  assert.deepEqual(only(text).map((e) => [e.line, e.message.replace(/:.*| stands.*| must.*| is already.*/, '')]),
    [[5, '"two"'], [7, '"one"'], [7, 'id "one"'], [8, "floor 2's objects number 2"]]);
  // Outside the floors a height may name one too; without floors it may not.
  assert.equal(readLevel(text.replace('"position": [0, 2, 0]', '"position": [0, 1, 0]').replace('"id": "one", "shape": "box", "position": [0, 0, 0], "size": [1, ["z", 0], 1]', '"id": "four", "asset": "x", "position": [0, 0, 0]').replace(',\n   7', ''))
    .level.objects.find((o) => o.id === 'three').size[1], 2);
  assert.match(only(`{${B}, "objects": [{"id": "three", "shape": "box", "position": [0, 0, 0], "size": [1, ["a", 0], 1]}]}`)[0].message, /names floor "a", and the level has no floors/);
});

test('floors: what an object reaches through, and which one a note is about', () => {
  const F = [0, 3, 6, 9], box = (y, h, more) => ({ id: 'o', shape: 'box', position: [0, y, 0], size: [1, h, 1], ...more });
  assert.deepEqual(floorsOf(F, box(0, 9)), [1, 3]);
  assert.deepEqual(floorsOf(F, box(0.2, 2.8)), [1, 1]); // a wall up to the next floor
  assert.deepEqual(floorsOf(F, box(3, 0.2)), [2, 2]);
  assert.deepEqual(floorsOf(F, box(3, 20)), [2, 3]); // past the top floor
  assert.deepEqual(floorsOf(F, box(9, 1)), [4, 4]); // a roof
  assert.deepEqual(floorsOf(F, box(2.995, 1, { floor: 1 })), [1, 2]); // listed in floor 1: on it, whatever its height says
  assert.deepEqual(floorsOf(F, { asset: 'a', position: [0, 0, 0] }, [1, 5, 1]), [1, 2]);
  assert.equal(floorsOf(undefined, box(0, 9)), null);
  assert.ok(Math.abs(topOf(box(1, 4, { rotation: [90, 0, 0] })) - 1.5) < 1e-9); // laid down
  assert.ok(Math.abs(topOf(box(1, 4, { rotation: [0, 70, 90] })) - 1.5) < 1e-9);
  assert.equal(topOf({ shape: 'strip', position: [0, 1, 0], points: [[0, 0, 0], [4, 5, 0]], height: 0.5 }), 6.5);
  // The tops agree with the shapes as they are drawn.
  for (const rotation of [30, [20, 40, 60], [-75, 10, 15], [170, 0, -30]]) {
    const o = box(2, 3, { rotation, size: [2, 3, 4] }), m = new THREE.Mesh(buildShape(o));
    m.position.fromArray(o.position);
    m.rotation.set(...(Array.isArray(rotation) ? rotation : [0, rotation, 0]).map(THREE.MathUtils.degToRad), 'YXZ');
    m.updateMatrixWorld(true);
    assert.ok(Math.abs(topOf(o) - new THREE.Box3().setFromObject(m, true).max.y) < 1e-6);
  }
  const I = ['a', 'b', 'c'], note = { kind: 'object', object: 'o', position: [0, 9, 0] }, part = { ...note, floor: { id: 'b' } }, column = box(0, 9);
  assert.deepEqual(noteFloors(F, I, note, column), [1, 3]); // written with all floors shown: all of it
  assert.deepEqual(noteFloors(F, I, part, column), [2, 2]);
  assert.deepEqual(noteFloors(F, I, part, box(6, 1)), [3, 3]); // it was moved up: the note goes along
  assert.deepEqual(noteFloors(F, I, part, undefined), [2, 2]); // it was removed
  assert.deepEqual(noteFloors(F, I, { kind: 'area', y: 3.2 }), [2, 2]); // from before there were floors: by its height
  assert.deepEqual(noteFloors(F, I, { kind: 'spot', position: [0, 6, 0] }), [3, 3]);
  assert.equal(noteFloors(null, null, note, column), null);
});

test('floors: a note stays on its floor whatever is done to the floors', () => {
  const area = { kind: 'area', y: 3.2, floor: { id: 'b', up: 0.2 } }, spot = { kind: 'spot', position: [1, 3.2, 1], floor: { id: 'b', up: 0.2 } };
  const part = { kind: 'object', object: 'o', position: [0, 9, 0], floor: { id: 'b' } }, column = { id: 'o', shape: 'box', position: [0, -4, 0], size: [1, 40, 1] };
  for (const [what, F, I, floor, y] of [
    ['as written', [0, 3, 6, 9], ['a', 'b', 'c'], 2, 3.2],
    ['a taller floor below', [0, 4, 7, 10], ['a', 'b', 'c'], 2, 4.2],
    ['a lower floor below', [0, 2, 3.1, 9], ['a', 'b', 'c'], 2, 2.2],
    ['one more below', [-3, 0, 3, 6, 9], ['d', 'a', 'b', 'c'], 3, 3.2],
    ['one more below, and all of them lifted', [0, 3, 6, 9, 12], ['d', 'a', 'b', 'c'], 3, 6.2],
    ['one more between', [0, 3, 6, 9, 12], ['a', 'd', 'b', 'c'], 3, 6.2],
    ['one more on top', [0, 3, 6, 9, 12], ['a', 'b', 'c', 'd'], 2, 3.2],
    ['the one below taken out', [0, 3, 6], ['b', 'c'], 1, 0.2],
    ['order turned round', [0, 3, 6, 9], ['c', 'b', 'a'], 2, 3.2],
    ['a floor lower than where it was', [0, 3, 3.1, 9], ['a', 'b', 'c'], 2, 3.08],
  ]) {
    for (const n of [area, spot]) {
      assert.deepEqual(noteFloors(F, I, n), [floor, floor], `${n.kind}: ${what}`);
      assert.ok(Math.abs(noteHeight(F, I, n) - y) < 1e-9, `${n.kind}: ${what}: ${noteHeight(F, I, n)}`);
      assert.equal(floorGone(I, n), false);
    }
    assert.deepEqual(noteFloors(F, I, part, column), [floor, floor], `object: ${what}`);
  }
  // Its own floor taken out: by its height, and that is said.
  assert.deepEqual(noteFloors([0, 6, 9], ['a', 'c'], area), [1, 1]);
  assert.equal(noteHeight([0, 6, 9], ['a', 'c'], area), 3.2);
  assert.equal(floorGone(['a', 'c'], area), true);
  // All floors taken out: where it was drawn.
  assert.equal(noteHeight(null, null, spot), 3.2);
  assert.equal(noteFloors(null, null, spot), null);
  assert.equal(floorGone(null, area), false);
  // On land, which does not move with a floor: on its floor, at its height.
  assert.equal(noteHeight([0, 4, 9], ['a', 'b'], { kind: 'area', y: 3.2, floor: { id: 'b' } }), 3.2);
});

test('a ground with heights', () => {
  const ground = (s) => only(`{${B}, "ground": ${s}}`).map((e) => e.message).join('; ');
  assert.match(ground('{"heights": [[1, 2], [3]]}'), /rows/);
  assert.match(ground('{"heights": [[1, 2]]}'), /rows/);
  assert.match(ground('{"paint": {"colors": ["#000000", "#ffffff"], "rows": ["01", "10"]}}'), /needs "heights"/);
  const H = '"heights": [[1, 2, 3], [4, 5, 9]]';
  assert.match(ground(`{${H}, "paint": {"colors": ["#000000", "#ffffff"], "rows": ["010"]}}`), /has 1 rows/);
  assert.match(ground(`{${H}, "paint": {"colors": ["#000000", "#ffffff"], "rows": ["010", "01"]}}`), /row 2 has 2 digits/);
  assert.match(ground(`{${H}, "paint": {"colors": ["#000000", "#ffffff"], "rows": ["010", "012"]}}`), /digits from 0 to 1/);
  const { level, errors } = readLevel(`{${B}, "ground": {${H}, "paint": {"colors": ["#000000", "#ffffff"], "rows": ["010", "011"]}}}`);
  assert.deepEqual(errors, []);
  // First row is the back edge, first value the left edge; the surface faces up and agrees with heightAt everywhere.
  assert.equal(heightAt(level, -5, -5), 1);
  assert.equal(heightAt(level, 5, -5), 3);
  assert.equal(heightAt(level, -5, 5), 4);
  assert.equal(heightAt(level, 99, 99), 9);
  const { top, skirt } = groundGeometry(level), mesh = new THREE.Mesh(top), ray = new THREE.Raycaster();
  for (let i = 0; i < top.attributes.normal.count; i++) assert.ok(top.attributes.normal.getY(i) > 0);
  for (const [x, z] of [[-4, -3], [-0.5, 4.5], [3, 1], [4.9, 4.9], [2, -4]]) {
    ray.set(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0));
    assert.ok(Math.abs(ray.intersectObject(mesh)[0].point.y - heightAt(level, x, z)) < 1e-6);
  }
  // The sides face outward.
  const p = skirt.attributes.position, n = skirt.attributes.normal;
  for (let i = 0; i < p.count; i++) assert.ok(p.getX(i) * n.getX(i) + p.getZ(i) * n.getZ(i) > 0);
  assert.equal(groundGeometry({ bounds: level.bounds }).skirt, null);
});

test('parser agrees with JSON.parse', () => {
  const s = '﻿{"a": [1, -2.5e3, true, null, "x\\n\\"é"], "b": {}}';
  assert.deepEqual(parseWithLines(s).data, JSON.parse(s.slice(1)));
});

test('every level in levels/ is good', () => {
  for (const f of readdirSync('levels').filter((n) => n.endsWith('.json'))) {
    assert.deepEqual(readLevel(readFileSync(`levels/${f}`, 'utf8')).errors, [], f);
  }
});

test('any size fits on reset and is not cut off, at any window shape', () => {
  for (const [width, depth, height] of [[10, 10, 4], [200, 60, 20], [10, 300, 12], [2000, 2000, 150], [1, 1, 400]]) {
    for (const aspect of [0.5, 1, 16 / 9, 3]) {
      const box = levelBox({ width, depth, height }), f = frame(box, aspect);
      const { near, far } = clipRange(f.position, box);
      const cam = new THREE.PerspectiveCamera(VIEW.fov, aspect, near, far);
      cam.position.copy(f.position);
      cam.lookAt(f.target);
      cam.updateMatrixWorld();
      let most = 0;
      for (const c of corners(box)) {
        c.project(cam);
        most = Math.max(most, Math.abs(c.x), Math.abs(c.y));
        assert.ok(Math.abs(c.z) < 1, 'cut off');
      }
      assert.ok(most <= 0.921, `${width}x${depth} at ${aspect}: ${most}`);
      assert.ok(most > 0.7, `${width}x${depth} at ${aspect} wastes the window: ${most}`);
    }
  }
});

test('grid spacing follows the distance', () => {
  assert.equal(gridStep(20), 1);
  assert.equal(gridStep(3000), 100);
  assert.equal(gridStep(0.1), 0.1);
});

test('shapes have the right size and face outward', () => {
  const area = (p) => p.reduce((s, { rect: [a, b, c, d] }) => s + (b - a) * (d - c), 0);
  assert.ok(Math.abs(area(wallCells(4, 3, [{ at: 1, width: 1, height: 2 }, { at: 2.5, width: 1, height: 1, sill: 1 }])) - 9) < 1e-9);
  for (const shape of ['box', 'wall', 'floor', 'stairs', 'ramp', 'column', 'roof']) {
    const g = buildShape({ shape, size: [4, 3, 2] });
    g.computeBoundingBox();
    const s = g.boundingBox.getSize(new THREE.Vector3());
    for (const [a, b] of [[s.x, 4], [s.y, 3], [s.z, 2], [g.boundingBox.min.y, 0]]) assert.ok(Math.abs(a - b) < 1e-5, `${shape} ${a} ${b}`);
    // A solid whose faces all point out has a positive signed volume.
    const p = (g.index ? g.toNonIndexed() : g).attributes.position, v = [0, 1, 2].map(() => new THREE.Vector3());
    let volume = 0;
    for (let i = 0; i < p.count; i += 3) {
      v.forEach((q, k) => q.fromBufferAttribute(p, i + k));
      volume += v[0].dot(v[1].clone().cross(v[2])) / 6;
    }
    const want = { ramp: 12, roof: 12, column: 0.25 * Math.PI * 24 }[shape];
    if (shape === 'stairs') assert.ok(volume > 12 && volume < 24, `stairs ${volume}`);
    else assert.ok(Math.abs(volume - (want ?? 24)) < 0.2, `${shape} ${volume}`);
  }
});

test('flat views: rulers and places', () => {
  assert.equal(tickStep(10, 38), 5);
  assert.equal(tickStep(0.15, 38), 500);
  assert.equal(tickStep(60, 18), 0.5);
  assert.deepEqual(ticks(-20, 20, 10), [-20, -10, 0, 10, 20]);
  assert.deepEqual(ticks(-0.25, 0.3, 0.1).length, 6);
  const box = levelBox({ width: 40, depth: 30, height: 8 });
  const top = layout('top', box, box, 320, 285);
  assert.equal(top.scale, 8);
  assert.deepEqual([top.toX(-20), top.toX(20), top.toY(-15), top.toY(15)], [0, 320, 0, 240]); // front is the bottom edge
  const at = (look, axis) => { const l = layout(look, box, box, 320, 285); return [l.toX(axis), l.toY(0), l.toY(8)]; };
  assert.deepEqual(at('front', -20), [0, 64, 0]);
  assert.equal(at('back', -20)[0], 320);
  assert.equal(at('right', 15)[0], 0); // standing on the right, the front is on your left
  assert.equal(at('left', 15)[0], 320);
});

test('strips: checked, the right width on bends, outward faces, alternating colors', () => {
  const obj = (s) => only(`{${B}, "objects": [{"id":"s","position":[0,0,0],"shape":"strip",${s}}]}`).map((e) => e.message).join('; ');
  assert.match(obj('"points":[[0,0]],"width":1,"height":1'), /two or more points/);
  assert.match(obj('"points":[[0,0],[0,0]],"width":1,"height":1'), /same place/);
  assert.match(obj('"points":[[0,0],[1,0]],"width":1,"height":1,"dash":1'), /go together/);
  assert.match(obj('"points":[[0,0],[1,0]],"width":1,"height":1,"size":[1,1,1]'), /not a known field/);
  const square = { shape: 'strip', points: [[-5, -5], [5, -5], [5, 5], [-5, 5]], width: 2, height: 1 };
  const volume = (g) => {
    const p = g.attributes.position, v = [0, 1, 2].map(() => new THREE.Vector3());
    let sum = 0;
    for (let i = 0; i < p.count; i += 3) { v.forEach((q, k) => q.fromBufferAttribute(p, i + k)); sum += v[0].dot(v[1].clone().cross(v[2])) / 6; }
    return sum;
  };
  assert.ok(Math.abs(volume(buildShape({ ...square, closed: true })) - (12 * 12 - 8 * 8)) < 1e-3);
  assert.ok(Math.abs(volume(buildShape(square)) - 2 * 30) < 1e-3);
  const two = stripPieces({ ...square, points: [[0, 0], [4, 0]], colors: ['#ff0000', '#ffffff'], dash: 1 });
  assert.deepEqual(two.map((p) => p.color), ['#ff0000', '#ffffff']);
  assert.ok(two.every((p) => p.geometry.attributes.position.count > 0));
});

test('windows: the same every time, and outside the wall', () => {
  const a = windowPanes('b1', [10, 20, 8]);
  assert.ok(a.length > 20);
  assert.deepEqual(a, windowPanes('b1', [10, 20, 8]));
  for (const { corners } of a) for (const [x, y, z] of corners) assert.ok((Math.abs(x) > 5 || Math.abs(z) > 4) && y > 0 && y < 20);
});

test('ball and ring stand on the ground at their size', () => {
  for (const shape of ['ball', 'ring']) {
    const g = buildShape({ shape, size: [0.4, 4.2, 4.2] });
    g.computeBoundingBox();
    const s = g.boundingBox.getSize(new THREE.Vector3());
    assert.ok(Math.abs(s.x - 0.4) < 0.05 && Math.abs(s.y - 4.2) < 0.1 && Math.abs(s.z - 4.2) < 0.1 && Math.abs(g.boundingBox.min.y) < 0.05, shape);
  }
});
