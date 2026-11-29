// npm start: serves the page on 127.0.0.1 only, tells it when a level file is saved, saves its notes and its
// changes to floors, and opens it.
import http from 'node:http';
import { createReadStream, watch, existsSync, mkdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { BrokenNotes, changeNotes, levelNames, notesText } from './notes-file.mjs';
import { Changed, changeLevel, undoLeft } from './level-file.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 4310);
const PAGE = `http://127.0.0.1:${PORT}/`;
const LEVELS = path.join(ROOT, 'levels');
const ASSETS = path.join(ROOT, 'assets');
const NOTES = path.join(ROOT, 'notes');
const HOSTS = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];

const pages = new Set();
const send = (m) => { for (const r of pages) r.write(`data: ${JSON.stringify(m)}\n\n`); };

const TYPES = { '.json': 'application/json', '.glb': 'model/gltf-binary', '.js': 'text/javascript', '.html': 'text/html; charset=utf-8' };
const missing = (res) => { res.writeHead(404).end('not found'); };
function file(res, full) {
  if (!full || !existsSync(full) || !statSync(full).isFile()) { missing(res); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(full)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  createReadStream(full).on('error', () => res.destroy()).pipe(res);
}
function json(res, body, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(body);
}
const inside = (base, rel) => { const f = path.resolve(base, rel); return f.startsWith(base + path.sep) ? f : null; };

// Notes and the floors of a level are the only things the page may change. A page of another site open in the same browser could send that
// too, so it must come from this page (Origin) and be JSON, which another site cannot send without asking first.
const MOST = 64 * 1024;
const refuser = (res) => (status, error, more) => json(res, JSON.stringify({ error, ...more }), status);
/** What the page sent about a level; null when it was refused. */
async function sent(req, res, name) {
  const refuse = refuser(res);
  if (!HOSTS.some((h) => req.headers.origin === `http://${h}`)) { refuse(403, 'only this page can save'); return null; }
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) { refuse(415, 'it must be JSON'); return null; }
  if (!levelNames(ROOT).includes(name)) { refuse(404, 'there is no such level'); return null; }
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > MOST) {
      res.setHeader('connection', 'close');
      refuse(413, 'it is too long');
      return null;
    }
    parts.push(part);
  }
  try {
    const change = JSON.parse(Buffer.concat(parts).toString());
    if (change !== null && typeof change === 'object') return change;
  } catch { /* said below */ }
  refuse(400, 'it is not a JSON block');
  return null;
}
async function saveFloors(req, res, name) {
  const change = await sent(req, res, name), refuse = refuser(res);
  if (!change) return;
  try {
    json(res, JSON.stringify(await changeLevel(ROOT, name, change)));
  } catch (e) {
    if (e instanceof Changed) refuse(409, e.message);
    else if (e.code) { console.error(e); refuse(500, `the level could not be saved: ${e.code}`); } else refuse(400, e.message);
  }
}
async function saveNote(req, res, name) {
  const change = await sent(req, res, name), refuse = refuser(res);
  if (!change) return;
  try {
    json(res, JSON.stringify(await changeNotes(ROOT, name, change, 'user')));
  } catch (e) {
    if (e instanceof BrokenNotes) refuse(409, e.message, { errors: e.errors });
    else if (e.code) { console.error(e); refuse(500, `the note could not be saved: ${e.code}`); } else refuse(400, e.message);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (!HOSTS.includes(req.headers.host)) { res.writeHead(403).end(); return; }
    const p = decodeURIComponent(new URL(req.url, PAGE).pathname);
    if (req.method === 'POST' && p.startsWith('/notes/')) { await saveNote(req, res, p.slice(7)); return; }
    if (req.method === 'POST' && p.startsWith('/floors/')) { await saveFloors(req, res, p.slice(8)); return; }
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    if (p === '/') file(res, path.join(ROOT, 'src', 'index.html'));
    else if (p === '/app.js') file(res, path.join(ROOT, 'dist', 'app.js'));
    else if (p === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write('retry: 1000\n\n');
      pages.add(res);
      req.on('close', () => pages.delete(res));
    } else if (p === '/levels') {
      json(res, JSON.stringify(levelNames(ROOT)));
    } else if (p.startsWith('/notes/') && p.endsWith('.json')) {
      const name = p.slice(7, -5);
      if (levelNames(ROOT).includes(name)) json(res, await notesText(ROOT, name)); else missing(res);
    } else if (p.startsWith('/levels/') && p.endsWith('.json')) {
      // Whole file at once: a save can land in the middle of a stream.
      const f = inside(LEVELS, p.slice(8));
      const body = f ? await readFile(f).catch(() => null) : null;
      if (body === null) missing(res);
      else { // how many changes to its floors the page can undo; and how floors are changed here, so that a page from another version sends nothing
        res.setHeader('x-floors-undo', String(undoLeft(p.slice(8, -5), body.toString())));
        res.setHeader('x-floors', 'top');
        json(res, body);
      }
    } else if (p === '/assets/catalogue.json' || (p.startsWith('/assets/') && p.endsWith('.glb'))) {
      file(res, inside(ASSETS, p.slice(8)));
    } else missing(res);
  } catch {
    if (!res.headersSent) res.writeHead(400);
    res.end();
  }
});

// Editors save in several steps: wait until the file has been quiet for a moment.
const timers = new Map();
const soon = (key, fn) => { clearTimeout(timers.get(key)); timers.set(key, setTimeout(fn, 40)); };
function watchFiles() {
  watch(LEVELS, (_, f) => { if (f?.endsWith('.json')) soon(f, () => send({ level: f.slice(0, -5) })); });
  watch(NOTES, (_, f) => { if (f?.endsWith('.json')) soon(`notes/${f}`, () => send({ notes: f.slice(0, -5) })); });
  watch(ASSETS, (_, f) => { if (f === 'catalogue.json') soon(f, () => send({ catalogue: true })); });
  watch(path.join(ROOT, 'src'), (_, f) => { if (f === 'index.html') soon(f, () => send({ reload: true })); });
}

function openPage() {
  if (process.argv.includes('--no-open')) return;
  const cmd = { win32: 'explorer.exe', darwin: 'open' }[process.platform] ?? 'xdg-open';
  spawn(cmd, [PAGE], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.log(`Port ${PORT} is in use: the page is probably already running at ${PAGE}`);
  console.log('To use another port, set PORT first (PowerShell: $env:PORT=4311; npm start).');
  process.exitCode = 1;
});
server.listen(PORT, '127.0.0.1', async () => {
  mkdirSync(LEVELS, { recursive: true });
  mkdirSync(ASSETS, { recursive: true });
  mkdirSync(NOTES, { recursive: true });
  let first = true;
  const ctx = await esbuild.context({
    entryPoints: [path.join(ROOT, 'src', 'main.js')], bundle: true, format: 'iife', target: 'es2022',
    outfile: path.join(ROOT, 'dist', 'app.js'), sourcemap: true, logLevel: 'warning',
    plugins: [{
      name: 'tell-page',
      setup(b) { b.onEnd((r) => { if (!first && !r.errors.length) send({ reload: true }); }); },
    }],
  });
  await ctx.rebuild().catch(() => {}); // esbuild has printed the error; the watch retries on the next save
  first = false;
  await ctx.watch();
  watchFiles();
  console.log(`Level Designer: ${PAGE}  (Ctrl+C stops it)`);
  console.log('Notes on the page are saved, but they do not wake an agent. Agents: tell the person to say "read my notes on <level>"');
  console.log('in the chat, or to ask you to wait for notes (npm run notes -- wait <level>). See README.md, "Notes".');
  openPage();
});
