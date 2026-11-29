// The bubbles of notes, as page elements over the picture: small and numbered, and one open at a time with its
// conversation. What was written is always set as text, never as HTML. Where a bubble belongs is for the caller to say.
const make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};
const short = (s, most) => {
  const line = s.replace(/\s+/g, ' ').trim();
  return line.length > most ? `${line.slice(0, most - 1)}…` : line;
};
export const NEW = 'new';

/**
 * send(change) saves and resolves, or rejects with an Error to show; change has no number for a new note.
 * opened(key) is called when another bubble opens (null: none is open).
 */
export function createBubbles({ layer, send, opened }) {
  const all = new Map(); // note number, or NEW -> bubble
  let open = null;

  function bubble(key) {
    const b = { key, note: null, busy: false };
    b.chip = make('button', { className: 'chip', type: 'button' });
    b.title = make('h2');
    b.talk = make('div', { className: 'talk' });
    b.text = make('textarea', { rows: 2, maxLength: 4000, placeholder: key === NEW ? 'Write a note. Enter sends it.' : 'Reply. Enter sends it.' });
    b.status = make('p', { className: 'status' });
    b.saved = make('p', { className: 'saved', hidden: true });
    b.send = make('button', { type: 'button', textContent: 'Send' });
    b.done = make('button', { type: 'button' });
    b.remove = make('button', { type: 'button', textContent: 'Delete' });
    b.shut = make('button', { type: 'button', className: 'shut', textContent: '×', title: 'Close (Esc)' });
    b.card = make('div', { className: 'card panel', hidden: true }, b.shut, b.title, b.talk, b.saved, b.text, b.status,
      make('div', { className: 'row' }, b.send, ...(key === NEW ? [] : [b.done, b.remove])));
    b.el = make('div', { className: 'bubble', hidden: true }, b.chip, b.card);
    layer.append(b.el);
    all.set(key, b);

    b.chip.addEventListener('click', () => show(key));
    b.shut.addEventListener('click', () => shut());
    b.send.addEventListener('click', () => say(b));
    b.done.addEventListener('click', () => act(b, { do: b.note.done ? 'reopen' : 'done' }));
    b.remove.addEventListener('click', () => {
      if (!b.sure) { b.sure = true; b.remove.textContent = 'Delete for good?'; return; }
      act(b, { do: 'delete' });
    });
    b.remove.addEventListener('blur', () => unsure(b));
    b.text.addEventListener('keydown', (e) => {
      e.stopPropagation(); // the page's own keys
      if (e.isComposing) return;
      if (e.key === 'Escape') shut();
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); say(b); }
    });
    return b;
  }
  function unsure(b) { b.sure = false; b.remove.textContent = 'Delete'; }
  function drop(b) {
    b.el.remove();
    all.delete(b.key);
    if (open === b.key) { open = null; opened(null); }
  }

  async function act(b, change) {
    if (b.busy) return false;
    b.busy = true;
    b.status.textContent = '';
    for (const x of [b.send, b.done, b.remove]) x.disabled = true;
    try {
      await send(b.key === NEW ? change : { ...change, number: b.key }, b.key);
      return true;
    } catch (e) {
      b.status.textContent = e.message;
      return false;
    } finally {
      b.busy = false;
      unsure(b);
      for (const x of [b.send, b.done, b.remove]) x.disabled = false;
    }
  }
  async function say(b) {
    const text = b.text.value;
    if (!text.trim()) { b.text.focus(); return; }
    const sent = await act(b, { do: b.key === NEW ? 'add' : 'comment', text });
    if (sent && b.text.value === text) b.text.value = '';
  }

  function show(key) {
    if (open === key || !all.has(key)) return;
    shut();
    const b = all.get(key);
    open = key;
    b.el.classList.add('open');
    b.el.hidden = false;
    b.chip.hidden = true;
    b.card.hidden = false;
    opened(key);
    b.talk.scrollTop = b.talk.scrollHeight;
    b.text.focus({ preventScroll: true });
  }
  /** Closes the open bubble. A reply being typed is kept for when it opens again; an unsent new note is dropped. */
  function shut() {
    const b = all.get(open);
    if (!b) return;
    if (b.key === NEW) { drop(b); return; }
    open = null;
    b.el.classList.remove('open');
    b.card.hidden = true;
    b.chip.hidden = false;
    unsure(b);
    opened(null);
  }

  return {
    show,
    shut,
    get open() { return open; },
    /** Something is typed in the open bubble. */
    get typing() { return !!all.get(open)?.text.value.trim(); },
    /** title(note): what it marks. Bubbles of notes not in the list go. */
    update(notes, title, level) {
      const keep = new Set(notes.map((n) => n.number));
      for (const b of [...all.values()]) if (b.key !== NEW && !keep.has(b.key)) drop(b);
      for (const n of notes) {
        const b = all.get(n.number) ?? bubble(n.number);
        const more = b.note?.comments.length !== n.comments.length;
        b.note = n;
        b.el.classList.toggle('done', !!n.done);
        b.chip.replaceChildren(make('b', { textContent: n.number }), ` ${short(n.comments[0].text, 24)}`);
        b.chip.title = title(n);
        b.title.textContent = `${n.number}  ${title(n)}${n.done ? ' (done)' : ''}`;
        b.done.textContent = n.done ? 'Reopen' : 'Done';
        b.talk.replaceChildren(...n.comments.map((c) => make('p', {}, make('b', { textContent: c.by === 'user' ? 'You' : c.by }), ` ${c.text}`)));
        if (more) b.talk.scrollTop = b.talk.scrollHeight;
        b.saved.hidden = !!n.done || n.comments.at(-1).by !== 'user';
        b.saved.textContent = `Saved. Your agent is not told by itself: in its chat, say "read my notes on ${level}", unless it is already waiting for notes.`;
      }
    },
    /** Opens an empty bubble for a place that has just been marked. */
    start(title) {
      const old = all.get(NEW);
      if (old) drop(old);
      bubble(NEW).title.textContent = title;
      show(NEW);
    },
    /** Another title for the note being written. */
    retitle(title) { if (all.has(NEW)) all.get(NEW).title.textContent = title; },
    clear() { for (const b of [...all.values()]) drop(b); },
    /** place(key) -> where it points in window pixels [x, y], or null when that is behind the camera or hidden. */
    layout(place) {
      const w = window.innerWidth, h = window.innerHeight;
      for (const b of all.values()) {
        const at = place(b.key);
        if (b.key !== open) {
          b.el.hidden = !at || at[0] < 0 || at[1] < 0 || at[0] > w || at[1] > h;
          if (!b.el.hidden) b.el.style.transform = `translate(${Math.round(at[0])}px, ${Math.round(at[1])}px)`;
          continue;
        }
        // The open one stays whole inside the window, so that it can be read and written in.
        const cw = b.card.offsetWidth, ch = b.card.offsetHeight, from = at ?? b.last ?? [w / 2, h / 2];
        b.last = from;
        const x = Math.min(Math.max(from[0] - cw / 2, 8), Math.max(8, w - cw - 8));
        const y = Math.min(Math.max(from[1] - ch - 14, 8), Math.max(8, h - ch - 8));
        b.el.hidden = false;
        b.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      }
    },
  };
}
