#!/usr/bin/env bash
# ./deepdive upgrade end to end, on a cut-down installation made from the release bundle (dev/release/make-bundle.py):
# its database only, the official platform image built here with the commercial module and kept in a local private
# registry (registry:2 with a password, as GitHub's), the gatekeeper (dev-server.mjs) in front of it. The CLI reads the
# licence from the installation, signs in with it, downloads the official image and starts it.
#   registry/test/upgrade_e2e.sh       from the repository's root (needs the commercial module checked out)
set -uo pipefail
ROOT="$(pwd)"
KEYS_DIR="${KEYS_DIR:-$HOME/bakeoff-data/licensing}"
V=$(tr -d '[:space:]' < VERSION)
W=$(mktemp -d); export DOCKER_CONFIG="$W/docker"; mkdir -p "$DOCKER_CONFIG"
P=ddupg; ok=0; all=0
check() { all=$((all+1)); if [ "$2" = 0 ]; then ok=$((ok+1)); echo "  PASS  $1"; else echo "  FAIL  $1"; fi; }
cleanup() {
  [ -d "$W/b/deepdive/deploy" ] && (cd "$W/b/deepdive/deploy" && docker compose -p $P --env-file .env -f compose.yaml down -v >/dev/null 2>&1)
  docker rm -f gk-upstream gk-worker >/dev/null 2>&1
  docker rmi -f "localhost:5099/official/platform:$V" "localhost:8099/deepdive/platform:$V" >/dev/null 2>&1; rm -rf "$W"
}
trap cleanup EXIT
[ -f functions/src/commercial/index.ts ] || { echo "The commercial module isn't checked out here"; exit 1; }

echo "The official image, built here, into a private registry"
docker run --rm --entrypoint htpasswd httpd:2.4-alpine -Bbn oceans upstream-pass > "$W/htpasswd" 2>/dev/null
docker run -d --name gk-upstream -p 5099:5000 -v "$W/htpasswd:/auth/htpasswd:ro" -e REGISTRY_AUTH=htpasswd -e REGISTRY_AUTH_HTPASSWD_REALM=r \
  -e REGISTRY_AUTH_HTPASSWD_PATH=/auth/htpasswd registry:2 >/dev/null
DEEPDIVE_PLATFORM_IMAGE=localhost:5099/official/platform DEEPDIVE_VERSION=$V docker compose -f deploy/compose.yaml build -q api >/dev/null 2>&1
docker run --rm --entrypoint cat "localhost:5099/official/platform:$V" lib/build.json 2>/dev/null | grep -q official
check "built with the module, marked official" $?
echo upstream-pass | docker login localhost:5099 -u oceans --password-stdin >/dev/null 2>&1 && docker push -q "localhost:5099/official/platform:$V" >/dev/null
check "in the private registry" $?
docker logout localhost:5099 >/dev/null 2>&1; docker rmi -f "localhost:5099/official/platform:$V" >/dev/null 2>&1
docker run -d --name gk-worker --network host -v "$ROOT/registry:/r:ro" -w /r -e PORT=8099 -e UPSTREAM=http://localhost:5099 -e UPSTREAM_PREFIX=official/ \
  -e UPSTREAM_USER=oceans -e UPSTREAM_TOKEN=upstream-pass node:22 node dev-server.mjs >/dev/null
sleep 3

echo "An installation from the bundle (pulled images; only its database here)"
python3 -c "import yaml" 2>/dev/null && PY=python3 || PY="${PY:-/tmp/claude-1000/-home-vinodg-projects-DeepDive-deepdive/e45a8440-992c-4686-b26f-d79bc42a3bb8/scratchpad/ls/bin/python}"
$PY dev/release/make-bundle.py "$W/out" >/dev/null && mkdir -p "$W/b" && tar -xzf "$W/out/deepdive-install.tar.gz" -C "$W/b"
cd "$W/b/deepdive/deploy"
./make-env.sh --url http://localhost:8188 --source pull --registry localhost:5099/community --gateway-port 5643 --admin-port 8181 --outbox-port 8028 >/dev/null
dc() { docker compose -p $P --env-file .env -f compose.yaml "$@"; }
dc up -d postgres >/dev/null 2>&1
for i in $(seq 40); do dc exec -T postgres pg_isready -U deepdive >/dev/null 2>&1 && break; sleep 2; done
q() { dc exec -T postgres psql -U deepdive -d deepdive -tAc "$1" >/dev/null; }
q "create table if not exists records (kind text not null, id text not null, data jsonb not null, updated_at timestamptz not null default now(), primary key (kind, id))"
INST="inst-$(cat /proc/sys/kernel/random/uuid)"
q "insert into records (kind, id, data) values ('installation', 'identity', '{\"installationId\": \"$INST\"}')"
export DEEPDIVE_OFFICIAL_REGISTRY=localhost:8099 DEEPDIVE_WAIT_SECONDS=5 DEEPDIVE_PROJECT=$P

out=$(./deepdive upgrade 2>&1); check "no licence yet: says where to add it (or ask for a trial)" $(printf '%s' "$out" | grep -q "ask Oceans.ai for a trial licence" && echo 0 || echo 1)
sign() { docker run --rm -v "$ROOT/registry:/r:ro" -v "$KEYS_DIR:/k:ro" node:22 node /r/test/sign.mjs /k/oceans-licence-signing-key.pem "$1"; }
d() { date -u -d "$1" +%F; }
OLD=$(sign "{\"id\":\"u-old\",\"kid\":\"oceans-2026-12\",\"edition\":\"professional\",\"kind\":\"subscription\",\"customer\":{\"name\":\"Made-up Ltd\"},\"issued\":\"$(d '-400 days')\",\"expires\":\"$(d '-30 days')\",\"installation\":\"$INST\"}")
q "insert into records (kind, id, data) values ('installation', 'licence', jsonb_build_object('text', '$OLD'))"
out=$(./deepdive upgrade </dev/null 2>&1)
check "the licence terms not accepted yet: not upgraded, says where to read them" $(printf '%s' "$out" | grep -q "licence terms weren't accepted" && printf '%s' "$out" | grep -q "/oceans-terms/licence" && echo 0 || echo 1)
out=$(./deepdive upgrade --accept-terms 2>&1); check "an expired licence: not accepted for downloading, says where to look" $(printf '%s' "$out" | grep -q "wasn't accepted for downloading" && echo 0 || echo 1)
GOOD=$(sign "{\"id\":\"u-good\",\"kid\":\"oceans-2026-12\",\"edition\":\"enterprise\",\"kind\":\"subscription\",\"customer\":{\"name\":\"Made-up Ltd\"},\"issued\":\"$(d '-1 day')\",\"expires\":\"$(d '+365 days')\",\"installation\":\"$INST\"}")
q "update records set data = jsonb_build_object('text', '$GOOD') where kind = 'installation' and id = 'licence'"
out=$(./deepdive upgrade </dev/null 2>&1); echo "$out" | sed 's/^/      /' | tail -6
check "the terms accepted once: not asked again" $(printf '%s' "$out" | grep -q "licence terms accepted in deepdive" && echo 0 || echo 1)
rec=$(dc exec -T postgres psql -U deepdive -d deepdive -tAc "select data->'licence'->>'by' from records where kind = 'installation' and id = 'oceans-terms'")
check "accepting them on the way: recorded on the installation ($rec)" $([ "$rec" = "deepdive upgrade" ] && echo 0 || echo 1)
check "signed in with the licence" $(printf '%s' "$out" | grep -q "Signed in to localhost:8099 with the licence" && echo 0 || echo 1)
check ".env points the platform at the official image" $(grep -q "^DEEPDIVE_PLATFORM_IMAGE=localhost:8099/deepdive/platform$" .env && echo 0 || echo 1)
img=$(docker inspect "$P-api-1" --format '{{.Config.Image}}' 2>/dev/null)
check "the platform runs the official image ($img)" $([ "$img" = "localhost:8099/deepdive/platform:$V" ] && echo 0 || echo 1)
docker run --rm --entrypoint cat "localhost:8099/deepdive/platform:$V" lib/build.json 2>/dev/null | grep -q official
check "downloaded through the gatekeeper: the official build" $?
check "says which edition is on" $(printf '%s' "$out" | grep -qi "enterprise" && echo 0 || echo 1)

echo; echo "$ok/$all checks passed"; [ "$ok" = "$all" ] && echo "RESULT: PASS" || echo "RESULT: FAIL"
[ "$ok" = "$all" ]
