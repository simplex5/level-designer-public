// Notes on the level you look at: the tools that mark a place, the areas drawn on it, and their bubbles.
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { areaFacts, inArea, readNotes, thin, LIMIT } from './notes.js';
import { createBubbles, NEW } from './bubbles.js';

const COLOR = { open: '#d6187c', done: '#66757f' };
const HINT = {
  area: 'Drag around a place. Right drag and wheel still move the view. Esc cancels.',
  box: 'Drag from corner to corner. Right drag and wheel still move the view. Esc cancels.',
  note: 'Click an object, or any spot. Esc cancels.',
};
const fmt = (n) => String(Math.round(n * 100) / 100);

/**
 * ui: { layer, bar, hint, problem, buttons: { area, box, note, show, done } }
 * aim(event) -> { ray, object: id or null, point: Vector3 or null, up: is that surface level }
 * bounds() -> the level's { width, depth }; node(id) -> an object's node or undefined; boxOf(node) -> its Box3
 */
export function createMarks({ scene, camera, controls, canvas, ui, aim, bounds, node, boxOf, changed }) {
  const group = new THREE.Group();
  scene.add(group);
  const view = { shown: true, done: false };
  const recall = (key, or) => { try { return (localStorage.getItem(`notes.${key}`) ?? or) === 'on'; } catch { return or === 'on'; } };
  const remember = (key, on) => { try { localStorage.setItem(`notes.${key}`, on ? 'on' : 'off'); } catch { /* private window */ } };
  let name = null, data = { next: 1, notes: [] }, token = 0;
  let tool = null, drag = null, draft = null;
  const anchors = new Map();

  // ---- drawing on the picture --------------------------------------------------------------------------------
  function line(points, y, color, closed) {
    const ring = closed ? [...points, points[0]] : points;
    const g = new LineGeometry();
    g.setPositions(ring.flatMap(([x, z]) => [x, y, z]));
    const m = new LineMaterial({ color, linewidth: 3, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
    const l = new Line2(g, m);
    l.renderOrder = 8;
    l.frustumCulled = false;
    return l;
  }
  function areaParts({ points, y }, color, strong) {
    const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
    const fill = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: strong ? 0.34 : 0.16, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    }));
    fill.position.y = y;
    fill.renderOrder = 7;
    return [fill, line(points, y, color, true)];
  }
  function wipe() {
    for (const c of [...group.children]) { group.remove(c); c.geometry.dispose(); c.material.dispose(); }
  }
  const visible = () => data.notes.filter((n) => view.done || !n.done);
  function redraw() {
    wipe();
    group.visible = view.shown || !!tool || !!draft;
    if (view.shown) {
      for (const n of visible()) if (n.kind === 'area') group.add(...areaParts(n, n.done ? COLOR.done : COLOR.open, bubbles.open === n.number));
    }
    if (draft?.kind === 'area') group.add(...areaParts(draft, COLOR.open, true));
    if (drag?.points.length > 1) group.add(line(drag.points, drag.y, COLOR.open, drag.tool === 'box'));
    changed();
  }

  // ---- bubbles -----------------------------------------------------------------------------------------------
  const title = (n) => {
    if (n.kind === 'area') { const a = areaFacts(n.points); return `Area, ${fmt(a.width)} × ${fmt(a.depth)} m`; }
    if (n.kind === 'spot') return `Spot at x ${fmt(n.position[0])}, z ${fmt(n.position[2])}`;
    const o = node(n.object)?.userData.object;
    return o ? o.label ?? o.id : `"${n.object}" is no longer in the level (this is where it was noted)`;
  };
  const anchor = (n) => {
    if (n.kind === 'area') { const { middle } = areaFacts(n.points); return new THREE.Vector3(middle[0], n.y, middle[1]); }
    const there = n.kind === 'object' ? node(n.object) : null;
    if (!there) return new THREE.Vector3().fromArray(n.position);
    const box = boxOf(there);
    return box.isEmpty() ? new THREE.Vector3().fromArray(n.position) : box.getCenter(new THREE.Vector3()).setY(box.max.y);
  };
  const bubbles = createBubbles({
    layer: ui.layer,
    opened(key) {
      if (key !== NEW) draft = null;
      redraw();
    },
    async send(change, key) {
      const about = name;
      let r, said;
      try {
        r = await fetch(`/notes/${encodeURIComponent(about)}`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(key === NEW ? { ...change, mark: draft } : change),
        });
        said = await r.json();
      } catch { throw new Error('Not saved: is npm start running?'); }
      if (!r.ok) throw new Error(`Not saved: ${said.error ?? r.status}`);
      if (about !== name) return;
      token++; // an older reading still under way must not undo this
      const was = key === NEW && bubbles.open === NEW;
      use(said.notes);
      if (was) { bubbles.shut(); bubbles.show(said.number); }
      if (change.do === 'done') bubbles.shut();
      load(name); // an agent may have answered meanwhile
    },
  });

  function use(notes) {
    data = notes;
    ui.problem.hidden = true;
    refresh();
  }
  function refresh() {
    const open = data.notes.filter((n) => !n.done).length, done = data.notes.length - open;
    ui.buttons.show.textContent = `Notes (${open})`;
    ui.buttons.show.setAttribute('aria-pressed', String(view.shown));
    ui.buttons.done.textContent = view.done ? `Hide done (${done})` : `Show done (${done})`;
    ui.buttons.done.hidden = !done;
    anchors.clear();
    // Hidden notes keep their bubble, so that a reply being typed is not lost.
    bubbles.update(data.notes, title, name);
    for (const n of data.notes) anchors.set(n.number, anchor(n));
    redraw();
  }
  async function load(level) {
    const mine = ++token;
    if (level !== name) { // another level: nothing of the last one stays
      cancel();
      bubbles.clear();
      draft = null;
      name = level;
      data = { next: 1, notes: [] };
      refresh();
    }
    let source;
    try {
      const r = await fetch(`/notes/${encodeURIComponent(level)}.json`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`the server answered ${r.status}`);
      source = await r.text();
    } catch (e) {
      if (mine === token) complain(`notes/${level}.json could not be read: ${e.message}`);
      return;
    }
    if (mine !== token) return;
    const { notes, errors } = readNotes(source);
    if (notes) use(notes);
    else complain(`notes/${level}.json has a problem; showing the last good notes\nline ${errors[0].line}: ${errors[0].message}`);
  }
  function complain(text) { ui.problem.textContent = text; ui.problem.hidden = false; }

  // ---- tools -------------------------------------------------------------------------------------------------
  const LEFT = controls.mouseButtons.LEFT, ONE = controls.touches.ONE;
  function pick(next) {
    tool = tool === next ? null : next;
    drag = null;
    controls.mouseButtons.LEFT = tool ? null : LEFT;
    controls.touches.ONE = tool ? null : ONE;
    canvas.style.cursor = tool ? 'crosshair' : '';
    for (const key of ['area', 'box', 'note']) ui.buttons[key].setAttribute('aria-pressed', String(tool === key));
    hint(tool ? HINT[tool] : '');
    if (tool) bubbles.shut();
    redraw();
  }
  function hint(text) { ui.hint.textContent = text; ui.hint.hidden = !text; }
  function cancel() { if (tool) pick(tool); }
  function begin(mark) {
    cancel();
    if (!view.shown) toggle('shown');
    draft = null;
    bubbles.start(`New note: ${title(mark)}`);
    draft = mark;
    redraw();
  }
  function noteObject(id) {
    const there = node(id);
    if (there) begin({ kind: 'object', object: id, position: anchor({ kind: 'object', object: id, position: there.position.toArray() }).toArray() });
  }
  function toggle(key) {
    view[key] = !view[key];
    remember(key, view[key]);
    const now = data.notes.find((n) => n.number === bubbles.open);
    if (now && (!view.shown || (now.done && !view.done))) bubbles.shut();
    refresh();
  }

  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0)), spot = new THREE.Vector3();
  function onPlane(ray, y) {
    plane.constant = -y;
    return ray.intersectPlane(plane, spot);
  }
  /** Where the pointer is on the level surface being drawn on, kept inside the level; null above the horizon. */
  function onGround(ray, y) {
    if (!onPlane(ray, y)) return null;
    const { width, depth } = bounds();
    return [THREE.MathUtils.clamp(spot.x, -width / 2, width / 2), THREE.MathUtils.clamp(spot.z, -depth / 2, depth / 2)];
  }
  function down(e) {
    if (!e.isPrimary) { drag = null; redraw(); return; } // a second finger: that is a pinch
    if (e.button !== 0 || tool === 'note') return;
    const { ray, point, up } = aim(e), y = point && up ? point.y : 0, from = onGround(ray, y);
    if (!from) { hint('That is above the ground: start on the level.'); return; }
    drag = { tool, id: e.pointerId, y, from, points: [from], screen: [[e.clientX, e.clientY]] };
  }
  function move(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const at = onGround(aim(e, true).ray, drag.y);
    if (!at) return;
    drag.screen.push([e.clientX, e.clientY]);
    const [a, b] = drag.from;
    if (drag.tool === 'box') drag.points = [drag.from, [at[0], b], at, [a, at[1]]];
    else if (Math.hypot(at[0] - drag.points.at(-1)[0], at[1] - drag.points.at(-1)[1]) > 1e-3) drag.points.push(at);
    redraw();
  }
  function up(e) {
    if (e.button !== 0 || !e.isPrimary) return;
    if (tool === 'note') {
      const { object, point, ray } = aim(e);
      if (object) { noteObject(object); return; }
      const at = point ?? (onGround(ray, 0) && spot);
      if (at) begin({ kind: 'spot', position: at.toArray() }); else hint('There is nothing there: click on the level.');
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    const { points, screen, y } = drag;
    drag = null;
    const span = (i) => Math.max(...screen.map((p) => p[i])) - Math.min(...screen.map((p) => p[i]));
    let some = points;
    if (points.length >= 3) {
      const a = areaFacts(points), across = Math.hypot(a.width, a.depth);
      for (let most = across * 0.004; some === points || some.length > LIMIT.points / 2; most *= 1.5) some = thin(points, most);
    }
    const a = some.length >= 3 ? areaFacts(some) : null;
    // Too small to be meant, or no area at all.
    if (!a || Math.max(span(0), span(1)) < 12 || a.square < 1e-3 || a.square < a.width * a.depth * 0.02) {
      hint(`That was too small. ${HINT[tool]}`);
      redraw();
      return;
    }
    begin({ kind: 'area', points: some, y });
  }

  canvas.addEventListener('pointercancel', () => { if (drag) { drag = null; redraw(); } });
  view.shown = recall('shown', 'on');
  view.done = recall('done', 'off');
  for (const key of ['area', 'box', 'note']) ui.buttons[key].addEventListener('click', () => { pick(key); ui.buttons[key].blur(); });
  ui.buttons.show.addEventListener('click', () => { toggle('shown'); ui.buttons.show.blur(); });
  ui.buttons.done.addEventListener('click', () => { toggle('done'); ui.buttons.done.blur(); });

  const at = new THREE.Vector3();
  return {
    load,
    refresh,
    noteObject,
    cancel,
    bubbles,
    down,
    move,
    up,
    get tool() { return tool; },
    get notes() { return data; },
    get draft() { return draft; },
    /** A click on the level that hit no object; true when it opened the bubble of an area. */
    tap({ ray }) {
      const under = view.shown ? visible().filter((n) => n.kind === 'area' && onPlane(ray, n.y) && inArea(n.points, spot.x, spot.z)) : [];
      under.sort((a, b) => areaFacts(a.points).square - areaFacts(b.points).square);
      if (under.length) bubbles.show(under[0].number);
      else if (!bubbles.typing) bubbles.shut();
      return under.length > 0;
    },
    layout() {
      bubbles.layout((key) => {
        const mark = key === NEW ? draft : data.notes.find((n) => n.number === key);
        if (!mark || (key !== NEW && (!view.shown || (mark.done && !view.done)))) return null;
        at.copy(key === NEW ? anchor(mark) : anchors.get(key));
        if (at.clone().applyMatrix4(camera.matrixWorldInverse).z > -1e-3) return null;
        at.project(camera);
        return [((at.x + 1) / 2) * window.innerWidth, ((1 - at.y) / 2) * window.innerHeight];
      });
    },
    /** Numbers for the view from above. */
    labels() {
      return view.shown ? visible().map((n) => ({ text: String(n.number), x: anchors.get(n.number).x, z: anchors.get(n.number).z, done: !!n.done })) : [];
    },
  };
}
