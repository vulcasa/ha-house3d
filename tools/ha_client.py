"""Minimal stdlib-only Home Assistant WebSocket client shared by House 3D tools.

Supports http:// and https://, Home Assistant Supervisor proxy URLs (http://supervisor/core ->
/core/websocket), reverse-proxy subpaths, fragmented frames, EOF detection, Close frames, and
automatic Pong replies to server Ping frames.
"""
import base64
import json
import os
import socket
import ssl
import struct
import urllib.parse


class HAWebSocketError(RuntimeError):
    """Raised when the Home Assistant WebSocket handshake, auth, or command fails."""


def ws_path(url):
    """WebSocket request path for a Home Assistant base URL."""
    u = urllib.parse.urlparse(url.rstrip("/"))
    base = u.path.rstrip("/")
    # Through the Supervisor proxy (http://supervisor/core), the socket lives at /core/websocket.
    return base + "/websocket" if base.endswith("/core") else base + "/api/websocket"


class HAWebSocket:
    """Synchronous Home Assistant /api/websocket client (Python standard library only)."""

    def __init__(self, url, token, timeout=30, sock=None):
        u = urllib.parse.urlparse(url.rstrip("/"))
        path = ws_path(url)
        if sock is None:
            secure = u.scheme == "https"
            port = u.port or (443 if secure else 80)
            s = socket.create_connection((u.hostname, port), timeout=timeout)
            if secure:
                s = ssl.create_default_context().wrap_socket(s, server_hostname=u.hostname)
            self.s = s
        else:
            self.s = sock
        host = u.hostname or "localhost"
        key = base64.b64encode(os.urandom(16)).decode()
        req = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        )
        try:
            self.s.sendall(req.encode("ascii"))
            hdr = b""
            while b"\r\n\r\n" not in hdr:
                ch = self.s.recv(1)
                if not ch:
                    raise ConnectionError(f"Home Assistant closed the websocket during handshake ({path})")
                hdr += ch
            first = hdr.split(b"\r\n", 1)[0].decode(errors="replace")
            if " 101 " not in first:
                raise HAWebSocketError(f"No websocket at {url} {path} ({first})")
            self.buf = b""
            self.id = 0
            self.recv()  # auth_required
            self.send({"type": "auth", "access_token": token})
            auth = self.recv()
            if auth.get("type") != "auth_ok":
                raise HAWebSocketError(f"Home Assistant refused the token: {auth.get('message') or auth}")
        except BaseException:
            self.close()
            raise

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        self.close()

    def close(self):
        try:
            self.s.close()
        except Exception:
            pass

    def _send_frame(self, opcode, payload):
        n = len(payload)
        head = bytes([0x80 | (opcode & 0x0F)])
        if n < 126:
            head += bytes([0x80 | n])
        elif n < 65536:
            head += bytes([0x80 | 126]) + struct.pack(">H", n)
        else:
            head += bytes([0x80 | 127]) + struct.pack(">Q", n)
        mask = os.urandom(4)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.s.sendall(head + mask + masked)

    def send(self, obj):
        self._send_frame(0x1, json.dumps(obj).encode("utf-8"))

    def _read(self, n):
        while len(self.buf) < n:
            chunk = self.s.recv(65536)
            if not chunk:
                raise ConnectionError("websocket closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def recv(self):
        data = b""
        while True:
            b0, b1 = self._read(2)
            fin = bool(b0 & 0x80)
            opcode = b0 & 0x0F
            masked = bool(b1 & 0x80)
            n = b1 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._read(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._read(8))[0]
            mask = self._read(4) if masked else None
            payload = self._read(n)
            if mask is not None:
                payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
            if opcode == 0x8:  # Close
                raise ConnectionError("websocket closed")
            if opcode == 0x9:  # Ping -> reply Pong immediately without breaking fragmented messages
                self._send_frame(0xA, payload)
                continue
            if opcode == 0xA:  # Pong
                continue
            data += payload
            if fin:
                return json.loads(data.decode("utf-8"))

    def call_raw(self, msg):
        """Send a command and return the raw Home Assistant response dict."""
        self.id += 1
        self.send(dict(msg, id=self.id))
        while True:
            r = self.recv()
            if r.get("id") == self.id:
                return r

    def call(self, msg):
        """Send a command and return `result`, raising HAWebSocketError on failure."""
        r = self.call_raw(msg)
        if not r.get("success", True):
            err = r.get("error") or {}
            if isinstance(err, dict):
                detail = f"{err.get('code')}: {err.get('message')}"
            else:
                detail = str(err)
            raise HAWebSocketError(f"{msg.get('type')}: {detail}")
        return r.get("result")
