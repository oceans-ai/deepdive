#!/usr/bin/env bash
# The gatekeeper end to end with real Docker: a local private registry (registry:2 with a password) as GitHub's, an
# official test image in it, the gatekeeper on Node (dev-server.mjs) in front, Docker signing in with licences and
# pulling. Keys come from KEYS_DIR (outside the repository): oceans-licence-signing-key.pem, and
# oceans-trial-signing-key.pem (the retired trial key: its licences must be refused).
#   registry/test/e2e.sh        from the repository's root
set -uo pipefail
cd "$(dirname "$0")/.."
KEYS_DIR="${KEYS_DIR:-$HOME/bakeoff-data/licensing}"
W=$(mktemp -d); export DOCKER_CONFIG="$W/docker"; mkdir -p "$DOCKER_CONFIG"
ok=0; all=0
# curl from a container on the host network (Docker may run in its own machine: its host network isn't this shell's)
curl() { docker run --rm --network host curlimages/curl:8.10.1 "$@"; }
check() { all=$((all+1)); if [ "$2" = 0 ]; then ok=$((ok+1)); echo "  PASS  $1"; else echo "  FAIL  $1"; fi; }
cleanup() { docker rm -f gk-upstream gk-worker >/dev/null 2>&1; docker rmi -f localhost:5099/official/platform:test localhost:8099/deepdive/platform:test >/dev/null 2>&1; rm -rf "$W"; }
trap cleanup EXIT

# the private registry (as GitHub's), with an official test image
docker run --rm --entrypoint htpasswd httpd:2.4-alpine -Bbn oceans upstream-pass > "$W/htpasswd" 2>/dev/null
docker run -d --name gk-upstream -p 5099:5000 -v "$W/htpasswd:/auth/htpasswd:ro" -e REGISTRY_AUTH=htpasswd -e REGISTRY_AUTH_HTPASSWD_REALM=r \
  -e REGISTRY_AUTH_HTPASSWD_PATH=/auth/htpasswd registry:2 >/dev/null
sleep 2
docker pull -q alpine:3.20 >/dev/null && docker tag alpine:3.20 localhost:5099/official/platform:test
echo upstream-pass | docker login localhost:5099 -u oceans --password-stdin >/dev/null 2>&1 && docker push -q localhost:5099/official/platform:test >/dev/null
docker logout localhost:5099 >/dev/null 2>&1; docker rmi -f localhost:5099/official/platform:test >/dev/null 2>&1

docker run -d --name gk-worker --network host -v "$PWD:/r:ro" -w /r -e PORT=8099 -e UPSTREAM=http://localhost:5099 -e UPSTREAM_PREFIX=official/ \
  -e UPSTREAM_USER=oceans -e UPSTREAM_TOKEN=upstream-pass node:22 node dev-server.mjs >/dev/null
for i in $(seq 30); do curl -s -o /dev/null localhost:8099/token && break; sleep 1; done

INST="inst-$(cat /proc/sys/kernel/random/uuid)"; OTHER="inst-$(cat /proc/sys/kernel/random/uuid)"
sign() { docker run --rm -v "$PWD:/r:ro" -v "$KEYS_DIR:/k:ro" node:22 node /r/test/sign.mjs "/k/$1" "$2"; }
d() { date -u -d "$1" +%F; }
lic() { sign oceans-licence-signing-key.pem "{\"id\":\"$1\",\"kid\":\"oceans-2026-12\",\"edition\":\"${4:-professional}\",\"kind\":\"subscription\",\"customer\":{\"name\":\"Made-up Ltd\"},\"issued\":\"$(d '-1 day')\",\"expires\":\"$2\",\"installation\":\"$3\"}"; }
login() { printf '%s' "$2" | docker login localhost:8099 -u "$1" --password-stdin >/dev/null 2>&1; }

echo "Signing in"
login "$INST" "deepdive-licence-1.bm90.aGVsbG8"; check "a made-up licence refused" $([ $? -ne 0 ] && echo 0 || echo 1)
GOOD=$(lic lic-good "$(d '+300 days')" "$INST")
login "$OTHER" "$GOOD"; check "a licence for another installation refused" $([ $? -ne 0 ] && echo 0 || echo 1)
login "$INST" "$(lic lic-old "$(d '-20 days')" "$INST")"; check "a licence expired past its 14 days' grace refused" $([ $? -ne 0 ] && echo 0 || echo 1)
login "$INST" "$(lic lic-grace "$(d '-5 days')" "$INST")"; check "a licence expired 5 days ago (in its grace) signs in" $?
login "$INST" "$(sign oceans-trial-signing-key.pem "{\"id\":\"t-bad\",\"kid\":\"oceans-trial-2026-12\",\"edition\":\"enterprise\",\"kind\":\"subscription\",\"customer\":{\"name\":\"x\"},\"issued\":\"$(d today)\",\"expires\":\"$(d '+365 days')\",\"installation\":\"$INST\"}")"
check "a key the service doesn't know (the retired trial key) refused" $([ $? -ne 0 ] && echo 0 || echo 1)

echo "Pulling"
login "$INST" "$GOOD"; check "the installation's own licence signs in" $?
docker pull -q localhost:8099/deepdive/platform:test >/dev/null 2>&1; check "the official image pulls through the gatekeeper" $?
docker pull -q localhost:8099/deepdive/other:test >/dev/null 2>&1; check "nothing but the official images" $([ $? -ne 0 ] && echo 0 || echo 1)
T=$(curl -s -u "$INST:$GOOD" "localhost:8099/token?scope=repository:deepdive/platform:pull" | sed -E 's/.*"token":"([^"]+)".*/\1/')
for ip in 203.0.113.7 203.0.113.7 198.51.100.9; do curl -s -o /dev/null -H "authorization: Bearer $T" -H "cf-connecting-ip: $ip" localhost:8099/v2/deepdive/platform/manifests/test; done
KV=$(curl -s "localhost:8099/__kv?prefix=download:"); REC=$(echo "$KV" | grep -o "download:[^\"]*:lic-good:$INST:platform:test")
check "the download recorded: licence, installation, image, version by day ($REC)" $([ -n "$REC" ] && echo 0 || echo 1)
TP=$(echo "$KV" | python3 -c "import json,sys; r=json.loads([v for k,v in json.load(sys.stdin) if k.endswith(':platform:test')][0]); print(r['times'], len(r['places']))")
check "with how many times and from how many different places (times, places: $TP; the pull, then 3 asks from 2 addresses)" $(set -- $TP; [ "${1:-0}" -ge 4 ] && [ "${2:-0}" -ge 3 ] && echo 0 || echo 1)
check "no network address kept anywhere" $(curl -s "localhost:8099/__kv" | grep -q -E "203\.0\.113\.7|198\.51\.100\.9" && echo 1 || echo 0)
code=$(curl -s -o /dev/null -w '%{http_code}' -X PUT localhost:8099/v2/deepdive/platform/manifests/test); check "pull only: a push refused ($code)" $([ "$code" != 200 ] && [ "$code" != 201 ] && echo 0 || echo 1)
code=$(curl -s -o /dev/null -w '%{http_code}' localhost:8099/v2/deepdive/platform/manifests/test); check "without signing in: asked to ($code)" $([ "$code" = 401 ] && echo 0 || echo 1)
curl -s -X POST localhost:8099/__block/lic-good >/dev/null; docker rmi -f localhost:8099/deepdive/platform:test >/dev/null 2>&1
docker pull -q localhost:8099/deepdive/platform:test >/dev/null 2>&1; check "revoked: the same sign-in pulls no more" $([ $? -ne 0 ] && echo 0 || echo 1)
login "$INST" "$GOOD"; check "revoked: nor signs in again" $([ $? -ne 0 ] && echo 0 || echo 1)

echo "A trial: an evaluation licence Oceans.ai issues by hand (no self-serve trials)"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST localhost:8099/trial -H 'content-type: application/json' -d "{\"installation\":\"$INST\",\"email\":\"trial@example.com\"}")
check "no self-serve trial endpoint ($code)" $([ "$code" = 404 ] && echo 0 || echo 1)
TL=$(sign oceans-licence-signing-key.pem "{\"id\":\"t-hand\",\"kid\":\"oceans-2026-12\",\"edition\":\"professional\",\"kind\":\"evaluation\",\"customer\":{\"name\":\"Made-up Ltd\"},\"issued\":\"$(d today)\",\"expires\":\"$(d '+30 days')\",\"installation\":\"$INST\"}")
docker run --rm -v "$(cd .. && pwd)/functions:/f:ro" node:22 node -e "const l=require('/f/lib/licence');const r=l.readLicence(process.argv[1]);
  if(!r.ok||r.payload.kind!=='evaluation'||r.payload.installation!=='$INST'){console.error(r);process.exit(1)}" "$TL"
check "the platform accepts it (a 30-day Professional evaluation for this installation)" $?
login "$INST" "$TL" && docker pull -q localhost:8099/deepdive/platform:test >/dev/null 2>&1; check "it pulls the official image" $?
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST localhost:8099/register -H 'content-type: application/json' -d "{\"installation\":\"$INST\",\"email\":\"news@example.com\",\"version\":\"0.9.0\"}")
check "Keep me informed: registered ($code)" $([ "$code" = 200 ] && echo 0 || echo 1)

echo; echo "$ok/$all checks passed"; [ "$ok" = "$all" ] && echo "RESULT: PASS" || echo "RESULT: FAIL"
[ "$ok" = "$all" ]
