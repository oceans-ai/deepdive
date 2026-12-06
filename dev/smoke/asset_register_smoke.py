"""References everywhere and the asset register in step (integrations plan I2; functions/src/api/asset-register.ts;
docs/ASSET-REGISTER.md), with a made-up other system:

  - references on a site, an inspection and a finding; the records carrying a reference looked up;
  - a register file (a site, two assets, three tags whose parent comes later in the file): a dry run changes nothing;
    problems (a missing site, a loop of parents, a ref twice) refuse the whole file;
  - applied: made in the organisation with this system's references, tags under their parents; again: all the same;
  - a changed file: a renamed asset and a moved tag updated, the asset left out listed (not removed);
  - a service account keeps the register, and a service account's new asset is its organisation's (it had none).

Signs in as tester@example.com; removes what it made.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/asset_register_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from stack import API, PEOPLE, api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
TOKEN_URL = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"ar{int(time.time()) % 100000}"
SYSTEM = f"MadeUpERP-{RUN}"
results, accounts, made = [], [], []
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
rec = lambda kind, id: (lambda r: r[0] if r else None)(DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def held(kind, ref=None):
    want = {"system": SYSTEM, **({"id": ref} if ref else {})}
    return DB.execute("select count(*) from records where kind = %s and data @> %s::jsonb", (kind, json.dumps({"externalRefs": [want]}))).fetchone()[0]


owner = sign_in("tester@example.com")
FILE = {
    "system": SYSTEM,
    "sites": [{"ref": "PLANT-1", "name": f"Made-up plant {RUN}", "lat": 55.5, "lon": 8.1}],
    "assets": [{"ref": "PLANT-1-WTG01", "name": f"WTG01 {RUN}", "site": "PLANT-1", "assetClass": "wind-turbine"},
               {"ref": "PLANT-1-WTG02", "name": f"WTG02 {RUN}", "site": "PLANT-1", "assetClass": "wind-turbine"}],
    "tags": [{"ref": "WTG01-BLD-A", "asset": "PLANT-1-WTG01", "name": "Blade A", "parent": "WTG01-ROTOR"},
             {"ref": "WTG01-BLD-B", "asset": "PLANT-1-WTG01", "name": "Blade B", "parent": "WTG01-ROTOR"},
             {"ref": "WTG01-ROTOR", "asset": "PLANT-1-WTG01", "name": "Rotor"}],
}
try:
    print("References everywhere")
    site_id, proj_id, f_id, asset_id = f"{RUN}-site", f"{RUN}-insp", f"{RUN}-f1", f"{RUN}-asset"
    put("sites", site_id, {"name": f"Ref site {RUN}", "domain": ORG, "users": [A], "createdBy": A}); made.append(site_id)
    put("assets", asset_id, {"assetName": f"Ref asset {RUN}", "domain": ORG, "siteId": site_id, "users": [A], "createdBy": A, "deleted": False}); made.append(asset_id)
    put("projects", proj_id, {"name": f"Ref visit {RUN}", "assetId": asset_id, "domain": ORG, "people": {A: {"role": "owner"}}, "createdBy": A, "deleted": False}); made.append(proj_id)
    put("findings", f_id, {"projectId": proj_id, "assetId": asset_id, "domain": ORG, "defectClass": "Crack", "reviewStatus": "reviewed", "deleted": False}); made.append(f_id)
    ss = [api(owner, "PUT", f"/{k}/{i}/external-refs", {"refs": [{"system": SYSTEM, "kind": "other", "id": f"N-{k}"}]})[0]
          for k, i in (("sites", site_id), ("inspections", proj_id), ("findings", f_id))]
    s_bad, _ = api(owner, "PUT", f"/findings/{f_id}/external-refs", {"refs": [{"system": SYSTEM, "kind": "nonsense", "id": "x"}]})
    check(f"on a site, an inspection, a finding; a wrong kind refused ({ss}, {s_bad})", ss == [200, 200, 200] and s_bad == 400)
    s, look = api(owner, "GET", f"/orgs/{ORG}/external-refs?system={SYSTEM}&id=N-findings")
    check(f"looked up ({look.get('matches')})", s == 200 and [m["id"] for m in look.get("matches", [])] == [f_id] and look["matches"][0]["kind"] == "finding")
    s, insp = api(owner, "GET", f"/inspections/{proj_id}")
    check(f"in the public shapes ({insp.get('externalRefs')})", insp.get("externalRefs", [{}])[0].get("id") == "N-inspections")

    print("A dry run, and problems")
    s, dry = api(owner, "POST", f"/orgs/{ORG}/asset-register", {**FILE, "dryRun": True})
    check(f"a dry run: what would be made, nothing changed ({s}; {dry.get('summary')}; held {held('assets')})",
          s == 200 and dry["summary"]["sites"]["create"] == 1 and dry["summary"]["assets"]["create"] == 2 and dry["summary"]["tags"]["create"] == 3 and held("assets") == 0)
    broken = json.loads(json.dumps(FILE))
    broken["assets"][1]["site"] = "NO-SUCH-PLANT"
    broken["tags"][2]["parent"] = "WTG01-BLD-A"            # rotor under blade A under rotor: a loop
    broken["tags"].append({"ref": "WTG01-BLD-B", "asset": "PLANT-1-WTG01", "name": "Blade B again"})
    s, b = api(owner, "POST", f"/orgs/{ORG}/asset-register", broken)
    whys = sorted({e["why"].split(":")[0][:30] for e in b.get("errors", [])})
    check(f"problems refuse the whole file ({s}; {whys}; held {held('sites', 'PLANT-1')})",
          s == 400 and any("No site with ref" in e["why"] for e in b["errors"]) and any("loop" in e["why"] for e in b["errors"])
          and any("twice" in e["why"] for e in b["errors"]) and held("sites", "PLANT-1") == 0)

    print("Applied")
    s, done = api(owner, "POST", f"/orgs/{ORG}/asset-register", FILE)
    ids = done.get("ids", {})
    w1, rotor, bla = rec("assets", ids.get("asset:PLANT-1-WTG01", "")), rec("asset_tags", ids.get("tag:WTG01-ROTOR", "")), rec("asset_tags", ids.get("tag:WTG01-BLD-A", ""))
    check(f"made in the organisation with this system's references ({s}; {done.get('summary')})",
          s == 200 and done.get("done") and w1 and w1["domain"] == ORG and w1["siteId"] == ids["site:PLANT-1"] and w1["externalRefs"][0]["id"] == "PLANT-1-WTG01"
          and w1.get("industry"))
    check(f"tags under their parents (blade A under {bla and bla.get('parentId')}, rotor {ids.get('tag:WTG01-ROTOR')})",
          bla and rotor and bla["parentId"] == ids["tag:WTG01-ROTOR"] and rotor.get("parentId") is None and bla["assetId"] == ids["asset:PLANT-1-WTG01"])
    s, again = api(owner, "POST", f"/orgs/{ORG}/asset-register", FILE)
    check(f"again: all the same ({again.get('summary')})", s == 200 and all(v["create"] == 0 and v["update"] == 0 for v in again["summary"].values()))

    print("A changed file")
    changed = json.loads(json.dumps(FILE))
    changed["assets"] = [{**FILE["assets"][0], "name": f"WTG01 {RUN} (renamed)"}]
    changed["tags"][1]["parent"] = "WTG01-BLD-A"                  # blade B moved under blade A
    s, ch = api(owner, "POST", f"/orgs/{ORG}/asset-register", changed)
    blb = rec("asset_tags", ids["tag:WTG01-BLD-B"])
    check(f"the rename and the move updated ({ch.get('summary')}; blade B under {blb.get('parentId')})",
          s == 200 and ch["summary"]["assets"]["update"] == 1 and ch["summary"]["tags"]["update"] == 1
          and rec("assets", ids["asset:PLANT-1-WTG01"])["assetName"].endswith("(renamed)") and blb["parentId"] == ids["tag:WTG01-BLD-A"])
    check(f"the asset left out listed, not removed ({ch.get('notInFile', {}).get('assets')})",
          [x["ref"] for x in ch["notInFile"]["assets"]] == ["PLANT-1-WTG02"] and not rec("assets", ids["asset:PLANT-1-WTG02"]).get("deleted"))

    print("A service account")
    s, d = api(owner, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Register test {RUN}", "roleId": f"{ORG}--inspector", "scopes": ["write:assets"]})
    accounts.append(d["account"]["id"])
    tok = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": d["clientId"], "client_secret": d["secret"]}, timeout=30).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}
    r = requests.post(f"{API}/orgs/{ORG}/asset-register", json={"system": SYSTEM, "assets": [{"ref": "PLANT-1-WTG03", "name": f"WTG03 {RUN}", "site": "PLANT-1"}]}, headers=hdr, timeout=60)
    w3 = rec("assets", r.json().get("ids", {}).get("asset:PLANT-1-WTG03", "")) if r.ok else None
    check(f"keeps the register ({r.status_code}; {w3 and w3.get('domain')})", r.status_code == 200 and w3 and w3["domain"] == ORG)
    r = requests.post(f"{API}/assets", json={"assetName": f"Made by a script {RUN}"}, headers=hdr, timeout=60)
    aid = r.json().get("id") if r.ok else None
    if aid: made.append(aid)
    check(f"its new asset is its organisation's ({r.status_code}; {aid and rec('assets', aid).get('domain')})", r.status_code == 201 and aid and rec("assets", aid)["domain"] == ORG)
finally:
    for acc in accounts:
        api(owner, "DELETE", f"/service-accounts/{acc}")
    ours = [x[0] for x in DB.execute("select id from records where kind in ('sites', 'assets', 'asset_tags') and data @> %s::jsonb", (json.dumps({"externalRefs": [{"system": SYSTEM}]}),)).fetchall()]
    for i in ours + made:
        DB.execute("delete from records where id = %s", (i,))
        DB.execute("delete from record_changes where id = %s", (i,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
