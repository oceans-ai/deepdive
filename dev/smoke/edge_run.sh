#!/usr/bin/env bash
# The deepdive Edge check (dev/smoke/edge_gateway_smoke.py): a real gateway container (edge/, built here) on the host
# network, its /data in a scratch folder the check also sees (it drops the enrolment code there and reads the state),
# reaching the platform through the check's FlakyLink: :8795 (HTTP, enrolment) and :8794 (mutual TLS, everything after). Run from the repository's root:
#   dev/smoke/edge_run.sh [check name]   EDGE_PIP="…" for the check's own Python packages (stubs)
set -euo pipefail
# the installation's edition, put back afterwards whatever the check did (a check stopped half way leaves its own)
PSQL="docker exec deepdive-dev-postgres-1 psql -U deepdive -d deepdive -tAc"
EDITION=$($PSQL "select data->>'level' from records where kind = 'installation' and id = 'edition'")
DATA="$HOME/bakeoff-data/edge-test"
rm -rf "$DATA"; mkdir -p "$DATA"; chmod 777 "$DATA"
docker build -q -t deepdive-edge edge >/dev/null
docker rm -f deepdive-edge-test >/dev/null 2>&1 || true
docker run -d --name deepdive-edge-test --network host -v "$DATA:/data" -e DEEPDIVE_URL=http://localhost:8795 -e DEEPDIVE_MTLS_URL=https://localhost:8794 deepdive-edge >/dev/null
set +e
docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/sdk:/sdk:ro" -v "$DATA:/edge" -v "$HOME/bakeoff-data/shots/api:/out" \
  mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' ${EDGE_PIP:-} 2>/dev/null && python /smoke/${1:-edge_gateway_smoke}.py"
code=$?
echo "--- the gateway's log (last lines)"; docker logs --tail ${EDGE_LOG_LINES:-25} deepdive-edge-test 2>&1
docker rm -f deepdive-edge-test >/dev/null
$PSQL "update records set data = jsonb_set(data, '{level}', to_jsonb('$EDITION'::text)) where kind = 'installation' and id = 'edition'" >/dev/null
echo "--- edition: $EDITION"
exit $code
