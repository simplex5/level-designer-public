// Blockout shapes. Every geometry stands on y = 0, centred on x and z; size is [width, height, depth] in metres.
import * as THREE from 'three';

function fromFaces(faces) {
  const p = [];
  for (const f of faces) for (let i = 1; i < f.length - 1; i++) p.push(...f[0], ...f[i], ...f[i + 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
}

function boxAt(x0, x1, y0, y1, z0, z1) {
  const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return g;
}

const marks = (values) => [...new Set(values)].sort((a, b) => a - b).filter((v, i, all) => !i || v - all[i - 1] > 1e-6);

/** The solid cells [x0, x1, y0, y1] of a wall once its openings are cut, on one grid so that no seam shows. */
export function wallCells(length, height, openings = []) {
  const holes = openings.map((o) => ({ x0: o.at, x1: o.at + o.width, y0: o.sill ?? 0, y1: (o.sill ?? 0) + o.height }));
  const xs = marks([0, length, ...holes.flatMap((h) => [h.x0, h.x1])]);
  const ys = marks([0, height, ...holes.flatMap((h) => [h.y0, h.y1])]);
  const solid = (i, j) => {
    if (i < 0 || j < 0 || i + 1 >= xs.length || j + 1 >= ys.length) return false;
    const x = (xs[i] + xs[i + 1]) / 2, y = (ys[j] + ys[j + 1]) / 2;
    return !holes.some((h) => h.x0 < x && x < h.x1 && h.y0 < y && y < h.y1);
  };
  const cells = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < ys.length; j++) {
      if (solid(i, j)) cells.push({ rect: [xs[i], xs[i + 1], ys[j], ys[j + 1]],
        open: { left: !solid(i - 1, j), right: !solid(i + 1, j), below: !solid(i, j - 1), above: !solid(i, j + 1) } });
    }
  }
  return cells;
}

function wall(w, h, z, openings) {
  const faces = [];
  for (const { rect: [x0, x1, b, t], open } of wallCells(w, h, openings)) {
    const l = x0 - w / 2, r = x1 - w / 2;
    faces.push([[l, b, z], [r, b, z], [r, t, z], [l, t, z]], [[r, b, -z], [l, b, -z], [l, t, -z], [r, t, -z]]);
    if (open.left) faces.push([[l, b, -z], [l, b, z], [l, t, z], [l, t, -z]]);
    if (open.right) faces.push([[r, b, z], [r, b, -z], [r, t, -z], [r, t, z]]);
    if (open.below) faces.push([[l, b, -z], [r, b, -z], [r, b, z], [l, b, z]]);
    if (open.above) faces.push([[l, t, z], [r, t, z], [r, t, -z], [l, t, -z]]);
  }
  return fromFaces(faces);
}

function stairs(x, h, z, n) { // rise toward -z
  const faces = [], right = [[x, 0, -z]], left = [];
  const at = (i) => [z - (2 * z * i) / n, (h * i) / n];
  for (let i = 0; i < n; i++) {
    const [z0, y0] = at(i), [z1, y1] = at(i + 1);
    faces.push([[-x, y0, z0], [x, y0, z0], [x, y1, z0], [-x, y1, z0]], [[-x, y1, z0], [x, y1, z0], [x, y1, z1], [-x, y1, z1]]);
    left.push([-x, y0, z0], [-x, y1, z0]);
  }
  left.push([-x, h, -z]);
  // Both sides fan out from the bottom corner under the top step, which sees every step.
  right.push(...left.map(([, y, q]) => [x, y, q]).reverse());
  faces.push([[-x, 0, -z], ...left], right,
    [[x, 0, -z], [-x, 0, -z], [-x, h, -z], [x, h, -z]], [[-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z]]);
  return fromFaces(faces);
}

/** A strip along points: pieces [{geometry, color}], joints mitred seen from above. Points are offsets from the object. */
export function stripPieces(o) {
  const P = o.points.map((p) => (p.length === 3 ? p : [p[0], 0, p[1]]));
  const n = P.length, half = o.width / 2, along = [];
  for (let i = 0; i + 1 < n + (o.closed ? 1 : 0); i++) {
    const a = P[i], b = P[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[2] - a[2]);
    along.push([(b[0] - a[0]) / l, (b[2] - a[2]) / l, l]);
  }
  // The right and left edge at every joint; a very sharp turn is cut short instead of spiking.
  const edges = P.map((p, i) => {
    const before = along[i - 1] ?? (o.closed ? along[n - 1] : along[0]), after = along[i] ?? before;
    const nx = -(before[1] + after[1]), nz = before[0] + after[0], l = Math.hypot(nx, nz) || 1;
    const k = half / Math.max(0.35, (nx * -after[1] + nz * after[0]) / l);
    return [[p[0] + (nx / l) * k, p[1], p[2] + (nz / l) * k], [p[0] - (nx / l) * k, p[1], p[2] - (nz / l) * k]];
  });
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const up = (p) => [p[0], p[1] + o.height, p[2]];
  const colors = o.colors ?? [o.color], faces = colors.map(() => []);
  let run = 0;
  along.forEach(([, , length], i) => {
    const [a0, a1] = edges[i], [b0, b1] = edges[(i + 1) % n];
    for (let s = 0; s < length - 1e-6;) {
      const turn = o.dash ? Math.floor((run + s) / o.dash + 1e-6) : 0;
      const e = o.dash ? Math.min(length, (turn + 1) * o.dash - run) : length;
      const p0 = mix(a0, b0, s / length), p1 = mix(a1, b1, s / length), q0 = mix(a0, b0, e / length), q1 = mix(a1, b1, e / length);
      const f = faces[turn % colors.length];
      f.push([up(p0), up(q0), up(q1), up(p1)], [p1, q1, q0, p0], [p0, q0, up(q0), up(p0)], [q1, p1, up(p1), up(q1)]);
      if (!o.closed && i === 0 && s === 0) f.push([p1, p0, up(p0), up(p1)]);
      if (!o.closed && i === along.length - 1 && e >= length - 1e-6) f.push([q0, q1, up(q1), up(q0)]);
      s = e;
    }
    run += length;
  });
  return colors.map((color, i) => ({ geometry: fromFaces(faces[i]), color })).filter((p) => p.geometry.attributes.position.count);
}

/** Window panes for a box with "windows": [{corners, kind}], kind 'dark', 'cool' or 'warm'. The same id gives the same windows. */
export function windowPanes(id, [w, h, d]) {
  let seed = 2166136261;
  for (const c of id) seed = Math.imul(seed ^ c.codePointAt(0), 16777619) >>> 0;
  const next = () => { // mulberry32
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const kind = (lit) => (next() >= lit ? 'dark' : next() < 0.6 ? 'cool' : 'warm');
  const OUT = 0.03, FLOOR = 3.3, out = [];
  const side = (length, at) => {
    const pane = (c, width, b, t, k) => out.push({ kind: k,
      corners: [at(c - width / 2, b), at(c + width / 2, b), at(c + width / 2, t), at(c - width / 2, t)] });
    const cols = Math.floor((length - 0.8) / 2.4);
    for (let i = 0; i < cols; i++) {
      const gap = length / cols, c = (i + 0.5) * gap - length / 2;
      if (h > 4) pane(c, gap - 0.4, 0.5, 2.9, kind(0.6)); // shopfronts
      for (let b = 4.3; b + 2 < h; b += FLOOR) pane(c, 1.5, b, b + 1.6, kind(0.3));
    }
  };
  side(w, (a, y) => [a, y, d / 2 + OUT]);
  side(w, (a, y) => [-a, y, -d / 2 - OUT]);
  side(d, (a, y) => [w / 2 + OUT, y, -a]);
  side(d, (a, y) => [-w / 2 - OUT, y, a]);
  return out;
}

export const paneGeometry = (panes) => fromFaces(panes.map((p) => p.corners));

export function buildShape(o) {
  // One shape for pointing and measuring; what is drawn, with its colors, is stripPieces.
  if (o.shape === 'strip') return stripPieces({ ...o, colors: undefined, dash: undefined })[0].geometry;
  const [w, h, d] = o.size;
  const x = w / 2, z = d / 2;
  switch (o.shape) {
    case 'wall': return wall(w, h, z, o.openings);
    case 'stairs': return stairs(x, h, z, o.steps ?? Math.min(500, Math.max(1, Math.round(h / 0.18))));
    case 'ramp': // rises toward -z
      return fromFaces([
        [[-x, 0, z], [x, 0, z], [x, h, -z], [-x, h, -z]],
        [[x, 0, -z], [-x, 0, -z], [-x, h, -z], [x, h, -z]],
        [[-x, 0, -z], [-x, 0, z], [-x, h, -z]],
        [[x, 0, z], [x, 0, -z], [x, h, -z]],
        [[-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z]]]);
    case 'roof': // two slopes, ridge along x
      return fromFaces([
        [[-x, 0, z], [x, 0, z], [x, h, 0], [-x, h, 0]],
        [[x, 0, -z], [-x, 0, -z], [-x, h, 0], [x, h, 0]],
        [[-x, 0, -z], [-x, 0, z], [-x, h, 0]],
        [[x, 0, z], [x, 0, -z], [x, h, 0]],
        [[-x, 0, -z], [x, 0, -z], [x, 0, z], [-x, 0, z]]]);
    case 'column': {
      const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 32);
      g.translate(0, 0.5, 0);
      return g.scale(w, h, d);
    }
    case 'ball': {
      const g = new THREE.SphereGeometry(0.5, 20, 14);
      g.translate(0, 0.5, 0);
      return g.scale(w, h, d);
    }
    case 'ring': { // stands up; you go through it along x
      const tube = Math.min(0.2, w / 2 / Math.max(h, d));
      const g = new THREE.TorusGeometry(0.5 - tube, tube, 10, 32).rotateY(Math.PI / 2);
      g.translate(0, 0.5, 0);
      return g.scale(w / (2 * tube), h, d);
    }
    default: // box, floor
      return boxAt(-x, x, 0, h, -z, z);
  }
}
