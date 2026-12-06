#!/usr/bin/env bash
# Moving an organisation to grants, end to end on made-up data in Postgres (identity_move_smoke.py). From the repo root:
#   bash dev/smoke/identity_move_smoke.sh
# Needs the dev stack's Postgres profile (keycloak, api-pg on :5014) and a build of functions (npm run build:dev).
set -u
STATE=$(mktemp -d)
chmod 777 "$STATE"
PY=(docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" -v "$STATE:/state" python:3.11-slim bash -c)
NODE=(docker run --rm --network host -v "$PWD/functions:/f:ro" -w /f -e DATABASE_URL=postgres://deepdive:local-dev-password@localhost:5434/deepdive node:22-bookworm-slim)
SETUP="pip install -q requests websocket-client 'psycopg[binary]==3.2.3' >/dev/null 2>&1"
"${PY[@]}" "$SETUP && python /smoke/identity_move_smoke.py seed" || exit 1
VEN=$(python3 -c "import json;print(json.load(open('$STATE/state.json'))['ids']['VEN'])")
"${NODE[@]}" node lib/identity/migrate-main.js --org "$VEN" > "$STATE/dry.txt" 2>&1
"${PY[@]}" "$SETUP && python /smoke/identity_move_smoke.py untouched"
"${NODE[@]}" node lib/identity/migrate-main.js --org "$VEN" --apply > "$STATE/apply.txt" 2>&1
"${NODE[@]}" node lib/identity/migrate-main.js --org "$VEN" --apply > "$STATE/again.txt" 2>&1
"${PY[@]}" "$SETUP && python /smoke/identity_move_smoke.py after"; code=$?
"${PY[@]}" "$SETUP && python /smoke/identity_move_smoke.py clean"
rm -rf "$STATE"
exit $code
