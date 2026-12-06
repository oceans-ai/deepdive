#!/usr/bin/env bash
# Support requests on the dev stack: the download service's local stand-in (dev-server.mjs) as deepdive-gatekeeper on
# the dev network (the API's DEEPDIVE_GET_URL), published on localhost:8099; then dev/smoke/support_request_smoke.py.
#   registry/test/support_run.sh     from the repository's root, with the dev stack up
set -uo pipefail
ROOT="$(pwd)"
docker rm -f deepdive-gatekeeper >/dev/null 2>&1
docker run -d --name deepdive-gatekeeper --network deepdive-dev_default -p 8099:8099 -v "$ROOT/registry:/r:ro" -w /r -e PORT=8099 node:22 node dev-server.mjs >/dev/null
trap 'docker rm -f deepdive-gatekeeper >/dev/null 2>&1' EXIT
sleep 3
mkdir -p "$HOME/bakeoff-data/shots/api"
docker run --rm --network host -v "$ROOT:/repo" -w /repo -v "$HOME/bakeoff-data/shots/api:/out" mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \
  "pip install -q playwright==1.49.0 requests 'psycopg[binary]' >/dev/null 2>&1; PYTHONPATH=/repo/dev/smoke python3 dev/smoke/support_request_smoke.py"
