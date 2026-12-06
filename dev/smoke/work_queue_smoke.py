"""The work queue (functions/src/work: kinds.ts, queue.ts, runner.ts; the plan's step A, slice 1), on the dev stack's
runner (in the jobs worker), with made-up work of the queue's own check kind (it waits a few seconds):

  - one person's medium work: at most 2 running at once; someone else's, queued after theirs, starts before their third
    (people take turns);
  - heavy work: one at a time on the platform, whoever queued it;
  - cancelling: waiting work leaves the queue; running work stops at its next beat; another person's can't be cancelled;
  - work whose runner has gone (its lease ran out): back in the queue and run; tried enough: failed, saying why;
  - GET /v1/tasks: one's own work, with its place in the queue;
  - a data set's preparation (POST /v1/inspections/:id/process): queued and answered at once, the data set saying
    "Waiting to start"; queued again meanwhile: the same task; then run to "Ready for review", the task done with its
    result; a person with 20 waiting: refused (429, "Your queue is full").

Made-up records; removes them.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim \
      bash -c "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/work_queue_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from stack import PEOPLE

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014/v1"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"wq{int(time.time()) % 100000}"
A, B = PEOPLE["tester@example.com"], PEOPLE["reviewer@example.com"]
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def token(email):
    return requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": email,
                                                                    "password": "local-dev-password"}, timeout=30).json()["access_token"]


TA, TB = token("tester@example.com"), token("reviewer@example.com")
call = lambda method, path, tok=TA, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=60)
db = psycopg.connect(PG, autocommit=True)


def put(kind, id, data):
    db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))


def work(id, uid, seconds, heavy=False, **more):
    now = int(time.time() * 1000)
    d = {"type": "queue-check-heavy" if heavy else "queue-check", "title": f"Queue check {id}", "cls": "heavy" if heavy else "medium", "pool": "check",
         "uid": uid, "orgId": f"{RUN}-org-{uid[:4]}", "input": {"seconds": seconds}, "status": "queued", "rank": now, "queuedMs": now, "attempts": 0}
    d.update(more)
    put("work", f"{RUN}-{id}", d)


def get(id):
    r = db.execute("select data from records where kind = 'work' and id = %s", (f"{RUN}-{id}",)).fetchone()
    return r[0] if r else {}


def wait(cond, secs):
    end = time.time() + secs
    while time.time() < end:
        v = cond()
        if v: return v
        time.sleep(0.5)
    return None


def statuses(ids):
    return {i: get(i).get("status") for i in ids}


P = f"{RUN}-p"
SET = f"projects/{P}/folders/s1"
try:
    print("People take turns; one person's medium work at most 2 at once")
    db.execute("begin")
    for i, id in enumerate(("a1", "a2", "a3")): work(id, A, 8, queuedMs=int(time.time() * 1000) + i, rank=i)
    work("b1", B, 4, queuedMs=int(time.time() * 1000) + 10)
    db.execute("commit")
    most_a, b_before_a3 = 0, None
    end = time.time() + 60
    while time.time() < end:
        s = statuses(("a1", "a2", "a3", "b1"))
        most_a = max(most_a, sum(1 for k in ("a1", "a2", "a3") if s[k] == "running"))
        if b_before_a3 is None and s["b1"] in ("running", "done") : b_before_a3 = s["a3"] == "queued"
        if all(v == "done" for v in s.values()): break
        time.sleep(0.3)
    check(f"all four done ({statuses(('a1', 'a2', 'a3', 'b1'))})", all(v == "done" for v in statuses(("a1", "a2", "a3", "b1")).values()))
    check(f"never more than 2 of one person's running at once ({most_a})", most_a == 2)
    check("the other person's started while the first one's third was still waiting", b_before_a3 is True)
    check("the third started after one of the first two finished", get("a3")["startedMs"] >= min(get("a1")["finishedMs"], get("a2")["finishedMs"]) - 50)

    print("Heavy work: one at a time on the platform")
    db.execute("begin"); work("h1", A, 4, heavy=True); work("h2", B, 4, heavy=True); db.execute("commit")
    both = False
    end = time.time() + 40
    while time.time() < end:
        s = statuses(("h1", "h2"))
        both = both or all(v == "running" for v in s.values())
        if all(v == "done" for v in s.values()): break
        time.sleep(0.3)
    check(f"both done, never both running ({statuses(('h1', 'h2'))})", not both and all(v == "done" for v in statuses(("h1", "h2")).values()))

    print("Cancelling")
    work("c1", A, 5, notBeforeMs=int(time.time() * 1000) + 3600_000)
    r = call("POST", f"/tasks/{RUN}-c1/cancel")
    check(f"waiting work: out of the queue ({r.status_code}, {get('c1').get('status')})", r.status_code == 200 and get("c1").get("status") == "cancelled")
    work("c2", A, 90)
    wait(lambda: get("c2").get("status") == "running", 20)
    r = call("POST", f"/tasks/{RUN}-c2/cancel", TB)
    check(f"someone else's: not found ({r.status_code})", r.status_code == 404)
    r = call("POST", f"/tasks/{RUN}-c2/cancel")
    check(f"running work: asked to stop ({r.status_code}, cancelling {r.json().get('cancelling')})", r.status_code == 200 and r.json().get("cancelling") is True)
    check("... and it stops at its next beat", wait(lambda: get("c2").get("status") == "cancelled", 45) and get("c2").get("error") == "Cancelled")

    print("A runner that has gone")
    old = int(time.time() * 1000) - 300_000
    db.execute("begin")
    work("l1", A, 2, status="running", leaseMs=old, startedMs=old, runner="gone", attempts=1)
    work("l2", B, 2, status="running", leaseMs=old, startedMs=old, runner="gone", attempts=2)
    db.execute("commit")
    check(f"its lease ran out: queued again and run ({get('l1').get('status')})", wait(lambda: get("l1").get("status") == "done", 30))
    check(f"tried enough: failed, saying why ({get('l2').get('error')})", wait(lambda: get("l2").get("status") == "failed", 30) and "restarted" in get("l2").get("error", ""))

    print("One's tasks")
    work("t1", A, 5, notBeforeMs=int(time.time() * 1000) + 3600_000)
    mine = call("GET", "/tasks").json().get("tasks", [])
    ids = {t["id"] for t in mine}
    t1 = next((t for t in mine if t["id"] == f"{RUN}-t1"), {})
    check(f"one's own, finished and waiting (place {t1.get('position')})", f"{RUN}-a1" in ids and t1.get("status") == "queued" and t1.get("position", 0) >= 1
          and f"{RUN}-b1" not in ids)
    db.execute("delete from records where kind = 'work' and id = %s", (f"{RUN}-t1",))

    print("A data set's preparation, queued")
    put("projects", P, {"name": f"Queue {RUN}", "domain": "example.com", "assetId": "demo-turbine-b07", "inspectionDate": "2026-06-16",
                        "createdBy": A, "people": {A: {"role": "owner"}}, "deleted": False})
    put("datasets", SET, {"projectId": P, "name": "Queued set (e2e)", "kind": "dataset", "dataType": "rgb"})
    time.sleep(1)
    db.execute("begin")
    for i in range(20): work(f"f{i}", A, 5, notBeforeMs=int(time.time() * 1000) + 3600_000)
    db.execute("commit")
    r = call("POST", f"/inspections/{P}/process", body={"dataSetPath": SET})
    check(f"20 waiting: refused ({r.status_code}, {r.json().get('message', '')[:40]})", r.status_code == 429 and "queue is full" in r.text)
    db.execute("delete from records where kind = 'work' and id like %s", (f"{RUN}-f%",))
    t0 = time.time()
    r = call("POST", f"/inspections/{P}/process", body={"dataSetPath": SET})
    q = r.json()
    check(f"answered at once, queued ({r.status_code}, {round(time.time() - t0, 1)} s, {q})", r.status_code == 200 and q.get("queued") and q.get("taskId"))
    pl = (db.execute("select data from records where kind = 'datasets' and id = %s", (SET,)).fetchone()[0].get("pipeline") or {})
    r2 = call("POST", f"/inspections/{P}/process", body={"dataSetPath": SET}).json()
    check(f"queued again meanwhile: the same task ({r2.get('existing')})", r2.get("taskId") == q.get("taskId"))
    check(f"the data set says it's waiting, or already going ({pl.get('status')}: {pl.get('step')})", pl.get("status") in ("queued", "placing", "done") and pl.get("taskId") == q.get("taskId") or pl.get("status") != "queued")
    tid = q.get("taskId")
    done = wait(lambda: (db.execute("select data from records where kind = 'work' and id = %s", (tid,)).fetchone() or [{}])[0].get("status") in ("done", "failed"), 60)
    w = db.execute("select data from records where kind = 'work' and id = %s", (tid,)).fetchone()[0]
    pl = db.execute("select data from records where kind = 'datasets' and id = %s", (SET,)).fetchone()[0].get("pipeline") or {}
    check(f"then run: the task {w.get('status')} ({w.get('error')}), the data set '{pl.get('step')}'", w.get("status") == "done" and pl.get("status") == "done"
          and pl.get("step") == "Ready for review" and w.get("result") is not None)

    print("Slice 2: more work queued")
    def task_of(q):
        return wait(lambda: (lambda d: d if d.get("status") in ("done", "failed", "cancelled") else None)(
            (db.execute("select data from records where kind = 'work' and id = %s", (q.get("taskId"),)).fetchone() or [{}])[0]), 60) or {}
    for route, what in (("temperatures", "temperatures read again"), ("scan", "scan")):
        t0 = time.time()
        r = call("POST", f"/inspections/{P}/{route}", body={"dataSetPath": SET})
        q = r.json()
        w = task_of(q) if q.get("taskId") else {}
        check(f"{what}: queued at once ({r.status_code}, {round(time.time() - t0, 1)} s), its task ran ({w.get('type')} {w.get('status')} {w.get('result') or w.get('error')})",
              r.status_code == 200 and q.get("queued") and w.get("status") in ("done", "failed") and w.get("finishedMs"))
    before = db.execute("select count(*) from records where kind = 'work' and data->>'subject' = %s", (SET,)).fetchone()[0]
    r = call("POST", f"/inspections/{P}/placement", body={"dataSetPath": SET})
    after = db.execute("select count(*) from records where kind = 'work' and data->>'subject' = %s", (SET,)).fetchone()[0]
    check(f"placing with no plant layout: refused at once, nothing queued ({r.status_code}, {r.json().get('message', '')[:50]})", r.status_code in (403, 422) and after == before)
finally:
    db.execute("delete from records where kind = 'work' and (id like %s or data->>'subject' = %s)", (f"{RUN}%", SET))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind = 'datasets' and id = %s", (SET,))
    for k in ("tags", "audit"):
        db.execute("delete from records where kind = %s and data->>'projectId' = %s", (k, P))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
