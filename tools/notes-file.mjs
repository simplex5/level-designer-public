// Reading and changing notes/<level>.json on disk. The server and the notes command both use this, and may run at the
// same time: a lock file keeps one from overwriting what the other has just saved.
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { EMPTY, applyChange, format, readNotes } from '../src/notes.js';

export class BrokenNotes extends Error {
  constructor(name, errors) {
    super(`notes/${name}.json line ${errors[0].line}: ${errors[0].message}`);
    this.errors = errors;
  }
}
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const names = (dir) => readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();

export const levelNames = (root) => names(path.join(root, 'levels'));
export const notedNames = (root) => (existsSync(path.join(root, 'notes')) ? names(path.join(root, 'notes')) : []);
const file = (root, name) => path.join(root, 'notes', `${name}.json`);

/** The file's text; that of an empty one when there is none yet. */
export async function notesText(root, name) {
  try { return await readFile(file(root, name), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return format(EMPTY);
    throw e;
  }
}
export async function notesOf(root, name) {
  const { notes, errors } = readNotes(await notesText(root, name));
  if (!notes) throw new BrokenNotes(name, errors);
  return notes;
}

async function locked(root, name, work) {
  const lock = path.join(root, 'notes', `.${name}.lock`);
  await mkdir(path.dirname(lock), { recursive: true });
  for (let tries = 0; ; tries++) {
    try { await (await open(lock, 'wx')).close(); break; } catch (e) {
      if (!['EEXIST', 'EPERM'].includes(e.code)) throw e;
      const since = (await stat(lock).catch(() => null))?.mtimeMs ?? Date.now();
      if (Date.now() - since > 10000) { await rm(lock, { force: true }); continue; } // left behind by something that stopped
      if (tries > 100) throw new Error('the notes file stayed busy');
      await wait(30);
    }
  }
  try { return await work(); } finally { await rm(lock, { force: true }); }
}

/** Applies one change (see applyChange). A broken file is never overwritten: BrokenNotes is thrown. */
export function changeNotes(root, name, change, by) {
  return locked(root, name, async () => {
    const result = applyChange(await notesOf(root, name), change, { by, at: new Date().toISOString() });
    const temp = path.join(root, 'notes', `.${name}.new`);
    await writeFile(temp, format(result.notes));
    for (let tries = 0; ; tries++) { // on Windows a file being read cannot be replaced for a moment
      try { await rename(temp, file(root, name)); break; } catch (e) {
        if (tries > 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
        await wait(30);
      }
    }
    return result;
  });
}
