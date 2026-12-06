#!/bin/bash
# Regenerate THIRD_PARTY_NOTICES.md and THIRD_PARTY_LICENSES.txt at the repository root (run before each release).
#
#   dev/licences/regenerate.sh            from the repository root; needs Docker, the frontend/functions/viewer3d
#                                         node_modules installed, and the service images built (dev/docker-compose.yml)
#
# 1. scans the npm production dependencies of frontend, functions and viewer3d (license-checker-rseidelsohn)
# 2. scans the Python packages inside each built service image deepdive-dev-* (pip-licenses, run in the image)
# 3. writes both files with dev/licences/notices.py (the images, programs and AI models are listed in that script)
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
SCAN="$(mktemp -d)"
echo "Scanning into $SCAN"

docker run --rm -v "$PWD:/r:ro" -v "$SCAN:/o" node:22 bash -c '
  npm i -g license-checker-rseidelsohn@4.4.2 >/dev/null 2>&1
  for p in frontend functions viewer3d; do
    [ -d /r/$p/node_modules ] || { echo "  $p: node_modules missing, skipped"; continue; }
    cd /r/$p && license-checker-rseidelsohn --production --json --excludePrivatePackages > /o/npm_$p.json && echo "  npm $p"
  done'

for img in $(docker images --format '{{.Repository}}' | grep '^deepdive-dev-' | sort -u); do
  n=${img#deepdive-dev-}
  docker run --rm --user 0 --entrypoint sh -v "$SCAN:/o" "$img" -c '
    P=$(command -v pip || command -v pip3) || exit 0
    $P install -q pip-licenses==4.3.4 >/dev/null 2>&1 || $P install -q pip-licenses==3.5.5 >/dev/null 2>&1 || exit 0
    pip-licenses --format=json --with-urls --with-license-file --with-notice-file --no-license-path > /o/pyfull_'"$n"'.json 2>/dev/null' \
    && [ -s "$SCAN/pyfull_$n.json" ] && echo "  python $n" || true
done

docker run --rm -v "$PWD:/r" -v "$SCAN:/a" python:3.12-slim sh -c \
  "python /r/dev/licences/notices.py /a && chown $(id -u):$(id -g) /r/THIRD_PARTY_NOTICES.md /r/THIRD_PARTY_LICENSES.txt"
echo "Done: THIRD_PARTY_NOTICES.md, THIRD_PARTY_LICENSES.txt (scan kept in $SCAN)"
