#!/bin/sh
# Throw the House 3D sandbox away and rebuild it from the committed seed configuration.
#
#   ./sandbox/reset.sh
#
# Stop + remove only the sandbox container, wipe $SANDBOX_HOME/config (Home Assistant also
# writes there as root, so the wipe runs through a throwaway container of the same image
# when the plain rm is not enough), seed config.seed again, start and re-onboard.
#
# Nothing else on the host is touched: production Home Assistant, `snowluma` and every
# other container keep running with their original start times.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SANDBOX_HOME=${SANDBOX_HOME:-$HOME/house3d-sandbox}
CONFIG_DIR=$SANDBOX_HOME/config
CONTAINER=${SANDBOX_CONTAINER:-house3d-ha-sandbox}
IMAGE=${SANDBOX_IMAGE:-ghcr.io/home-assistant/home-assistant:stable}

case "$CONFIG_DIR" in
  /*) ;;
  *) echo "SANDBOX_HOME must be an absolute path (got $SANDBOX_HOME)" >&2; exit 1 ;;
esac
# Refuse a suspiciously broad path before any rm -rf: the config dir must be a directory
# named "config" under the sandbox home, never $HOME itself or "/".
if [ "$CONFIG_DIR" = "/" ] || [ "$CONFIG_DIR" = "$HOME" ] || [ "$(basename "$CONFIG_DIR")" != "config" ]; then
  echo "Refusing to wipe $CONFIG_DIR: expected .../house3d-sandbox/config." >&2
  exit 1
fi

if docker container inspect "$CONTAINER" >/dev/null 2>&1; then
  echo "Stopping and removing $CONTAINER ..."
  docker stop --time 15 "$CONTAINER" >/dev/null 2>&1 || true
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
fi

if [ -e "$CONFIG_DIR" ]; then
  echo "Wiping $CONFIG_DIR ..."
  rm -rf "$CONFIG_DIR" 2>/dev/null || true
  if [ -e "$CONFIG_DIR" ]; then
    # Home Assistant runs as root inside the container, so parts of /config may be root-owned.
    # Delete them from inside the same image instead of asking the host user to sudo.
    docker run --rm --entrypoint sh -v "$CONFIG_DIR:/w" "$IMAGE" -c 'find /w -mindepth 1 -delete' >/dev/null 2>&1 || true
    rm -rf "$CONFIG_DIR" 2>/dev/null || true
  fi
  if [ -e "$CONFIG_DIR" ]; then
    echo "Could not wipe $CONFIG_DIR; remove it manually and re-run." >&2
    exit 1
  fi
fi

# An old .env belongs to the sandbox that was just thrown away; a re-seed writes a new one.
rm -f "$SANDBOX_HOME/.env"

echo "Re-seeding and starting ..."
SANDBOX_HOME=$SANDBOX_HOME SANDBOX_CONTAINER=$CONTAINER SANDBOX_IMAGE=$IMAGE "$SCRIPT_DIR/run.sh"
"$SCRIPT_DIR/seed.sh"
