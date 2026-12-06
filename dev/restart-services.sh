#!/usr/bin/env bash
# Restart the network the Python services share (service-net) and the services on it (network_mode:
# service:service-net). Those services lose their network when service-net is recreated, so they are recreated too
# (only the ones that were running). Run from anywhere: dev/restart-services.sh
set -euo pipefail
cd "$(dirname "$0")"
COMPOSE=(docker compose -f docker-compose.yml)
nvidia-smi >/dev/null 2>&1 && COMPOSE+=(-f docker-compose.gpu.yml)
running=$("${COMPOSE[@]}" ps --services --status running | grep -v -x -e service-net -e frontend -e postgres -e files -e keycloak -e mail || true)
"${COMPOSE[@]}" up -d --force-recreate --no-deps service-net
if [ -n "$running" ]; then
  echo "Recreating: $running"
  "${COMPOSE[@]}" up -d --force-recreate --no-deps $running
fi
