"""Creates (or updates) House 3D's dashboards in Home Assistant, over its websocket API (stdlib only).

  HASS_URL=http://homeassistant.local:8123 HASS_TOKEN=<long-lived access token> python3 tools/setup_dashboard.py [--dry-run] [--version ID]

- "House 3D" (sidebar, /house-3d): one panel view with a `custom:house3d-card`. The module resource
  /local/house3d/panel.js carries ?v=<build>: Home Assistant serves /local with a 31-day browser
  cache, so a new build needs a new URL. Run this again after every install to bump it.
- "house3d-data" (hidden, readable by every user): where the editor's "Save & apply" keeps the plan;
  writes are gated by hass.user.is_admin in the app.
- "house3d-scans" (hidden, admins only): the photo-scan job queue.
--dry-run prints the resource URL and the dashboard change without writing anything.
Create the token in your HA profile (Security -> Long-lived access tokens). It is only read from the
environment and never written anywhere.
"""
import argparse, base64, json, os, pathlib, re, socket, ssl, struct, sys, urllib.parse

URL = os.environ.get("HASS_URL", "http://homeassistant.local:8123").rstrip("/")
TOKEN = os.environ.get("HASS_TOKEN")
DIST_DIR = pathlib.Path(__file__).resolve().parents[1] / "web" / "dist"
DIST = DIST_DIR / "index.html"


class WS:
    def __init__(self):
        u = urllib.parse.urlparse(URL)
        port = u.port or (443 if u.scheme == "https" else 80)
        base = u.path.rstrip("/")
        path = base + "/websocket" if base.endswith("/core") else base + "/api/websocket"
        s = socket.create_connection((u.hostname, port), timeout=30)
        if u.scheme == "https":
            s = ssl.create_default_context().wrap_socket(s, server_hostname=u.hostname)
        self.s = s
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
        self.recv()  # auth_required
        self.send({"type": "auth", "access_token": TOKEN})
        if self.recv().get("type") != "auth_ok":
            sys.exit("Home Assistant rejected the token.")

    def send(self, obj):
        p = json.dumps(obj).encode()
        n = len(p)
        h = bytes([0x81]) + (bytes([0x80 | n]) if n < 126 else bytes([0x80 | 126]) + struct.pack(">H", n)
                             if n < 65536 else bytes([0x80 | 127]) + struct.pack(">Q", n))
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
            if n == 126:
                n = struct.unpack(">H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._read(8))[0]
            data += self._read(n)
            if b0 & 0x80:
                return json.loads(data)

    def call(self, msg):
        self.id += 1
        self.send(dict(msg, id=self.id))
        while True:
            r = self.recv()
            if r.get("id") == self.id:
                return r


def resolve_version(explicit=None):
    """The build id, or a hard failure: silently reusing ?v=1 makes an update look broken for 31 days."""
    if explicit:
        return explicit
    env = os.environ.get("HOUSE3D_VERSION")
    if env:
        return env
    build = DIST_DIR / "build.txt"
    if build.exists():
        value = build.read_text(encoding="utf-8").strip()
        if value:
            return value
    if DIST.exists():
        m = re.search(r'assets/(?:index|main)-([^".]+)\.js', DIST.read_text(encoding="utf-8"))
        if m:
            return m.group(1)
    sys.exit("Cannot determine the build id. Run tools/install.sh (it writes web/dist/build.txt) "
             "or pass --version <id>.")


parser = argparse.ArgumentParser(description="Create or refresh the House 3D dashboards and resource.")
parser.add_argument("--dry-run", action="store_true", help="Print what would change; write nothing.")
parser.add_argument("--version", help="Build id for the cache-busting resource URL.")
args = parser.parse_args()
if not TOKEN:
    sys.exit("Set HASS_TOKEN (a long-lived access token) and HASS_URL.")
version = resolve_version(args.version)
if args.dry_run:
    print(f"dry run: build {version}")

w = WS()
# The panel is the new default: a module resource registers <house3d-panel>/<house3d-card>, and the
# dashboard is one full-width panel view with that card. No iframe, so Home Assistant hands the
# element its live `hass` object directly.
listing = w.call({"type": "lovelace/resources/list"})
resources = {r["url"].split("?")[0]: r for r in listing.get("result", [])}
url = f"/local/house3d/panel.js?v={version}"
existing = resources.get("/local/house3d/panel.js")
if existing:
    if args.dry_run:
        print(f"would update the panel module: {existing['url']} -> {url}")
    else:
        r = w.call({"type": "lovelace/resources/update", "resource_id": existing["id"], "url": url})
        print("updated the panel module:", "ok" if r.get("success") else r.get("error"))
        if not r.get("success"):
            raise SystemExit(r.get("error") or "updating the resource failed")
else:
    if args.dry_run:
        print(f"would create the panel module: {url}")
    else:
        r = w.call({"type": "lovelace/resources/create", "res_type": "module", "url": url})
        print("created the panel module:", "ok" if r.get("success") else r.get("error"))
        if not r.get("success"):
            raise SystemExit(r.get("error") or "creating the resource failed")

have = {d["url_path"] for d in w.call({"type": "lovelace/dashboards/list"})["result"]}
for path, title, icon, sidebar, admin in [
    # Read by every household member (the dashboard shows in the sidebar); writes are gated by
    # hass.user.is_admin in web/src/ha.js#saveStoredPlan, so non-admins only get the read.
    ("house3d-data", "House 3D (plan storage)", "mdi:database", False, False),
    ("house3d-scans", "House 3D (scan jobs)", "mdi:camera", False, True),
    ("house-3d", "House 3D", "mdi:home-floor-3", True, False),
]:
    if path not in have:
        if args.dry_run:
            print(f"would create dashboard {path} (require_admin={admin}, sidebar={sidebar})")
        else:
            r = w.call({"type": "lovelace/dashboards/create", "url_path": path, "title": title, "icon": icon,
                        "show_in_sidebar": sidebar, "require_admin": admin, "mode": "storage"})
            print(f"created {path}:", r.get("success"), r.get("error") or "")

# Keep any views the user added next to ours; only replace our own first view.
try:
    current = w.call({"type": "lovelace/config", "url_path": "house-3d"}).get("result") or {}
except Exception:
    current = {}
views = [v for v in current.get("views", []) if v.get("path") != "house"]
views.insert(0, {"title": "House", "path": "house", "type": "panel",
                 "cards": [{"type": "custom:house3d-card"}]})
cfg = {**current, "views": views}
if args.dry_run:
    print(f"would set the House 3D dashboard: {len(views) - 1} other view(s) kept, "
          f"view 'house' -> custom:house3d-card (build {version})")
    sys.exit(0)
r = w.call({"type": "lovelace/config/save", "url_path": "house-3d", "config": cfg})
print("House 3D dashboard:", "ok" if r.get("success") else r.get("error"), f"(build {version})")
if not r.get("success"):
    raise SystemExit(r.get("error") or "saving the dashboard failed")
