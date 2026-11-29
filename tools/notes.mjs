// npm run notes: what the person wrote on a level, and answering it. For any agent; the page need not be running.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLevel, floorGone, floorHeights, floorIds, floorsName, floorsOf, noteFloors, noteHeight } from '../src/level.js';
import { areaFacts, touches } from '../src/notes.js';
import { changeNotes, levelNames, notesOf } from './notes-file.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HELP = `npm run notes                                         open notes of every level
npm run notes -- list <level> [--all]                 one level; --all shows done ones too
npm run notes -- reply <level> <number> "text" --as <your name>
npm run notes -- wait <level> [--for <minutes>]       until an open note's last word is the person's (30 minutes at most)`;
// Said by the tool, so that whichever agent runs it passes it on.
const REMINDER = `
Tell the person how notes work: a note on the page is only saved. It does not wake an agent. To get an answer they say
"read my notes on <level>" in your chat, or ask you to wait for notes. Only they mark a note done, on the page.`;
const AGAIN = `
Answer with: npm run notes -- reply <level> <number> "text" --as <your name>
Then run wait again if the person wants to go on; otherwise tell them you have stopped waiting.`;
const fmt = (n) => String(Math.round(n * 100) / 100);
const stop = (m, code = 1) => { console.error(m); process.exit(code); };
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');
const spot = ([x, y, z]) => `x ${fmt(x)}, y ${fmt(y)}, z ${fmt(z)}`;

function describe(note, level, catalogue) {
  const objects = level?.objects ?? [], floors = floorHeights(level), ids = floorIds(level);
  const sizeOf = (p) => (Object.hasOwn(catalogue, p.asset ?? '') ? catalogue[p.asset].size : undefined);
  const about = note.kind === 'object' ? objects.find((p) => p.id === note.object) : undefined;
  const span = noteFloors(floors, ids, note, about, about && sizeOf(about));
  const on = span ? `, ${floorsName(floors, span).replace('Floor', 'floor')}${floorGone(ids, note) ? ' (the floor it was written on is gone)' : ''}` : '';
  const y = note.kind === 'object' ? 0 : noteHeight(floors, ids, note);
  if (note.kind === 'area') {
    const a = areaFacts(note.points);
    const reaches = (p) => { const f = floorsOf(floors, p, sizeOf(p)); return !f || (f[0] <= span[0] && span[0] <= f[1]); };
    const inside = objects.filter((p) => reaches(p) && touches(note.points, p, catalogue)).map((p) => p.id);
    const more = inside.length > 60 ? ` and ${inside.length - 60} more` : '';
    return [
      `area ${fmt(a.width)} x ${fmt(a.depth)} m (${fmt(a.square)} m2), x ${fmt(a.min[0])} to ${fmt(a.max[0])}, z ${fmt(a.min[1])} to ${fmt(a.max[1])}, y ${fmt(y)}${on}`,
      `objects in it: ${level ? (inside.slice(0, 60).join(', ') || 'none') + more : 'unknown, the level file has a problem (npm run check)'}`,
    ];
  }
  if (note.kind === 'spot') return [`spot at ${spot([note.position[0], y, note.position[2]])}${on}`];
  const o = about, all = o && floorsOf(floors, o, sizeOf(o));
  const part = all && all[0] < all[1] && span[0] === span[1] ? ` (it reaches through ${floorsName(floors, all).replace('Floor', 'floor')})` : '';
  if (!o) return [`object "${note.object}", ${level ? 'no longer in the level' : 'the level file has a problem (npm run check)'}; noted at ${spot(note.position)}${on}`];
  return [`object "${note.object}"${o.label ? ` (${o.label})` : ''}, now at ${spot(o.position)}${on}${part}`];
}
function print(name, some) {
  let catalogue = {};
  try { catalogue = JSON.parse(read('assets/catalogue.json')); } catch { /* sizes of assets are then unknown */ }
  const { level } = readLevel(read(`levels/${name}.json`));
  console.log(`${name}: ${some.length} note${some.length === 1 ? '' : 's'}`);
  for (const n of some) {
    const [first, ...rest] = describe(n, level, catalogue);
    console.log(`\n  ${n.number}${n.done ? ' (done)' : ''}: ${first}`);
    for (const l of rest) console.log(`     ${l}`);
    for (const c of n.comments) console.log(`     ${c.by}, ${c.at}: ${c.text.split('\n').join('\n       ')}`);
  }
}

const args = process.argv.slice(2);
function option(name) {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const [, v] = args.splice(i, 2);
  if (v === undefined) stop(`${name} needs a value.\n${HELP}`);
  return v;
}
const as = (option('--as') ?? 'agent').trim(), minutes = Number(option('--for') ?? 30);
const all = args.includes('--all');
if (all) args.splice(args.indexOf('--all'), 1);
const [what, name, number, text] = args;
const known = () => {
  const levels = levelNames(ROOT);
  if (!levels.includes(name)) stop(`There is no level "${name ?? ''}". Levels: ${levels.join(', ')}`);
};
const openNotes = async (n) => (await notesOf(ROOT, n)).notes.filter((x) => !x.done);

try {
  if (what === undefined) {
    let some = 0;
    for (const n of levelNames(ROOT)) {
      const o = await openNotes(n);
      if (o.length) { print(n, o); console.log(''); some += o.length; }
    }
    if (!some) console.log('No open notes.');
    console.log(REMINDER);
  } else if (what === 'list') {
    known();
    print(name, all ? (await notesOf(ROOT, name)).notes : await openNotes(name));
    console.log(REMINDER);
  } else if (what === 'reply') {
    known();
    if (as.toLowerCase() === 'user') stop('"user" is the person at the page; reply under another name.');
    if (args.length !== 4) stop(`Put the text in quotes.\n${HELP}`);
    await changeNotes(ROOT, name, { do: 'comment', number: Number(number), text }, as);
    console.log(`Replied to note ${number} on ${name} as ${as}.`);
  } else if (what === 'wait') {
    known();
    if (!(minutes > 0)) stop('--for needs a number of minutes above 0.');
    const end = Date.now() + minutes * 60000;
    for (;;) {
      const some = (await openNotes(name)).filter((n) => n.comments.at(-1).by === 'user');
      if (some.length) { print(name, some); console.log(AGAIN); break; }
      if (Date.now() >= end) stop(`Nothing new on ${name} in ${fmt(minutes)} minutes. Tell the person you have stopped waiting, or wait again.`, 2);
      await new Promise((r) => { setTimeout(r, 500); });
    }
  } else stop(HELP);
} catch (e) { stop(e.message); }
