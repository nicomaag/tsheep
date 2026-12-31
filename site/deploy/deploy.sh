#!/bin/bash
# Puts the website on the server (ssh alias "nicoma"). The downloads are the
# files of the GitHub release: for a new version change the links and sizes in
# index.html. The server has no rsync, so tar it is.
set -euo pipefail
cd "$(dirname "$0")/../.."
app=/docker/apps/tsheep
COPYFILE_DISABLE=1 tar czf - -C site --exclude deploy . | ssh nicoma "tar xzf - -C $app/html"
COPYFILE_DISABLE=1 tar czf - -C site/deploy compose.yml nginx.conf | ssh nicoma "tar xzf - -C $app"
ssh nicoma "cd $app && docker compose up -d --force-recreate"
