"""What a client sees of findings (functions/src/api/client-view.ts; the user's decision 2026-11-24), on a made-up
inspection of the demo turbine the demo client may see, with made-up findings in every state:

  - the setting: checked only by default; serious and reviewed accepted, anything else refused, only by the
    organisation's administrators;
  - checked only: the client sees the checked finding, the owner all of them;
  - serious: also a reviewed finding drawn by hand below the top severities, not a reviewed AI proposal nor a
    reviewed one at the top severity;
  - reviewed: every reviewed or checked finding, never one waiting for review;
  - the outlines on an image, the live findings and the findings export follow it; one finding asked for by id is not found;
  - the setting chosen and saved on Admin › Organisation;
  - a sealed inspection shows what was sealed.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests websocket-client==1.8.0 'psycopg[binary]==3.2.3' && python /smoke/client_view_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from stack import PEOPLE, api, open_signed_in, sign_in
from websocket import create_connection

WS = "ws://localhost:5014/v1/live"

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"cv{int(time.time()) % 100000}"
ORG, ASSET = "example.com", "demo-turbine-b07"           # the demo client may see this turbine (access_smoke)
OWNER = PEOPLE["tester@example.com"]
P, IMG = f"{RUN}-p1", f"{RUN}-i1"
ANN = f"{RUN}-ann"
results = []
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())


def live(token, topic, seconds=20):
    """The first full lists the live connection sends for a topic: {kind: [records]}."""
    ws = create_connection(WS, timeout=seconds)
    got, kinds = {}, set(topic["kinds"])
    try:
        ws.send(json.dumps({"op": "auth", "token": token}))
        end = time.time() + seconds
        while time.time() < end:
            m = json.loads(ws.recv())
            if m["op"] == "ready":
                ws.send(json.dumps({"op": "sub", "id": "s", "topic": topic}))
            elif m["op"] == "change" and m.get("reset"):
                got[m["kind"]] = m.get("upsert") or []
                if kinds <= set(got):
                    return got
            elif m["op"] in ("denied", "error"):
                return {"error": m}
        return got
    finally:
        ws.close()


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


BOX = [10, 10, 50, 10, 50, 40, 10, 40]
# id suffix: (review status, origin, severity)
MADE = {"checked": ("checked", "workspace", 2), "hand": ("reviewed", "workspace", 2), "ai": ("reviewed", "ai", 1),
        "top": ("reviewed", "workspace", 4), "waiting": ("unreviewed", "workspace", 1), "proposal": ("unreviewed", "ai", 1)}
was = (get("organisations", ORG) or {}).get("clientView")
try:
    owner, client = sign_in("tester@example.com"), sign_in("client@client.example")
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": ORG, "ownerOrg": "demo-client-1", "assetId": ASSET, "companyId": "demo-client-1",
                        "inspectionDate": "2026-11-01", "deleted": False, "methods": ["visual"], "projectType": "visual",
                        "people": {OWNER: {"role": "owner", "readonly": False}}})
    put("tags", f"{RUN}-tags", {"projectId": P, "tags": [{"tag": "Crack", "profileClassKey": "crack",
                                                         "levels": [{"level": n, "label": f"Cat {n}"} for n in (1, 2, 3, 4)]}]})
    put("images", IMG, {"projectId": P, "assetId": ASSET, "domain": ORG, "fileName": "made-up.jpg", "deleted": False})
    put("evidence", f"images_{IMG}", {"projectId": P, "assetId": ASSET, "domain": ORG, "kind": "image", "source": {"collection": "images", "id": IMG}, "tagIds": []})
    polys = []
    for k, (status, origin, sev) in MADE.items():
        put("findings", f"{ANN}_{k}", {"projectId": P, "assetId": ASSET, "domain": ORG, "imageId": IMG, "evidenceId": f"images_{IMG}", "annotationId": ANN,
                                       "polygonId": k, "kind": "visual", "defectClass": "Crack", "severity": sev, "reviewStatus": status, "origin": origin,
                                       "geometry": {"shape": "rectangle", "points": BOX}, "status": "open", "deleted": False,
                                       **({"aiStatus": "accepted", "confidence": 0.7} if origin == "ai" else {})})
        polys.append({"id": k, "tag": "Crack", "sensitive": str(sev), "polygon": {"points": [str(x) for x in BOX], "closedType": "rectangle"}})
    put("annotations", ANN, {"projectId": P, "imageId": IMG, "polygons": polys})

    def seen(tok):
        s, r = api(tok, "GET", f"/findings?projectId={P}")
        return s, sorted(f["id"].split("_")[-1] for f in r.get("findings", [])) if s == 200 else r

    print("The setting")
    s, _ = api(client, "PATCH", f"/orgs/{ORG}", {"clientView": "reviewed"})
    check(f"a client can't change it ({s})", s == 403)
    s, _ = api(owner, "PATCH", f"/orgs/{ORG}", {"clientView": "everything"})
    check(f"anything else refused ({s})", s == 400)
    db.execute("update records set data = data - 'clientView' where kind = 'organisations' and id = %s", (ORG,))

    print("Checked only (the default)")
    s, mine = seen(owner)
    check(f"the owner sees all six ({s}: {mine})", s == 200 and len(mine) == 6)
    s, theirs = seen(client)
    check(f"the client the checked one ({s}: {theirs})", s == 200 and theirs == ["checked"])
    s, _ = api(client, "GET", f"/findings/{ANN}_hand")
    check(f"one they may not see, asked for by id: not found ({s})", s == 404)
    s, ok = api(client, "GET", f"/findings/{ANN}_checked")
    check(f"one they may see ({s})", s == 200)

    print("Checked for the serious ones")
    s, _ = api(owner, "PATCH", f"/orgs/{ORG}", {"clientView": "serious"})
    s2, theirs = seen(client)
    check(f"set ({s}); the checked one and the reviewed hand-drawn below the top severities ({theirs})", s == 200 and theirs == ["checked", "hand"])

    print("Reviewed")
    api(owner, "PATCH", f"/orgs/{ORG}", {"clientView": "reviewed"})
    s, theirs = seen(client)
    check(f"every reviewed or checked one, none waiting ({theirs})", theirs == ["ai", "checked", "hand", "top"])

    print("Outlines, history and the export follow it")
    api(owner, "PATCH", f"/orgs/{ORG}", {"clientView": "checked"})
    time.sleep(11)                                      # the live feed looks again after 10 s
    topic = {"type": "inspection", "projectId": P, "kinds": ["annotations", "findings"]}
    g = live(client, topic)
    outlines = sorted(p["id"] for a in g.get("annotations", []) for p in a.get("polygons", []))
    check(f"live: the outlines on the image and the findings, the checked one's only ({outlines}, {[f['id'].split('_')[-1] for f in g.get('findings', [])]})",
          outlines == ["checked"] and [f["id"] for f in g.get("findings", [])] == [f"{ANN}_checked"])
    g = live(owner, topic)
    check(f"…the owner all six outlines ({sum(len(a.get('polygons', [])) for a in g.get('annotations', []))})",
          sum(len(a.get("polygons", [])) for a in g.get("annotations", [])) == 6)
    s, ex = api(client, "GET", f"/inspections/{P}/findings-export/columns")
    check(f"the export: one finding ({s}, {ex.get('count') if isinstance(ex, dict) else ex})", s == 200 and ex.get("count") == 1)

    print("The setting on Admin › Organisation")
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx, page, errors = open_signed_in(browser, "tester@example.com", "/dashboard/admin/organisation")
        page.wait_for_selector('[data-part="client-view"]', timeout=30000)
        on = page.locator('[data-part="client-view"] [aria-checked="true"]').get_attribute("data-client-view")
        check(f"shown, checked only chosen ({on})", on == "checked")
        page.click('[data-client-view="serious"]')
        page.click("button.save-button"); page.wait_for_timeout(2500)
        page.screenshot(path="/out/client_view_setting.png", full_page=False)
        check(f"saved from the page ({(get('organisations', ORG) or {}).get('clientView')}; errors {errors})",
              (get("organisations", ORG) or {}).get("clientView") == "serious" and not errors)
        ctx.close(); browser.close()
    api(owner, "PATCH", f"/orgs/{ORG}", {"clientView": "checked"})

    print("A sealed inspection shows what was sealed")
    db.execute("update records set data = data || %s::jsonb where kind = 'projects' and id = %s", (json.dumps({"sealed": {"revision": 1}}), P))
    time.sleep(11)                                      # the reader looks again after 10 s
    s, theirs = seen(client)
    check(f"all of it ({len(theirs)})", len(theirs) == 6)
finally:
    db.execute("update records set data = data - 'clientView' || %s::jsonb where kind = 'organisations' and id = %s",
               (json.dumps({"clientView": was} if was else {}), ORG))
    db.execute("delete from records where (kind in ('findings', 'images', 'evidence', 'annotations', 'tags') and data->>'projectId' = %s) or (kind = 'projects' and id = %s)", (P, P))
    db.execute("delete from records where kind = 'evidence' and id = %s", (f"images_{IMG}",))

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
