// Changing the floors in levels/<level>.json on disk, for the page. The file belongs to whoever edits it: a change asked
// for on an older version than the one on disk is refused, and the last changes made here can be undone.
import { randomInt } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { changeFloors, mark } from '../src/floors.js';

export class Changed extends Error {
  constructor() { super('The level file was changed meanwhile: look at it as it is now, and try again.'); }
}
const undo = new Map(); // level -> [{ before, after: the mark of what it became }]
const MOST = 30;
const busy = new Map();
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
/** Four random letters, never used before in all likelihood: a note finds its floor by it. */
const newId = () => Array.from({ length: 4 }, () => String.fromCharCode(97 + randomInt(26))).join('');
/** The size of an object's asset, from the catalogue: how high it is when it gives no size itself. */
async function sizes(root) {
  let catalogue = {};
  try { catalogue = JSON.parse(await readFile(path.join(root, 'assets', 'catalogue.json'), 'utf8')); } catch { /* none, or broken: the page shows a box then */ }
  return (o) => (Object.hasOwn(catalogue, o.asset ?? '') ? catalogue[o.asset].size : undefined);
}

async function save(file, text, was) {
  const temp = `${file}.new`;
  await writeFile(temp, text);
  try {
    for (let tries = 0; ; tries++) { // on Windows a file being read cannot be replaced for a moment
      if (mark(await readFile(file, 'utf8')) !== was) throw new Changed();
      try { await rename(temp, file); return; } catch (e) {
        if (tries > 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
        await wait(30);
      }
    }
  } catch (e) { await rm(temp, { force: true }); throw e; }
}

/** The changes that can still be undone: none once the file is no longer what the last one made it. */
const still = (name, now) => { const past = undo.get(name) ?? []; return past.at(-1)?.after === now ? past : []; };
/** How many changes made on the page can be undone on this text of the level: the page is told with every level it reads. */
export const undoLeft = (name, text) => still(name, mark(text)).length;

/** One change (see changeFloors), or { do: "undo" }; was: the mark of the text on the page -> { said, undo: how many there are }. */
export function changeLevel(root, name, { was, ...change }) {
  const run = async () => {
    const file = path.join(root, 'levels', `${name}.json`), text = await readFile(file, 'utf8'), now = mark(text), past = still(name, now);
    if (was !== now) throw new Changed();
    if (change.do === 'undo') {
      const last = past.at(-1);
      if (!last) { const some = undo.get(name)?.length; undo.delete(name); throw new Error(some ? 'The level file was changed since: that cannot be undone here.' : 'There is nothing to undo.'); }
      await save(file, last.before, now);
      undo.set(name, past.slice(0, -1));
      return { undo: past.length - 1 };
    }
    const { text: next, said } = changeFloors(text, change, newId, await sizes(root));
    if (next === text) return { said, undo: past.length };
    await save(file, next, now);
    undo.set(name, [...past, { before: text, after: mark(next) }].slice(-MOST));
    return { said, undo: undo.get(name).length };
  };
  const mine = (busy.get(name) ?? Promise.resolve()).then(run, run); // one after another
  busy.set(name, mine.catch(() => {}));
  return mine;
}
