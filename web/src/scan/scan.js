// house3d: "Scan a room" — take or pick photos of a room on the phone (or any browser inside
// Home Assistant), upload them to HA's media folder and queue a scan job. A worker on the PC
// with the GPU (tools/pipeline/worker.py) turns them into a proposed plan update, which shows
// up here and in the editor for review.
import scanCss from './scan.css?inline';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { currentLang, t, tr } from '../i18n.js';
import { loadRawConfig } from '../config.js';
import { getHass, ensureDashboard } from '../ha.js';

const JOBS = 'house3d-scans';            // hidden storage dashboard holding the job list
const MEDIA_DIR = 'house3d/scans';       // under HA's local media (/media)
const MAX_SIDE = 2400;                   // photos are shrunk to this before upload
const WORKER_STALE_MS = 3 * 60 * 1000;   // the worker writes a heartbeat at least once a minute

/** "{n} s ago" … in the current language: the number is dynamic, so it goes through t(). */
function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return t('{n} s ago', { n: s });
  const m = Math.round(s / 60);
  if (m < 60) return t('{n} min ago', { n: m });
  const hours = Math.round(m / 60);
  if (hours < 48) return t('{n} h ago', { n: hours });
  return t('{n} days ago', { n: Math.round(hours / 24) });
}

function photoText(n) {
  return n === 1 ? t('1 photo') : t('{n} photos', { n });
}

/** The job's date, written the way the reader's language writes dates. */
function whenText(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(currentLang() === 'zh' ? 'zh-CN' : undefined,
    { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const TIPS = [
  'Use the normal 1× lens, landscape, lights on.',
  'Stand in each corner and shoot toward the opposite corner.',
  'Walk along each wall, a photo every metre, each overlapping the last by half.',
  'One close photo of every lamp, switch, outlet and device.',
  '15–25 photos is plenty.',
];

async function readJobs(hass) {
  try {
    const cfg = await hass.callWS({ type: 'lovelace/config', url_path: JOBS });
    // `worker` is the worker's heartbeat (tools/pipeline/worker.py): { id, at } or absent.
    return { cfg, jobs: Array.isArray(cfg.jobs) ? cfg.jobs : [], worker: cfg.worker || null };
  } catch {
    return { cfg: { views: [] }, jobs: [], worker: null };
  }
}

async function writeJobs(hass, update) {
  await ensureDashboard('house3d-scans');
  const { cfg, jobs } = await readJobs(hass);   // read-modify-write: the worker writes here too
  const next = update(jobs);
  await hass.callWS({ type: 'lovelace/config/save', url_path: JOBS, config: { ...cfg, views: [], jobs: next } });
  return next;
}

// A photo as a JPEG no bigger than MAX_SIDE (keeps uploads quick). HEIC that the browser cannot
// decode is sent as it is; the worker converts it.
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
    return { blob, name: file.name.replace(/\.[^.]+$/, '') + '.jpg' };
  } catch {
    return { blob: file, name: file.name };
  }
}

// house3d: scan.css is inlined into the module (no separate stylesheet to fetch), and the scan
// page is a document-level overlay, so it needs one <style> in the document head.
const SCAN_STYLE_ID = 'house3d-scan-style';
function injectScanCss() {
  if (document.getElementById(SCAN_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = SCAN_STYLE_ID;
  style.textContent = scanCss;
  document.head.appendChild(style);
}

export async function bootScan(root, options = {}) {
  injectScanCss();
  const hass = getHass();
  // house3d: closing the overlay gives all of this back (panel-entry calls the dispose() below).
  let disposed = false;
  const abort = new AbortController();   // cancels an upload that is still running when the page closes
  const raw = await loadRawConfig().catch(() => null);
  const rooms = (raw?.rooms || []).filter((r) => !r.partOf && !r.hidden);
  const photos = []; // { file, url }
  let busy = false;

  const back = () => {
    if (options.onLeave) { options.onLeave(); return; }
    const u = new URL(location.href);
    u.searchParams.delete('mode');
    location.href = u.toString();
  };

  const roomSel = h('select', rooms.map((r) => h('option', { value: r.id }, r.name || r.id)));
  const pre = new URLSearchParams(location.search).get('room');
  if (pre && rooms.some((r) => r.id === pre)) roomSel.value = pre;

  const camera = h('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  const gallery = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  const grid = h('div.scan-grid');
  const count = h('span.scan-count');
  const status = h('div.scan-status');
  const go = h('button.btn.primary.wide', { onclick: upload }, icon('check', 15, 2.4), 'Upload & build plan');
  const workerLine = h('div.scan-worker');
  const jobNote = h('div.note.bad.scan-jobs-note');
  const jobsBox = h('div.scan-jobs');
  let jobState = { jobs: [], worker: null };
  const retrying = new Set();   // job ids with a re-queue write in flight: their button is disabled

  function add(files) {
    for (const file of files) photos.push({ file, url: URL.createObjectURL(file) });
    render();
  }
  camera.addEventListener('change', () => { add(camera.files); camera.value = ''; });
  gallery.addEventListener('change', () => { add(gallery.files); gallery.value = ''; });

  function render() {
    grid.replaceChildren(...photos.map((p, i) => h('div.scan-thumb',
      h('img', { src: p.url, alt: '' }),
      h('button.scan-del', { 'aria-label': 'Remove', onclick: () => { URL.revokeObjectURL(p.url); photos.splice(i, 1); render(); } }, icon('close', 12, 2.6)))));
    count.textContent = photos.length ? photoText(photos.length) : t('No photos yet');
    go.disabled = busy || photos.length < 4 || !hass;
  }

  async function upload() {
    if (busy || !hass || disposed) return;
    if (!hass.user?.is_admin) { status.textContent = t('Only a Home Assistant admin can upload scans.'); return; }
    busy = true; render();
    const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const files = [];
    try {
      for (let i = 0; i < photos.length; i++) {
        if (disposed) return;
        status.textContent = t('Uploading {i} of {n}…', { i: i + 1, n: photos.length });
        const { blob, name } = await shrink(photos[i].file);
        const fname = `${id}__${roomSel.value}__${String(i + 1).padStart(2, '0')}__${name}`.replace(/[^\w.\-]+/g, '_');
        const form = new FormData();
        form.append('media_content_id', `media-source://media_source/local/${MEDIA_DIR}`);
        form.append('file', new File([blob], fname, { type: blob.type || 'image/jpeg' }));
        const r = await hass.fetchWithAuth('/api/media_source/local_source/upload', { method: 'POST', body: form, signal: abort.signal });
        if (!r.ok) throw new Error(`upload failed (HTTP ${r.status}): ${(await r.text()).slice(0, 120)}`);
        files.push(fname);
      }
      if (disposed) return;
      status.textContent = t('Queuing the scan…');
      await writeJobs(hass, (jobs) => [...jobs.slice(-19), {
        id, room: roomSel.value, files, status: 'queued', created: new Date().toISOString(), by: hass.user?.name || null,
      }]);
      for (const p of photos) URL.revokeObjectURL(p.url);
      photos.length = 0;
      status.textContent = t('Queued. The PC worker picks it up and builds a proposal; it appears below.');
      refreshJobs();
    } catch (e) {
      status.textContent = t('⚠ Upload failed: {error}', { error: e.message || String(e) });
    }
    busy = false; render();
  }

  const roomName = (id) => rooms.find((r) => r.id === id)?.name || id;

  /** "worker 最近在线：20 秒前", or a warning once the heartbeat is older than three minutes. */
  function workerHint(worker) {
    const at = worker?.at ? Date.parse(worker.at) : Number.NaN;
    if (Number.isNaN(at)) return { text: t('No worker seen yet'), stale: true };
    const age = Date.now() - at;
    return age <= WORKER_STALE_MS
      ? { text: t('Worker last seen {ago}', { ago: ago(age) }), stale: false }
      : { text: t('No worker detected — last seen {ago}', { ago: ago(age) }), stale: true };
  }

  /** Re-queue a failed job: the worker picks it up on its next poll. Read-modify-write like the
   *  upload, so the worker's own updates are not lost; the row's button is disabled meanwhile. */
  async function retry(job) {
    if (!hass || disposed || retrying.has(job.id)) return;
    if (!hass.user?.is_admin) { status.textContent = t('Only a Home Assistant admin can upload scans.'); return; }
    retrying.add(job.id);
    jobNote.textContent = '';
    paintJobs();
    try {
      const next = await writeJobs(hass, (jobs) => jobs.map((j) => {
        if (j.id !== job.id) return j;
        const { error, started, worker, finished, ...rest } = j;   // a queued job has none of these
        return { ...rest, status: 'queued', retries: (Number(rest.retries) || 0) + 1 };
      }));
      if (disposed) return;
      // The write returns the whole list: show it without a second round trip.
      jobState = { jobs: [...next].reverse().slice(0, 6), worker: jobState.worker };
    } catch (e) {
      if (!disposed) jobNote.textContent = t('Could not re-queue this scan: {error}', { error: e?.message || String(e) });
    } finally {
      retrying.delete(job.id);
      if (!disposed) paintJobs();
    }
  }

  function paintJobs() {
    const { jobs, worker } = jobState;
    const hint = workerHint(worker);
    workerLine.textContent = hint.text;
    workerLine.classList.toggle('bad', hint.stale);
    jobsBox.replaceChildren(...jobs.map((j) => {
      const status = tr(j.status) + (j.error ? `: ${j.error}` : '');
      const canRetry = j.status === 'error' && hass?.user?.is_admin !== false;
      return h('div.scan-job',
        h('div', h('b', roomName(j.room)),
          h('span', ` · ${photoText(j.files?.length || 0)} · ${whenText(j.created)}`)),
        h(`span.pill${j.status === 'done' ? '.on' : j.status === 'error' ? '.bad' : ''}`, status),
        j.status === 'done' ? h('button.btn', { onclick: () => {
          if (options.onEdit) { options.onEdit({ proposal: j.id }); return; }
          const u = new URL(location.href);
          u.searchParams.set('mode', 'editor');
          u.searchParams.set('proposal', j.id);
          location.href = u.toString();
        } }, 'Review in editor') : null,
        canRetry ? h('button.btn.scan-retry', {
          disabled: retrying.has(j.id), onclick: () => retry(j),
        }, icon('rotate', 13), 'Retry') : null);
    }));
  }

  async function refreshJobs() {
    if (!hass || disposed) return;
    const { jobs, worker } = await readJobs(hass);
    if (disposed) return;   // the overlay closed while the read was in flight
    jobState = { jobs: [...jobs].reverse().slice(0, 6), worker };
    paintJobs();
  }

  root.replaceChildren(h('div.scan',
    h('header.scan-bar',
      h('button.btn', { onclick: back }, '← Dashboard'),
      h('h1', icon('camera', 18), 'Scan a room')),
    hass ? null : h('p.note.bad', 'Open this page from the House 3D dashboard in Home Assistant to upload.'),
    h('section.block',
      h('label.field', h('span', 'Room'), roomSel),
      h('div.fields',
        h('button.btn', { onclick: () => camera.click() }, icon('camera', 15), 'Take a photo'),
        h('button.btn', { onclick: () => gallery.click() }, icon('folder', 15), 'Add from gallery')),
      camera, gallery, count, grid, go, status),
    h('section.block', h('h3', 'How to shoot'), h('ul.scan-tips', TIPS.map((tip) => h('li', tip)))),
    h('section.block', h('h3', 'Recent scans'), workerLine, jobNote, jobsBox,
      h('button.btn.link', { onclick: refreshJobs }, icon('rotate', 13), 'Refresh'))));
  render();
  refreshJobs();
  const jobTimer = setInterval(refreshJobs, 15000);

  // house3d: the job poll and any URL.createObjectURL() photos are the page's to give back; the
  // inputs and buttons live under root and go with the overlay.
  return function dispose() {
    if (disposed) return;
    disposed = true;
    clearInterval(jobTimer);
    try { abort.abort(); } catch { /* already finished */ }
    for (const p of photos) { try { URL.revokeObjectURL(p.url); } catch { /* already revoked */ } }
    photos.length = 0;
    camera.value = '';
    gallery.value = '';
  };
}
