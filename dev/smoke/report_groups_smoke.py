"""Report sections per asset tag and per saved view (the reports plan, R8 follow-up: functions/src/reports/groups.ts,
the `tags` and `views` collections, reports/render.ts narrowing findings to the group they are in), on the dev stack,
with a made-up organisation, asset, tags, findings, images and saved views:

  - each tag with findings: its name, counts, highest severity; a findings table or "for each finding" inside it
    shows that tag's findings only (a finding on two tags in both);
  - each saved view (the inspection's and the organisation's): the findings its filter keeps, by class, condition,
    chosen items or data set (the finding's image);
  - one view kept by filtering the views by name;
  - the ready-made sections "A section per tag" and "A section per saved view", with made-up data too.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/report_groups_smoke.py"
"""
import json, re, time
import psycopg, requests

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2")  # gitleaks:allow (demo id)
RUN = f"rg{int(time.time()) % 100000}"
ORG, A1, P = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-insp"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": AO[0],
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]
api = lambda method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=300)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
text = lambda h: re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", h))


def sections(html, marker):
    """The text of each section, split at its heading (h2 for tags, h1 for views) that starts with the marker."""
    parts = re.split(r"<h[12][^>]*>", html)
    out = {}
    for p in parts[1:]:
        name = re.sub(r"^[\d.]+\s*", "", text(p.split("</h")[0]).strip())
        if name.startswith(marker):
            out[name] = text(p)
    return out


try:
    put("organisations", ORG, {"name": f"Groups org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("functional_roles", f"{ORG}--mgr", {"orgId": ORG, "key": "mgr", "name": "mgr", "permissions": ["view", "contribute", "review", "approve"], "version": 1})
    put("memberships", f"{ORG}--{AO[1]}", {"uid": AO[1], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": AO[1], "orgId": ORG, "membershipId": f"{ORG}--{AO[1]}", "roleId": f"{ORG}--mgr", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("assets", A1, {"assetName": f"Made-up turbine {RUN}", "domain": ORG, "ownerOrg": ORG, "industry": "Renewable energy", "assetType": "wind"})
    put("projects", P, {"name": "Made-up survey", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-16", "people": {AO[1]: {"role": "owner"}}})
    for t, name in (("ta", "Blade A"), ("tb", "Blade B"), ("tc", "Tower")):
        put("asset_tags", f"{RUN}-{t}", {"name": name, "assetId": A1, "domain": ORG, "kind": "point"})
    for i, folder in (("i1", "flight-1"), ("i2", "flight-2")):
        put("images", f"{RUN}-{i}", {"projectId": P, "domain": ORG, "fileName": f"{i}.jpg", "folderPath": f"projects/{P}/folders/{folder}"})
    F = [  # id, class, severity, tags, image
        ("f1", "Erosion", 3, ["ta"], "i1"), ("f2", "Crack", 2, ["ta", "tb"], "i1"), ("f3", "Erosion", 1, ["tb"], "i2"), ("f4", "Lightning", 3, [], "i2")]
    for n, (fid, cls, sev, tags, img) in enumerate(F):
        put("findings", f"{RUN}-{fid}", {"projectId": P, "assetId": A1, "domain": ORG, "imageId": f"{RUN}-{img}", "defectClass": cls, "severity": sev,
                                         "status": "open", "assetTagIds": [f"{RUN}-{t}" for t in tags], "createdAt": {"$time": f"2026-06-1{n}T00:00:00.000Z"}})
    put("saved_views", f"{RUN}-v1", {"domain": ORG, "projectId": P, "name": "Erosion only", "filter": {"classes": ["Erosion"]}})
    put("saved_views", f"{RUN}-v2", {"domain": ORG, "projectId": None, "name": "Severe everywhere", "filter": {"conditions": ["severe"]}})
    put("saved_views", f"{RUN}-v3", {"domain": ORG, "projectId": P, "name": "Flight 2", "filter": {"dataSets": [f"projects/{P}/folders/flight-2"]}})
    put("saved_views", f"{RUN}-v4", {"domain": ORG, "projectId": P, "name": "Chosen image", "filter": {"itemIds": [f"images_{RUN}-i1"]}})
    time.sleep(5)

    cat = api("GET", "/v1/templates/catalogue").json()
    rec = {r["key"]: r for r in cat["recipes"]}
    cols = {c["key"] for c in cat["collections"]}
    check("the tags and views lists, and their ready-made sections", {"tags", "views"} <= cols and {"per-tag", "per-view"} <= set(rec))
    # F-001..F-004 in order of creation
    print("A section per tag")
    r = api("POST", "/v1/templates/render", {"template": {"title": "x", "body": rec["per-tag"]["blocks"]}, "inspectionId": P, "format": "html"})
    h = r.json().get("html", "")
    secs = sections(h, "Blade") | sections(h, "Tower")
    print("   ", {k: re.findall(r"F-\d{3}", v) for k, v in secs.items()})
    check(f"a section for each tag with findings, in order, none for the tag without ({list(secs)})", list(secs) == ["Blade A", "Blade B"])
    check("Blade A: its findings only (F-001, F-002), its counts", sorted(set(re.findall(r"F-\d{3}", secs.get("Blade A", "")))) == ["F-001", "F-002"]
          and "2 findings: 1 severe, 1 moderate, 0 minor" in secs.get("Blade A", ""))
    check("Blade B: a finding on two tags in both (F-002, F-003)", sorted(set(re.findall(r"F-\d{3}", secs.get("Blade B", "")))) == ["F-002", "F-003"])

    print("A section per saved view")
    r = api("POST", "/v1/templates/render", {"template": {"title": "x", "body": rec["per-view"]["blocks"]}, "inspectionId": P, "format": "html"})
    h = r.json().get("html", "")
    secs = {k: v for k, v in sections(h, "").items() if k in ("Erosion only", "Severe everywhere", "Flight 2", "Chosen image")}
    counts = {k: re.search(r"(\d+) findings", v).group(1) if re.search(r"(\d+) findings", v) else None for k, v in secs.items()}
    check(f"each view, the inspection's and the organisation's ({counts})", set(secs) == {"Erosion only", "Severe everywhere", "Flight 2", "Chosen image"})
    check("by class: 2, by condition: 2, by data set (the image's): 2, by chosen item: 2",
          counts == {"Erosion only": "2", "Severe everywhere": "2", "Flight 2": "2", "Chosen image": "2"})
    one = json.loads(json.dumps(rec["per-view"]["blocks"]))
    one[0]["filter"] = [{"field": "name", "op": "eq", "value": "Flight 2"}]
    h = api("POST", "/v1/templates/render", {"template": {"title": "x", "body": one}, "inspectionId": P, "format": "html"}).json().get("html", "")
    check("one view kept by filtering by name", "Flight 2" in text(h) and "Erosion only" not in text(h))

    print("Made-up data")
    for k in ("per-tag", "per-view"):
        r = api("POST", "/v1/templates/render", {"template": {"title": "x", "body": rec[k]["blocks"]}, "format": "check"}).json()
        check(f"{k}: nothing unknown in previews ({r.get('unknown')}, {r.get('counts', {}).get('tags')} tags)", not r.get("unknown") and r["counts"].get("tags") == 2)
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
