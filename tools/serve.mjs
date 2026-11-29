// npm start: serves the page on 127.0.0.1 only, tells it when a level file is saved, and opens it.
import http from 'node:http';
import { createReadStream, watch, existsSync, mkdirSync, statSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 4310);
const PAGE = `http://127.0.0.1:${PORT}/`;
const LEVELS = path.join(ROOT, 'levels');
const ASSETS = path.join(ROOT, 'assets');

const pages = new Set();
const send = (m) => { for (const r of pages) r.write(`data: ${JSON.stringify(m)}\n\n`); };

const TYPES = { '.json': 'application/json', '.glb': 'model/gltf-binary', '.js': 'text/javascript', '.html': 'text/html; charset=utf-8' };
const missing = (res) => { res.writeHead(404).end('not found'); };
function file(res, full) {
  if (!full || !existsSync(full) || !statSync(full).isFile()) { missing(res); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(full)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
  createReadStream(full).on('error', () => res.destroy()).pipe(res);
}
function json(res, body) {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(body);
}
const inside = (base, rel) => { const f = path.resolve(base, rel); return f.startsWith(base + path.sep) ? f : null; };

const server = http.createServer(async (req, res) => {
  try {
    if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) { res.writeHead(403).end(); return; }
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    const p = decodeURIComponent(new URL(req.url, PAGE).pathname);
    if (p === '/') file(res, path.join(ROOT, 'src', 'index.html'));
    else if (p === '/app.js') file(res, path.join(ROOT, 'dist', 'app.js'));
    else if (p === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write('retry: 1000\n\n');
      pages.add(res);
      req.on('close', () => pages.delete(res));
    } else if (p === '/levels') {
      const names = (await readdir(LEVELS)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
      json(res, JSON.stringify(names));
    } else if (p.startsWith('/levels/') && p.endsWith('.json')) {
      // Whole file at once: a save can land in the middle of a stream.
      const f = inside(LEVELS, p.slice(8));
      const body = f ? await readFile(f).catch(() => null) : null;
      if (body === null) missing(res); else json(res, body);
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
  openPage();
});
