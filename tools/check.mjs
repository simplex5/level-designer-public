// npm run check [levels/a.json ...]: names the line and the reason for everything wrong. No file: all levels and notes.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { floorHeights, readLevel, topOf } from '../src/level.js';
import { readNotes } from '../src/notes.js';
import { levelNames, notedNames } from './notes-file.mjs';

const files = process.argv.length > 2 ? process.argv.slice(2)
  : [...levelNames('.').map((n) => `levels/${n}.json`), ...notedNames('.').map((n) => `notes/${n}.json`)];
const few = (ids) => `${ids.slice(0, 8).join(', ')}${ids.length > 8 ? ` and ${ids.length - 8} more` : ''}`;
/**
 * In a level with floors: what is listed in none of them, since that stays behind when a floor changes. Not when no floor
 * lists anything: those floors were added on the page, where all there was became floor 1 and stayed in the level's own list.
 */
function outside(level) {
  if (!level?.floors) return '';
  const ids = level.objects.filter((o) => !o.floor).map((o) => o.id);
  if (ids.length === level.objects.length) return ids.length ? "; floors with nothing listed in them: every object is in the level's own list, measured from 0" : '';
  return ids.length ? `; in no floor, so measured from 0 and left where they are when a floor changes: ${few(ids)}` : '';
}
/** And what has a height of its own that goes through its floor's ceiling: mostly a floor made too low for it. */
function through(level, source) {
  if (!level?.floors) return '';
  let catalogue = {};
  try { catalogue = JSON.parse(readFileSync('assets/catalogue.json', 'utf8')); } catch { /* sizes of assets are then unknown */ }
  const named = new Set(JSON.parse(source).floors.flatMap((f) => f.objects ?? []).filter((o) => Array.isArray(o.size?.[1])).map((o) => o.id));
  const heights = floorHeights(level), sizeOf = (o) => (Object.hasOwn(catalogue, o.asset ?? '') ? catalogue[o.asset].size : undefined);
  const ids = level.objects.filter((o) => o.floor < heights.length && !named.has(o.id) && topOf(o, sizeOf(o)) > heights[o.floor] + 0.02).map((o) => o.id);
  return ids.length ? `; higher than their floor, and no floor is named in their height: ${few(ids)}` : '';
}
let bad = 0;
for (const f of files) {
  const read = path.basename(path.dirname(path.resolve(f))) === 'notes' ? readNotes : readLevel, source = readFileSync(f, 'utf8');
  const { errors, level } = read(source);
  for (const e of errors) console.log(`${f}:${e.line}: ${e.message}`);
  if (errors.length) bad++; else console.log(`${f}: ok${outside(level)}${through(level, source)}`);
}
process.exitCode = bad ? 1 : 0;
