#!/bin/sh
# Install the HACS single-file build into a Home Assistant config directory and register it as a
# frontend module resource. This is the local test path for the HACS layout (no GitHub release):
#
#   cd web && npm run build:hacs && cd ..
#   HASS_TOKEN=<token> tools/install-hacs.sh --ssh hermes-debian --container house3d-ha-sandbox \
#       --ha-url http://192.168.2.64:8124
#
# It copies dist-hacs/house3d.js to <www>/community/ha-house3d/house3d.js, then points a resource at
# /local/community/ha-house3d/house3d.js?v=<sha256 first 12>. HACS itself installs the same file
# under /config/www/community/ha-house3d/ (and registers /hacsfiles/...?hacstag=...), so this
# exercises the same on-disk layout without publishing a release.
#
# The target can be:
#   --ssh HOST --container NAME   a Home Assistant in Docker on a remote host (docker exec over ssh)
#   --container NAME              a local Docker container
#   --ssh HOST                    a remote filesystem path (--www, default /config/www)
#   neither                       a local/mounted path (--www)
#
# Credentials: HASS_TOKEN in the environment, or --token-file with a local .env containing
# HASS_TOKEN= or SANDBOX_OWNER_TOKEN=. The token is never printed. --no-resource skips the
# websocket step (offline copy only).
set -eu

# macOS tar writes AppleDouble ._<name> files unless this is set; the HACS directory must hold one
# file (and a Linux HACS install never creates the extras).
COPYFILE_DISABLE=1
export COPYFILE_DISABLE

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
ARTIFACT=$REPO_DIR/dist-hacs/house3d.js
WWW=/config/www
TARGET_DIR=community/ha-house3d
SSH_HOST=
CONTAINER=
HA_URL=${HASS_URL:-}
TOKEN_FILE=
TOKEN=${HASS_TOKEN:-}
DO_RESOURCE=yes
DRY_RUN=no
REPLACE_RESOURCE=

usage() {
  awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
  cat <<'EOF'

Options:
  --ssh HOST              copy over ssh (remote filesystem, or docker exec with --container)
  --container NAME        target a Docker container's /config/www
  --www DIR               www directory (default /config/www; inside the container when --container)
  --ha-url URL            Home Assistant URL for the resource step (default $HASS_URL)
  --token-file FILE       read the token from a local .env file (HASS_TOKEN=/SANDBOX_OWNER_TOKEN=)
  --replace-resource URL  update this existing resource instead of creating a new one,
                          e.g. --replace-resource /local/house3d/panel.js
  --no-resource           copy the file only
  --dry-run               print what would happen; change nothing
  -h, --help              show this help

Examples:
  HASS_TOKEN=... tools/install-hacs.sh --ssh hermes-debian --container house3d-ha-sandbox \
      --ha-url http://192.168.2.64:8124 --replace-resource /local/house3d/panel.js
  tools/install-hacs.sh --www /mnt/config/www --ha-url http://homeassistant.local:8123 \
      --token-file ~/.ha-token
EOF
}

while [ $# -gt 0 ]; do
  case $1 in
    --ssh) SSH_HOST=${2:?--ssh needs a host}; shift 2 ;;
    --container) CONTAINER=${2:?--container needs a name}; shift 2 ;;
    --www) WWW=${2:?--www needs a path}; shift 2 ;;
    --ha-url) HA_URL=${2:?--ha-url needs a URL}; shift 2 ;;
    --token-file) TOKEN_FILE=${2:?--token-file needs a path}; shift 2 ;;
    --replace-resource) REPLACE_RESOURCE=${2:?--replace-resource needs a URL}; shift 2 ;;
    --no-resource) DO_RESOURCE=no; shift ;;
    --dry-run) DRY_RUN=yes; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if [ ! -f "$ARTIFACT" ]; then
  echo "Missing $ARTIFACT" >&2
  echo "Build it first: (cd web && npm run build:hacs)" >&2
  exit 1
fi

case $CONTAINER in
  *[!A-Za-z0-9_.-]*) echo "Invalid container name: $CONTAINER" >&2; exit 2 ;;
esac
case "$WWW" in
  *"'"*) echo "The --www path must not contain a single quote." >&2; exit 2 ;;
esac
case "$SSH_HOST" in
  *"'"*) echo "The --ssh host must not contain a single quote." >&2; exit 2 ;;
esac

ART_NAME=$(basename "$ARTIFACT")
ART_DIR=$(dirname "$ARTIFACT")
if command -v sha256sum >/dev/null 2>&1; then
  BUILD=$(sha256sum "$ARTIFACT" | cut -c1-12)
else
  BUILD=$(shasum -a 256 "$ARTIFACT" | cut -c1-12)
fi
DEST="$WWW/$TARGET_DIR"
RESOURCE_URL="/local/community/ha-house3d/$ART_NAME?v=$BUILD"
BYTES=$(wc -c < "$ARTIFACT" | tr -d ' ')
GZ_BYTES=$(gzip -9 -c "$ARTIFACT" | wc -c | tr -d ' ')

echo "artifact: $ARTIFACT ($BYTES bytes, gzip $GZ_BYTES bytes, sha256 $BUILD...)"
if [ -n "$CONTAINER" ]; then
  echo "destination: $DEST in container $CONTAINER${SSH_HOST:+ on $SSH_HOST}"
elif [ -n "$SSH_HOST" ]; then
  echo "destination: $DEST on $SSH_HOST"
else
  echo "destination: $DEST"
fi
if [ "$DO_RESOURCE" = yes ]; then
  echo "resource:    $RESOURCE_URL"
  if [ -n "$REPLACE_RESOURCE" ]; then
    echo "replacing:   $REPLACE_RESOURCE"
  fi
fi

if [ "$DRY_RUN" = yes ]; then
  echo "dry run: nothing copied, no websocket calls"
  exit 0
fi

# --- copy -------------------------------------------------------------------
if [ -n "$CONTAINER" ]; then
  INNER="mkdir -p '$DEST' && tar -xf - -C '$DEST'"
  if [ -n "$SSH_HOST" ]; then
    tar -C "$ART_DIR" -cf - "$ART_NAME" | ssh "$SSH_HOST" "docker exec -i $CONTAINER sh -c \"$INNER\""
  else
    tar -C "$ART_DIR" -cf - "$ART_NAME" | docker exec -i "$CONTAINER" sh -c "$INNER"
  fi
elif [ -n "$SSH_HOST" ]; then
  tar -C "$ART_DIR" -cf - "$ART_NAME" | ssh "$SSH_HOST" "mkdir -p '$DEST' && tar -xf - -C '$DEST'"
else
  mkdir -p "$DEST"
  cp "$ARTIFACT" "$DEST/$ART_NAME"
fi
echo "copied $ART_NAME to $DEST"

# --- resource ---------------------------------------------------------------
if [ "$DO_RESOURCE" != yes ]; then
  echo "resource step skipped (--no-resource)"
  exit 0
fi
if [ -z "$HA_URL" ]; then
  echo "Set --ha-url (or HASS_URL) for the resource step, or pass --no-resource." >&2
  exit 1
fi
if [ -z "$TOKEN" ] && [ -n "$TOKEN_FILE" ]; then
  if [ ! -f "$TOKEN_FILE" ]; then
    echo "Token file not found: $TOKEN_FILE" >&2
    exit 1
  fi
  TOKEN=$(grep -E '^[[:space:]]*(export[[:space:]]+)?(HASS_TOKEN|SANDBOX_OWNER_TOKEN)=' "$TOKEN_FILE" \
    | tail -1 | cut -d= -f2- | sed 's/^["'\'']//; s/["'\'']$//')

fi
if [ -z "$TOKEN" ]; then
  echo "Set HASS_TOKEN in the environment or pass --token-file; the token is not printed." >&2
  exit 1
fi

set -- "$REPO_DIR/tools/set_frontend_resource.py" "$RESOURCE_URL"
if [ -n "$REPLACE_RESOURCE" ]; then
  set -- "$@" --replace "$REPLACE_RESOURCE"
fi
HASS_URL=$HA_URL HASS_TOKEN=$TOKEN python3 "$@"
echo "open Home Assistant and hard-refresh; the resource is $RESOURCE_URL"
