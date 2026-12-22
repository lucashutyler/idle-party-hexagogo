#!/usr/bin/env bash
# Client releases: each build gets its own directory, and client/dist is a symlink to the live one.
#
#   deploy/client-release.sh build            build shared, client and server; nothing goes live yet
#   deploy/client-release.sh activate [ID]    make ID live (default: the newest build)
#   deploy/client-release.sh list             list releases, newest first; * marks the live one
#
# See docs/hosting.md -> Client releases and rollback.
set -euo pipefail

KEEP=5
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
RELEASES="$ROOT/client/releases"
LIVE="$ROOT/client/dist"
OWN_ASSETS=".own-assets"

live_id() {
  if [[ -L "$LIVE" ]]; then basename "$(readlink "$LIVE")"; fi
}

# IDs start with a UTC timestamp, so name order is age order.
release_ids() {
  find "$RELEASES" -mindepth 1 -maxdepth 1 -type d -name '2*' -printf '%f\n' 2>/dev/null | sort -r
}

build() {
  cd "$ROOT"
  local id staging live
  id="$(date -u +%Y%m%d%H%M%S)-$(git rev-parse --short HEAD)"
  staging="$RELEASES/.building"
  mkdir -p "$RELEASES"
  rm -rf "$staging"

  npm run build --workspace=shared
  npm run build --workspace=client -- --outDir "$staging" --emptyOutDir
  npm run build --workspace=server

  [[ -f "$staging/index.html" && -d "$staging/assets" ]] || { echo "[client-release] Incomplete client build"; exit 1; }
  (cd "$staging/assets" && find . -type f) > "$staging/$OWN_ASSETS"

  # Pages opened before the switch still ask for the previous build's hashed files.
  live="$LIVE/"
  if [[ -d "${live}assets" ]]; then
    if [[ -f "$live$OWN_ASSETS" ]]; then
      (cd "${live}assets" && tar -cf - -T "../$OWN_ASSETS") | tar -xkf - -C "$staging/assets" 2>/dev/null || true
    else
      cp -Rn "${live}assets/." "$staging/assets/" || true
    fi
  fi

  mv "$staging" "$RELEASES/$id"
  echo "[client-release] Built $id"
}

activate() {
  local id="${1:-$(release_ids | head -1)}"
  [[ -n "$id" && -f "$RELEASES/$id/index.html" ]] || { echo "[client-release] No such release: ${id:-none built}"; exit 1; }

  # Only the first run finds a real directory; a rename can't replace one with a link.
  if [[ -d "$LIVE" && ! -L "$LIVE" ]]; then
    mv "$LIVE" "$RELEASES/20000101000000-before-releases"
  fi
  ln -sfn "releases/$id" "$LIVE.next"
  mv -T "$LIVE.next" "$LIVE"
  echo "[client-release] Live: $id"

  release_ids | tail -n +$((KEEP + 1)) | while read -r old; do
    [[ "$old" == "$id" ]] || rm -rf "${RELEASES:?}/$old"
  done
}

list() {
  local live
  live=$(live_id)
  release_ids | while read -r id; do
    if [[ "$id" == "$live" ]]; then echo "* $id"; else echo "  $id"; fi
  done
}

case "${1:-}" in
  build) build ;;
  activate) activate "${2:-}" ;;
  list) list ;;
  *) sed -n '2,8p' "${BASH_SOURCE[0]}"; exit 1 ;;
esac
