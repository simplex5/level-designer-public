import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EMPTY, applyChange, areaFacts, format, inArea, readNotes, thin, touches } from '../src/notes.js';
import { BrokenNotes, changeNotes, notesOf } from '../tools/notes-file.mjs';

const who = { by: 'user', at: '2030-01-31T12:00:00.000Z' };
const SQUARE = [[0, 0], [10, 0], [10, 10], [0, 10]];
const area = { do: 'add', mark: { kind: 'area', points: SQUARE, y: 0 }, text: ' wider ' };
const after = (...changes) => changes.reduce((n, c) => applyChange(n, c, who).notes, EMPTY);

test('each kind of change, and the file reads back the same', () => {
  const one = after(area, { do: 'add', mark: { kind: 'object', object: 'rack-1', position: [1, 2.00499, 3] }, text: 'a' },
    { do: 'add', mark: { kind: 'spot', position: [1, 0, 3] }, text: 'line 1\n"quoted" <b>' });
  assert.deepEqual(one.notes.map((n) => [n.number, n.kind, n.comments[0].by]), [[1, 'area', 'user'], [2, 'object', 'user'], [3, 'spot', 'user']]);
  assert.equal(one.notes[0].comments[0].text, 'wider');
  assert.equal(one.notes[1].position[1], 2);
  assert.deepEqual(readNotes(format(one)), { notes: one, errors: [] });
  const part = after({ do: 'add', mark: { kind: 'object', object: 'column-1', position: [1, 2, 3], floor: { id: 'b' } }, text: 'a' },
    { do: 'add', mark: { kind: 'spot', position: [1, 2, 3], floor: { id: 'b', up: 0.20000001 } }, text: 'a' });
  assert.deepEqual(part.notes.map((n) => n.floor), [{ id: 'b' }, { id: 'b', up: 0.2 }]);
  assert.deepEqual(readNotes(format(part)), { notes: part, errors: [] });
  assert.ok(!Object.hasOwn(one.notes[1], 'floor'));
  for (const floor of ['b', {}, { id: 'b', up: 'x' }, { id: 'b', y: 1 }]) {
    assert.throws(() => after({ do: 'add', mark: { kind: 'spot', position: [1, 2, 3], floor }, text: 'a' }), /"floor" must be/);
  }
  assert.throws(() => after({ do: 'add', mark: { kind: 'area', points: SQUARE }, text: 'a' }), /needs "y"/);
  assert.deepEqual(readNotes(format(EMPTY)).notes, EMPTY);
  const said = applyChange(one, { do: 'comment', number: 1, text: 'ok' }, { ...who, by: 'Helper' }).notes;
  assert.deepEqual(said.notes[0].comments.map((c) => c.by), ['user', 'Helper']);
  assert.equal(one.notes[0].comments.length, 1, 'the notes given are left alone');
  const done = applyChange(one, { do: 'done', number: 1 }, who).notes;
  assert.equal(done.notes[0].done, true);
  assert.equal(applyChange(done, { do: 'reopen', number: 1 }, who).notes.notes[0].done, undefined);
});

test('a number is never used again', () => {
  assert.equal(after(area, area, { do: 'delete', number: 2 }, area).notes.at(-1).number, 3);
});

test('wrong changes are refused with the reason', () => {
  const bad = (c, m) => assert.throws(() => applyChange(after(area), c, who), m);
  bad(null, /block/);
  bad({ do: 'add', text: 'x' }, /mark/);
  bad({ ...area, mark: { kind: 'constructor' } }, /one of: area/);
  bad({ ...area, mark: { kind: 'area', points: [[0, 0], [1, 1]], y: 0 } }, /points/);
  bad({ ...area, mark: { kind: 'area', points: [[0, 0], [1, 1], [null, 2]], y: 0 } }, /points/);
  bad({ ...area, mark: { kind: 'spot' } }, /position|expected a value/);
  bad({ ...area, text: '  ' }, /text/);
  bad({ ...area, text: 'x'.repeat(4001) }, /4000/);
  bad({ ...area, text: 5 }, /text/);
  bad({ do: 'comment', number: 9, text: 'x' }, /no note 9/);
  bad({ do: 'wipe', number: 1 }, /one of: add/);
});

test('a broken notes file names the line', () => {
  const lines = (s) => readNotes(s).errors.map((e) => [e.line, e.message]);
  assert.equal(lines('{\n "next": 1,\n "notes": [}')[0][0], 3);
  const [[line, message]] = lines(`{"next": 2, "notes": [\n\n{"number": 1, "kind": "spot", "position": [1, 2],\n"comments": [${JSON.stringify({ ...who, text: 'x' })}]}]}`);
  assert.equal(line, 3);
  assert.match(message, /note 1: "position" must be three numbers/);
  assert.match(lines(format(after(area)).replace('"next": 2', '"next": 1'))[0][1], /above every/);
  assert.match(lines(format(after(area)).replace('"y":0', '"y":0,"colour":1'))[0][1], /not a known field/);
});

test('what an area covers', () => {
  const a = areaFacts([[-2, 5], [4, 5], [4, 9], [-2, 9]]);
  assert.deepEqual([a.width, a.depth, a.square, a.middle.map(Math.round)], [6, 4, 24, [1, 7]]);
  const eight = areaFacts([[0, 0], [10, 10], [10, 0], [0, 10]]);
  assert.ok(eight.middle.every((v) => v >= 0 && v <= 10), 'a loop that crosses itself still has its middle in it');
  assert.ok(inArea(SQUARE, 5, 5) && !inArea(SQUARE, 11, 5) && !inArea(SQUARE, 5, -1));
  const box = (x, z, more) => ({ shape: 'box', position: [x, 0, z], size: [2, 1, 2], ...more });
  assert.ok(touches(SQUARE, box(5, 5)) && touches(SQUARE, box(10.5, 5)) && !touches(SQUARE, box(12, 5)));
  assert.ok(touches(SQUARE, box(5, 5, { size: [500, 1, 500] })), 'a floor larger than the area');
  // 20 m long, turned a quarter: it runs along z.
  assert.ok(touches(SQUARE, box(5, 15, { size: [20, 1, 1], rotation: 90 })) && !touches(SQUARE, box(5, 15, { size: [20, 1, 1] })));
  // Turned by -45 degrees, its right end points to +x +z, as three.js turns it.
  const beam = { size: [20, 1, 0.1] };
  assert.ok(touches(SQUARE, box(-6, -3, { ...beam, rotation: -45 })) && !touches(SQUARE, box(-6, -3, { ...beam, rotation: 45 })));
  const road = { shape: 'strip', position: [0, 0, 5], points: [[-100, 0], [100, 0]], width: 1, height: 1 };
  assert.ok(touches(SQUARE, road) && !touches(SQUARE, { ...road, position: [0, 0, 25] }));
  const asset = { asset: 'a', position: [11, 0, 5] };
  assert.ok(touches(SQUARE, asset, { a: { size: [4, 1, 1] } }) && !touches(SQUARE, asset));
});

test('thinning keeps the shape', () => {
  assert.deepEqual(thin([[0, 0], [1, 0.01], [2, 0], [3, 5], [4, 10]], 0.1), [[0, 0], [2, 0], [4, 10]]);
  const ring = Array.from({ length: 500 }, (_, i) => [Math.cos((i / 500) * 6.283), Math.sin((i / 500) * 6.283)]);
  const less = thin(ring, 0.01);
  assert.ok(less.length > 10 && less.length < 60 && Math.abs(areaFacts(less).square - Math.PI) < 0.1);
});

test('on disk: nothing is lost when many write at once, and a broken file is left alone', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'notes-'));
  mkdirSync(path.join(root, 'levels'));
  await Promise.all(Array.from({ length: 12 }, () => changeNotes(root, 'a', area, 'user')));
  assert.deepEqual((await notesOf(root, 'a')).notes.map((n) => n.number), Array.from({ length: 12 }, (_, i) => i + 1));
  assert.deepEqual(readdirSync(path.join(root, 'notes')), ['a.json'], 'no lock or temporary file stays');
  const file = path.join(root, 'notes', 'a.json');
  writeFileSync(file, '{ "next": 1, oops');
  await assert.rejects(changeNotes(root, 'a', area, 'user'), BrokenNotes);
  assert.equal(readFileSync(file, 'utf8'), '{ "next": 1, oops');
});
