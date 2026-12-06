#!/usr/bin/env bash
# Run the smoke tests (dev/smoke/*_smoke.py) against the dev stack (dev/docker-compose.yml, Postgres profile: keycloak,
# api-pg, jobs, the services, the frontend on :4200), one at a time, and sum them up.
#
#   dev/smoke/run.sh                      every smoke
#   dev/smoke/run.sh thermal pv_scan      only these (names without _smoke.py)
#
# Results: $OUT/RESULTS.txt (a line per smoke: exit code, time, checks passed, the first failures) and $OUT/<name>.log;
# screenshots go to $SHOTS. Exit code 0 only when every smoke that ran passed (exited 0 and printed no failed check).
#
#   OUT      where results go            (default /tmp/deepdive-smoke)
#   SHOTS    screenshots                  (default $HOME/bakeoff-data/shots/api)
#   SAMPLES  sample photos and builds     (default $HOME/bakeoff-data; never in the repository): the photogrammetry
#            smokes read photogrammetry/drone_dataset_* and photogrammetry/runs/odm-brighton under it, model3d
#            video/bladerack/blade_rack.glb; each is skipped when they are not there
#
# Most smokes run in one Playwright container with every mount and package they use. Those that start containers
# themselves run on the host (HOST), in a virtual environment with the packages they import. Those with their own
# script (a gateway container, a stand-in service) run through it (WRAPPED). Some need what a plain run can't give and
# are skipped with the reason (MANUAL): run them by the command in their docstring.
set -uo pipefail
cd "$(dirname "$0")/../.."
ROOT=$PWD
OUT=${OUT:-/tmp/deepdive-smoke}; SHOTS=${SHOTS:-$HOME/bakeoff-data/shots/api}; SAMPLES=${SAMPLES:-$HOME/bakeoff-data}
mkdir -p "$OUT" "$SHOTS"; : > "$OUT/RESULTS.txt"

HOST="licence camera_formats turbine turbine_models startup_locks"
declare -A WRAPPED=(
  [edge_gateway]="dev/smoke/edge_run.sh edge_gateway_smoke"
  [edge_historians]="dev/smoke/edge_run.sh edge_historians_smoke"
  [edge_operations]="dev/smoke/edge_run.sh edge_operations_smoke"
  [edge_mtls]="env EDGE_PIP=cryptography dev/smoke/edge_run.sh edge_mtls_smoke"
  [edge_opcua_sparkplug]="env EDGE_PIP='paho-mqtt asyncua pysparkplug' dev/smoke/edge_run.sh edge_opcua_sparkplug_smoke"
  [report_import]="dev/smoke/report_import_run.sh --ui"
  [support_request]="registry/test/support_run.sh"
)
declare -A MANUAL=(
  [install]="needs a trial installation (deploy/: ./deepdive install), see its docstring"
  [identity_move]="driven by dev/smoke/identity_move_smoke.sh"
)
BRIGHTON=$SAMPLES/photogrammetry/drone_dataset_brighton_beach/drone_dataset_brighton_beach-master/images
SHEFFIELD=$SAMPLES/photogrammetry/drone_dataset_sheffield_cross/drone_dataset_sheffield_cross-master
ODM=$SAMPLES/photogrammetry/runs/odm-brighton
[ -d "$BRIGHTON" ] || for t in photogrammetry multiset_build build_entry model_findings model_cameras; do MANUAL[$t]="no sample photos at $BRIGHTON"; done
[ -d "$ODM" ] || for t in model_findings model_cameras; do MANUAL[$t]="no earlier build at $ODM"; done
[ -d "$SHEFFIELD" ] || MANUAL[ground_control]="no sample photos at $SHEFFIELD"
MODEL3D=$SAMPLES/video/bladerack/blade_rack.glb   # a small model with no outside files
if [ -f "$MODEL3D" ]; then
  WRAPPED[model3d]="docker run --rm --network host --ipc=host -v $ROOT/dev/smoke:/smoke:ro -v $(dirname "$MODEL3D"):/m:ro -v $SHOTS:/out \
    mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \"pip install -q playwright==1.49.0 'psycopg[binary]==3.2.3' >/dev/null 2>&1 && python /smoke/model3d_smoke.py /m/$(basename "$MODEL3D")\""
else MANUAL[model3d]="no 3D model at $MODEL3D (any .glb, see its docstring)"; fi

if [ $# -gt 0 ]; then names="$*"; else names=$(ls dev/smoke/*_smoke.py | xargs -n1 basename | sed 's/_smoke\.py$//'); fi
inbox=(); onhost=(); sheffield=(); wrapped=()
for n in $names; do
  [ -f "dev/smoke/${n}_smoke.py" ] || { echo "${n}_smoke rc=2 0s | no such smoke |" >> "$OUT/RESULTS.txt"; continue; }
  if [ -n "${MANUAL[$n]:-}" ]; then echo "${n}_smoke skipped | ${MANUAL[$n]}" >> "$OUT/RESULTS.txt"
  elif [ -n "${WRAPPED[$n]:-}" ]; then wrapped+=("$n")
  elif [[ " $HOST " == *" $n "* ]]; then onhost+=("$n")
  elif [ "$n" = ground_control ]; then sheffield+=("$n")
  else inbox+=("$n"); fi
done

# a line per smoke from its log; one that printed a failed check counts as failed even if it exited 0 (eight smokes did,
# unseen, until 2026-12-05)
summary='n=$1; rc=$2; secs=$3; log=$4
  [ "$rc" = 0 ] && grep -qE "RESULT: FAIL|^\s*FAIL\b" "$log" && rc=1
  echo "${n}_smoke rc=$rc ${secs}s | $(grep -E "checks passed|passed(, [0-9]+ failed)?$" "$log" | tail -1) | $(grep -E "FAIL" "$log" | head -2 | tr "\n" " " | cut -c1-300) $(grep -E "^[A-Za-z_.]+(Error|Exception)\b|^Traceback" "$log" | tail -1 | cut -c1-200)"'

in_container() {   # $1 = the folder mounted at /samples; then the smoke names
  local samples=$1; shift
  [ $# -gt 0 ] || return 0
  local mounts=(-v "$ROOT:$ROOT" -v "$ROOT/dev/smoke:/smoke:ro" -v "$ROOT:/repo:ro" -v "$ROOT/sdk:/sdk:ro" -v "$ROOT/docs:/docs:ro"
    -v "$ROOT/profiles/library:/profiles:ro" -v "$ROOT/services/thermal:/thermal:ro" -v "$ROOT/services/plant-layout/tests:/plant:ro"
    -v "$ROOT/services/documents/tests:/maker:ro" -v "$ROOT/services/model-tiler:/svc:ro" -v "$ROOT/services/photogrammetry:/services:ro"
    -v "$SHOTS:/out" -v "$OUT:/results")
  [ -d "$samples" ] && mounts+=(-v "$samples:/samples:ro")
  [ -d "$ODM" ] && mounts+=(-v "$ODM:/odm:ro")
  # the S3 store as the services' files module (files_py_s3) reaches it
  # the model tiler's own answers for security_smoke (A5), made in its container
  local tiler; tiler=$(docker exec -i deepdive-dev-model-tiler-1 python - < dev/smoke/tiler_check.py 2>&1)
  docker run --rm --network host --ipc=host -w "$ROOT" "${mounts[@]}" -e TILER_CHECK="$tiler" \
    -e S3_ENDPOINT=http://localhost:8333 -e S3_BUCKET=deepdive -e S3_ACCESS_KEY=deepdive-local -e S3_SECRET_KEY=local-dev-password-s3 \
    -e NAMES="$*" -e SUMMARY="$summary" mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c '
    (apt-get update -qq && apt-get install -y -qq libzbar0) >/dev/null 2>&1
    pip install -q playwright==1.49.0 requests boto3==1.35.57 pypdf==5.1.0 pillow reportlab==4.2.5 python-docx==1.1.2 pypdfium2==4.30.0 \
      openpyxl==3.1.5 numpy pyproj==3.7.1 opencv-python-headless==4.10.0.84 ezdxf==1.3.4 paho-mqtt websocket-client==1.8.0 pyzbar \
      jsonschema openapi-spec-validator imageio-ffmpeg "psycopg[binary]==3.2.3" pyjwt cryptography >/dev/null 2>&1
    for n in $NAMES; do
      start=$(date +%s)
      PYTHONPATH='"$ROOT"'/sdk/python:/smoke timeout 1200 python3 /smoke/${n}_smoke.py > /results/$n.log 2>&1; rc=$?
      bash -c "$SUMMARY" _ "$n" "$rc" "$(( $(date +%s) - start ))" "/results/$n.log" >> /results/RESULTS.txt
    done'
}

in_container "$BRIGHTON" "${inbox[@]}"
in_container "$SHEFFIELD" "${sheffield[@]}"
if [ ${#onhost[@]} -gt 0 ]; then
  [ -x "$OUT/venv/bin/python" ] || { python3 -m venv --system-site-packages "$OUT/venv" &&
    "$OUT/venv/bin/pip" install -q requests "psycopg[binary]==3.2.3" >/dev/null 2>&1; }
fi
for n in "${onhost[@]}"; do
  start=$(date +%s)
  timeout 1800 "$OUT/venv/bin/python" "dev/smoke/${n}_smoke.py" > "$OUT/$n.log" 2>&1; rc=$?
  bash -c "$summary" _ "$n" "$rc" "$(( $(date +%s) - start ))" "$OUT/$n.log" >> "$OUT/RESULTS.txt"
done
for n in "${wrapped[@]}"; do
  start=$(date +%s)
  timeout 1800 bash -c "${WRAPPED[$n]}" > "$OUT/$n.log" 2>&1; rc=$?
  bash -c "$summary" _ "$n" "$rc" "$(( $(date +%s) - start ))" "$OUT/$n.log" >> "$OUT/RESULTS.txt"
done

ran=$(grep -c " rc=" "$OUT/RESULTS.txt"); failed=$(grep -c " rc=[1-9]" "$OUT/RESULTS.txt"); skipped=$(grep -c " skipped " "$OUT/RESULTS.txt")
echo "$ran ran, $failed failed, $skipped skipped (results: $OUT/RESULTS.txt)" | tee -a "$OUT/RESULTS.txt"
[ "$failed" -eq 0 ]
