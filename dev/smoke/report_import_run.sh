#!/usr/bin/env bash
# The report import check (dev/smoke/report_import_smoke.py) with a stand-in language model (dev/smoke/stub_llm.py)
# answering where the installation's own does (service-net:5019), so it runs without a GPU. The real model, when it
# is running, is left alone and answers instead (the check then says which answered). Run from the repository's root:
#   dev/smoke/report_import_run.sh [--ui]      --ui: the browser part too
set -uo pipefail
started=0
if ! docker ps --format '{{.Names}}' | grep -qx 'deepdive-dev-llm-1\|deepdive-dev-llm-apertus15-1'; then
  docker rm -f stub-llm >/dev/null 2>&1 || true
  docker run -d --rm --name stub-llm --network container:deepdive-dev-service-net-1 -v "$PWD/dev/smoke:/smoke:ro" python:3.11-slim \
    python /smoke/stub_llm.py >/dev/null && started=1
fi
docker run --rm --network host --ipc=host -e REPORT_UI="${1:-}" -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/documents/tests:/maker:ro" \
  -v "$HOME/bakeoff-data/shots/api:/out" mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \
  "pip install -q playwright==1.49.0 requests boto3 reportlab==4.2.5 python-docx==1.1.2 pillow 'psycopg[binary]==3.2.3' 2>/dev/null && python /smoke/report_import_smoke.py"
code=$?
[ "$started" = 1 ] && docker rm -f stub-llm >/dev/null 2>&1
exit $code
