#!/bin/sh
# Builds House 3D and copies it into Home Assistant's /config/www/house3d (served as /local/house3d/).
#
#   tools/install.sh [--force] <target>
#     a mounted folder:   tools/install.sh /Volumes/config/www/house3d
#     an SSH destination: tools/install.sh root@homeassistant.local:/config/www/house3d
#
# The target is only replaced when it is missing, empty, or looks like a previous install
# (index.html / .house3d). Anything else is refused unless --force is passed, so a typo cannot
# wipe another folder. The previous copy is kept as <target>.old until the next install.
# Then refresh the dashboard (and its cache-busting build id):
#   HASS_URL=http://homeassistant.local:8123 HASS_TOKEN=<token> python3 tools/setup_dashboard.py
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

usage() { sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; }

FORCE=0
TARGET=""
for arg in "$@"; do
  case "$arg" in
    --force) FORCE=1 ;;
    -h|--help) usage; exit 0 ;;
    -*) echo "unknown option: $arg" >&2; usage >&2; exit 2 ;;
    *) if [ -n "$TARGET" ]; then echo "only one target may be given" >&2; exit 2; fi; TARGET=$arg ;;
  esac
done
[ -n "$TARGET" ] || { usage >&2; exit 2; }

case "$TARGET" in
  *"'"*) echo "The target path must not contain a single quote." >&2; exit 2 ;;
esac

refuse() {
  echo "Refusing to replace $1: $2" >&2
  echo "Pass --force if this really is the House 3D folder." >&2
  exit 1
}

looks_installed() { [ -f "$1/index.html" ] || [ -f "$1/.house3d" ]; }

case "$TARGET" in
  *:*)
    HOST=${TARGET%%:*}
    DIR=${TARGET#*:}
    [ -n "$HOST" ] && [ -n "$DIR" ] || { echo "bad target: $TARGET" >&2; exit 2; }
    if [ "$FORCE" -ne 1 ]; then
      code=0
      ssh "$HOST" "if [ -e '$DIR' ]; then [ -d '$DIR' ] || exit 3; [ -z \"\$(ls -A '$DIR')\" ] || [ -f '$DIR/index.html' ] || exit 4; fi" || code=$?
      if [ "$code" -eq 3 ]; then refuse "$TARGET" "it exists and is not a directory"; fi
      if [ "$code" -eq 4 ]; then refuse "$TARGET" "it is a non-empty directory without index.html"; fi
      [ "$code" -eq 0 ] || exit "$code"
    fi
    ;;
  *)
    if [ -e "$TARGET" ]; then
      [ -d "$TARGET" ] || refuse "$TARGET" "it exists and is not a directory"
      if [ -n "$(ls -A "$TARGET" 2>/dev/null)" ] && ! looks_installed "$TARGET" && [ "$FORCE" -ne 1 ]; then
        refuse "$TARGET" "it is a non-empty directory without index.html"
      fi
    fi
    ;;
esac

cd "$ROOT/web"
npm ci --no-audit --no-fund
npm run build

# A build id that changes whenever panel.js changes; setup_dashboard.py puts it in the resource URL.
if command -v shasum >/dev/null 2>&1; then
  VERSION=$(shasum -a 256 dist/panel.js | cut -c1-12)
else
  VERSION=$(sha256sum dist/panel.js | cut -c1-12)
fi
printf '%s\n' "$VERSION" > dist/build.txt

case "$TARGET" in
  *:*)
    ssh "$HOST" "rm -rf '$DIR.new' && mkdir -p '$DIR.new'"
    scp -rq dist/. "$HOST:$DIR.new/"
    ssh "$HOST" "rm -rf '$DIR.old'; if [ -e '$DIR' ]; then mv '$DIR' '$DIR.old'; fi; mv '$DIR.new' '$DIR'"
    echo "Installed build $VERSION into $TARGET (previous kept as $DIR.old)."
    ;;
  *)
    rm -rf "$TARGET.new" "$TARGET.old"
    mkdir -p "$TARGET.new"
    cp -R dist/. "$TARGET.new/"
    if [ -e "$TARGET" ]; then mv "$TARGET" "$TARGET.old"; fi
    mv "$TARGET.new" "$TARGET"
    echo "Installed build $VERSION into $TARGET (previous kept as $TARGET.old)."
    ;;
esac

echo "Now run tools/setup_dashboard.py to refresh the dashboard resource (build $VERSION)."
