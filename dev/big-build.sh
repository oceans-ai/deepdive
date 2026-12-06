#!/usr/bin/env bash
# Big-build mode: more memory for the photogrammetry service on a dev machine (WSL), for builds that would otherwise
# be shrunk or thinned to fit (services/photogrammetry/prepare.py fits the photos to the container's memory limit).
#
#   dev/big-build.sh on [GB] [--no-app]   pause the services a build doesn't need and give photogrammetry GB of memory
#                                         (default: what is then free, less HEADROOM_GB for WSL and Windows' share);
#                                         --no-app pauses the app's dev server too (2-3 GB; the model can't be watched
#                                         in the app meanwhile)
#   dev/big-build.sh off                  back to normal: photogrammetry at PHOTOGRAMMETRY_MEMORY (6g), services resumed
#   dev/big-build.sh status               memory, the service's limit and what is paused
#
# Paused (docker pause: memory kept, nothing restarts; no CPU) is not enough to free memory, so the optional services
# are stopped and started again by `off`. Kept: what a build and its tiling need (service-net, files, postgres,
# keycloak, the API, the jobs worker, the tiler, photogrammetry).
# The service's threads follow its memory (about one per 2 GB), its CPUs PHOTOGRAMMETRY_CPUS (8).
set -euo pipefail
cd "$(dirname "$0")/.."
COMPOSE=(docker compose -f dev/docker-compose.yml)
nvidia-smi >/dev/null 2>&1 && COMPOSE+=(-f dev/docker-compose.gpu.yml)
OPTIONAL=(thermal-process reports plant-layout mail)
HEADROOM_GB=${HEADROOM_GB:-3}
STATE=dev/.big-build

avail_gb() { awk '/MemAvailable/ {printf "%d", $2 / 1048576}' /proc/meminfo; }
limit_gb() { docker inspect -f '{{.HostConfig.Memory}}' deepdive-dev-photogrammetry-1 2>/dev/null | awk '{printf "%.1f", $1 / 1073741824}'; }
busy() { docker exec deepdive-dev-photogrammetry-1 sh -c 'ls /work 2>/dev/null' | grep -q . ; }

case "${1:-status}" in
  on)
    if busy; then echo "A build is running in the photogrammetry service: wait for it (or cancel it) first"; exit 1; fi
    services=("${OPTIONAL[@]}")
    [[ " $* " == *" --no-app "* ]] && services+=(frontend)
    echo "Stopping: ${services[*]}"
    "${COMPOSE[@]}" stop "${services[@]}" >/dev/null 2>&1
    printf '%s\n' "${services[@]}" > "$STATE"
    sync; sleep 3
    gb=${2:-}
    [[ "$gb" =~ ^[0-9]+$ ]] || gb=$(( $(avail_gb) - HEADROOM_GB ))
    (( gb < 6 )) && { echo "Only ${gb} GB to give: keeping the normal 6 GB"; gb=6; }
    echo "Photogrammetry: ${gb} GB"
    PHOTOGRAMMETRY_MEMORY=${gb}g "${COMPOSE[@]}" up -d --no-deps photogrammetry >/dev/null 2>&1
    echo "Big-build mode on: start the build now (photogrammetry limit $(limit_gb) GB, $(avail_gb) GB available). 'dev/big-build.sh off' afterwards."
    ;;
  off)
    if busy; then echo "A build is still running: turn big-build mode off when it is done"; exit 1; fi
    "${COMPOSE[@]}" up -d --no-deps photogrammetry >/dev/null 2>&1
    if [[ -s "$STATE" ]]; then
      mapfile -t services < "$STATE"
      echo "Starting: ${services[*]}"
      "${COMPOSE[@]}" up -d --no-deps "${services[@]}" >/dev/null 2>&1
    fi
    rm -f "$STATE"
    echo "Back to normal (photogrammetry limit $(limit_gb) GB)"
    ;;
  status)
    echo "Available: $(avail_gb) GB; photogrammetry limit: $(limit_gb) GB; building: $(busy && echo yes || echo no)"
    [[ -s "$STATE" ]] && echo "Big-build mode on; stopped: $(tr '\n' ' ' < "$STATE")" || echo "Big-build mode off"
    ;;
  *) sed -n '2,15p' "$0"; exit 1 ;;
esac
