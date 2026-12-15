"""House 3D scan worker: runs on the PC with the GPU.

Polls Home Assistant for scan jobs queued from the dashboard's "Scan a room" page, downloads
their photos, runs the pipeline (reconstruct.py -> place.py) against the plan currently saved in
Home Assistant, and writes the proposal back into the job, where the editor shows it for review.

  HASS_URL=http://homeassistant.local:8123 HASS_TOKEN=... python worker.py [--once]
  (tools/pipeline/worker.ps1 passes both on from the environment)
"""
import json, os, pathlib, socket, subprocess, sys, threading, time, traceback, urllib.parse, urllib.request, uuid
from datetime import datetime

URL = os.environ.get("HASS_URL", "http://homeassistant.local:8123").rstrip("/")
TOKEN = os.environ.get("HASS_TOKEN", "")
ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
from ha_client import HAWebSocket

PY = sys.executable
JOBS, PLAN = "house3d-scans", "house3d-data"
WORK = ROOT / "build" / "scans"
WORKER = socket.gethostname()

STALE_SECONDS = 2 * 60 * 60   # fallback for legacy processing jobs without a leaseUntil timestamp
LEASE_SECONDS = 5 * 60        # active lease duration; renewed periodically while a job is running
LEASE_RENEW_SECONDS = 60      # lease + worker heartbeat renewal cadence during processing
HEARTBEAT_WRITE_SECONDS = 60  # the page warns after three minutes; a write a minute is enough


def format_time(ts=None):
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(time.time() if ts is None else ts))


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


def _read_scans_cfg(ws):
    cfg = ws.call({"type": "lovelace/config", "url_path": JOBS})
    return cfg if isinstance(cfg, dict) else {"views": [], "jobs": []}


def mutate_scans(ws, mutator, verify=None, retries=4, backoff=0.25):
    """Read-merge-write helper for the `house3d-scans` dashboard config.

    Re-reads the latest dashboard before each attempt, bumps a monotonic `rev`, saves, and when
    `verify` is given re-reads once to confirm another writer (the browser or a second worker)
    did not race and overwrite the change.
    """
    last_cfg = None
    for attempt in range(retries):
        try:
            cfg = _read_scans_cfg(ws)
            cfg.setdefault("views", [])
            if not isinstance(cfg.get("jobs"), list):
                cfg["jobs"] = []
            changed = mutator(cfg)
            if not changed:
                return cfg
            cfg["rev"] = int(cfg.get("rev") or 0) + 1
            ws.call({"type": "lovelace/config/save", "url_path": JOBS, "config": cfg})
            if verify is None:
                return cfg
            latest = _read_scans_cfg(ws)
            last_cfg = latest
            if verify(latest):
                return latest
        except Exception:
            if attempt == retries - 1:
                raise
        if attempt < retries - 1:
            time.sleep(backoff * (attempt + 1))
    return last_cfg


def claim_job(ws, job_id, now=None):
    """Atomically claim a queued job with a unique lease id.

    Returns the lease id if this worker won the claim (verified after save), or None if another
    worker claimed or modified the job first.
    """
    lease_id = f"{WORKER}-{uuid.uuid4().hex[:8]}"
    ts = time.time() if now is None else now
    started = format_time(ts)
    lease_until = format_time(ts + LEASE_SECONDS)
    claimed = {"ok": False}

    def mutator(cfg):
        claimed["ok"] = False
        for j in cfg.get("jobs", []):
            if j.get("id") != job_id:
                continue
            if j.get("status") != "queued":
                return False
            j["status"] = "processing"
            j["worker"] = WORKER
            j["leaseId"] = lease_id
            j["started"] = started
            j["leaseUntil"] = lease_until
            j["rev"] = int(j.get("rev") or 0) + 1
            claimed["ok"] = True
            return True
        return False

    def verify(cfg):
        for j in cfg.get("jobs", []):
            if j.get("id") == job_id:
                return j.get("status") == "processing" and j.get("leaseId") == lease_id
        return False

    latest = mutate_scans(ws, mutator, verify=verify)
    if not claimed["ok"] or not latest or not verify(latest):
        return None
    return lease_id


def update_job(ws, job_id, lease_id=None, **fields):
    """Update one job in place with verify-and-retry. Keys set to None are removed.

    When `lease_id` is passed, the update is skipped if another worker has already reclaimed
    the job under a newer lease.
    """
    target_rev = {"value": None}

    def mutator(cfg):
        for j in cfg.get("jobs", []):
            if j.get("id") != job_id:
                continue
            if lease_id is not None and j.get("leaseId") != lease_id:
                return False
            for k, v in fields.items():
                if v is None:
                    j.pop(k, None)
                else:
                    j[k] = v
            nxt = int(j.get("rev") or 0) + 1
            j["rev"] = nxt
            target_rev["value"] = nxt
            return True
        return False

    def verify(cfg):
        if target_rev["value"] is None:
            return True
        for j in cfg.get("jobs", []):
            if j.get("id") == job_id:
                if int(j.get("rev") or 0) >= target_rev["value"]:
                    return True
                if "status" in fields and j.get("status") == fields["status"]:
                    return True
        return False

    return mutate_scans(ws, mutator, verify=verify)


def is_job_stale(job, now=None):
    """True when a `processing` job has an expired lease (or legacy start time past STALE_SECONDS)."""
    if job.get("status") != "processing":
        return False
    ts = time.time() if now is None else now
    lease_until = parse_time(job.get("leaseUntil"))
    if lease_until is not None:
        return ts > lease_until
    started = parse_time(job.get("started"))
    return started is not None and ts - started > STALE_SECONDS


def reclaim(ws, now=None):
    """Jobs a dead worker left in `processing` past their lease go back to the queue."""
    ts = time.time() if now is None else now
    reclaimed_ids = []

    def mutator(cfg):
        changed = False
        reclaimed_ids.clear()
        for j in cfg.get("jobs", []):
            if not is_job_stale(j, now=ts):
                continue
            j["status"] = "queued"
            j["requeued"] = format_time(ts)
            j["rev"] = int(j.get("rev") or 0) + 1
            for key in ("started", "worker", "leaseId", "leaseUntil"):
                j.pop(key, None)
            reclaimed_ids.append(j["id"])
            changed = True
            print(f"job {j['id']}: requeued (lease expired)", flush=True)
        return changed

    def verify(cfg):
        by_id = {j.get("id"): j for j in cfg.get("jobs", [])}
        return all(
            jid not in by_id or by_id[jid].get("status") != "processing" or by_id[jid].get("leaseId") is not None
            for jid in reclaimed_ids
        )

    return mutate_scans(ws, mutator, verify=verify)


def heartbeat(ws, active_job_id=None, lease_id=None, now=None):
    """Tell the scan page that a worker is alive and optionally extend an active job's lease.

    Best effort — a dashboard that cannot be written must never stop a scan — and throttled to
    one write a minute when idle. Always re-reads fresh config inside `mutate_scans` so a
    heartbeat write never clobbers a newly queued job from the browser.
    """
    ts = time.time() if now is None else now
    now_str = format_time(ts)
    lease_until = format_time(ts + LEASE_SECONDS)

    def mutator(cfg):
        prev = cfg.get("worker")
        last = parse_time(prev.get("at")) if isinstance(prev, dict) else None
        idle_fresh = last is not None and abs(ts - last) < HEARTBEAT_WRITE_SECONDS
        renewed = False
        if active_job_id and lease_id:
            for j in cfg.get("jobs", []):
                if j.get("id") == active_job_id and j.get("status") == "processing" and j.get("leaseId") == lease_id:
                    j["leaseUntil"] = lease_until
                    renewed = True
                    break
        if idle_fresh and not renewed:
            return False
        cfg["worker"] = {"id": WORKER, "at": now_str}
        return True

    try:
        return mutate_scans(ws, mutator, retries=2)
    except Exception as e:
        print("heartbeat skipped:", e, flush=True)
        return None


def _start_lease_keeper(job_id, lease_id):
    """Renew the active job lease in the background while heavy GPU scripts run."""
    stop = threading.Event()

    def loop():
        while not stop.wait(LEASE_RENEW_SECONDS):
            try:
                with HAWebSocket(URL, TOKEN, timeout=30) as lws:
                    heartbeat(lws, active_job_id=job_id, lease_id=lease_id)
            except Exception as e:
                print(f"job {job_id}: lease renewal skipped: {e}", flush=True)

    t = threading.Thread(target=loop, name=f"lease-{job_id}", daemon=True)
    t.start()
    return stop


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
    lease_id = claim_job(ws, jid)
    if not lease_id:
        print(f"job {jid}: skipped (already claimed)", flush=True)
        return
    print(f"job {jid}: {room}, {len(job['files'])} photos (lease {lease_id})", flush=True)
    stop_lease = _start_lease_keeper(jid, lease_id)
    try:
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
        update_job(ws, jid, lease_id=lease_id, status="done", proposal=proposal,
                   finished=format_time(), leaseId=None, leaseUntil=None)
        print(f"job {jid}: done, {len(proposal['moves'])} moves, {len(proposal['adds'])} additions", flush=True)
    except Exception as e:
        traceback.print_exc()
        update_job(ws, jid, lease_id=lease_id, status="error", error=str(e)[:300],
                   leaseId=None, leaseUntil=None)
    finally:
        stop_lease.set()


def main(once=False):
    if not TOKEN:
        raise SystemExit("HASS_TOKEN is required")
    while True:
        try:
            with HAWebSocket(URL, TOKEN, timeout=60) as ws:
                cfg = reclaim(ws)
                heartbeat(ws)
                for job in [j for j in (cfg or {}).get("jobs", []) if j.get("status") == "queued"]:
                    process(ws, job)
        except Exception as e:
            print("poll failed:", e, flush=True)
        if once:
            return
        time.sleep(20)


if __name__ == "__main__":
    main(once="--once" in sys.argv)
