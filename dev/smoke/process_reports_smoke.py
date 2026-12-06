"""Report templates per kind of process equipment (the Oil & gas and process pack, step 3: functions/src/reports/recipes.ts
CLASS_STARTERS and the process sections, template-library.ts resolveFor and create, api/templates.ts the schedule), on
the dev stack, with made-up vessel, piping, tank and flare inspections:

  - a starter per kind (pressure vessel, piping, storage tank), offered with the kinds it is for;
  - an inspection with no template of its own starts from its kind's starter; a flare from its organisation's pack's
    (Oil & gas and process, or Offshore for an organisation with only Offshore);
  - the vessel's report: its own specification fields, damage mechanisms with where each comes from, cracking and
    relief device sections holding only their findings, thickness at each CML, the schedule as of the inspection, the
    conclusions; the tank's: its own specification (capacity), bottom and roof sections;
  - a template made from a starter applies to its kind of asset.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/process_reports_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from stack import PEOPLE

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"pr{int(time.time()) % 100000}"
ORG, OFF = f"{RUN}.example", f"{RUN}-off.example"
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
body = lambda h: (lambda t: t[t.rfind(" Introduction "):])(text(h))     # after the contents list
section = lambda t, a, b: t.split(a, 1)[1].split(b, 1)[0] if a in t else ""
n = 0


def finding(p, a, cls, sev, org=ORG, **extra):
    global n
    n += 1
    put("findings", f"{RUN}-f{n}", {"projectId": p, "assetId": a, "domain": org, "defectClass": cls, "severity": sev, "status": "open",
                                    "createdAt": {"$time": f"2026-06-16T10:{n:02d}:00.000Z"}, **extra})


def org(id, packs):
    put("organisations", id, {"name": f"Process reports {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}, "packs": packs,
                              "processSplit": True})
    put("functional_roles", f"{id}--mgr", {"orgId": id, "key": "mgr", "name": "mgr", "permissions": ["view", "contribute", "review", "approve"], "version": 1})
    put("memberships", f"{id}--{AO[1]}", {"uid": AO[1], "orgId": id, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g-{id}", {"uid": AO[1], "orgId": id, "membershipId": f"{id}--{AO[1]}", "roleId": f"{id}--mgr", "scope": {"kind": "org", "id": id}, "start": now})


tid = None
try:
    org(ORG, ["generic", "process"])
    org(OFF, ["offshore"])
    spec = {"designCode": "Made-up code 1", "material": "Made-up steel", "orientation": "Vertical", "designPressure": 16}
    for k, cls, o, extra in (("ves", "pressure-vessel", ORG, {"spec": spec}), ("pip", "piping-system", ORG, {}),
                             ("tnk", "storage-tank", ORG, {"spec": {"capacity": 6600, "diameter": 24}}), ("flr", "flare", ORG, {}), ("flo", "flare", OFF, {})):
        put("assets", f"{RUN}-{k}", {"assetName": f"Made-up {k}", "domain": o, "ownerOrg": o, "assetClass": cls, "assetType": cls, **extra})
        put("projects", f"{RUN}-p{k}", {"name": f"Made-up {k} 2026", "domain": o, "ownerOrg": o, "assetId": f"{RUN}-{k}", "inspectionDate": "2026-06-16",
                                        "inspectionTypeKey": "external-inspection", "people": {AO[1]: {"role": "owner"}}})
    # an earlier vessel inspection (its UT readings) and a later one (not in the 2026 report's schedule)
    put("projects", f"{RUN}-pves0", {"name": "Made-up ves 2022", "domain": ORG, "ownerOrg": ORG, "assetId": f"{RUN}-ves", "inspectionDate": "2022-06-10",
                                     "inspectionTypeKey": "internal-inspection", "people": {AO[1]: {"role": "owner"}}})
    put("projects", f"{RUN}-pves9", {"name": "Made-up ves 2028", "domain": ORG, "ownerOrg": ORG, "assetId": f"{RUN}-ves", "inspectionDate": "2028-06-10",
                                     "inspectionTypeKey": "internal-inspection", "people": {AO[1]: {"role": "owner"}}})
    V, T = (f"{RUN}-pves", f"{RUN}-ves"), (f"{RUN}-ptnk", f"{RUN}-tnk")
    # the vessel inspection made from the library's profile (the latest version): its classes, as the new inspection form keeps them
    ver = db.execute("select max((data->>'version')::int) from records where kind = 'profile_library' and data->>'key' = 'pressure-vessel'").fetchone()[0]
    db.execute("update records set data = data || %s where kind = 'projects' and id = %s",
               (json.dumps({"profile": {"id": None, "key": "pressure-vessel", "version": ver, "title": "Pressure vessel"}}), V[0]))
    put("tags", f"{RUN}-classes", {"projectId": V[0], "tags": [{"id": f"c{i}", "tag": name, "status": "active", "profileClassKey": key, "levels": []}
        for i, (key, name) in enumerate((("cracking", "Cracking (mechanism not yet identified)"), ("relief-device", "Pressure relief device defect"),
                                         ("general-corrosion", "General corrosion / wall loss")))]})
    finding(*V, "Cracking (mechanism not yet identified)", 3, note="Made-up crack at nozzle N2")
    finding(*V, "Pressure relief device defect", 2, note="Made-up seized valve")
    finding(*V, "General corrosion / wall loss", 1, note="Made-up wall loss")
    finding(*T, "Bottom corrosion", 2, note="Made-up floor pitting")
    finding(*T, "Floating roof defect", 1, note="Made-up pontoon")
    time.sleep(4)
    r0 = api("POST", f"/v1/inspections/{RUN}-pves0/thickness/readings", {"rows": [{"cml": "CML-1", "component": "Shell", "nominal": 12, "tmin": 8, "reading": 11.2}]})
    r1 = api("POST", f"/v1/inspections/{RUN}-pves/thickness/readings", {"rows": [{"cml": "CML-1", "component": "Shell", "reading": 10.8}]})
    check(f"UT readings saved ({r0.status_code}, {r1.status_code})", r0.ok and r1.ok)

    print("The starters")
    st = {s["key"]: s for s in api("GET", "/v1/templates/starters").json()}
    check("a starter per kind, with the kinds it is for", [st.get(k, {}).get("classes") for k in ("process-vessel", "process-piping", "process-tank")]
          == [["pressure-vessel"], ["piping-system"], ["storage-tank"]] and all(st[k]["pack"] == "process" for k in ("process-vessel", "process-piping", "process-tank")))
    cat = {r["key"]: r for r in api("GET", "/v1/templates/catalogue").json()["recipes"]}
    check("the new sections, in the Oil & gas and process pack", all(cat.get(k, {}).get("pack") == "process" for k in
          ("process-mechanisms", "process-schedule", "process-conclusions", "vessel-cracking", "piping-points", "tank-bottom")))

    print("An inspection without a template of its own")
    used = {k: api("GET", f"/v1/inspections/{RUN}-p{k}/template").json().get("starter") for k in ("ves", "pip", "tnk", "flr", "flo")}
    check(f"its kind's starter; a flare its organisation's pack's ({used})",
          used == {"ves": "process-vessel", "pip": "process-piping", "tnk": "process-tank", "flr": "process", "flo": "offshore"})

    print("The vessel's report")
    R = lambda key, P: api("POST", "/v1/templates/render", {"template": st[key]["template"], "inspectionId": P, "format": "html"}).json()
    out = R("process-vessel", V[0])
    t = body(out.get("html", ""))
    sp = section(t, "Equipment specification", "Client")
    print("    spec:", sp[:240])
    check("its own specification fields (orientation), with the values given", "Orientation" in sp and "Vertical" in sp and "Made-up code 1" in sp and "Capacity" not in sp)
    dm = section(t, "Damage mechanisms", "Findings by location")
    print("    mechanisms:", dm[:300])
    check("damage mechanisms: the profile's classes with where each comes from", "Cracking" in dm and "API 576" in dm and "API 579-1" in dm)
    cr = section(t, "Cracking and environmental damage", "Linings")
    check("cracking: the crack only", "nozzle N2" in cr and "seized" not in cr and "wall loss" not in cr)
    rv = section(t, "Pressure relief devices", "Thickness at each CML")
    check("relief devices: the valve only", "seized" in rv and "nozzle N2" not in rv)
    li = section(t, "Linings, refractory and internals", "Pressure relief devices")
    check("an empty section says so", "No damage to linings" in li)
    cm = section(t, "Thickness at each CML", "Thickness readings")
    print("    cml:", cm[:300])
    check("thickness at each CML: previous 11.2, this 10.8", "CML-1" in cm and "11.2" in cm and "10.8" in cm)
    sc = section(t, "Inspection intervals and next due", "Conclusions")
    print("    schedule:", sc[:400])
    check("the schedule as of the inspection: done 16 Jun 2026, not the 2028 one", "External inspection" in sc and "Internal inspection" in sc
          and "16 Jun 2026" in sc and "10 Jun 2022" in sc and "2028" not in sc)
    cc = section(t, "Conclusions and recommendations", "Equipment used")
    check("conclusions: the counts and the inspector's part", "3 findings" in cc and "Severe" in cc and "inspector" in cc.lower())

    print("The tank's report")
    t = body(R("process-tank", T[0]).get("html", ""))
    sp = section(t, "Equipment specification", "Client")
    check("its own specification (capacity, diameter), not a vessel's", "Capacity" in sp and "6600" in sp.replace(",", "").replace(" ", "") and "Orientation" not in sp)
    check("bottom and roof sections hold their findings", "floor pitting" in section(t, "Bottom and foundation", "Roof and seals")
          and "pontoon" in section(t, "Roof and seals", "Lining, coating and bund"))

    print("A template made from a starter")
    tid = api("POST", f"/v1/orgs/example.com/templates", {"starter": "process-vessel", "title": f"{RUN} vessel"}).json().get("id")
    got = api("GET", f"/v1/templates/{tid}").json() if tid else {}
    check(f"applies to pressure vessels ({(got.get('applies') or {}).get('assetTypes')})", (got.get("applies") or {}).get("assetTypes") == ["pressure-vessel"])
finally:
    ids = [r[0] for r in db.execute("select id from records where kind = 'html_templates' and data->>'title' like %s", (f"{RUN}%",)).fetchall()]
    db.execute("delete from records where kind = 'html_template_versions' and data->>'templateId' = any(%s)", (ids,))
    db.execute("delete from records where kind = 'html_templates' and id = any(%s)", (ids,))
    db.execute("delete from records where kind = 'asset_tags' and data->>'assetId' like %s", (f"{RUN}%",))
    db.execute("delete from records where kind = 'ut_readings' and data->>'assetId' like %s", (f"{RUN}%",))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    for o in (ORG, OFF):
        db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (o,))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
