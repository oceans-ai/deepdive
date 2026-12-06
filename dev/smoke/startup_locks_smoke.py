"""The API and the jobs worker start while others are writing (functions/src/schema.ts).

Before the fix, every start ran its tables' "if not exists" indexes and columns and replaced its triggers, which lock
the table and wait for every open transaction on it: an API started while the jobs worker was writing the records could
deadlock and exit ("the API could not start: deadlock detected", seen in the full smoke run of 2026-12-04). Now a start
runs its schema only when it changed, so:

  - with a write on the records held open, the API and the jobs worker restart without waiting on the records' lock
    (before the fix their set-up waited for the write, or deadlocked);
  - each part's schema is recorded as applied (schema_applied);
  - a part whose schema changed (its hash cleared) is made again on the next start, the triggers still in place.

Host smoke (restarts containers):
    python3 -m venv /tmp/sl && /tmp/sl/bin/pip install -q requests 'psycopg[binary]==3.2.3' && /tmp/sl/bin/python dev/smoke/startup_locks_smoke.py
"""
import subprocess, sys, time

import psycopg, requests

URL = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
db = psycopg.connect(URL, autocommit=True)
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def answers(within):
    """Seconds until the API answers, or None."""
    t0 = time.time()
    while time.time() - t0 < within:
        try:
            requests.get("http://localhost:5014/v1/health", timeout=3)
            return round(time.time() - t0)
        except requests.RequestException:
            time.sleep(2)
    return None


def restart():
    subprocess.run(["docker", "restart", "deepdive-dev-api-pg-1", "deepdive-dev-jobs-1"], capture_output=True)


ID = "e2e-startup-locks"
writer = psycopg.connect(URL)          # a transaction left open, as a busy jobs worker's
try:
    print("Restarting while a write on the records is open")
    db.execute("insert into records (kind, id, data) values ('e2e', %s, '{}') on conflict do nothing", (ID,))
    writer.execute("update records set data = '{\"n\": 1}' where kind = 'e2e' and id = %s", (ID,))
    restart()
    s = answers(60)
    check(f"the API answers with the write still open ({s} s)", s is not None)
    # (it listens before it sets up its tables: what went wrong was the set-up waiting on the records' lock)
    waiting = []
    for _ in range(10):
        time.sleep(2)
        waiting += [r[0] for r in db.execute("select left(query, 60) from pg_stat_activity where wait_event_type = 'Lock' and datname = 'deepdive'").fetchall()]
    check(f"nothing starting waits on the records' lock ({sorted(set(waiting))})", not waiting)
    alive = subprocess.run(["docker", "inspect", "-f", "{{.State.Running}}", "deepdive-dev-api-pg-1", "deepdive-dev-jobs-1"],
                           capture_output=True, text=True).stdout.split()
    check(f"the API and the jobs worker still running ({alive})", alive == ["true", "true"])
    writer.commit()

    time.sleep(10)
    names = {r[0] for r in db.execute("select name from schema_applied").fetchall()}
    check(f"each part's schema recorded ({sorted(names)})", {"records", "jobs", "changes", "audit"} <= names)

    print("A changed schema is made again")
    db.execute("update schema_applied set hash = 'old' where name in ('records', 'jobs')")
    restart()
    s = answers(60)
    check(f"the API answers ({s} s)", s is not None)
    time.sleep(10)
    stale = db.execute("select count(*) from schema_applied where hash = 'old'").fetchone()[0]
    check(f"both schemas applied again ({stale} left old)", stale == 0)
    trig = sorted(r[0] for r in db.execute("select tgname from pg_trigger where tgrelid = 'records'::regclass and not tgisinternal").fetchall())
    check(f"the records' triggers in place ({trig})", {"records_notify", "records_outbox", "records_changes"} <= set(trig))
finally:
    writer.rollback()
    writer.close()
    db.execute("delete from records where kind = 'e2e' and id = %s", (ID,))
    if answers(60) is None:
        restart()
        answers(60)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
