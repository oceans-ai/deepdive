"""The top bar's task list from the server (shared/background-tasks.component.ts, services/tasks.service.ts server$;
GET /v1/tasks, POST /v1/tasks/:id/cancel | retry | move; live {type: 'mine', kind: 'tasks'}), with made-up work of the
queue's own check kind:

  - four checks queued: two run (one person's medium limit), two wait; the panel lists them with their place in line
    and, from the kind's earlier runs, about how long; the badge counts all four;
  - moving the first waiting one down: the other is first in line now (the panel and the queue's order);
  - cancelling a waiting one: it says so, and offers to try again; trying again queues it anew;
  - a task of this page following the same work is shown once, as the server's;
  - a running check finishing: one message, from the server's list.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/work_tasks_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

APP = "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"wt{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)


def put(id, data):
    db.execute("insert into records (kind, id, data) values ('work', %s, %s) on conflict (kind, id) do update set data = excluded.data", (id, json.dumps(data)))


def work(id, seconds, rank, **more):
    now = int(time.time() * 1000)
    d = {"type": "queue-check", "title": f"{RUN} check {id}", "cls": "medium", "pool": "check", "uid": A, "orgId": f"{RUN}-org",
         "input": {"seconds": seconds}, "status": "queued", "rank": now + rank, "queuedMs": now + rank, "attempts": 0}
    d.update(more)
    put(f"{RUN}-{id}", d)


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


try:
    # an earlier run of the kind, for the estimate (30 s)
    old = int(time.time() * 1000) - 600_000
    work("past", 30, 0, status="done", startedMs=old, finishedMs=old + 30_000, queuedMs=old)
    db.execute("begin")
    work("c1", 50, 1); work("c2", 100, 2); work("c3", 100, 3); work("c4", 100, 4)
    db.execute("commit")
    check("two run, two wait", wait(lambda: get("c1").get("status") == "running" and get("c2").get("status") == "running", 20)
          and get("c3").get("status") == "queued" and get("c4").get("status") == "queued")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2500, viewport={"width": 1440, "height": 900})
        try:
            page.goto(f"{APP}/dashboard/home", wait_until="load")
            btn = page.locator("app-background-tasks button.bt")
            btn.wait_for(timeout=30000)
            count = lambda: (btn.locator(".count").inner_text() if btn.locator(".count").count() else "")
            check(f"the badge counts all four ({count()})", wait(lambda: count().strip() == "4", 20))
            btn.click()
            panel = page.locator(".bt-panel")
            panel.wait_for(timeout=10000)
            row = lambda id: panel.locator(f".task[data-task='{RUN}-{id}']")
            check("the four listed", wait(lambda: all(row(i).count() == 1 for i in ("c1", "c2", "c3", "c4")), 15))
            t3 = row("c3").locator(".detail").inner_text()
            t4 = row("c4").locator(".detail").inner_text()
            check(f"place in line and about how long ({t3!r}, {t4!r})", t3.startswith("Waiting: 1st in line") and "about" in t3 and t4.startswith("Waiting: 2nd in line"))
            check(f"running: its progress ({row('c2').locator('.detail').inner_text()!r})", wait(lambda: "seconds" in row("c2").locator(".detail").inner_text(), 15))
            page.screenshot(path="/out/work_tasks_panel.png")

            print("Moving and cancelling")
            row("c3").locator("button[aria-label='Later in my queue']").click()
            check("moved down: the other is first in line now", wait(lambda: row("c4").locator(".detail").inner_text().startswith("Waiting: 1st")
                                                                     and row("c3").locator(".detail").inner_text().startswith("Waiting: 2nd"), 15)
                  and get("c4")["rank"] < get("c3")["rank"])
            row("c3").locator("button", has_text="Cancel").click()
            check("cancelled: it says so", wait(lambda: get("c3").get("status") == "cancelled" and "Cancelled" in row("c3").inner_text(), 15))
            check("... and offers to try again", wait(lambda: row("c3").locator("button", has_text="Try again").count() == 1, 10))
            row("c3").locator("button", has_text="Try again").click()
            again = wait(lambda: db.execute("select id, data from records where kind = 'work' and data->>'title' = %s and id <> %s and data->>'status' in ('queued', 'running')",
                                            (f"{RUN} check c3", f"{RUN}-c3")).fetchone(), 15)
            check(f"tried again: queued anew ({again and again[1].get('status')})", again is not None)

            print("Shown once")
            page.evaluate(f"""() => {{ const c = window.ng.getComponent(document.querySelector('app-background-tasks'));
                c.tasks.followOnly({{ title: 'The same work, followed here' }}, 'work', 'work/{RUN}-c2'); }}""")
            page.wait_for_timeout(1500)
            check("a task here following the same work: shown once, as the server's", panel.get_by_text("The same work, followed here").count() == 0 and row("c2").count() == 1)

            print("A message when one finishes")
            toast = page.locator(".toast-container .ngx-toastr", has_text=f"{RUN} check c1")
            check("the check that finishes: one message", wait(lambda: toast.count() >= 1, 90) and toast.count() == 1)
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    # running ones stop by themselves once their record is gone (the runner's next beat)
    db.execute("delete from records where kind = 'work' and (id like %s or data->>'title' like %s)", (f"{RUN}%", f"{RUN}%"))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
