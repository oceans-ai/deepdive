"""Leavers and handover in the app (workspace/org-handovers.component.ts, home.component.ts; identity D3): the
administrator starts a handover on the Organisation page for someone leaving, sees its pack, names a successor; the
successor finds it on their Home page and accepts; back on the Organisation page the scope shows as taken over.

Needs the dev stack's Postgres profile (keycloak, api-pg, jobs, mail) and the frontend dev server. Made-up
organisation; removes it. Screenshots to /out.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/handover_ui_smoke.py"
"""
import json, re, time
import psycopg
from playwright.sync_api import sync_playwright

APP, KC = "http://localhost:4200", "http://localhost:8180"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
ADM = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2")
LEA = ("reviewer@example.com", "rW3FsZCMmoLBRURZF00RIwqBcxFJ")
SUC = ("client@client.example", "4XMUzLzExLLxpmra3pj0MmtjQOyD")
RUN = f"hu{int(time.time()) % 100000}"
ORG, S1 = f"{RUN}.example", f"{RUN}-site"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
saved = {u: get("users", u) for _, u in (ADM, LEA, SUC)}
try:
    for (email, uid), name in ((ADM, "Made-up Admin"), (LEA, "Made-up Leaver"), (SUC, "Made-up Successor")):
        put("users", uid, {**(saved[uid] or {}), "email": email, "displayName": name, "domain": ORG})
    put("organisations", ORG, {"name": f"Plant owner {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [ADM[1], LEA[1], SUC[1]],
                               "roles": {ADM[1]: "admin", LEA[1]: "viewer", SUC[1]: "viewer"}})
    for k, p in {"org-admin": ["administer", "manage-access", "view"], "accountable-owner": ["view", "review", "approve", "manage-access"], "viewer": ["view"]}.items():
        put("functional_roles", f"{ORG}--{k}", {"orgId": ORG, "key": k, "name": "Asset Manager" if k == "accountable-owner" else k, "permissions": p, "version": 1,
                                                **({"accountable": True} if k == "accountable-owner" else {})})
    for (email, uid), k, scope in ((ADM, "org-admin", {"kind": "org", "id": ORG}), (LEA, "viewer", {"kind": "org", "id": ORG}),
                                   (LEA, "accountable-owner", {"kind": "site", "id": S1}), (SUC, "viewer", {"kind": "org", "id": ORG})):
        put("memberships", f"{ORG}--{uid}", {"uid": uid, "orgId": ORG, "type": "employee", "status": "active", "start": now})
        put("role_grants", f"{RUN}-{uid[:6]}-{k}", {"uid": uid, "orgId": ORG, "membershipId": f"{ORG}--{uid}", "roleId": f"{ORG}--{k}", "scope": scope, "start": now})
    put("sites", S1, {"name": f"Solar plant {RUN}", "domain": ORG, "ownerOrg": ORG})
    time.sleep(6)

    with sync_playwright() as p:
        b = p.chromium.launch()
        errors = []

        def signed_in(email, path):
            ctx = b.new_context(viewport={"width": 1440, "height": 1100})
            page = ctx.new_page()
            page.on("pageerror", lambda e: errors.append(str(e)[:200]))
            page.on("dialog", lambda d: d.accept())
            page.goto(f"{APP}/?signin=keycloak", wait_until="load")
            try:
                page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
            except Exception:   # once in a full run the app never went on to the sign-in page (2026-12-06): once more
                page.goto(f"{APP}/?signin=keycloak", wait_until="load")
                page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
            page.fill("#username", email); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password")))
            page.fill("#password", "local-dev-password"); page.click("#kc-login")
            page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(4000)
            page.goto(f"{APP}{path}", wait_until="load"); page.wait_for_timeout(7000)
            return ctx, page

        print("The administrator starts a handover")
        ctx, page = signed_in(ADM[0], "/dashboard/admin/people#handovers")
        card = page.locator("#handovers")
        try:   # the organisation page fills in after its records arrive: wait for the card's own text, not a fixed time
            page.wait_for_function("() => (document.querySelector('#handovers')?.innerText || '').includes('No handovers under way')", timeout=30000)
        except Exception:
            pass
        check("the Leavers and handovers card is there", card.count() == 1 and "No handovers under way" in card.inner_text())
        page.select_option("#ho-who", value=LEA[1])
        page.fill("#ho-date", time.strftime("%Y-%m-%d", time.gmtime(time.time() + 14 * 86400)))
        page.click("#ho-start"); page.wait_for_timeout(4000)
        ho = card.locator("[data-handover]")
        check(f"it is listed with the site they are accountable for ({ho.inner_text()[:120]!r})" if ho.count() else "it is listed",
              ho.count() == 1 and f"Solar plant {RUN}" in ho.inner_text() and "Nobody named" in ho.inner_text() and "undefined" not in ho.inner_text())
        page.locator("select.ho-pick").first.select_option(value=SUC[1])
        page.locator("button.ho-name").first.click(); page.wait_for_timeout(3000)
        check("the successor is named, waiting for them to accept", "waiting for them to accept" in card.inner_text())
        card.screenshot(path="/out/handover_1_named.png")
        ctx.close()

        print("The successor accepts on their Home page")
        ctx, page = signed_in(SUC[0], "/dashboard/home")
        banner = page.locator(f"[data-handed='site:{S1}']")
        check(f"their Home asks them ({banner.inner_text()[:90]!r})" if banner.count() else "their Home asks them",
              banner.count() == 1 and "Made-up Leaver is handing" in banner.inner_text())
        page.screenshot(path="/out/handover_2_home.png")
        banner.locator("button.handed-accept").click(); page.wait_for_timeout(3000)
        check("accepted: the banner goes", page.locator(f"[data-handed='site:{S1}']").count() == 0)
        acc = db.execute("select data from records where kind = 'accountability' and data->>'orgId' = %s and data->>'uid' = %s and data->>'end' is null",
                         (ORG, SUC[1])).fetchall()
        check("they are the site's Accountable Owner", len(acc) == 1 and acc[0][0]["scope"]["id"] == S1)
        ctx.close()

        print("Back on the Organisation page")
        ctx, page = signed_in(ADM[0], "/dashboard/admin/people#handovers")
        card = page.locator("#handovers")
        check(f"the site shows as taken over ({card.inner_text()[:160]!r})", "Made-up Successor took over" in card.inner_text() and "All taken over" in card.inner_text())
        card.screenshot(path="/out/handover_3_taken_over.png")
        ctx.close()
        b.close()
    check(f"no page errors ({errors[:2]})", not errors)
except Exception:
    import traceback
    traceback.print_exc()
    results.append(False)
finally:
    db.execute("delete from records where id like %s or id like %s or (kind in ('memberships', 'role_grants', 'functional_roles', 'accountability', 'handovers') and data->>'orgId' = %s)",
               (f"{RUN}%", f"{ORG}%", ORG))
    for u, d in saved.items():
        if d is not None:
            put("users", u, d)
    print(f"\n{sum(results)}/{len(results)} passed")
    raise SystemExit(0 if all(results) else 1)
