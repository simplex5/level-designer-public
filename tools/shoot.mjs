// Pictures of a level, for the agent: node tools/shoot.mjs <level> <out.png> [camX,camY,camZ targetX,targetY,targetZ] [--floor <n>]
// The page must be running (npm start). Uses the installed Chrome, without a window.
import { chromium } from 'playwright-core';
const args = process.argv.slice(2), f = args.indexOf('--floor');
const floor = f < 0 ? 0 : Number(args.splice(f, 2)[1]);
const [level, out, cam, target] = args;
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(m.type(), m.text().slice(0, 600)); });
p.on('pageerror', (e) => console.log('pageerror', e.message));
await p.goto(`http://127.0.0.1:${process.env.PORT ?? 4310}/#${level}`);
await p.waitForFunction((n) => window.__level?.state.name === n && window.__level.state.pending === 0, level, { timeout: 60000 });
if (floor) {
  const now = await p.evaluate((n) => { const L = window.__level; L.focusOn(n); L.resetView(); return L.state.focus; }, floor);
  if (now !== floor) { console.error(`${level} has no floor ${floor}`); await b.close(); process.exit(1); }
}
if (cam) {
  await p.evaluate(([c, t]) => {
    const L = window.__level;
    L.camera.position.fromArray(c); L.controls.target.fromArray(t); L.controls.update(); L.redraw();
  }, [cam, target].map((s) => s.split(',').map(Number)));
}
await p.waitForTimeout(700);
await p.screenshot({ path: out });
console.log(await p.evaluate(() => {
  const L = window.__level, g = L.renderer.getContext(), x = g.getExtension('WEBGL_debug_renderer_info');
  return JSON.stringify({ gpu: x && g.getParameter(x.UNMASKED_RENDERER_WEBGL), near: L.camera.near, far: L.camera.far,
    calls: L.renderer.info.render.calls, tris: L.renderer.info.render.triangles, size: document.getElementById('size').textContent,
    grid: document.getElementById('grid').textContent, problem: document.getElementById('problem').textContent });
}));
await b.close();
