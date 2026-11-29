// Camera framing from the level's bounds. Adapted from vendor/diorama/templates/camera.js (MIT): the
// fixed points and the 5-to-300 distance search are replaced by an exact answer for any size.
import * as THREE from 'three';

export const VIEW = {
  fov: 35, azimuth: (45 * Math.PI) / 180, elevation: (36 * Math.PI) / 180,
  fillX: 0.92, fillY: 0.86,
};

/** The whole level, or only from bottom to top (one floor). */
export function levelBox(bounds, bottom = 0, top = bounds.height) {
  return new THREE.Box3(
    new THREE.Vector3(-bounds.width / 2, bottom, -bounds.depth / 2),
    new THREE.Vector3(bounds.width / 2, top, bounds.depth / 2));
}

export function corners(box) {
  const out = [];
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) out.push(new THREE.Vector3(x, y, z));
    }
  }
  return out;
}

/** The reset view: the whole box on screen. */
export function frame(box, aspect) {
  const ce = Math.cos(VIEW.elevation);
  const dir = new THREE.Vector3(ce * Math.sin(VIEW.azimuth), Math.sin(VIEW.elevation), ce * Math.cos(VIEW.azimuth));
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right);
  const tan = Math.tan((VIEW.fov * Math.PI) / 360);
  const target = box.getCenter(new THREE.Vector3());
  const flat = new THREE.Vector3(dir.x, 0, dir.z).normalize();
  let distance;
  // Each round: the distance that fits, then slide the target so that top and bottom margins even out.
  for (let round = 0; round < 12; round++) {
    const points = corners(box).map((c) => c.sub(target));
    distance = 1;
    for (const c of points) {
      distance = Math.max(distance,
        c.dot(dir) + Math.abs(c.dot(right)) / (tan * aspect * VIEW.fillX),
        c.dot(dir) + Math.abs(c.dot(up)) / (tan * VIEW.fillY));
    }
    if (round === 11) break;
    const ys = points.map((c) => c.dot(up) / ((distance - c.dot(dir)) * tan));
    const middle = (Math.max(...ys) + Math.min(...ys)) / 2;
    target.addScaledVector(flat, (-middle * tan * distance * 0.7) / Math.sin(VIEW.elevation));
  }
  return { target, distance, position: target.clone().addScaledVector(dir, distance) };
}

/** Near and far for where the camera is now: nothing in the level is cut off at any zoom. */
export function clipRange(position, box) {
  const far = Math.max(...corners(box).map((c) => c.distanceTo(position)));
  // 0.6: the near plane is flat, so the corners of a wide window reach further than the middle.
  return { near: Math.max(0.05, box.distanceToPoint(position) * 0.6), far: far * 1.05 + 1 };
}

/** Grid spacing for a viewing distance: 1, 10, 100... metres (0.1 up close). */
export function gridStep(distance) {
  return Math.max(0.1, 10 ** Math.floor(Math.log10(Math.max(0.01, distance) / 6)));
}
