// The ground of a level: flat, or a grid of heights spread evenly over its bounds (first row the back edge, -z; first
// value of a row the left edge, -x), each point with a color when the level paints it.
import * as THREE from 'three';
import { groundAt } from './level.js';

export { groundAt as heightAt };

/** { top, skirt, rim }: the surface, the sides down to 0 (null for a flat ground), and the outline. */
export function groundGeometry({ bounds, ground }) {
  const { width, depth } = bounds, H = ground?.heights;
  if (!H) {
    const top = new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2);
    return { top, skirt: null, rim: new THREE.EdgesGeometry(top) };
  }
  const rows = H.length, cols = H[0].length, low = H.reduce((m, row) => row.reduce((k, h) => Math.min(k, h), m), 0);
  const P = [], C = [], I = [], c = new THREE.Color();
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      P.push((i / (cols - 1) - 0.5) * width, H[j][i], (j / (rows - 1) - 0.5) * depth);
      if (ground.paint) c.set(ground.paint.colors[Number(ground.paint.rows[j][i])]).toArray(C, C.length);
      if (i + 1 === cols || j + 1 === rows) continue;
      const a = j * cols + i, b = a + 1, d = a + cols, e = d + 1;
      I.push(a, d, b, b, d, e);
    }
  }
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  if (C.length) top.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  top.setIndex(I);
  top.computeVertexNormals();
  // Once around: back, right, front, left.
  const ring = [];
  for (let i = 0; i < cols; i++) ring.push(i);
  for (let j = 1; j < rows; j++) ring.push(j * cols + cols - 1);
  for (let i = cols - 2; i >= 0; i--) ring.push((rows - 1) * cols + i);
  for (let j = rows - 2; j >= 0; j--) ring.push(j * cols);
  const S = [], R = [], at = (k) => P.slice(k * 3, k * 3 + 3);
  for (let k = 0; k + 1 < ring.length; k++) {
    const a = at(ring[k]), b = at(ring[k + 1]), a0 = [a[0], low, a[2]], b0 = [b[0], low, b[2]];
    S.push(...a, ...b, ...b0, ...a, ...b0, ...a0);
    R.push(...a, ...b, ...a0, ...b0);
  }
  const skirt = new THREE.BufferGeometry(), rim = new THREE.BufferGeometry();
  skirt.setAttribute('position', new THREE.Float32BufferAttribute(S, 3));
  skirt.computeVertexNormals();
  rim.setAttribute('position', new THREE.Float32BufferAttribute(R, 3));
  return { top, skirt, rim };
}
