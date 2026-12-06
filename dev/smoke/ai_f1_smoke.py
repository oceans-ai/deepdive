"""The AI plan's foundations, F1 (docs/AI.md), on made-up records:

  - engines: built in listed; an organisation's own added (a language model with a bearer key): the key sealed in the
    record, never sent back (its last four only); addresses into private networks refused; unknown kinds refused;
    changed (the key kept when not given), removed;
  - where a finding came from: an AI proposal's `ai` (engine, model, version, confidence, what it proposed) kept on its
    finding as the annotation sync writes it (origin ai);
  - corrections kept: accepted, reclassified, reshaped (with how much it still overlaps), severity, reviewed, rejected;
    a person's own finding makes none;
  - the shared catalogue; the organisation's mapping (classes kept from the library match; a class set; a class not in
    the catalogue refused); consent to shared training off by default, turned on and off, its history;
  - the same defect at an earlier visit: suggested by class and place (blade and distance), not for another class, not
    from a later visit; linked; Review shows "Seen before?" and links from it; the provenance line;
  - where the models come from: each built-in model's maker, country, licence and data (none of Chinese origin);
  - Admin › AI: the engines, where the models come from, the consent, the mapping.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/ai_f1_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"af{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ORG = "example.com"
WTG, P1, P2 = f"{RUN}-wtg", f"{RUN}-p1", f"{RUN}-p2"
APP = "http://localhost:4200"
KEY = f"made-up-key-{RUN}-abcd"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())
feedback = lambda fid: [r[0] for r in db.execute("select data from records where kind = 'ai_feedback' and data->>'findingId' = %s order by data->>'at'", (fid,)).fetchall()]


def wait(cond, secs, step=0.5):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception:
            pass
        time.sleep(step)
    return None


org_before = get("organisations", ORG) or {}
engine_ids = []
try:
    tok = sign_in("tester@example.com")

    print("Engines")
    s, r = api(tok, "GET", f"/orgs/{ORG}/ai/engines")
    ids = [e["id"] for e in r.get("engines") or []]
    check(f"built in listed ({s}): {ids}", s == 200 and "builtin-open-vocab" in ids and "builtin-llm" in ids and "builtin-detectors" not in ids)
    # where the models come from (sovereignty): each built-in model with its maker, licence and data; none of Chinese origin
    s, r = api(tok, "GET", f"/orgs/{ORG}/ai/provenance")
    pm = {m["id"]: m for m in r.get("models") or []}
    check(f"where the models come from ({s}): {[(m['name'], m['maker'], m['licence']) for m in pm.values()]}",
          s == 200 and set(pm) >= {"google/owlv2-base-patch16-ensemble", "facebook/sam-vit-base", "Roboflow/rf-detr-medium", "swiss-ai/Apertus-8B-Instruct-2509"}
          and all(m["known"] and m["commercialUse"] and m["licence"] == "Apache-2.0" and m["country"] != "China" for m in pm.values())
          and pm["swiss-ai/Apertus-8B-Instruct-2509"]["country"] == "Switzerland")
    for ep, why in (("http://localhost:8000/v1", "localhost"), ("http://10.1.2.3/v1", "a private address"), ("http://169.254.169.254/latest", "cloud metadata"),
                    ("ftp://example.com/v1", "not http"), ("https://user:pw@example.com/v1", "a password in the address")):
        s, e = api(tok, "POST", f"/orgs/{ORG}/ai/engines", {"name": "x", "kind": "llm", "endpoint": ep})
        check(f"refused: {why} ({s}: {e.get('message')})", s == 400)
    s, e = api(tok, "POST", f"/orgs/{ORG}/ai/engines", {"name": "x", "kind": "oracle", "endpoint": "https://example.com/v1"})
    check(f"refused: an unknown kind ({s})", s == 400)
    s, e = api(tok, "POST", f"/orgs/{ORG}/ai/engines", {"name": "x", "kind": "llm", "endpoint": "https://example.com/v1", "auth": {"type": "bearer"}})
    check(f"refused: a bearer key not given ({s}: {e.get('message')})", s == 400)
    s, e = api(tok, "POST", f"/orgs/{ORG}/ai/engines", {"name": f"Made-up hosted model {RUN}", "kind": "llm", "endpoint": "https://example.com/v1",
                                                        "model": "made-up-model", "auth": {"type": "bearer", "secret": KEY}})
    EID = e.get("id"); engine_ids.append(EID)
    rec = get("ai_engines", EID) or {}
    check(f"added ({s}): the key sealed in the record ({str(rec.get('auth', {}).get('sealed'))[:12]}…), not in it in the clear, its hint {e.get('auth')}",
          s == 201 and str(rec.get("auth", {}).get("sealed", "")).startswith("v1.") and KEY not in json.dumps(rec)
          and e.get("auth", {}).get("hint") == f"…{KEY[-4:]}" and "sealed" not in json.dumps(e))
    s, r = api(tok, "GET", f"/orgs/{ORG}/ai/engines")
    check("the list never carries the key", KEY not in json.dumps(r) and "sealed" not in json.dumps(r))
    sealed = rec["auth"]["sealed"]
    s, e = api(tok, "PATCH", f"/orgs/{ORG}/ai/engines/{EID}", {"name": f"Made-up hosted model {RUN} (renamed)", "auth": {"type": "bearer"}})
    check(f"changed ({s}): the key kept when not given", s == 200 and (get("ai_engines", EID) or {}).get("auth", {}).get("sealed") == sealed)
    s, e = api(tok, "DELETE", f"/orgs/{ORG}/ai/engines/{EID}")
    rec = get("ai_engines", EID) or {}
    check(f"removed ({s}): its key wiped", s == 200 and rec.get("deleted") and not rec.get("auth", {}).get("sealed"))

    print("Where a finding came from")
    put("assets", WTG, {"assetName": f"Made-up WTG {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    for pid, date in ((P1, "2025-11-01"), (P2, "2026-11-01")):
        put("projects", pid, {"name": f"Made-up survey {RUN} {date[:4]}", "domain": ORG, "ownerOrg": ORG, "assetId": WTG, "inspectionDate": date,
                              "deleted": False, "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    IMG = f"{RUN}-img"
    put("images", IMG, {"projectId": P2, "assetId": WTG, "domain": ORG, "fileName": "made-up.jpg", "deleted": False, "mediumFileSize": {"width": 1280, "height": 960},
                        "originalFileSize": {"width": 1280, "height": 960}})
    ai = {"engineId": "builtin-open-vocab", "model": "made-up-erosion", "version": "3", "runId": f"{RUN}-run", "confidence": 0.82,
          "proposed": {"defectClass": "Leading edge erosion", "shape": "rectangle", "points": [100, 100, 200, 100, 200, 160, 100, 160]}}
    put("annotations", f"{RUN}-ann", {"imageId": IMG, "projectId": P2, "isAIDetection": True, "polygons": [
        {"id": "p1", "tag": "Leading edge erosion", "sensitive": "2", "aiEngineGenerated": True, "confidence": 0.82, "modalVersion": "3",
         "polygon": {"points": ["100", "100", "200", "100", "200", "160", "100", "160"], "closedType": "rectangle"}, "ai": ai}]})
    fid = f"{RUN}-ann_p1"
    f = wait(lambda: get("findings", fid), 30, 1) or {}
    check(f"the annotation's AI proposal made a finding with its provenance (origin {f.get('origin')}, {f.get('ai', {}).get('model')} v{f.get('ai', {}).get('version')})",
          f.get("origin") == "ai" and f.get("ai", {}).get("model") == "made-up-erosion" and f.get("ai", {}).get("proposed", {}).get("points"))

    print("Corrections kept")
    s, _ = api(tok, "PATCH", f"/findings/{fid}", {"aiStatus": "accepted"})
    s2, _ = api(tok, "PATCH", f"/findings/{fid}", {"defectClass": "Crack"})
    s3, _ = api(tok, "PATCH", f"/findings/{fid}", {"geometry": {"shape": "rectangle", "points": [100, 100, 150, 100, 150, 160, 100, 160]}})
    s4, _ = api(tok, "PATCH", f"/findings/{fid}", {"severity": 3})
    fb = wait(lambda: (lambda x: x if len(x) >= 4 else None)(feedback(fid)), 10) or []
    ev = {x["event"]: x for x in fb}
    check(f"accepted, reclassified, reshaped, severity ({s}, {s2}, {s3}, {s4}): {[x['event'] for x in fb]}",
          {"accepted", "reclassified", "reshaped", "severity"} <= set(ev))
    rc, rs, sv = ev.get("reclassified", {}), ev.get("reshaped", {}), ev.get("severity", {})
    check(f"what they say: {rc.get('from')} → {rc.get('to')}; overlap {rs.get('iou')}; level {sv.get('from')} → {sv.get('to')}; "
          f"engine {rc.get('model')} v{rc.get('version')}, {rc.get('assetClass')}, {rc.get('modality')}",
          rc.get("from") == "Leading edge erosion" and rc.get("to") == "Crack" and abs((rs.get("iou") or 0) - 0.5) < 0.01
          and sv.get("to") == 3 and rc.get("model") == "made-up-erosion" and rc.get("assetClass") == "wind-turbine" and rc.get("orgId") == ORG)
    own = f"{RUN}-own"
    put("findings", own, {"projectId": P2, "assetId": WTG, "domain": ORG, "defectClass": "Dirt", "severity": 1, "status": "open", "origin": "workspace",
                          "createdAt": {"$time": "2026-11-01T10:00:00Z"}})
    s, _ = api(tok, "PATCH", f"/findings/{own}", {"defectClass": "Crack"})
    check(f"a person's own finding changed: no feedback ({s}, {len(feedback(own))})", s == 200 and not feedback(own))
    rej = f"{RUN}-rej"
    put("findings", rej, {"projectId": P2, "assetId": WTG, "domain": ORG, "defectClass": "Crack", "severity": 1, "status": "open", "origin": "ai", "ai": ai,
                          "createdAt": {"$time": "2026-11-01T10:01:00Z"}})
    s, _ = api(tok, "POST", f"/findings/{rej}/reject", {})
    r1 = feedback(rej)
    check(f"rejected ({s}): kept with its provenance ({[x.get('event') for x in r1]}, {r1[0].get('model') if r1 else None})",
          s == 200 and r1 and r1[0]["event"] == "rejected" and r1[0]["model"] == "made-up-erosion")

    print("The catalogue, the mapping, consent")
    s, r = api(tok, "GET", "/ai/catalogue")
    cat = {c["key"]: c for c in r.get("catalogue") or []}
    check(f"the catalogue ({s}): {len(cat)} library profiles; solar's classes include soiling and hot spot",
          s == 200 and {"soiling", "hot-spot"} <= {c["key"] for c in cat.get("solar-pv-block", {}).get("classes", [])})
    s, r = api(tok, "GET", f"/orgs/{ORG}/ai/mapping")
    sol = next((p for p in r.get("profiles") or [] if p["profileKey"] == "solar-pv-block"), {})
    soil = next((c for c in sol.get("classes", []) if c["key"] == "soiling"), {})
    check(f"the organisation's solar profile: soiling matches ({soil.get('catalogueKey')}, {soil.get('how')}); levels map to conditions {[l['condition'] for l in sol.get('levels', [])]}",
          soil.get("catalogueKey") == "soiling" and soil.get("how") == "same key" and all(l["condition"] for l in sol.get("levels", [])))
    s, e = api(tok, "PUT", f"/orgs/{ORG}/ai/mapping", {"profileKey": "solar-pv-block", "classKey": "vegetation", "catalogueKey": "not-a-class"})
    check(f"refused: a class not in the catalogue ({s})", s == 400)
    s, e = api(tok, "PUT", f"/orgs/{ORG}/ai/mapping", {"profileKey": "solar-pv-block", "classKey": "vegetation", "catalogueKey": "shading"})
    s2, r = api(tok, "GET", f"/orgs/{ORG}/ai/mapping")
    veg = next((c for p in r.get("profiles") or [] if p["profileKey"] == "solar-pv-block" for c in p["classes"] if c["key"] == "vegetation"), {})
    check(f"a class set by an administrator ({s}): vegetation → {veg.get('catalogueKey')} ({veg.get('how')})", s == 200 and veg.get("catalogueKey") == "shading" and veg.get("how") == "set")
    db.execute("update records set data = data - 'ai' where kind = 'organisations' and id = %s", (ORG,))
    s, c0 = api(tok, "GET", f"/orgs/{ORG}/ai/consent")
    check(f"consent off unless turned on ({c0.get('sharedTraining')})", s == 200 and c0.get("sharedTraining") is False)
    s0, e0 = api(tok, "PUT", f"/orgs/{ORG}/ai/consent", {"sharedTraining": True})
    check(f"switched on only with the shared training terms accepted ({s0}: {e0.get('code')})", s0 == 400 and e0.get("code") == "oceans-terms-required")
    api(tok, "PUT", f"/orgs/{ORG}/ai/consent", {"sharedTraining": True, "acceptTerms": c0.get("terms")})   # the version now, as the app sends it
    s, c1 = api(tok, "GET", f"/orgs/{ORG}/ai/consent")
    api(tok, "PUT", f"/orgs/{ORG}/ai/consent", {"sharedTraining": False})
    s, c2 = api(tok, "GET", f"/orgs/{ORG}/ai/consent")
    check(f"turned on ({c1.get('sharedTraining')}, by {c1.get('by') == A}) and off ({c2.get('sharedTraining')}); its history {[h['sharedTraining'] for h in c2.get('history', [])]}",
          c1.get("sharedTraining") is True and c1.get("by") == A and c2.get("sharedTraining") is False and [h["sharedTraining"] for h in c2["history"]] == [True, False])
    s, e = api(tok, "PUT", f"/orgs/{ORG}/ai/consent", {"sharedTraining": "yes"})
    check(f"refused: not true or false ({s})", s == 400)

    print("The same defect at an earlier visit")
    E1 = f"{RUN}-e1"
    put("findings", E1, {"projectId": P1, "assetId": WTG, "domain": ORG, "defectClass": "Crack", "severity": 1, "status": "open",
                         "values": {"blade": "A", "distanceFromRoot": 22.5, "bladeSide": "Pressure side"}, "createdAt": {"$time": "2025-11-01T10:00:00Z"}})
    put("findings", f"{RUN}-e2", {"projectId": P1, "assetId": WTG, "domain": ORG, "defectClass": "Dirt", "severity": 1, "status": "open",
                                  "values": {"blade": "A", "distanceFromRoot": 22.0}, "createdAt": {"$time": "2025-11-01T10:01:00Z"}})
    db.execute("update records set data = data || %s where kind = 'findings' and id = %s",
               (json.dumps({"values": {"blade": "A", "distanceFromRoot": 22.0, "bladeSide": "Pressure side"}, "imageId": IMG, "evidenceId": f"images_{IMG}"}), fid))
    s, r = api(tok, "GET", f"/findings/{fid}/earlier")
    cand = r.get("candidates") or []
    check(f"suggested ({s}): {[(c['findingId'][-2:], c['score'], c['why']) for c in cand]}",
          s == 200 and len(cand) == 1 and cand[0]["findingId"] == E1 and cand[0]["score"] >= 0.8 and cand[0]["inspectionDate"] == "2025-11-01")
    s, r = api(tok, "GET", f"/findings/{E1}/earlier")
    check(f"not from a later visit ({len(r.get('candidates') or [])})", s == 200 and not r.get("candidates"))
    s, r = api(tok, "GET", f"/inspections/{P2}/track-suggestions")
    check(f"for the inspection ({s}): {[x['findingId'][-6:] for x in r.get('suggestions') or []]}", s == 200 and [x["findingId"] for x in r.get("suggestions") or []] == [fid])

    print("On the screen")
    put("evidence", f"images_{IMG}", {"projectId": P2, "assetId": WTG, "domain": ORG, "kind": "image", "title": "made-up.jpg", "source": {"collection": "images", "id": IMG}, "tagIds": []})
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1100})
        page.goto(f"{APP}/dashboard/projects/{P2}/review?item=images_{IMG}&finding={fid}", wait_until="load")
        prov = page.locator("[data-part=ai-provenance]")
        check(f"Review: who proposed it ({prov.inner_text() if wait(lambda: prov.count() == 1, 60) else None!r})", prov.count() == 1 and "made-up-erosion v3" in prov.inner_text() and "82 %" in prov.inner_text())
        seen = page.locator("[data-part=seen-before]")
        check("Review: Seen before? with the earlier crack", wait(lambda: seen.count() == 1 and "2025-11-01" in seen.inner_text(), 15))
        page.locator("[data-act=same-defect]").first.click()
        check("linked from Review: the same defect", wait(lambda: (get("findings", fid) or {}).get("defectId") == E1, 10))
        page.goto(f"{APP}/dashboard/admin/ai", wait_until="load")
        eng = page.locator("[data-part=ai-engines] [data-engine]")
        check(f"Admin › AI: the engines ({eng.count()})", wait(lambda: eng.count() >= 2, 30) and page.locator("[data-engine=builtin-llm]").count() == 1)
        org_rows = page.locator("[data-part=ai-origins] [data-origin]")
        check(f"Admin › AI: where the models come from ({org_rows.count()} models)", wait(lambda: org_rows.count() == len(pm), 15)
              and "Switzerland" in page.locator("[data-origin='swiss-ai/Apertus-8B-Instruct-2509']").inner_text())
        page.screenshot(path="/out/ai-admin.png", full_page=True)
        # the page in tabs (Engines, Your models, Rules and alerts, Sharing): the tab chosen is in the address
        page.locator("[data-part=ai-tabs] [data-tab=sharing]").click()
        check("Admin › AI › Sharing: shared training, off", wait(lambda: page.locator("[data-act=ai-consent]").count() == 1, 10)
              and page.locator("[data-act=ai-consent]").is_checked() is False and "tab=sharing" in page.url and page.locator("[data-part=ai-engines]").count() == 0)
        check("Admin › AI: the solar profile's classes in the catalogue", wait(lambda: page.locator("[data-part=ai-mapping] [data-profile=solar-pv-block] [data-class=soiling]").count() == 1, 10))
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    for e in engine_ids:
        if e: db.execute("delete from records where kind = 'ai_engines' and id = %s", (e,))
    db.execute("delete from records where kind in ('findings', 'images', 'evidence', 'annotations', 'projects', 'assets') and (id like %s or id like %s)", (f"{RUN}-%", f"images_{RUN}-%"))
    db.execute("delete from records where kind = 'ai_feedback' and data->>'findingId' like %s", (f"{RUN}-%",))
    # the organisation as it was (its ai settings)
    db.execute("update records set data = data - 'ai' where kind = 'organisations' and id = %s", (ORG,))
    if org_before.get("ai"):
        db.execute("update records set data = jsonb_set(data, '{ai}', %s) where kind = 'organisations' and id = %s", (json.dumps(org_before["ai"]), ORG))

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
