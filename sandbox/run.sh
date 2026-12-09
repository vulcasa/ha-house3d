#!/bin/sh
# Start the disposable House 3D Home Assistant sandbox (Docker, no compose).
#
#   ./sandbox/run.sh                  # on the machine that runs Docker (Hermes or a laptop)
#   SANDBOX_PORT=8124 ./sandbox/run.sh
#
# There is deliberately no docker-compose file: the target host has neither `docker compose`
# nor `docker-compose`, so this is a plain `docker run`. It only ever stops/removes the
# container named $SANDBOX_CONTAINER (default house3d-ha-sandbox); every other container on
# the host, in particular the production HA and `snowluma`, is left alone.
#
# Layout on the host:
#   $SANDBOX_HOME/config   -> /config in the container (volume; disposable)
#   $SANDBOX_HOME/.env     -> credentials written by seed.sh (never committed)
#
# This starts the sandbox only. Run seed.sh afterwards to complete onboarding.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SANDBOX_HOME=${SANDBOX_HOME:-$HOME/house3d-sandbox}
CONFIG_DIR=$SANDBOX_HOME/config
SEED_DIR=${SANDBOX_SEED_DIR:-$SCRIPT_DIR/config.seed}
CONTAINER=${SANDBOX_CONTAINER:-house3d-ha-sandbox}
IMAGE=${SANDBOX_IMAGE:-ghcr.io/home-assistant/home-assistant:stable}
HOST_PORT=${SANDBOX_PORT:-8124}
TZ_NAME=${SANDBOX_TZ:-Asia/Shanghai}

command -v docker >/dev/null 2>&1 || { echo "docker is not installed or not in PATH" >&2; exit 1; }

if [ ! -d "$SEED_DIR" ]; then
  echo "Seed configuration not found: $SEED_DIR" >&2
  exit 1
fi

# Never touch any container but ours: stop and remove by exact name, ignore "not found".
if docker container inspect "$CONTAINER" >/dev/null 2>&1; then
  echo "Stopping and removing the previous $CONTAINER ..."
  docker stop --time 15 "$CONTAINER" >/dev/null 2>&1 || true
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
fi

mkdir -p "$CONFIG_DIR"
if [ ! -f "$CONFIG_DIR/configuration.yaml" ]; then
  echo "Seeding $CONFIG_DIR from $SEED_DIR ..."
  cp -R "$SEED_DIR/." "$CONFIG_DIR/"
fi

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  echo "Pulling $IMAGE (about 1.5 GB, this can take a while) ..."
  docker pull "$IMAGE"
fi

echo "Starting $CONTAINER on port $HOST_PORT ..."
docker run -d \
  --name "$CONTAINER" \
  --restart=no \
  -p "${HOST_PORT}:8123" \
  -e "TZ=$TZ_NAME" \
  -v "$CONFIG_DIR:/config" \
  "$IMAGE" >/dev/null

HOST_IP=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
[ -n "$HOST_IP" ] || HOST_IP=127.0.0.1
echo
echo "House 3D Home Assistant sandbox is starting."
echo "  container: $CONTAINER  ($(docker inspect -f '{{.Id}}' "$CONTAINER" | cut -c1-12))"
echo "  image:     $IMAGE"
echo "  config:    $CONFIG_DIR"
echo "  local:     http://127.0.0.1:$HOST_PORT/"
echo "  LAN:       http://$HOST_IP:$HOST_PORT/"
echo
echo "Next: ./sandbox/seed.sh  (waits for Home Assistant, then completes onboarding)"
