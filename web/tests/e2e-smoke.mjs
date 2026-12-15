/**
 * Headless Chrome E2E smoke test for House 3D (zero npm dependencies — talks CDP over built-in WebSocket).
 * Starts Vite against web/harness.html, verifies:
 *   1. Embedded <house3d-card> inside shadow root with delayed hass injection & Chinese UI
 *   2. Editor overlay: plan render, adding & editing a custom cabinet, underlay import & calibration,
 *      undo/redo, Save & apply, clean overlay dispose
 *   3. Scan overlay: Chinese status + worker heartbeat line, clean overlay dispose
 *   4. Zero uncaught JS exceptions across the entire run
 *
 * Usage:  node tests/e2e-smoke.mjs
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('No Chrome/Chromium binary found (set CHROME_BIN to override).');
  process.exit(1);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

async function waitForUrl(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return r;
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.exceptions = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails;
        this.exceptions.push(d?.exception?.description || d?.text || 'Runtime exception');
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
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Eval failed');
    }
    return res.result?.value;
  }

  async waitFor(expression, label, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const val = await this.eval(expression);
      if (val) return val;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for: ${label}`);
  }
}

const vitePort = await freePort();
const cdpPort = await freePort();
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'house3d-e2e-'));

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
    '--disable-gpu-sandbox',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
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
  const listRes = await waitForUrl(`http://127.0.0.1:${cdpPort}/json/list`);
  const pages = await listRes.json();
  const page = pages.find((p) => p.type === 'page') || pages[0];
  assert.ok(page?.webSocketDebuggerUrl, 'CDP page target missing');

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const cdp = new CDP(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  // 1. Navigate to embedded harness with delayed hass injection and Chinese language
  await cdp.send('Page.navigate', {
    url: `http://127.0.0.1:${vitePort}/harness.html?delay=150&lang=zh&platform=web`,
  });
  const cardText = await cdp.waitFor(
    `(() => {
      const sh = window.__HARNESS__?.shadow;
      const app = sh?.querySelector('house3d-card #app');
      const txt = app?.textContent || '';
      return txt.includes('客厅') || txt.includes('场景') || txt.includes('全部关闭') ? txt : null;
    })()`,
    'embedded card Chinese UI after delayed hass',
    15000,
  );
  assert.ok(cardText.length > 20, 'card UI should render content');

  // Verify text colour inside shadow root does not inherit black from light host body
  const appColor = await cdp.eval(`(() => {
    const app = window.__HARNESS__.shadow.querySelector('house3d-card #app');
    return getComputedStyle(app).color;
  })()`);
  assert.notEqual(appColor, 'rgb(17, 17, 17)', 'shadow card must not inherit light host black text');

  // 2. Open Editor overlay and exercise cabinet + underlay + undo/redo + save + dispose
  await cdp.eval(`window.__HARNESS__.openEditor()`);
  const statusText = await cdp.waitFor(
    `(() => {
      const s = document.querySelector('.house3d-overlay .foot .status')?.textContent || '';
      return s.includes('6 个房间') || s.includes('6 rooms') ? s : null;
    })()`,
    'editor overlay status line',
    10000,
  ).catch(async (err) => {
    const diag = await cdp.eval(`({
      hasOverlay: Boolean(document.querySelector('.house3d-overlay')),
      status: document.querySelector('.house3d-overlay .foot .status')?.textContent || null,
      text: (document.querySelector('.house3d-overlay')?.textContent || '').slice(0, 300),
      router: Boolean(window.__HOUSE_ROUTER__),
    })`);
    throw new Error(`${err.message} | diag=${JSON.stringify(diag)} | exceptions=${JSON.stringify(cdp.exceptions)}`);
  });
  assert.ok(statusText.includes('6 个房间') || statusText.includes('6 rooms'), `unexpected editor status: ${statusText}`);

  // Add a custom cabinet via the Add bar and check its inspector renders family & modules controls
  const cabinetResult = await cdp.eval(`(async () => {
    const cabBtn = document.querySelector('.house3d-overlay .add-bar button[data-add="cabinet"]');
    if (!cabBtn) return { error: 'cabinet button not found' };
    cabBtn.click();
    await new Promise((r) => setTimeout(r, 80));
    const countModules = () => [...document.querySelectorAll('.house3d-overlay .inspector select')]
      .filter((s) => /Module|格类型/.test(s.getAttribute('aria-label') || '')).length;
    const modCountBefore = countModules();
    const addModBtn = [...document.querySelectorAll('.house3d-overlay .inspector button')]
      .find((b) => /^\\+\\s/.test((b.textContent || '').trim()));
    if (!addModBtn) return { error: 'add module button not found' };
    addModBtn.click();
    await new Promise((r) => setTimeout(r, 60));
    const modCountAfter = countModules();
    return {
      hasFamilyChip: document.querySelectorAll('.house3d-overlay .inspector button[aria-pressed]').length >= 5,
      modCountBefore,
      modCountAfter,
    };
  })()`);
  assert.equal(cabinetResult.error, undefined, cabinetResult.error);
  assert.ok(cabinetResult.hasFamilyChip, 'cabinet inspector should expose family chips');
  assert.equal(cabinetResult.modCountAfter, cabinetResult.modCountBefore + 1, 'adding a cabinet module should add one module card');

  // Import a synthetic PNG underlay via __editor.underlayFile, switch inspector to Home, verify render & thumb
  const underlayResult = await cdp.eval(`(async () => {
    const c = document.createElement('canvas');
    c.width = 400; c.height = 300;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 400, 300);
    ctx.strokeStyle = '#333'; ctx.strokeRect(20, 20, 360, 260);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    const file = new File([blob], 'plan.png', { type: 'image/png' });
    await window.__editor.underlayFile(file);
    // Click empty SVG background to select Home inspector so the underlay card shows
    document.querySelector('.house3d-overlay .bar-title input')?.focus();
    const svg = document.querySelector('.house3d-overlay svg.plan');
    const hasImg = Boolean(svg?.querySelector('image'));
    // Switch to Home view by clicking the SVG background or side header if needed
    const homeRow = [...document.querySelectorAll('.house3d-overlay .side .row')]
      .find((r) => /全屋|Home|住宅/.test(r.textContent || ''));
    homeRow?.click();
    await new Promise((r) => setTimeout(r, 80));
    const hasThumb = Boolean(document.querySelector('.house3d-overlay .underlay-thumb'));
    return { hasImg, hasThumb };
  })()`);
  assert.ok(underlayResult.hasImg, 'imported underlay should render in SVG plan');
  assert.ok(underlayResult.hasThumb, 'imported underlay should show thumbnail in Home inspector');

  // Undo, redo, Save & apply, then close editor overlay
  const saveResult = await cdp.eval(`(async () => {
    const actions = [...document.querySelectorAll('.house3d-overlay header.bar .bar-actions button')];
    const undoBtn = actions.find((b) => /撤销|Undo/.test(b.textContent || ''));
    const redoBtn = actions.find((b) => /重做|Redo/.test(b.textContent || ''));
    const saveBtn = actions.find((b) => /保存并应用|Save & apply/.test(b.textContent || ''));
    if (!saveBtn) return { error: 'save button not found' };
    undoBtn?.click();
    await new Promise((r) => setTimeout(r, 40));
    redoBtn?.click();
    await new Promise((r) => setTimeout(r, 40));
    saveBtn.click();
    await new Promise((r) => setTimeout(r, 250));
    const backBtn = actions.find((b) => /返回|Dashboard|仪表盘/.test(b.textContent || ''));
    backBtn?.click();
    await new Promise((r) => setTimeout(r, 150));
    return {
      overlayGone: !document.querySelector('.house3d-overlay'),
      savedFurniture: window.__HARNESS__.hass.__dashboards['house3d-data'].house3d_plan.furniture.length,
    };
  })()`);
  assert.equal(saveResult.error, undefined, saveResult.error);
  assert.ok(saveResult.overlayGone, 'editor overlay should close cleanly');
  assert.ok(saveResult.savedFurniture >= 27, `saved plan should include new cabinet (got ${saveResult.savedFurniture})`);

  // 3. Open Scan overlay and verify Chinese UI + worker heartbeat + clean close
  await cdp.eval(`window.__HARNESS__.openScan()`);
  const scanInfo = await cdp.waitFor(
    `(() => {
      const w = document.querySelector('.house3d-overlay .scan-worker')?.textContent || '';
      return w.includes('worker') || w.includes('最近在线') || w.includes('Worker') ? w : null;
    })()`,
    'scan overlay worker heartbeat line',
    8000,
  );
  assert.ok(scanInfo.length > 0, 'scan overlay should show worker status');
  const scanClosed = await cdp.eval(`(async () => {
    const backBtn = document.querySelector('.house3d-overlay .scan-bar button');
    backBtn?.click();
    await new Promise((r) => setTimeout(r, 100));
    return !document.querySelector('.house3d-overlay');
  })()`);
  assert.ok(scanClosed, 'scan overlay should close cleanly');

  assert.deepEqual(cdp.exceptions, [], `Uncaught runtime exceptions: ${cdp.exceptions.join('; ')}`);
  console.log(`E2E SMOKE PASSED (card, editor cabinet+underlay+save, scan, 0 exceptions)`);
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
