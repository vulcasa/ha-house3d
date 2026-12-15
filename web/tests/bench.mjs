/**
 * Reproducible House 3D benchmark runner (M2.8).
 * Launches Chrome against web/harness.html for both `high` and `low` quality presets, runs
 * `window.__house.world.bench(4)`, and prints JSON + markdown table rows (FPS, p50/p90 ms,
 * draw calls, triangles, GPU string, and post-settle idle check).
 *
 * Usage:  npm --prefix web run bench
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && fs.existsSync(p));

if (!CHROME) {
  console.error('No Chrome/Chromium binary found (set CHROME_BIN to override).');
  process.exit(1);
}

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  s.on('error', reject);
});

async function waitForUrl(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { const r = await fetch(url); if (r.ok) return r; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || 'Eval failed');
    return res.result?.value;
  }
}

const vitePort = await freePort();
const cdpPort = await freePort();
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'house3d-bench-'));

const vite = spawn(
  process.execPath,
  [path.join(WEB_DIR, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'],
  { cwd: WEB_DIR, stdio: ['ignore', 'pipe', 'pipe'] },
);

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`,
    '--window-size=1280,820',
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);

let ws = null;
try {
  await waitForUrl(`http://127.0.0.1:${vitePort}/harness.html`);
  const pages = await (await waitForUrl(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const page = pages.find((p) => p.type === 'page') || pages[0];
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  const results = [];
  for (const preset of ['high', 'low']) {
    await cdp.send('Page.navigate', {
      url: `http://127.0.0.1:${vitePort}/harness.html?lang=zh&quality=${preset}`,
    });
    const readyDeadline = Date.now() + 15000;
    while (Date.now() < readyDeadline) {
      const ok = await cdp.eval(`Boolean(window.__house?.world?.bench)`);
      if (ok) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    const r = await cdp.eval(`(async () => {
      const w = window.__house.world;
      const b = await w.bench(4);
      const gl = window.__HARNESS__.shadow.querySelector('canvas')?.getContext('webgl2')
        || window.__HARNESS__.shadow.querySelector('canvas')?.getContext('webgl');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
      return { preset: '${preset}', gpu, bench: b };
    })()`);
    results.push(r);
  }
  console.log(JSON.stringify(results, null, 2));
} finally {
  try { ws?.close(); } catch { /* ignore */ }
  const waitExit = (child) => new Promise((resolve) => {
    if (child.exitCode !== null) { resolve(); return; }
    child.once('exit', resolve);
    child.kill('SIGTERM');
    setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 1500);
  });
  await Promise.all([waitExit(vite), waitExit(chrome)]);
  try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* ignore */ }
}
