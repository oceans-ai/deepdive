"""Decisions after the help (account.ts, ai-training.ts, ai-detect.ts, ai-checkers.ts, the client and site pages, Review's
Run AI), on made-up records (the first two, signing and daily reports by team roles without grants, went with the older
member roles before 1.0: every organisation is on roles and grants):

  3. an empty client or site deleted; one with a site or an asset refused, saying why;
  4. the organisation's own defect classes (outside the catalogue) learnt from, marked as its own;
  5. its own detector and classifier engines in Review's Run AI menu; a classifier run asked of a detector refused.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/decisions_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_signed_in, remove_person, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
RUN = f"dc{int(time.time()) % 100000}"
LEG, P = f"{RUN}-legacy.example", f"{RUN}-p"
ORG, A = "example.com", PEOPLE["tester@example.com"]
EMAILS = {r: f"{RUN}-{r}@example.com" for r in ("owner", "editor", "reviewer", "approver")}
results = []
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
get = lambda kind, id: (DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def family(r, key):
    return next((f for f in r.get("families") or [] if f["family"] == key), {"classes": []})


uid, tok = {}, {}
engines, made_ids = [], []
TP, TA = f"{RUN}-tp", f"{RUN}-blk"
try:
    for role, email in EMAILS.items():
        uid[role] = ensure_person(email)
        put("users", uid[role], {"email": email, "displayName": f"Made-up {role}", "domain": LEG})
        tok[role] = sign_in(email, "made-up-pass-1")
    # an organisation without roles and grants: the organisation's roles and the inspection's team roles
    put("organisations", LEG, {"name": f"Made-up legacy {RUN}", "kind": "vendor", "memberIds": list(uid.values()),
                               "roles": {uid["owner"]: "admin", **{uid[r]: "engineer" for r in ("editor", "reviewer", "approver")}}})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": LEG, "ownerOrg": LEG, "inspectionDate": "2026-11-20", "deleted": False,
                        "people": {uid[r]: {"role": r, "readonly": False} for r in uid}})
    time.sleep(6)   # the organisation as the API reads it (cached 5 s)

    print("3. Deleting an empty client or site")
    T = sign_in("tester@example.com")
    s, c = api(T, "POST", "/clients", {"companyName": f"Made-up client {RUN}"})
    s2, st = api(T, "POST", "/sites", {"name": f"Made-up site {RUN}", "clientId": c.get("id")})
    made_ids += [("assets-company", c.get("id")), ("sites", st.get("id"))]
    put("assets", f"{RUN}-a", {"assetName": f"Made-up asset {RUN}", "domain": ORG, "siteId": st.get("id"), "users": [A], "createdBy": A, "deleted": False})
    sc, ec = api(T, "DELETE", f"/clients/{c.get('id')}")
    ss, es = api(T, "DELETE", f"/sites/{st.get('id')}")
    check(f"a client with a site refused ({sc} {ec.get('error')!r}); a site with an asset ({ss} {es.get('error')!r})", sc == 409 and ss == 409 and "site" in str(ec) and "asset" in str(es))
    DB.execute("delete from records where kind = 'assets' and id = %s", (f"{RUN}-a",))
    so = api(tok["editor"], "DELETE", f"/sites/{st.get('id')}")[0]
    ss = api(T, "DELETE", f"/sites/{st.get('id')}")[0]
    sc = api(T, "DELETE", f"/clients/{c.get('id')}")[0]
    check(f"someone of another organisation refused ({so}); emptied: the site deleted ({ss}), then the client ({sc})",
          so in (403, 404) and ss == 200 and sc == 200 and not get("sites", st.get("id")) and not get("assets-company", c.get("id")))

    print("4. Own defect classes learnt from")
    s, before = api(T, "GET", f"/orgs/{ORG}/ai/training")
    put("assets", TA, {"assetName": f"Made-up block {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "solar-block", "users": [A], "createdBy": A, "deleted": False})
    put("projects", TP, {"name": f"Made-up survey {RUN}", "domain": ORG, "ownerOrg": ORG, "assetId": TA, "inspectionDate": "2026-11-01", "deleted": False,
                         "methods": ["thermal"], "projectType": "thermal", "people": {A: {"role": "owner", "readonly": False}}})
    iid = f"{RUN}-i1"
    put("images", iid, {"projectId": TP, "assetId": TA, "domain": ORG, "folderPath": f"projects/{TP}/folders/{RUN}-ir", "fileName": "made-up-1.jpg", "deleted": False,
                        "mediumFileUrl": f"projects/{TP}/medium/{iid}.jpg", "mediumFileSize": {"width": 640, "height": 512}, "camera": "thermal"})
    put("evidence", f"images_{iid}", {"projectId": TP, "assetId": TA, "domain": ORG, "kind": "image", "title": iid, "source": {"collection": "images", "id": iid}, "reviewStatus": "reviewed", "tagIds": []})
    put("findings", f"{RUN}-f1", {"projectId": TP, "assetId": TA, "domain": ORG, "imageId": iid, "evidenceId": f"images_{iid}", "kind": "thermal", "defectClass": "Made-up junction scorch",
                                 "classKey": f"{RUN}-scorch", "reviewStatus": "reviewed", "geometry": {"shape": "rectangle", "points": [10, 10, 60, 10, 60, 40, 10, 40]},
                                 "origin": "workspace", "severity": 2})
    s, after = api(T, "GET", f"/orgs/{ORG}/ai/training")
    own = next((c for c in family(after, "solar-thermal")["classes"] if c["key"] == f"{RUN}-scorch"), None)
    check(f"its own class a label, by its name, marked its own ({own})", own and own.get("own") is True and own.get("name") == "Made-up junction scorch" and own.get("labels") == 1)

    print("5. Own engines in Run AI")
    for kind in ("detector", "classifier"):
        s, e = api(T, "POST", f"/orgs/{ORG}/ai/engines", {"name": f"Made-up {kind} {RUN}", "kind": kind, "endpoint": "https://example.com/v1"})
        engines.append(e.get("id"))
    s_wrong, e_wrong = api(T, "POST", f"/inspections/{TP}/check", {"engineId": engines[0]})
    check(f"a classifier run asked of a detector refused ({s_wrong} {e_wrong.get('error')!r})", s_wrong == 400)
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", f"/dashboard/projects/{TP}/review", wait_ms=8000, viewport={"width": 1400, "height": 1000})
        page.locator("button.ai:not(.blocked)").first.wait_for(timeout=60000)
        page.wait_for_timeout(2000)
        page.locator("button.ai").first.click()
        page.locator(f"[data-act=engine-all-{engines[0]}]").wait_for(timeout=20000)
        check(f"the detector and the classifier in the menu ({page.locator(f'[data-act=engine-all-{engines[0]}]').count()}, {page.locator(f'[data-act=classifier-all-{engines[1]}]').count()})",
              page.locator(f"[data-act=engine-all-{engines[0]}]").count() == 1 and page.locator(f"[data-act=classifier-all-{engines[1]}]").count() == 1)
        page.screenshot(path="/out/run-ai-own-engines.png")
        br.close()
finally:
    for kind, i in made_ids:
        if i:
            DB.execute("delete from records where kind = %s and id = %s", (kind, i))
    for p in (P, TP):
        DB.execute("delete from records where data->>'projectId' = %s", (p,))
        DB.execute("delete from records where kind = 'projects' and id = %s", (p,))
    DB.execute("delete from records where id like %s and kind in ('assets', 'reports', 'findings', 'images', 'evidence')", (f"{RUN}-%",))
    DB.execute("delete from records where kind = 'evidence' and id like %s", (f"images_{RUN}-%",))
    for e in engines:
        if e:
            DB.execute("delete from records where kind = 'ai_engines' and id = %s", (e,))
    DB.execute("delete from records where kind = 'organisations' and id = %s", (LEG,))
    for role, email in EMAILS.items():
        if role in uid:
            DB.execute("delete from records where kind = 'users' and id = %s", (uid[role],))
        remove_person(email)

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
