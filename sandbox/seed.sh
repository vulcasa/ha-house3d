#!/bin/sh
# Complete Home Assistant onboarding for the House 3D sandbox over HTTP, then create the
# household (non-admin) account and a long-lived owner token for tools/setup_dashboard.py.
#
#   ./sandbox/seed.sh
#   SANDBOX_URL=http://127.0.0.1:8124 ./sandbox/seed.sh
#
# Credentials come from the environment, with disposable defaults (documented in README):
#   SANDBOX_ADMIN_USER / SANDBOX_ADMIN_PASSWORD   owner, administrator, language zh-Hans
#   SANDBOX_USER_USER  / SANDBOX_USER_PASSWORD    family member, NON-admin
# They are written to $SANDBOX_HOME/.env (mode 600) together with the owner token and are
# never committed. Re-running on an already seeded sandbox is a no-op.
#
# Uses curl + jq for HTTP; the websocket calls (create user, long-lived token) use python3
# from the standard library, so nothing has to be installed on the host.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SANDBOX_HOME=${SANDBOX_HOME:-$HOME/house3d-sandbox}
ENV_FILE=$SANDBOX_HOME/.env
URL=${SANDBOX_URL:-http://127.0.0.1:8124}
URL=${URL%/}
TIMEOUT=${SANDBOX_WAIT_SECONDS:-300}

ADMIN_USER=${SANDBOX_ADMIN_USER:-house3d-admin}
ADMIN_PASSWORD=${SANDBOX_ADMIN_PASSWORD:-sandbox-admin-3d}
ADMIN_NAME=${SANDBOX_ADMIN_NAME:-House 3D Admin}
USER_USER=${SANDBOX_USER_USER:-family}
USER_PASSWORD=${SANDBOX_USER_PASSWORD:-sandbox-family-3d}
USER_NAME=${SANDBOX_USER_NAME:-Family}
LANGUAGE=${SANDBOX_LANGUAGE:-zh-Hans}

command -v curl >/dev/null 2>&1 || { echo "curl is required" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "python3 is required (websocket calls)" >&2; exit 1; }
if ! command -v jq >/dev/null 2>&1; then
  echo "jq is required. Install it (sudo apt-get install -y jq) and re-run." >&2
  echo "Nothing was changed." >&2
  exit 1
fi

api() { # api METHOD PATH [BODY]  (uses $TOKEN when set)
  method=$1
  path=$2
  body=${3-}
  if [ -n "${TOKEN-}" ]; then
    if [ -n "$body" ]; then
      curl -sS -X "$method" -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
        --data-binary "$body" "$URL$path"
    else
      curl -sS -X "$method" -H "Authorization: Bearer $TOKEN" "$URL$path"
    fi
  else
    if [ -n "$body" ]; then
      curl -sS -X "$method" -H "Content-Type: application/json" --data-binary "$body" "$URL$path"
    else
      curl -sS -X "$method" "$URL$path"
    fi
  fi
}

echo "Waiting for Home Assistant at $URL (up to ${TIMEOUT}s) ..."
i=0
while [ "$i" -lt "$TIMEOUT" ]; do
  c=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$URL/api/onboarding" || true)
  if [ "$c" = "200" ] || [ "$c" = "404" ]; then
    # /api/ also answers once the HTTP layer is up; 401 is the expected answer here.
    a=$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 "$URL/api/" || true)
    case "$a" in 200|401) break ;; esac
  fi
  i=$((i + 3))
  sleep 3
done
if [ "$c" != "200" ] && [ "$c" != "404" ]; then
  echo "Home Assistant did not answer ($URL/api/onboarding -> $c)." >&2
  echo "Is the container running? docker ps --filter name=house3d-ha-sandbox" >&2
  exit 1
fi

# Current Home Assistant returns the onboarding progress (an array of steps), not the
# client_id it returned in older releases. The frontend uses its own origin as client_id,
# which indieauth accepts when it matches the request host; we do the same.
ONBOARDED=0
if [ "$c" = "404" ]; then
  ONBOARDED=1
elif [ "$c" = "200" ]; then
  ONB=$(curl -sS "$URL/api/onboarding")
  PENDING=$(printf '%s' "$ONB" | jq -r 'if type == "array" then ([.[] | select(.done != true)] | length) else 1 end' 2>/dev/null || echo 1)
  if [ "$PENDING" = "0" ]; then ONBOARDED=1; fi
fi

# Already seeded and the stored token still works: nothing to do.
if [ -f "$ENV_FILE" ]; then
  OLD_TOKEN=$(sed -n 's/^SANDBOX_OWNER_TOKEN=//p' "$ENV_FILE" | head -1)
  if [ -n "$OLD_TOKEN" ]; then
    if [ "$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $OLD_TOKEN" "$URL/api/")" = "200" ]; then
      echo "Sandbox is already seeded; token in $ENV_FILE is valid."
      echo "  admin:  $ADMIN_USER"
      echo "  family: $USER_USER"
      echo "  url:    $URL/"
      exit 0
    fi
  fi
fi

if [ "$ONBOARDED" = "1" ]; then
  echo "Home Assistant is already onboarded but no valid owner token is stored in $ENV_FILE." >&2
  echo "Run ./sandbox/reset.sh for a clean sandbox, or put a token into $ENV_FILE." >&2
  exit 1
fi

CLIENT_ID=${SANDBOX_CLIENT_ID:-$URL/}
REDIRECT_URI=${SANDBOX_REDIRECT_URI:-$URL/onboarding.html}

echo "Onboarding the owner account '$ADMIN_USER' (language $LANGUAGE) ..."
BODY=$(jq -n --arg client_id "$CLIENT_ID" --arg name "$ADMIN_NAME" --arg username "$ADMIN_USER" \
  --arg password "$ADMIN_PASSWORD" --arg language "$LANGUAGE" \
  '{client_id: $client_id, name: $name, username: $username, password: $password, language: $language}')
USERS=$(api POST /api/onboarding/users "$BODY")
AUTH_CODE=$(printf '%s' "$USERS" | jq -r '.auth_code // empty')
if [ -z "$AUTH_CODE" ]; then
  echo "Creating the owner failed: $USERS" >&2
  exit 1
fi

TOKEN_JSON=$(curl -sS -X POST "$URL/auth/token" \
  -H "Content-Type: application/x-www-form-urlencoded" \
  --data-urlencode "grant_type=authorization_code" \
  --data-urlencode "code=$AUTH_CODE" \
  --data-urlencode "client_id=$CLIENT_ID")
TOKEN=$(printf '%s' "$TOKEN_JSON" | jq -r '.access_token // empty')
if [ -z "$TOKEN" ]; then
  echo "Token exchange failed: $TOKEN_JSON" >&2
  exit 1
fi

echo "Completing the remaining onboarding steps ..."
for step in core_config analytics; do
  out=$(api POST "/api/onboarding/$step" '{}' || true)
  printf '  %-14s %s\n' "$step" "$(printf '%s' "$out" | jq -c . 2>/dev/null || printf '%s' "$out")"
done
out=$(api POST /api/onboarding/integration \
  "$(jq -n --arg client_id "$CLIENT_ID" --arg redirect_uri "$REDIRECT_URI" \
     '{client_id: $client_id, redirect_uri: $redirect_uri}')" || true)
printf '  %-14s %s\n' "integration" "$(printf '%s' "$out" | jq -c . 2>/dev/null || printf '%s' "$out")"

# The house3d-data dashboard must be readable by the family account below; creating the
# dashboards themselves happens later in tools/setup_dashboard.py.

echo "Creating the non-admin household account '$USER_USER' and a long-lived owner token ..."
WS_OUT=$(python3 - "$URL" "$TOKEN" "$USER_USER" "$USER_PASSWORD" "$USER_NAME" <<'PY'
import base64, json, os, socket, ssl, struct, sys, urllib.parse

url, token, username, password, name = sys.argv[1:6]
u = urllib.parse.urlparse(url)
port = u.port or (443 if u.scheme == "https" else 80)
s = socket.create_connection((u.hostname, port), timeout=30)
if u.scheme == "https":
    s = ssl.create_default_context().wrap_socket(s, server_hostname=u.hostname)
key = base64.b64encode(os.urandom(16)).decode()
s.sendall((f"GET /api/websocket HTTP/1.1\r\nHost: {u.hostname}\r\nUpgrade: websocket\r\n"
           f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
hdr = b""
while b"\r\n\r\n" not in hdr:
    chunk = s.recv(1)
    if not chunk:
        raise SystemExit("websocket handshake failed")
    hdr += chunk
buf = b""
mid = 0


def recv():
    global buf
    data = b""
    while True:
        while len(buf) < 2:
            buf += s.recv(65536)
        b0, b1 = buf[0], buf[1]
        buf = buf[2:]
        n = b1 & 0x7F
        if n == 126:
            while len(buf) < 2:
                buf += s.recv(65536)
            n = struct.unpack(">H", buf[:2])[0]
            buf = buf[2:]
        elif n == 127:
            while len(buf) < 8:
                buf += s.recv(65536)
            n = struct.unpack(">Q", buf[:8])[0]
            buf = buf[8:]
        while len(buf) < n:
            buf += s.recv(65536)
        data += buf[:n]
        buf = buf[n:]
        if b0 & 0x80:
            return json.loads(data)


def send(obj):
    p = json.dumps(obj).encode()
    n = len(p)
    if n < 126:
        h = bytes([0x81, 0x80 | n])
    elif n < 65536:
        h = bytes([0x81, 0x80 | 126]) + struct.pack(">H", n)
    else:
        h = bytes([0x81, 0x80 | 127]) + struct.pack(">Q", n)
    m = os.urandom(4)
    s.sendall(h + m + bytes(b ^ m[i % 4] for i, b in enumerate(p)))


def call(msg):
    global mid
    mid += 1
    send(dict(msg, id=mid))
    while True:
        r = recv()
        if r.get("id") == mid:
            return r


recv()  # auth_required
send({"type": "auth", "access_token": token})
if recv().get("type") != "auth_ok":
    raise SystemExit("Home Assistant rejected the owner token")

users = call({"type": "config/auth/list"}).get("result", [])
existing = {str(x.get("username") or "").lower() for x in users}
created = False
if username.lower() not in existing:
    # Current Home Assistant splits this in two: create the (credential-less) user, then
    # attach a Home Assistant username/password to it. Older releases took both at once.
    r = call({"type": "config/auth/create", "name": name,
              "group_ids": ["system-users"], "local_only": False})
    if not r.get("success"):
        raise SystemExit(f"creating {username} failed: {r.get('error')}")
    user_id = r["result"]["user"]["id"]
    r = call({"type": "config/auth_provider/homeassistant/create",
              "user_id": user_id, "username": username, "password": password})
    if not r.get("success"):
        raise SystemExit(f"setting the password for {username} failed: {r.get('error')}")
    created = True

# Home location / locale, so met, sun times and the server-side language are not UTC/en.
core = call({"type": "config/core/update", "latitude": 31.2304, "longitude": 121.4737,
             "elevation": 4, "unit_system": "metric", "time_zone": "Asia/Shanghai",
             "currency": "CNY", "country": "CN", "language": "zh-Hans",
             "location_name": "House 3D Sandbox"})
if not core.get("success"):
    print(f"warning: config/core/update failed: {core.get('error')}", file=sys.stderr)

r = call({"type": "auth/long_lived_access_token", "client_name": "house3d-sandbox", "lifespan": 365})
if not r.get("success"):
    raise SystemExit(f"creating a long-lived token failed: {r.get('error')}")
print(json.dumps({"created": created, "core": bool(core.get("success")),
                  "token": r["result"], "users": len(users) + (1 if created else 0)}))
PY
)
LLAT=$(printf '%s' "$WS_OUT" | jq -r '.token // empty')
if [ -z "$LLAT" ]; then
  echo "Websocket setup failed: $WS_OUT" >&2
  exit 1
fi
CREATED=$(printf '%s' "$WS_OUT" | jq -r '.created')
CORE_OK=$(printf '%s' "$WS_OUT" | jq -r '.core')

TOKEN=$LLAT
if [ "$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $LLAT" "$URL/api/")" != "200" ]; then
  echo "The new owner token does not work against /api/." >&2
  exit 1
fi

umask 077
mkdir -p "$SANDBOX_HOME"
cat > "$ENV_FILE" <<EOF
# House 3D sandbox — disposable credentials, generated by sandbox/seed.sh.
# Never commit this file (sandbox/.env is in .gitignore).
SANDBOX_URL=$URL
SANDBOX_ADMIN_USER=$ADMIN_USER
SANDBOX_ADMIN_PASSWORD=$ADMIN_PASSWORD
SANDBOX_USER_USER=$USER_USER
SANDBOX_USER_PASSWORD=$USER_PASSWORD
SANDBOX_OWNER_TOKEN=$LLAT
EOF
chmod 600 "$ENV_FILE"

echo
echo "Sandbox ready: $URL/"
echo "  owner (admin, zh-Hans): $ADMIN_USER"
echo "  family (non-admin):     $USER_USER$( [ "$CREATED" = "true" ] && echo "  (created)" || echo "  (already existed)")"
echo "  core config:            $( [ "$CORE_OK" = "true" ] && echo "Asia/Shanghai, zh-Hans, metric" || echo "NOT updated (see warning)")"
echo "  token + passwords:      $ENV_FILE (mode 600, not in git)"
echo
echo "Next: install House 3D into the sandbox:"
echo "  HASS_URL=$URL HASS_TOKEN=\$(sed -n 's/^SANDBOX_OWNER_TOKEN=//p' $ENV_FILE) \\"
echo "    python3 tools/setup_dashboard.py"
