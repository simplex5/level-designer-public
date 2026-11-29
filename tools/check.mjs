// npm run check [levels/a.json ...]: names the line and the reason for everything wrong. No file: all levels and notes.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { readLevel } from '../src/level.js';
import { readNotes } from '../src/notes.js';
import { levelNames, notedNames } from './notes-file.mjs';

const files = process.argv.length > 2 ? process.argv.slice(2)
  : [...levelNames('.').map((n) => `levels/${n}.json`), ...notedNames('.').map((n) => `notes/${n}.json`)];
let bad = 0;
for (const f of files) {
  const read = path.basename(path.dirname(path.resolve(f))) === 'notes' ? readNotes : readLevel;
  const { errors } = read(readFileSync(f, 'utf8'));
  for (const e of errors) console.log(`${f}:${e.line}: ${e.message}`);
  if (errors.length) bad++; else console.log(`${f}: ok`);
}
process.exitCode = bad ? 1 : 0;
