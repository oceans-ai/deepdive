#!/usr/bin/env bash
# The upgrade test (the safe-updates plan, M5): a real installation of one version, with data, updated to the next the
# way customers do it, then rolled back, then updated again; the data compared at each step.
#
#   FROM   the version installed first: a git ref (default: the latest tag, else HEAD)
#   TO     HEAD, plus a test-only migration (0999-upgrade-test, batched: marks every finding) so the update always has
#          something to convert and the rollback something to undo
#
# Both are built from clean git worktrees (Community: no commercial module) into a local registry (registry:2 on
# localhost:5099) under their own versions, with release bundles and SHA256SUMS served by a local stand-in for
# get.oceansai.tech. FROM is installed with ./deepdive install --pull (project ddvu, ports 8288/8281/8128/5743), seeded
# with records (organisations, sites, assets, inspections, findings, images) and real files in the file store; then:
#   update      ./deepdive update (FROM's own command): the conversion said, the backup, the new version running, every
#               record and file as before except the findings, each converted exactly once
#   rollback    ./deepdive rollback --yes: FROM running again, the data exactly as before the update
#   again       ./deepdive update once more: converted again, the same result
#
#   registry/test/version_upgrade.sh               from the repository's root, Docker running; takes a while (builds)
#   FROM=v1.0.0 registry/test/version_upgrade.sh   from a release
set -uo pipefail
ROOT="$(pwd)"
FROM="${FROM:-$(git describe --tags --abbrev=0 2>/dev/null || echo HEAD)}"
W=$(mktemp -d); P=ddvu; REG=localhost:5099/community; V_FROM=0.9.0-from; V_TO=0.9.1-to
ok=0; all=0
check() { all=$((all+1)); if [ "$2" = 0 ]; then ok=$((ok+1)); echo "  PASS  $1"; else echo "  FAIL  $1"; fi; }
clean() { sed 's/\x1b\[[0-9;]*m//g'; }
cleanup() {
  [ -d "$W/inst/deepdive/deploy" ] && (cd "$W/inst/deepdive/deploy" && docker compose -p $P --env-file .env -f compose.yaml --profile outbox down -v >/dev/null 2>&1)
  docker rm -f vu-registry vu-get >/dev/null 2>&1
  # (files the builds made as root: removed from a container)
  docker run --rm -v "$(dirname "$W"):/t" alpine:3.20 rm -rf "/t/$(basename "$W")" >/dev/null 2>&1; git -C "$ROOT" worktree prune
  docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^$REG/.*:($V_FROM|$V_TO)$" | xargs -r docker rmi -f >/dev/null 2>&1
}
trap cleanup EXIT
python3 -c "import yaml" 2>/dev/null && PY=python3 || PY="${PY:?python3 with pyyaml (PY=...)}"
# the services both versions build (the report service was dive-python before 1.0, reports since: each side its own)
SERVICES_RE="web|keycloak|api|thermal|plant-layout|documents|dive-python|reports|model-tiler"

echo "Versions: FROM $FROM ($V_FROM), TO HEAD + the test migration ($V_TO)"
git worktree add --detach "$W/from" "$FROM" >/dev/null 2>&1 && git worktree add --detach "$W/to" HEAD >/dev/null 2>&1
check "two clean worktrees" $?
echo "$V_FROM" > "$W/from/VERSION"; echo "$V_TO" > "$W/to/VERSION"
# the test-only migration, at the end of TO's list, locked as a release would
$PY - "$W/to/functions/src/migrations/list.ts" <<'PYEOF'
import sys
p = sys.argv[1]; s = open(p).read()
i = s.rindex('];')
s = s[:i] + """  {
    id: '0999-upgrade-test',
    description: 'The upgrade test: every finding marked (test only, never released)',
    batched: true,
    run: async ({ eachRecord }) => {
      await eachRecord('findings', async rows => rows.filter(r => !r.data.upgradeTest).map(r => ({ id: r.id, data: { ...r.data, upgradeTest: true } })), 200);
    },
  },
""" + s[i:]
open(p, 'w').write(s)
PYEOF
(cd "$W/to/functions" && docker run --rm -v "$PWD:/w" -w /w node:22 sh -c 'npm ci --ignore-scripts --no-audit --no-fund >/dev/null 2>&1 && npx tsc -p . >/dev/null' \
  && cd .. && docker run --rm -v "$PWD:/r" -w /r node:22 node dev/release/lock-migrations.js >/dev/null)
check "TO has the test migration, locked" $(grep -q 0999-upgrade-test "$W/to/functions/src/migrations/released.json" && echo 0 || echo 1)

echo "Images into a local registry, bundles served as get.oceansai.tech would"
docker run -d --name vu-registry -p 5099:5000 registry:2 >/dev/null 2>&1; sleep 2
for side in from to; do
  v=$([ $side = from ] && echo $V_FROM || echo $V_TO)
  ( cd "$W/$side" && export DEEPDIVE_REGISTRY=$REG DEEPDIVE_PLATFORM_IMAGE=$REG/platform DEEPDIVE_VERSION=$v
    SERVICES=$(SERVICE_SECRET=x docker compose -f deploy/compose.yaml config --services 2>/dev/null | grep -xE "$SERVICES_RE" | tr '\n' ' ')
    docker compose -f deploy/compose.yaml build -q $SERVICES >"$W/build-$side.log" 2>&1 && docker compose -f deploy/compose.yaml push -q $SERVICES >>"$W/build-$side.log" 2>&1 )
  check "$side built and pushed ($v)" $? || true
  (cd "$W/$side" && $PY dev/release/make-bundle.py "$W/out-$side" >/dev/null)
done
mkdir -p "$W/srv/bundle" "$W/srv/sums"
cp "$W/out-to/deepdive-install.tar.gz" "$W/srv/bundle/latest"
(cd "$W/out-to" && sha256sum deepdive-install.tar.gz get.sh) > "$W/srv/sums/latest"
# published (not the host network): Docker may run in its own machine, whose host network isn't this shell's
docker run -d --name vu-get -p 8077:8077 -v "$W/srv:/srv:ro" -w /srv python:3.12-alpine python -m http.server 8077 >/dev/null; sleep 2

echo "FROM installed and seeded"
mkdir -p "$W/inst" && tar -xzf "$W/out-from/deepdive-install.tar.gz" -C "$W/inst"
cd "$W/inst/deepdive/deploy"
export DEEPDIVE_PROJECT=$P DEEPDIVE_COMMUNITY_REGISTRY=$REG DEEPDIVE_GET_URL=http://localhost:8077 DEEPDIVE_GITHUB_RELEASES=http://localhost:8078 DEEPDIVE_WAIT_SECONDS=600
./deepdive install --yes --pull --url http://localhost:8288 --mail none --http-port 8288 --admin-port 8281 --outbox-port 8128 --gateway-port 5743 >"$W/install.log" 2>&1
check "installed and answering ($(grep -c . "$W/install.log") lines of output)" $(grep -q "Answering at" "$W/install.log" && echo 0 || echo 1)
dc() { docker compose -p $P --env-file .env -f compose.yaml "$@"; }
sql() { dc exec -T postgres psql -U deepdive -d deepdive -v ON_ERROR_STOP=1 -tAc "$1"; }
sql "insert into records (kind, id, data)
  select 'organisations', 'org-' || g, jsonb_build_object('name', 'Made-up org ' || g, 'accessModel', 'grants') from generate_series(1, 3) g
  union all select 'sites', 'site-' || g, jsonb_build_object('name', 'Site ' || g, 'ownerOrg', 'org-' || (g % 3 + 1)) from generate_series(1, 20) g
  union all select 'assets', 'asset-' || g, jsonb_build_object('assetName', 'Asset ' || g, 'siteId', 'site-' || (g % 20 + 1), 'assetClass', 'solar-pv-block') from generate_series(1, 200) g
  union all select 'projects', 'insp-' || g, jsonb_build_object('name', 'Inspection ' || g, 'assetId', 'asset-' || (g % 200 + 1), 'date', '2026-0' || (g % 9 + 1) || '-15') from generate_series(1, 300) g
  union all select 'findings', 'f-' || lpad(g::text, 5, '0'), jsonb_build_object('projectId', 'insp-' || (g % 300 + 1), 'severity', (g % 5) + 1, 'label', 'Hot spot', 'tags', jsonb_build_array('t' || (g % 7)), 'geometry', jsonb_build_object('points', jsonb_build_array(g, g + 1))) from generate_series(1, 2500) g
  union all select 'images', 'img-' || g, jsonb_build_object('projectId', 'insp-' || (g % 300 + 1), 'path', 'uploads/img-' || g || '.jpg', 'width', 640) from generate_series(1, 2500) g" >/dev/null
check "records seeded ($(sql "select count(*) from records"))" $?
# real files in the file store, through its S3 API on the installation's own network
S3() { docker run --rm --network ${P}_default -e AWS_ACCESS_KEY_ID="$(grep ^S3_ACCESS_KEY= .env | cut -d= -f2)" -e AWS_SECRET_ACCESS_KEY="$(grep ^S3_SECRET_KEY= .env | cut -d= -f2)" \
  -e AWS_DEFAULT_REGION=us-east-1 -v "$W/files:/files" amazon/aws-cli:2.17.0 --endpoint-url http://files:8333 "$@"; }
mkdir -p "$W/files"; for i in $(seq 1 40); do head -c $(( (i * 7919) % 200000 + 100 )) /dev/urandom > "$W/files/img-$i.jpg"; done
S3 s3 mb s3://deepdive >/dev/null 2>&1 || true
S3 s3 cp /files s3://deepdive/uploads/ --recursive --quiet
check "files stored ($(S3 s3 ls s3://deepdive/uploads/ | wc -l))" $([ "$(S3 s3 ls s3://deepdive/uploads/ | wc -l)" = 40 ] && echo 0 || echo 1)

# what the data is: each kind's count and a hash of its records; the findings without the test mark, and without the
# summaries the jobs worker recomputes by itself (an asset's trend and latest counts, with when: derived, not entered);
# the files' list
snap_records() { sql "select kind || ' ' || count(*) || ' ' || md5(string_agg(id || (data - 'upgradeTest' - 'summary')::text, ',' order by id)) from records where kind in ('organisations','sites','assets','projects','findings','images') group by kind order by kind"; }
# the records themselves (for showing what differs): one line each
dump_records() { sql "select kind || ' ' || id || ' ' || (data - 'upgradeTest' - 'summary')::text from records where kind in ('organisations','sites','assets','projects','findings','images') order by kind, id" > "$W/$1.txt"; }
snap_files() { S3 s3api list-objects-v2 --bucket deepdive --prefix uploads/ --query 'Contents[].[Key,Size,ETag]' --output text | sort; }
# the jobs worker done with the seeded records (counters, summaries, tags): the records unchanged over 20 seconds, so
# what it does to new data belongs to the "before" picture, not to the update (scheduled jobs always wait in its queue)
settle() {
  local a b
  a=$(snap_records)
  for _ in $(seq 1 30); do
    sleep 20; b=$(snap_records)
    [ "$a" = "$b" ] && [ "$(sql "select count(*) from record_events" 2>/dev/null)" = 0 ] && return 0
    a=$b
  done
  echo "  (still changing after 10 minutes)"
}
# what differs, when something does
differs() {
  [ "$1" = "$2" ] && return 1
  echo "    differs:"; diff <(echo "$1") <(echo "$2") | head -10 | sed 's/^/      /'
  # the records: the first that differ, before and after
  if [ -n "${3:-}" ] && [ -f "$W/$3.txt" ] && [ -f "$W/$4.txt" ]; then
    local first; first=$(diff "$W/$3.txt" "$W/$4.txt" | grep '^[<>]' | head -1 | awk '{print $2" "$3}')
    echo "      before: $(grep -m1 "^$first " "$W/$3.txt" | cut -c1-400)"
    echo "      after:  $(grep -m1 "^$first " "$W/$4.txt" | cut -c1-400)"
  fi
  return 0
}
marked() { sql "select count(*) from records where kind = 'findings' and data ? 'upgradeTest'"; }
version_now() { docker run --rm --network host curlimages/curl:8.10.1 -s http://localhost:8288/v1/version | sed -n 's/.*"version":"\([^"]*\)".*/\1/p'; }
# records written straight into the database: a version before 0.9.1 completes them at every start (industry packs, an
# asset's industry from its kind: api/packs.ts, migrations 0002–0005 since), so a start belongs to "before"
dc restart api >/dev/null 2>&1; ./deepdive status >/dev/null 2>&1
for _ in $(seq 1 60); do [ -n "$(version_now)" ] && break; sleep 5; done
settle; R0=$(snap_records); F0=$(snap_files); dump_records r0
check "FROM runs $V_FROM ($(version_now))" $([ "$(version_now)" = "$V_FROM" ] && echo 0 || echo 1)

echo "Update to TO"
out=$(./deepdive update 2>&1 | clean); echo "$out" > "$W/update.log"
check "said what it converts first" $(echo "$out" | grep -q "every finding marked (test only, never released) (0999-upgrade-test)" && echo 0 || echo 1)
check "backed up before, kept FROM's files" $(ls -d ../backups/*-before-update >/dev/null 2>&1 && [ -d ../previous/$V_FROM ] && echo 0 || echo 1)
check "TO running ($(version_now))" $([ "$(version_now)" = "$V_TO" ] && echo 0 || echo 1)
check "every finding converted exactly once ($(marked) of 2500 marked)" $([ "$(marked)" = 2500 ] && echo 0 || echo 1)
settle; R1=$(snap_records); F1=$(snap_files); dump_records r1
check "every record otherwise as before" $(differs "$R0" "$R1" r0 r1 >&2 && echo 1 || echo 0)
check "every file as before" $(differs "$F0" "$F1" >&2 && echo 1 || echo 0)
check "the conversion recorded ($(sql "select string_agg(id || ':' || state, ' ' order by id) from schema_migrations"))" \
  $(sql "select count(*) from schema_migrations where id = '0999-upgrade-test' and state = 'done'" | grep -qx 1 && echo 0 || echo 1)

echo "Rollback"
out=$(./deepdive rollback --yes 2>&1 | clean); echo "$out" > "$W/rollback.log"
check "FROM running again ($(version_now))" $([ "$(version_now)" = "$V_FROM" ] && echo 0 || echo 1)
settle; R2=$(snap_records); F2=$(snap_files); dump_records r2
check "the data exactly as before the update ($(marked) marked)" $(differs "$R0" "$R2" r0 r2 >&2 || [ "$(marked)" != 0 ] && echo 1 || echo 0)
check "the files as before" $(differs "$F0" "$F2" >&2 && echo 1 || echo 0)

echo "Update again"
out=$(./deepdive update 2>&1 | clean); echo "$out" > "$W/update2.log"
settle; R3=$(snap_records); F3=$(snap_files)
check "TO again, converted again, the rest unchanged ($(version_now), $(marked) marked)" \
  $([ "$(version_now)" = "$V_TO" ] && [ "$(marked)" = 2500 ] && ! differs "$R0" "$R3" >&2 && ! differs "$F0" "$F3" >&2 && echo 0 || echo 1)

echo; echo "$ok/$all checks passed"
if [ "$ok" = "$all" ]; then echo "RESULT: PASS"; else
  echo "RESULT: FAIL"; for f in install update rollback update2; do [ -f "$W/$f.log" ] && { echo "--- $f.log (tail)"; tail -15 "$W/$f.log"; }; done; exit 1; fi
