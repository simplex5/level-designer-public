import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { readLevel, parseWithLines } from '../src/level.js';
import { VIEW, levelBox, corners, frame, clipRange, gridStep } from '../src/framing.js';
import { tickStep, ticks, layout } from '../src/views.js';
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
