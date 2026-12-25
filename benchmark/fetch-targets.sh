#!/bin/sh
# Fetch the pinned public benchmark repositories. Dependency install scripts never run.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .bench-targets

fetch() { # name url sha
  dir=".bench-targets/$1"
  if [ "$(git -C "$dir" rev-parse HEAD 2>/dev/null || true)" = "$3" ]; then return; fi
  git init -q "$dir"
  git -C "$dir" fetch -q --depth 1 "$2" "$3"
  git -C "$dir" checkout -q --detach FETCH_HEAD
}

fetch nest https://github.com/nestjs/nest ae947f4d266fce1cc198a70fb145b73a69748d55
fetch excalidraw https://github.com/excalidraw/excalidraw c2afe49b0c37eef1983e65fc6a4a15d873a1fd0c

[ -d .bench-targets/nest/node_modules ] ||
  (cd .bench-targets/nest && npm ci --legacy-peer-deps --ignore-scripts --no-audit --no-fund --loglevel=error)
[ -d .bench-targets/excalidraw/node_modules ] ||
  (cd .bench-targets/excalidraw && npx --yes pnpm@11 install --ignore-scripts --frozen-lockfile --silent)
