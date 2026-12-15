"""Unit tests for House 3D Python tooling (stdlib unittest only)."""
import json
import pathlib
import socket
import struct
import sys
import threading
import unittest

TOOLS_DIR = pathlib.Path(__file__).resolve().parent
REPO_DIR = TOOLS_DIR.parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import check_plan  # noqa: E402
from ha_client import HAWebSocket, HAWebSocketError, ws_path  # noqa: E402


def _server_frame(opcode, payload: bytes) -> bytes:
    n = len(payload)
    head = bytes([0x80 | (opcode & 0x0F)])
    if n < 126:
        head += bytes([n])
    elif n < 65536:
        head += bytes([126]) + struct.pack(">H", n)
    else:
        head += bytes([127]) + struct.pack(">Q", n)
    return head + payload


def _read_exact(sock, n):
    buf = b""
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("eof")
        buf += chunk
    return buf


def _read_client_frame(sock):
    b0, b1 = _read_exact(sock, 2)
    opcode = b0 & 0x0F
    n = b1 & 0x7F
    if n == 126:
        n = struct.unpack(">H", _read_exact(sock, 2))[0]
    elif n == 127:
        n = struct.unpack(">Q", _read_exact(sock, 8))[0]
    mask = _read_exact(sock, 4)
    raw = _read_exact(sock, n)
    return opcode, bytes(b ^ mask[i % 4] for i, b in enumerate(raw))


class TestHAClient(unittest.TestCase):
    def test_ws_path_variants(self):
        self.assertEqual(ws_path("http://homeassistant.local:8123"), "/api/websocket")
        self.assertEqual(ws_path("https://ha.example.com/"), "/api/websocket")
        self.assertEqual(ws_path("http://supervisor/core"), "/core/websocket")
        self.assertEqual(ws_path("http://supervisor/core/"), "/core/websocket")
        self.assertEqual(ws_path("https://example.com/ha"), "/ha/api/websocket")

    def test_handshake_ping_pong_and_call(self):
        client_sock, server_sock = socket.socketpair()
        pong_seen = []

        def server():
            try:
                hdr = b""
                while b"\r\n\r\n" not in hdr:
                    hdr += server_sock.recv(1)
                server_sock.sendall(
                    b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"
                )
                server_sock.sendall(_server_frame(0x1, json.dumps({"type": "auth_required"}).encode()))
                op, auth_raw = _read_client_frame(server_sock)
                assert op == 0x1 and json.loads(auth_raw)["access_token"] == "secret"
                server_sock.sendall(_server_frame(0x1, json.dumps({"type": "auth_ok"}).encode()))

                # Expect call id=1; send a Ping first, verify client replies Pong, then return result
                op, req_raw = _read_client_frame(server_sock)
                req = json.loads(req_raw)
                server_sock.sendall(_server_frame(0x9, b"hi"))
                pong_op, pong_body = _read_client_frame(server_sock)
                pong_seen.append((pong_op, pong_body))
                server_sock.sendall(
                    _server_frame(0x1, json.dumps({"id": req["id"], "type": "result", "success": True, "result": {"ok": 1}}).encode())
                )

                # Expect call id=2; return error
                _, req2_raw = _read_client_frame(server_sock)
                req2 = json.loads(req2_raw)
                server_sock.sendall(
                    _server_frame(
                        0x1,
                        json.dumps({"id": req2["id"], "type": "result", "success": False, "error": {"code": "nope", "message": "denied"}}).encode(),
                    )
                )
                # Send Close frame on next read
                server_sock.sendall(_server_frame(0x8, b""))
            finally:
                server_sock.close()

        t = threading.Thread(target=server, daemon=True)
        t.start()
        with HAWebSocket("http://ha.local:8123", "secret", sock=client_sock) as ws:
            self.assertEqual(ws.call({"type": "ping_test"}), {"ok": 1})
            self.assertEqual(pong_seen, [(0xA, b"hi")])
            with self.assertRaises(HAWebSocketError):
                ws.call({"type": "fail_test"})
            with self.assertRaises(ConnectionError):
                ws.recv()
        t.join(timeout=2)

    def test_eof_raises_connection_error(self):
        client_sock, server_sock = socket.socketpair()
        server_sock.close()
        with self.assertRaises(ConnectionError):
            HAWebSocket("http://ha.local:8123", "secret", sock=client_sock)


class TestCheckPlan(unittest.TestCase):
    def test_bundled_plans_clean(self):
        plans_dir = REPO_DIR / "web" / "public" / "plans"
        for name in ("demo.json", "cabinet-showroom.json", "devices-test.json"):
            bad, _raw, _cfg = check_plan.check(plans_dir / name)
            self.assertEqual(bad, [], f"{name} had violations: {bad}")

    def test_shower_head_and_curtain_sizes(self):
        hw, z0, z1 = check_plan.body({"type": "showerHead", "width": 0.3})
        self.assertAlmostEqual(hw * 2, 0.3)
        self.assertAlmostEqual(z1 - z0, 0.55)
        self.assertEqual(check_plan.device_size({"type": "curtain", "length": 0.9}), (0.9, 0.12))


if __name__ == "__main__":
    unittest.main()
