"""The operators' Processing card (functions/src/work/processing.ts; operator/processing-card.component.ts; the work
queue plan, step A slice 5), with made-up work of the queue's own check kind; the made-up tester is an operator for
the run:

  - only operators see it (403 before);
  - the picture: the runner and its machine, what it suggests, each class's running and waiting, the pools; each piece
    of work's kind and organisation, never its title or who queued it;
  - a pool paused: its work waits; resumed: it runs;
  - limits saved (medium 1 on the platform): one runs at a time; back to the defaults afterwards;
  - waiting work moved to the front starts before the rest; an operator cancels waiting work;
  - the installation check reports background processing;
  - in the browser: the card on /operator, Use suggested, Save limits.

Made-up records; puts the processing settings back as they were.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/operator_processing_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014/v1"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"op{int(time.time()) % 100000}"
A, B = PEOPLE["tester@example.com"], PEOPLE["reviewer@example.com"]
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": "tester@example.com",
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]
call = lambda method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=60)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))


def work(id, uid, seconds, **more):
    now = int(time.time() * 1000)
    d = {"type": "queue-check", "title": f"Secret title {RUN} {id}", "cls": "medium", "pool": "check", "uid": uid, "orgId": "example.com",
         "input": {"seconds": seconds}, "status": "queued", "rank": now, "queuedMs": now, "attempts": 0}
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


was_operator = db.execute("select 1 from records where kind = 'operators' and id = %s", (A,)).fetchone()
before = db.execute("select data from records where kind = 'installation' and id = 'processing'").fetchone()
try:
    if not was_operator:
        check(f"only operators see it ({call('GET', '/operator/processing').status_code})", call("GET", "/operator/processing").status_code == 403)
        put("operators", A, {"email": "tester@example.com", "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ"), "madeBy": RUN})
    db.execute("delete from records where kind = 'installation' and id = 'processing'")

    print("The picture")
    work("w1", A, 6)
    v = call("GET", "/operator/processing").json()
    task = next((t for t in v.get("tasks", []) if t["id"] == f"{RUN}-w1"), None) or wait(lambda: next((t for t in call("GET", "/operator/processing").json()["tasks"] if t["id"] == f"{RUN}-w1"), None), 10)
    check(f"the runner and its machine ({v.get('machine')}), and what it suggests ({v.get('suggested')})",
          v.get("runners") and v["machine"]["cores"] > 0 and v["suggested"]["medium"] >= 1)
    check(f"each class's running and waiting ({ {c: (x['running'], x['waiting'], x['limit']) for c, x in v['classes'].items()} })", set(v["classes"]) == {"light", "medium", "heavy"})
    check(f"the work: its kind and organisation ({task and (task['kind'], task['org'])}), not its title or who",
          task and task["kind"] == "Queue check" and task["org"] == "Example Energy (demo)" and "Secret title" not in json.dumps(v) and A not in json.dumps(v))

    print("A pool paused")
    r = call("POST", "/operator/processing/pools/check", {"paused": True})
    work("p1", A, 2)
    time.sleep(6)
    check(f"paused: its work waits ({r.status_code}, {get('p1').get('status')})", r.status_code == 200 and get("p1").get("status") == "queued"
          and any(p["pool"] == "check" and p["paused"] for p in r.json()["pools"]))
    call("POST", "/operator/processing/pools/check", {"paused": False})
    check("resumed: it runs", wait(lambda: get("p1").get("status") == "done", 20))

    print("Limits")
    r = call("PUT", "/operator/processing/limits", {"running": {"medium": 1}})
    check(f"saved: medium 1 on the platform ({r.status_code}, {r.json().get('limits', {}).get('running')})", r.status_code == 200 and r.json()["limits"]["running"]["medium"] == 1)
    bad = call("PUT", "/operator/processing/limits", {"running": {"medium": -2}})
    check(f"a nonsense limit refused ({bad.status_code})", bad.status_code == 400)
    wait(lambda: get("w1").get("status") == "done", 20)
    work("b1", A, 8)                    # running first, holding the one place
    wait(lambda: get("b1").get("status") == "running", 15)
    db.execute("begin")
    work("b2", B, 3, queuedMs=int(time.time() * 1000) + 1); work("b3", B, 3, queuedMs=int(time.time() * 1000) + 2)
    work("b4", A, 3, queuedMs=int(time.time() * 1000) + 3)
    db.execute("commit")
    both = False
    r = call("POST", f"/operator/processing/tasks/{RUN}-b4/front")
    c = call("POST", f"/operator/processing/tasks/{RUN}-b3/cancel")
    end = time.time() + 40
    while time.time() < end:
        st = {k: get(k).get("status") for k in ("b1", "b2", "b4")}
        both = both or sum(1 for x in st.values() if x == "running") > 1
        if all(x == "done" for x in st.values()): break
        time.sleep(0.3)
    check("one runs at a time", not both)
    check(f"moved to the front: it started before the others ({r.status_code})", r.status_code == 200 and get("b4").get("startedMs", 9e15) < get("b2").get("startedMs", 0))
    check(f"cancelled by the operator ({c.status_code}, {get('b3').get('status')})", c.status_code == 200 and get("b3").get("status") == "cancelled")
    call("PUT", "/operator/processing/limits", {})
    check("back to the defaults", call("GET", "/operator/processing").json()["limits"]["running"]["medium"] == 4)

    print("The installation check")
    ch = next((x for x in call("GET", "/operator/checks").json().get("checks", []) if x["key"] == "processing"), {})
    check(f"background processing reported ({ch.get('state')}: {ch.get('detail', '')[:90]})", ch.get("state") in ("ok", "warn") and "runner" in ch.get("detail", ""))

    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1280, "height": 1000})
        try:
            work("u1", A, 60)
            page.goto("http://localhost:4200/operator#processing", wait_until="load")
            card = page.locator("[data-card=processing] app-processing-card")
            card.locator("[data-part=machine]").wait_for(timeout=30000)
            check("the card on /operator, with the machine and the work", wait(lambda: card.locator(f"[data-work='{RUN}-u1']").count() == 1, 20))
            card.locator("[data-part=limits]").scroll_into_view_if_needed()
            card.locator("[data-act=suggested]").click()
            sugg = card.locator("[data-row=suggested] td").nth(2).inner_text()
            filled = card.locator("[data-cell='running.medium']").input_value()
            check(f"Use suggested fills the platform's limits ({filled} = {sugg})", filled == sugg.strip())
            page.screenshot(path="/out/operator_processing.png", full_page=True)
            card.locator("[data-act=save-limits]").click()
            check("Save limits: saved", wait(lambda: page.locator(".toast-container .ngx-toastr", has_text="Limits saved").count() >= 1, 10))
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    db.execute("delete from records where kind = 'work' and id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind = 'installation' and id = 'processing'")
    if before:
        put("installation", "processing", before[0])
    if not was_operator:
        db.execute("delete from records where kind = 'operators' and id = %s and data->>'madeBy' = %s", (A, RUN))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
