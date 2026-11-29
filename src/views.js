// The two flat pictures at the top right: the level from above and from one side, true to scale, with rulers.
// They are drawn only when the level, the selection or the window changes, never per camera move.
import * as THREE from 'three';

const PAD = { left: 50, top: 36, right: 14, bottom: 12 };

/** 1, 2 or 5 times a power of ten, so that ruler marks are at least `gap` pixels apart. */
export function tickStep(pixelsPerMetre, gap) {
  const least = gap / pixelsPerMetre;
  const ten = 10 ** Math.floor(Math.log10(least));
  return [1, 2, 5, 10].map((k) => k * ten).find((s) => s >= least * (1 - 1e-9));
}

/** Ruler marks from a to b (a < b), on whole multiples of the step. */
export function ticks(a, b, step) {
  const out = [];
  for (let i = Math.ceil(a / step - 1e-6); i * step <= b + step * 1e-6; i++) out.push(Number((i * step).toPrecision(12)));
  return out;
}

/** Pixels per metre that fit a picture of w x h metres into the room given. */
export function fitScale(w, h, maxW, maxH) {
  return Math.min(maxW / w, maxH / h);
}

// What runs to the right and up in each picture: axis, and whether it runs backwards.
const LOOKS = {
  top: { dir: [0, -1, 0], up: [0, 0, -1], across: ['x', 1], along: ['z', -1] },
  front: { dir: [0, 0, -1], up: [0, 1, 0], across: ['x', 1], along: ['y', 1] },
  back: { dir: [0, 0, 1], up: [0, 1, 0], across: ['x', -1], along: ['y', 1] },
  left: { dir: [1, 0, 0], up: [0, 1, 0], across: ['z', 1], along: ['y', 1] },
  right: { dir: [-1, 0, 0], up: [0, 1, 0], across: ['z', -1], along: ['y', 1] },
};

/** How the level lies in a picture. box: everything shown; bounds: what the dimensions measure. */
export function layout(look, box, bounds, maxW, maxH) {
  const { across, along } = LOOKS[look];
  const w = box.max[across[0]] - box.min[across[0]], h = box.max[along[0]] - box.min[along[0]];
  const scale = fitScale(w, h, maxW, maxH);
  const toX = (v) => (across[1] > 0 ? v - box.min[across[0]] : box.max[across[0]] - v) * scale;
  const toY = (v) => (along[1] > 0 ? box.max[along[0]] - v : v - box.min[along[0]]) * scale;
  return {
    w: w * scale, h: h * scale, scale, toX, toY,
    across: { axis: across[0], min: bounds.min[across[0]], max: bounds.max[across[0]] },
    along: { axis: along[0], min: bounds.min[along[0]], max: bounds.max[along[0]] },
  };
}

const BOLD = '600 12px system-ui, sans-serif';
const alongText = ({ along }) => `${short(along.max - along.min)} m${along.axis === 'y' ? ' high' : ''}`;
/** Where the rotated total sits: its middle and half its length, in pixels below the picture's top edge. */
function alongPlace(g, l) {
  g.font = BOLD;
  const half = g.measureText(alongText(l)).width / 2 + 4;
  // A low, wide level: the text is longer than the picture is tall, so it may slide down.
  return { half, middle: Math.max((l.toY(l.along.min) + l.toY(l.along.max)) / 2, half - PAD.top) };
}
const short = (n) => String(Math.round(n * 100) / 100);

function rulers(g, look, l) {
  const { across, along } = l;
  g.save();
  g.translate(PAD.left, PAD.top);
  g.font = '11px system-ui, sans-serif';
  g.lineWidth = 1;
  g.strokeStyle = '#3c464e';
  g.fillStyle = '#1c2227';
  const line = (x0, y0, x1, y1) => { g.beginPath(); g.moveTo(Math.round(x0) + 0.5, Math.round(y0) + 0.5); g.lineTo(Math.round(x1) + 0.5, Math.round(y1) + 0.5); g.stroke(); };

  // Across the top.
  const [x0, x1] = [l.toX(across.min), l.toX(across.max)].sort((a, b) => a - b);
  line(x0, -5, x1, -5);
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  for (const v of ticks(across.min, across.max, tickStep(l.scale, 38))) {
    line(l.toX(v), -9, l.toX(v), -5);
    g.fillText(short(v), l.toX(v), -11);
  }
  // Down the left.
  const [y0, y1] = [l.toY(along.min), l.toY(along.max)].sort((a, b) => a - b);
  line(-5, y0, -5, y1);
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  for (const v of ticks(along.min, along.max, tickStep(l.scale, 18))) {
    line(-9, l.toY(v), -5, l.toY(v));
    g.fillText(short(v), -11, l.toY(v));
  }
  // The totals.
  g.font = BOLD;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.fillText(`${short(across.max - across.min)} m`, (x0 + x1) / 2, -24);
  g.translate(-PAD.left + 13, alongPlace(g, l).middle);
  g.rotate(-Math.PI / 2);
  g.fillText(alongText(l), 0, 0);
  g.restore();
}

/**
 * panels: { top: {button, panel, canvas}, side: {button, panel, canvas, select} }
 * render(camera, w, h, step, whole) draws the scene flat into the lower left w x h pixels of the main canvas; whole: every
 * floor, whichever is in focus. floors() -> { starts: heights or null, focus: the floor in focus, 0 for all }
 */
export function createViews({ panels, source, pixelRatio, render, flat, boxes, floors, labels, changed }) {
  const camera = new THREE.OrthographicCamera();
  const remember = (key, value) => { try { localStorage.setItem(`views.${key}`, value); } catch { /* private window */ } };
  const recall = (key) => { try { return localStorage.getItem(`views.${key}`); } catch { return null; } };
  const open = { top: false, side: false };

  function set(name, on) {
    open[name] = on;
    panels[name].panel.hidden = !on;
    panels[name].button.setAttribute('aria-pressed', String(on));
    remember(name, on ? 'on' : 'off');
    changed();
  }
  for (const name of ['top', 'side']) {
    set(name, recall(name) === 'on');
    panels[name].button.addEventListener('click', () => set(name, !open[name]));
  }
  const side = panels.side.select;
  if (Object.hasOwn(LOOKS, recall('from') ?? '') && recall('from') !== 'top') side.value = recall('from');
  side.addEventListener('change', () => { remember('from', side.value); side.blur(); changed(); });

  function paint(name, look) {
    const { box, bounds } = boxes();
    const canvas = panels[name].canvas, ratio = pixelRatio();
    const room = Math.max(90, Math.min(330, window.innerWidth * 0.3));
    const tall = Math.max(60, (window.innerHeight - 330) / 2 - PAD.top - PAD.bottom);
    const l = layout(look, box, bounds, room, tall);
    const w = Math.max(1, Math.round(l.w)), h = Math.max(1, Math.round(l.h));

    const { dir, up } = LOOKS[look];
    const middle = box.getCenter(new THREE.Vector3());
    const reach = box.min.distanceTo(box.max) / 2 + 1;
    camera.up.fromArray(up);
    camera.position.copy(middle).addScaledVector(new THREE.Vector3().fromArray(dir), -reach);
    camera.lookAt(middle);
    Object.assign(camera, {
      left: -l.w / l.scale / 2, right: l.w / l.scale / 2, top: l.h / l.scale / 2, bottom: -l.h / l.scale / 2, near: 0, far: reach * 2,
    });
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    render(camera, w, h, tickStep(l.scale, 18), look !== 'top');

    const cssW = PAD.left + w + PAD.right, g = canvas.getContext('2d');
    const { half, middle: label } = alongPlace(g, l);
    const cssH = Math.ceil(PAD.top + Math.max(h + PAD.bottom, label + half));
    canvas.width = Math.round(cssW * ratio);
    canvas.height = Math.round(cssH * ratio);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    const sw = Math.round(w * ratio), sh = Math.round(h * ratio);
    g.drawImage(source, 0, source.height - sh, sw, sh, Math.round(PAD.left * ratio), Math.round(PAD.top * ratio), sw, sh);
    g.scale(ratio, ratio);
    if (look !== 'top' && flat()) { // a flat ground is seen edge on: draw it
      g.fillStyle = '#3c464e';
      g.fillRect(PAD.left, Math.round(PAD.top + l.toY(0)) - 1, w, 2);
    }
    if (look !== 'top') floorLines(g, l, w);
    if (look === 'top') { // the numbers of notes
      g.save();
      g.translate(PAD.left, PAD.top);
      g.font = BOLD;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (const { text, x, z, done } of labels()) {
        const half = g.measureText(text).width / 2 + 5;
        g.fillStyle = done ? '#66757f' : '#d6187c';
        g.beginPath();
        g.roundRect(l.toX(x) - half, l.toY(z) - 8, half * 2, 16, 8);
        g.fill();
        g.fillStyle = '#fff';
        g.fillText(text, l.toX(x), l.toY(z) + 0.5);
      }
      g.restore();
    }
    rulers(g, look, l);
  }

  /** Where each floor starts, in a side view. */
  function floorLines(g, l, w) {
    const { starts, focus } = floors();
    if (!starts) return;
    g.save();
    g.translate(PAD.left, PAD.top);
    g.font = BOLD;
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    starts.forEach((y, i) => {
      const on = i + 1 === focus, at = Math.round(l.toY(y));
      g.fillStyle = on ? '#2b5d7d' : '#66757f';
      g.fillRect(0, at - (on ? 1 : 0), w, on ? 2 : 1);
      if (i + 1 === starts.length) return; // the top line starts no floor
      const end = l.toY(starts[i + 1]);
      if (!on && at - end < 14) return; // no room to write
      const text = `Floor ${i + 1}`, wide = g.measureText(text).width + 8, middle = (at + end) / 2;
      g.fillStyle = on ? '#2b5d7d' : 'rgba(255,255,255,.85)';
      g.fillRect(w - wide, middle - 7, wide, 14);
      g.fillStyle = on ? '#fff' : '#1c2227';
      g.fillText(text, w - 4, middle + 0.5);
    });
    g.restore();
  }

  return {
    open,
    any: () => open.top || open.side,
    draw() {
      if (open.top) paint('top', 'top');
      if (open.side) paint('side', side.value);
    },
  };
}
