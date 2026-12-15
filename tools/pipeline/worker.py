"""House 3D scan worker: runs on the PC with the GPU.

Polls Home Assistant for scan jobs queued from the dashboard's "Scan a room" page, downloads
their photos, runs the pipeline (reconstruct.py -> place.py) against the plan currently saved in
Home Assistant, and writes the proposal back into the job, where the editor shows it for review.

  HASS_URL=http://homeassistant.local:8123 HASS_TOKEN=... python worker.py [--once]
  (tools/pipeline/worker.ps1 passes both on from the environment)
"""
import base64, json, os, pathlib, socket, ssl, struct, subprocess, sys, time, traceback, urllib.parse, urllib.request
from datetime import datetime

URL = os.environ.get("HASS_URL", "http://homeassistant.local:8123").rstrip("/")
TOKEN = os.environ["HASS_TOKEN"]
ROOT = pathlib.Path(__file__).resolve().parents[2]
PY = sys.executable
JOBS, PLAN = "house3d-scans", "house3d-data"
WORK = ROOT / "build" / "scans"
WORKER = socket.gethostname()


class WS:
    """Minimal websocket client for Home Assistant's /api/websocket (stdlib only)."""
    def __init__(self):
        u = urllib.parse.urlparse(URL)
        secure = u.scheme == "https"
        self.s = socket.create_connection((u.hostname, u.port or (443 if secure else 80)), timeout=60)
        if secure:
            self.s = ssl.create_default_context().wrap_socket(self.s, server_hostname=u.hostname)
        # An add-on talks to http://supervisor/core: its websocket lives under /core/websocket.
        base = u.path.rstrip("/")
        path = base + "/websocket" if base.endswith("/core") else base + "/api/websocket"
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall((f"GET {path} HTTP/1.1\r\nHost: {u.hostname}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                        f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        hdr = b""
        while b"\r\n\r\n" not in hdr:
            ch = self.s.recv(1)
            if not ch:
                raise ConnectionError("websocket closed during handshake")
            hdr += ch
        self.buf, self.id = b"", 0
        self.recv()
        self.send({"type": "auth", "access_token": TOKEN})
        r = self.recv()
        if r.get("type") != "auth_ok":
            raise SystemExit(f"Home Assistant refused the token: {r}")

    def send(self, obj):
        p = json.dumps(obj).encode()
        n = len(p)
        h = bytes([0x81]) + (bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + struct.pack(">H", n) if n < 65536
                             else bytes([0x80 | 127]) + struct.pack(">Q", n))
        m = os.urandom(4)
        self.s.sendall(h + m + bytes(b ^ m[i % 4] for i, b in enumerate(p)))

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.s.recv(65536)
            if not chunk:
                raise ConnectionError("websocket closed")
            self.buf += chunk
        d, self.buf = self.buf[:n], self.buf[n:]
        return d

    def recv(self):
        data = b""
        while True:
            b0, b1 = self._read(2)
            n = b1 & 0x7F
            if n == 126: n = struct.unpack(">H", self._read(2))[0]
            elif n == 127: n = struct.unpack(">Q", self._read(8))[0]
            data += self._read(n)
            if b0 & 0x80:
                return json.loads(data)

    def call(self, msg):
        self.id += 1
        self.send(dict(msg, id=self.id))
        while True:
            r = self.recv()
            if r.get("id") == self.id:
                if not r.get("success", True):
                    raise RuntimeError(r.get("error"))
                return r.get("result")


def update_job(ws, job_id, **fields):
    """Read-modify-write the job list; retried, because a status update is the only record that
    the job finished (or failed) and HA may be restarting exactly when we write it."""
    for attempt in range(3):
        try:
            cfg = ws.call({"type": "lovelace/config", "url_path": JOBS})
            for j in cfg.get("jobs", []):
                if j["id"] == job_id:
                    j.update(fields)
            ws.call({"type": "lovelace/config/save", "url_path": JOBS, "config": cfg})
            return
        except Exception:
            if attempt == 2:
                raise
            time.sleep(1)


STALE_SECONDS = 2 * 60 * 60  # a GPU job takes minutes; two hours means the worker died
HEARTBEAT_WRITE_SECONDS = 60  # the page warns after three minutes; a write a minute is enough


def parse_time(value):
    if not value:
        return None
    try:
        return time.mktime(time.strptime(value[:19], "%Y-%m-%dT%H:%M:%S"))
    except Exception:
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
        except Exception:
            return None


def reclaim(ws, cfg):
    """Jobs a dead worker left in `processing` go back to the queue instead of sitting there."""
    now = time.time()
    changed = False
    for j in cfg.get("jobs", []):
        if j.get("status") != "processing":
            continue
        started = parse_time(j.get("started"))
        if started is None or now - started <= STALE_SECONDS:
            continue
        j["status"] = "queued"
        j["requeued"] = time.strftime("%Y-%m-%dT%H:%M:%S")
        j.pop("started", None)
        j.pop("worker", None)
        changed = True
        print(f"job {j['id']}: requeued (the previous worker stalled)", flush=True)
    if changed:
        ws.call({"type": "lovelace/config/save", "url_path": JOBS, "config": cfg})
    return cfg


def heartbeat(ws, cfg):
    """Tell the scan page that a worker is alive: `worker: {id, at}` in the jobs dashboard.

    Best effort — a dashboard that cannot be written must never stop a scan — and throttled to
    one write a minute: the page only warns after three minutes idle, so beating every 20 s poll
    would just add .storage writes (SD-card wear) and dashboard reloads for nothing. The time is
    local like `created`/`started`, and the browser reads it with the same assumption.
    """
    try:
        prev = cfg.get("worker")
        last = parse_time(prev.get("at")) if isinstance(prev, dict) else None
        if last is not None and abs(time.time() - last) < HEARTBEAT_WRITE_SECONDS:
            return cfg
        cfg["worker"] = {"id": WORKER, "at": time.strftime("%Y-%m-%dT%H:%M:%S")}
        ws.call({"type": "lovelace/config/save", "url_path": JOBS, "config": cfg})
    except Exception as e:
        print("heartbeat skipped:", e, flush=True)
    return cfg


def download(name, dest):
    req = urllib.request.Request(f"{URL}/media/local/house3d/scans/{urllib.parse.quote(name)}",
                                 headers={"Authorization": f"Bearer {TOKEN}"})
    with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
        f.write(r.read())


def run(*args):
    print("  $", " ".join(map(str, args)), flush=True)
    p = subprocess.run([PY, *map(str, args)], capture_output=True, text=True, encoding="utf-8", errors="replace")
    tail = "\n".join(l for l in (p.stdout + p.stderr).splitlines() if "arn" not in l)[-1500:]
    print(tail, flush=True)
    if p.returncode != 0:
        raise RuntimeError(f"{pathlib.Path(args[0]).name} failed: {tail[-300:]}")


def process(ws, job):
    jid, room = job["id"], job["room"]
    print(f"job {jid}: {room}, {len(job['files'])} photos", flush=True)
    update_job(ws, jid, status="processing", worker=WORKER,
               started=time.strftime("%Y-%m-%dT%H:%M:%S"))
    work = WORK / jid
    raw, jpg = work / "raw", work / "jpg"
    raw.mkdir(parents=True, exist_ok=True)
    for f in job["files"]:
        download(f, raw / f)
    run(ROOT / "tools/pipeline/heic2jpg.py", raw, jpg)
    # The plan to compare against: the one saved in Home Assistant. There is no safe bundled
    # fallback — aligning a proposal to the demo flat would put furniture in the wrong home.
    try:
        plan = ws.call({"type": "lovelace/config", "url_path": PLAN}).get("house3d_plan")
    except Exception as e:
        raise RuntimeError("no plan saved in Home Assistant yet — open House 3D, press Save & apply") from e
    if not plan:
        raise RuntimeError("no plan saved in Home Assistant yet — open House 3D, press Save & apply")
    (work / "plan.json").write_text(json.dumps(plan), encoding="utf-8")
    ceiling = plan.get("wallHeight", 2.6)
    run(ROOT / "tools/pipeline/reconstruct.py", jpg, work, "--ceiling", ceiling)
    run(ROOT / "tools/pipeline/place.py", work, jpg, work / "plan.json", room, "--out", work / "proposal.json",
        "--debug", work / "overlay.png")
    proposal = json.loads((work / "proposal.json").read_text())
    update_job(ws, jid, status="done", proposal=proposal, finished=time.strftime("%Y-%m-%dT%H:%M:%S"))
    print(f"job {jid}: done, {len(proposal['moves'])} moves, {len(proposal['adds'])} additions", flush=True)


def main(once=False):
    while True:
        try:
            ws = WS()
            cfg = ws.call({"type": "lovelace/config", "url_path": JOBS})
            cfg = reclaim(ws, cfg)
            cfg = heartbeat(ws, cfg)
            for job in [j for j in cfg.get("jobs", []) if j.get("status") == "queued"]:
                try:
                    process(ws, job)
                except Exception as e:
                    traceback.print_exc()
                    update_job(ws, job["id"], status="error", error=str(e)[:300])
            ws.s.close()
        except Exception as e:
            print("poll failed:", e, flush=True)
        if once:
            return
        time.sleep(20)


if __name__ == "__main__":
    main(once="--once" in sys.argv)
