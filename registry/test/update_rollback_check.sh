#!/usr/bin/env bash
# ./deepdive update and rollback (the safe-updates plan, M4) with stand-ins: two bundles made here (this version as
# 0.9.0, and a "0.9.1" with one more migration), served as get.oceansai.tech would; Docker replaced by
# registry/test/update-stub/docker, so backup and restore make and read real files without containers. Checks the order
# (download checked, conversions said, disk, backup, previous files kept), already-newest, a full disk, rollback, and
# rollback with nothing to roll back. The same with real containers and data: the upgrade test (M5).
#   registry/test/update_rollback_check.sh    from the repository's root
set -uo pipefail
ROOT="$(pwd)"; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
python3 -c "import yaml" 2>/dev/null && PY=python3 || PY="${PY:?python3 with pyyaml}"
$PY dev/release/make-bundle.py "$T/old" >/dev/null
mkdir -p "$T/new" "$T/srv/bundle" "$T/srv/sums" && tar -xzf "$T/old/deepdive-install.tar.gz" -C "$T/new" && echo 0.9.1 > "$T/new/deepdive/VERSION"
$PY - "$T/new/deepdive/deploy/migrations.json" <<'PYEOF'
import json, sys; p = sys.argv[1]; d = json.load(open(p))
d["0002-finding-severity-scale"] = {"description": "Findings: severity as a number from 1 to 5", "fingerprint": "x"}
json.dump(d, open(p, "w"), indent=2)
PYEOF
(cd "$T/new" && tar -czf "$T/srv/bundle/latest" deepdive)
(cd "$T/srv" && cp bundle/latest deepdive-install.tar.gz && sha256sum deepdive-install.tar.gz > sums/latest && rm deepdive-install.tar.gz)
docker run --rm -v "$T:/t" -v "$ROOT/registry/test/update-stub:/stub:ro" node:22 bash -c '
  cd /t/srv && (python3 -m http.server 8077 >/dev/null 2>&1 &); sleep 1
  mkdir -p /i && tar -xzf /t/old/deepdive-install.tar.gz -C /i && echo 0.9.0 > /i/deepdive/VERSION && cd /i/deepdive/deploy   # the stand-in old version, whatever VERSION says
  printf "DEEPDIVE_SOURCE=pull\nPUBLIC_URL=http://localhost:9\nDEEPDIVE_VERSION=0.9.0\n" > .env
  export PATH=/stub:$PATH DEEPDIVE_GET_URL=http://localhost:8077 DEEPDIVE_GITHUB_RELEASES=http://localhost:8078 DEEPDIVE_WAIT_SECONDS=5
  ok=0; all=0; check() { all=$((all+1)); if [ "$2" = 0 ]; then ok=$((ok+1)); echo "  PASS  $1"; else echo "  FAIL  $1"; fi; }
  st() { echo "$(cat ../VERSION) $(grep ^DEEPDIVE_VERSION .env | cut -d= -f2) $(ls ../backups 2>/dev/null | wc -l) $(ls ../previous 2>/dev/null | tr "\n" " ")"; }
  clean() { sed "s/\x1b\[[0-9;]*m//g"; }
  out=$(FAKE_DB_BYTES=99999999999999 ./deepdive update 2>&1 | clean)
  check "not enough disk: says how much, stops before the backup, nothing changed ($(st))" $(echo "$out" | grep -q "Not enough free disk" && [ "$(st)" = "0.9.0 0.9.0 0 " ] && echo 0 || echo 1)
  out=$(./deepdive update 2>&1 | clean)
  check "says what it converts first (0002)" $(echo "$out" | grep -q "Findings: severity as a number from 1 to 5 (0002-finding-severity-scale)" && ! echo "$out" | grep -q "0001-baseline" && echo 0 || echo 1)
  order=$(echo "$out" | grep -n -E "Checked against|converts|Free disk|Backing up|Kept the files|The newest files" | cut -d: -f1 | tr "\n" " ")
  check "in order: checked, conversions, disk, backup, previous kept, new files ($order)" $(echo "$order" | awk "{for(i=2;i<=NF;i++) if (\$i<\$(i-1)) exit 1}" && [ $(echo $order | wc -w) = 6 ] && echo 0 || echo 1)
  check "updated: files and .env at 0.9.1, one backup, 0.9.0 kept ($(st))" $([ "$(st)" = "0.9.1 0.9.1 1 0.9.0 " ] && echo 0 || echo 1)
  check "the backup says from and to ($(cat ../backups/*/UPDATE | tr "\n" " "))" $(grep -q "^from=0.9.0" ../backups/*/UPDATE && grep -q "^to=0.9.1" ../backups/*/UPDATE && echo 0 || echo 1)
  out=$(./deepdive update 2>&1 | clean)
  check "already the newest: says so, no second backup ($(st))" $(echo "$out" | grep -q "Already the newest version (0.9.1)" && [ "$(st)" = "0.9.1 0.9.1 1 0.9.0 " ] && echo 0 || echo 1)
  out=$(./deepdive rollback --yes 2>&1 | clean)
  check "rollback: says what is lost, back to 0.9.0 files and data ($(st))" $(echo "$out" | grep -q "since then is lost" && [ "$(st)" = "0.9.0 0.9.0 1 0.9.0 " ] && ls ../backups/*/UPDATE.rolled-back >/dev/null 2>&1 && echo 0 || echo 1)
  out=$(./deepdive rollback --yes 2>&1 | clean); code=$?
  check "nothing to roll back: says so" $(echo "$out" | grep -q "No update to roll back" && echo 0 || echo 1)
  echo; echo "$ok/$all checks passed"; [ "$ok" = "$all" ] && echo "RESULT: PASS" || { echo "RESULT: FAIL"; exit 1; }'
