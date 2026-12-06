#!/usr/bin/env bash
# The commercial module both ways (the edition plan, step 4; functions/src/extensions.ts, docs/EDITIONS.md), on the dev
# stack: built WITHOUT functions/src/commercial (a build of the public source), each module feature answers 403 code
# 'edition' with notInBuild (its stand-in), /v1/features says notInBuild, the open features still work; then built WITH
# it again, each is allowed (the dev stack runs Enterprise). The module is always put back, even when a check fails.
# Run from the repository's root:   dev/smoke/commercial_check.sh
set -uo pipefail
ROOT=$(pwd); MOD="$ROOT/functions/src/commercial"; ASIDE="$ROOT/.commercial-aside"
[ -d "$MOD" ] || { echo "no commercial module at functions/src/commercial: nothing to check"; exit 1; }
compile() {   # tsc's own status (a clean build prints nothing)
  local out; out=$(docker run --rm -v "$ROOT/functions:/w" -w /w node:22 sh -c "rm -rf lib/commercial && npx tsc -p ." 2>&1); local st=$?
  echo "$out" | grep -v "npm notice" || true; return $st; }
restart() { docker restart deepdive-dev-api-pg-1 deepdive-dev-jobs-1 >/dev/null; for i in $(seq 1 30); do curl -sf -o /dev/null http://localhost:5014/v1/version && return; sleep 2; done; }
put_back() { [ -d "$ASIDE" ] && mv "$ASIDE" "$MOD"; }
trap put_back EXIT
check() {   # $1: with | without (dev/smoke/commercial_check.py)
  docker run --rm --network host -v "$ROOT/dev/smoke:/smoke:ro" -e MODE="$1" mcr.microsoft.com/playwright/python:v1.49.0-noble \
    bash -c "pip install -q requests 'psycopg[binary]==3.2.3' 2>/dev/null && python /smoke/commercial_check.py"
}
# its third-party imports first: permissive licences only (dev/smoke/commercial_licences.js)
( cd "$ROOT/functions" && node ../dev/smoke/commercial_licences.js ) || { echo "RESULT: FAIL"; exit 1; }
mv "$MOD" "$ASIDE" && compile && restart && check without; a=$?
put_back; compile && restart && check with; b=$?
# an official image (the build marker lib/build.json, as deploy/platform/Dockerfile writes it): the development switch
# and a development licence never work, whatever the environment says (the revenue review of 2026-12-01)
docker run --rm -v "$ROOT/functions:/w" -w /w node:22 sh -c "echo '{\"official\":true}' > lib/build.json"; restart
docker run --rm --network host -v "$ROOT/dev/smoke:/smoke:ro" -e MODE=official mcr.microsoft.com/playwright/python:v1.49.0-noble \
  bash -c "pip install -q requests 'psycopg[binary]==3.2.3' 2>/dev/null && python /smoke/commercial_check.py"; c=$?
docker run --rm -v "$ROOT/functions:/w" -w /w node:22 rm -f lib/build.json; restart
b=$(( b || c ))
# a module lifted out of an official image (no development marker, commercial/dev.ts) on a platform whose dev switch
# says Enterprise: the module's own licence check (guard.ts) still refuses its paid actions (protection plan, phase A)
DEVF="$MOD/dev.ts"; DEVASIDE="$ROOT/.commercial-dev-aside.ts"
if [ -f "$DEVF" ]; then
  mv "$DEVF" "$DEVASIDE"; trap 'put_back; [ -f "$DEVASIDE" ] && mv "$DEVASIDE" "$DEVF"' EXIT
  docker run --rm -v "$ROOT/functions:/w" -w /w node:22 sh -c "rm -f lib/commercial/dev.js*" ; compile && restart
  docker run --rm --network host -v "$ROOT/dev/smoke:/smoke:ro" -e MODE=lifted mcr.microsoft.com/playwright/python:v1.49.0-noble \
    bash -c "pip install -q requests 'psycopg[binary]==3.2.3' 2>/dev/null && python /smoke/commercial_check.py"; d=$?
  mv "$DEVASIDE" "$DEVF"; compile && restart
  b=$(( b || d ))
fi
[ $a -eq 0 ] && [ $b -eq 0 ] && echo "RESULT: PASS" || { echo "RESULT: FAIL"; exit 1; }
