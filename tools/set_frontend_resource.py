#!/usr/bin/env python3
"""Create, update or replace one Home Assistant dashboard resource (stdlib only).

  HASS_URL=http://homeassistant.local:8123 HASS_TOKEN=<long-lived token> \
    python3 tools/set_frontend_resource.py /local/community/ha-house3d/house3d.js?v=abc123

HACS registers dashboard elements itself, but a manual install (and the HACS layout test with
tools/install-hacs.sh) needs the same Lovelace resource. This is the resource half of
tools/setup_dashboard.py, kept separate so the HACS installer can point at a different file
without also rewriting the House 3D dashboards.

- The resource is matched by URL without its query string.
- --replace PATH updates the resource whose URL is PATH (query ignored) instead of creating a
  second one; use it to swap /local/house3d/panel.js for the HACS path and back again.
- --dry-run prints what would change and writes nothing.
- The token is only read from the environment and never printed.
"""
import argparse
import base64
import json
import os
import socket
import ssl
import struct
import sys
import urllib.parse

URL = os.environ.get("HASS_URL", "http://homeassistant.local:8123").rstrip("/")
TOKEN = os.environ.get("HASS_TOKEN")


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
        self.s.sendall((f"GET {path} HTTP/1.1\r\nHost: {u.hostname}\r\nUpgrade: websocket\r\n"
                        f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\n"
                        f"Sec-WebSocket-Version: 13\r\n\r\n").encode())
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


def base_of(url):
    return url.split("?", 1)[0]


parser = argparse.ArgumentParser(description="Create/update a Home Assistant dashboard resource.")
parser.add_argument("url", nargs="?", help="Resource URL, e.g. /local/community/ha-house3d/house3d.js?v=abc")
parser.add_argument("--list", action="store_true", help="List the dashboard resources and exit.")
parser.add_argument("--delete", metavar="PATH", help="Delete the resource at this URL (query ignored).")
parser.add_argument("--replace", metavar="PATH",
                    help="Update the resource at this URL (query ignored) instead of creating another one.")
parser.add_argument("--dry-run", action="store_true", help="Print what would change; write nothing.")
args = parser.parse_args()

if args.list or args.delete:
    if not TOKEN:
        sys.exit("Set HASS_TOKEN (a long-lived access token) and HASS_URL.")
    w = WS()
    listing = w.call({"type": "lovelace/resources/list"})
    rows = listing.get("result", [])
    if args.list:
        for r in rows:
            print(f"{r.get('id')}\t{r.get('type')}\t{r.get('url')}")
        sys.exit(0)
    want = base_of(args.delete)
    existing = next((r for r in rows if base_of(r.get("url", "")) == want), None)
    if not existing:
        sys.exit(f"no resource at {args.delete}")
    r = w.call({"type": "lovelace/resources/delete", "resource_id": existing["id"]})
    if not r.get("success"):
        raise SystemExit(r.get("error") or "deleting the resource failed")
    print(f"deleted the module: {existing.get('url')}")
    sys.exit(0)

if not args.url:
    parser.error("url is required unless --list/--delete is used")
target = args.url
look_for = base_of(args.replace or target)
if not target.startswith(("/local/", "/hacsfiles/", "http://", "https://")):
    sys.exit(f"Not a dashboard resource URL: {target}")
if args.dry_run:
    print(f"dry run: resource {target}")
    sys.exit(0)
if not TOKEN:
    sys.exit("Set HASS_TOKEN (a long-lived access token) and HASS_URL.")

w = WS()
listing = w.call({"type": "lovelace/resources/list"})
existing = next((r for r in listing.get("result", [])
                 if base_of(r.get("url", "")) == look_for), None)
if existing:
    if existing.get("url") == target:
        print(f"resource already current: {target}")
        sys.exit(0)
    r = w.call({"type": "lovelace/resources/update", "resource_id": existing["id"], "url": target})
    if not r.get("success"):
        raise SystemExit(r.get("error") or "updating the resource failed")
    print(f"updated the module: {existing.get('url')} -> {target}")
else:
    r = w.call({"type": "lovelace/resources/create", "res_type": "module", "url": target})
    if not r.get("success"):
        raise SystemExit(r.get("error") or "creating the resource failed")
    print(f"created the module: {target}")
