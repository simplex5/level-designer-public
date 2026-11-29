// npm run check [levels/a.json ...]: names the line and the reason for everything wrong. No file: all levels.
import { readFileSync, readdirSync } from 'node:fs';
import { readLevel } from '../src/level.js';

const files = process.argv.length > 2 ? process.argv.slice(2)
  : readdirSync('levels').filter((f) => f.endsWith('.json')).map((f) => `levels/${f}`);
let bad = 0;
for (const f of files) {
  const { errors } = readLevel(readFileSync(f, 'utf8'));
  for (const e of errors) console.log(`${f}:${e.line}: ${e.message}`);
  if (errors.length) bad++; else console.log(`${f}: ok`);
}
process.exitCode = bad ? 1 : 0;
