// The panel that adds a floor on top of a level and takes the top one out. Nothing is typed: where a floor goes is
// worked out from the level (next() in floors.js), and the panel says where that is.
import { baseOf, floorHeights, floorOf } from './level.js';
import { next } from './floors.js';

const make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};
const fmt = (n) => String(Math.round(n * 100) / 100);
const objects = (n) => (n ? `${n} object${n === 1 ? '' : 's'}` : 'nothing on it yet');

/**
 * level(): the level on the page, focus(): the floor in focus, sizeOf(object): the size of its asset,
 * send(change): saves it -> { undo, said }, or rejects with an Error to show; focusOn(number)
 */
export function createFloorPanel({ panel, button, level, focus, send, focusOn, sizeOf }) {
  let on = false, busy = false, wrong = '', done = '', undo = 0, sure = false, name = null;

  async function act(change) {
    if (busy) return;
    busy = true;
    wrong = done = '';
    sure = false;
    render();
    const about = name;
    try {
      const r = await send(change);
      if (about === name) { undo = r.undo; done = r.said ?? ''; }
    } catch (e) { if (about === name) wrong = e.message; }
    busy = false;
    render();
  }
  const push = (text, title, click, more = {}) => {
    const b = make('button', { type: 'button', textContent: text, title, disabled: busy, ...more });
    b.addEventListener('click', click);
    return b;
  };
  /** Where Add floor puts the next one, in words. */
  const where = (l) => {
    const at = next(l, sizeOf);
    return `${fmt(at.y)} m${at.name ? `, on top of ${at.name}` : ''}`;
  };
  const add = () => push('Add floor', 'Puts one more floor on top of the highest thing in the level', () => act({ do: 'add' }));

  function none(l) {
    return [
      make('p', { textContent: `This level has no floors. Add floor puts one at ${where(l)}: the highest thing here. Everything there is now becomes Floor 1; nothing is moved or cut.` }),
      make('div', { className: 'row' }, add()),
    ];
  }
  function rows(l) {
    const heights = floorHeights(l), n = l.floors.length;
    const shown = (l.objects ?? []).map((o) => o.floor ?? floorOf(heights, baseOf(o))), has = (k) => shown.filter((f) => f === k).length;
    const listed = (l.objects ?? []).filter((o) => o.floor === n).length, above = has(n + 1);
    const row = (f, i) => {
      const k = i + 1;
      const look = push(`Floor ${k}`, 'Look at this floor', () => { focusOn(focus() === k ? 0 : k); render(); }, { className: 'name' });
      look.setAttribute('aria-pressed', String(focus() === k));
      return make('div', { className: 'row' }, look, make('span', { className: 'many', textContent: `${fmt(f.start)} to ${fmt(f.end)} m · ${objects(has(k))}` }));
    };
    const out = push(sure ? `Take out floor ${n} with its ${listed} object${listed === 1 ? '' : 's'}?` : `Take out floor ${n}`,
      'Takes the top floor out, with what is listed on it; what stands on top of it comes down, the floors under it stay as they are', () => {
        if (!sure && listed) { sure = true; render(); return; }
        act({ do: 'remove' });
      }, { disabled: busy || n === 1 });
    return [
      ...(above ? [make('p', { className: 'many', textContent: `Above floor ${n}: ${objects(above)}` })] : []),
      ...l.floors.map(row).reverse(),
      make('p', { textContent: `Add floor puts the next one at ${where(l)}. Nothing is moved or cut.` }),
      make('div', { className: 'row' }, add(), out, push('No floors', 'The level has no floors any more; everything stays where it is', () => act({ do: 'clear' }))),
    ];
  }
  function render() {
    const l = level();
    button.hidden = !l;
    button.setAttribute('aria-pressed', String(on));
    panel.hidden = !on || !l;
    if (panel.hidden) return;
    panel.replaceChildren(
      push('×', 'Close', () => { on = false; render(); }, { className: 'shut', disabled: false }),
      make('h2', { textContent: 'Floors' }), ...(l.floors ? rows(l) : none(l)),
      ...(undo ? [make('div', { className: 'row' }, push('Undo', 'Takes back the last change made here', () => act({ do: 'undo' })))] : []),
      ...(done ? [make('p', { className: 'said', textContent: done })] : []),
      ...(wrong ? [make('p', { className: 'status', textContent: wrong })] : []),
    );
  }
  button.addEventListener('click', () => { on = !on; wrong = ''; sure = false; render(); button.blur(); });
  return {
    render,
    /** Another level is on the page, or the same one was saved. left: how many changes made here the server can still undo. */
    shown(level, left) {
      if (level !== name) { name = level; wrong = done = ''; busy = false; }
      undo = left;
      sure = false;
      render();
    },
  };
}
