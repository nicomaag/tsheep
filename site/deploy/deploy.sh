#!/bin/bash
# Puts the website on the server (ssh alias "nicoma"). With --app also the
# DMGs from release/, for a new version. The server has no rsync, so tar it is.
set -euo pipefail
cd "$(dirname "$0")/../.."
app=/docker/apps/tsheep
COPYFILE_DISABLE=1 tar czf - -C site --exclude deploy . | ssh nicoma "tar xzf - -C $app/html"
COPYFILE_DISABLE=1 tar czf - -C site/deploy compose.yml nginx.conf | ssh nicoma "tar xzf - -C $app"
if [ "${1:-}" = --app ]; then
  version=$(node -p "require('./package.json').version")
  cd release
  files=("tsheep-$version-mac-arm64.dmg" "tsheep-$version-mac-x64.dmg")
  shasum -a 256 "${files[@]}" > SHA256SUMS
  COPYFILE_DISABLE=1 tar cf - "${files[@]}" SHA256SUMS | ssh nicoma "mkdir -p $app/html/download && tar xf - -C $app/html/download"
fi
ssh nicoma "cd $app && docker compose up -d --force-recreate"
