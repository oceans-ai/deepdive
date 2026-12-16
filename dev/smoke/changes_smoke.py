"""What changed (integrations plan I2; functions/src/changes.ts, api/changes.ts; docs/CHANGES.md), on a made-up turbine
owned by the demo client and worked on by the demo organisation:

  - Enterprise only; cursor=now to start;
  - an asset made and renamed, a tag made and removed, an inspection and a finding made: each told once, as it is now
    (the asset's new name), the removed tag as a delete; in public shapes;
  - by kind; one at a time (limit 1) the same; a wrong cursor or kind refused;
  - the asset's owner (the client) is named on the finding's change; a service account with read:findings gets only
    findings; one scoped to another asset none of these;
  - the Python client.

Signs in as tester@example.com (an operator and the demo organisation's owner); puts the edition back.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/sdk:/sdk:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q requests 'psycopg[binary]==3.2.3' && python /smoke/changes_smoke.py"
"""
import json, shutil, subprocess, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from stack import API, PEOPLE, api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
TOKEN_URL = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"
ORG, CLIENT, A = "example.com", "demo-client-1", PEOPLE["tester@example.com"]
RUN = f"ch{int(time.time()) % 100000}"
ASSET, TAG, PROJECT, FINDING = f"{RUN}-wtg", f"{RUN}-tag", f"{RUN}-insp", f"{RUN}-f1"
results = []
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data, updated_at = now()",
                                        (kind, id, json.dumps(data)))
patch = lambda kind, id, data: DB.execute("update records set data = data || %s::jsonb, updated_at = now() where kind = %s and id = %s", (json.dumps(data), kind, id))


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def changes(tok, **q):
    r = requests.get(f"{API}/orgs/{ORG}/changes", params=q, headers={"Authorization": f"Bearer {tok}"}, timeout=60)
    return r.status_code, (r.json() if r.headers.get("content-type", "").startswith("application/json") else {})


def all_after(tok, cursor, **q):
    out, n = [], 0
    while True:
        s, p = changes(tok, cursor=cursor, **q)
        out += p.get("changes", []); cursor = p.get("cursor"); n += 1
        if not p.get("more") or n > 500:
            return out, cursor, n


ours = lambda cs: [c for c in cs if c["id"] in (ASSET, TAG, PROJECT, FINDING)]
owner = sign_in("tester@example.com")
tier_before = api(owner, "GET", "/operator/rate-limits")[1].get("tier", "professional")
api(owner, "PUT", "/operator/edition", {"level": "professional"})   # the dev stack runs Enterprise: start below it (put back at the end)
accounts = []
try:
    print("Enterprise")
    s, b = changes(owner, cursor="now")
    check(f"not on {tier_before} ({s}, {b.get('code')})", s == 403 and b.get("code") == "edition")
    api(owner, "PUT", "/operator/edition", {"level": "enterprise"})
    time.sleep(1)
    s, start = changes(owner, cursor="now")
    check(f"cursor=now ({s}; {start.get('cursor')})", s == 200 and start.get("changes") == [] and start.get("cursor", "").isdigit())

    print("Changes")
    put("assets", ASSET, {"assetName": f"Made-up turbine {RUN}", "domain": ORG, "ownerOrg": CLIENT, "siteId": "demo-site-1", "assetClass": "wind-turbine",
                          "users": [A], "createdBy": A, "deleted": False})
    put("asset_tags", TAG, {"assetId": ASSET, "domain": ORG, "name": "Blade A (made up)", "kind": "component"})
    put("projects", PROJECT, {"name": f"Made-up visit {RUN}", "assetId": ASSET, "domain": ORG, "ownerOrg": CLIENT, "inspectionDate": "2026-11-20",
                              "people": {A: {"role": "owner"}}, "createdBy": A, "deleted": False})
    put("findings", FINDING, {"projectId": PROJECT, "assetId": ASSET, "domain": ORG, "defectClass": "Crack", "severity": 2, "reviewStatus": "checked",
                              "origin": "workspace", "status": "open", "deleted": False})
    patch("assets", ASSET, {"assetName": f"Made-up turbine {RUN} (renamed)"})
    DB.execute("delete from records where kind = 'asset_tags' and id = %s", (TAG,))
    time.sleep(3)
    got, cur, pages = all_after(owner, start["cursor"])
    mine = ours(got)
    by = {(c["kind"], c["id"]): c for c in mine}
    a = by.get(("asset", ASSET), {})
    check(f"each told once, as it is now ({[(c['kind'], c['op']) for c in mine]}; asset {a.get('data', {}).get('name')!r})",
          len(mine) == len(by) == 4 and a.get("op") == "upsert" and a["data"]["name"].endswith("(renamed)"))
    check(f"the removed tag as a delete ({by.get(('tag', TAG))})", by.get(("tag", TAG), {}).get("op") == "delete" and by[("tag", TAG)]["data"] is None)
    f, i = by.get(("finding", FINDING), {}).get("data") or {}, by.get(("inspection", PROJECT), {}).get("data") or {}
    check(f"in public shapes (finding {f.get('defectClass')}, {f.get('inspectionId')}; inspection {i.get('status')}, {i.get('date')})",
          f.get("inspectionId") == PROJECT and "projectId" not in f and i.get("date") == "2026-11-20" and i.get("status") == "in-progress")
    s, after = changes(owner, cursor=cur)
    check(f"nothing after the last cursor ({len(ours(after.get('changes', [])))})", s == 200 and not ours(after.get("changes", [])))

    print("Filters and pages")
    fo, _, _ = all_after(owner, start["cursor"], kinds="finding")
    check(f"by kind ({[c['kind'] for c in ours(fo)]})", [c["kind"] for c in ours(fo)] == ["finding"])
    one, _, n = all_after(owner, start["cursor"], limit=1)
    check(f"one at a time: the same ({n} pages; {len(ours(one))})", {(c["kind"], c["id"]) for c in ours(one)} == set(by) and n >= 4)
    s1, _ = changes(owner, cursor="yesterday")
    s2, _ = changes(owner, kinds="widget")
    check(f"a wrong cursor or kind refused ({s1}, {s2})", s1 == 400 and s2 == 400)

    print("Who is told")
    orgs = DB.execute("select orgs from record_changes where kind = 'findings' and id = %s order by seq desc limit 1", (FINDING,)).fetchone()[0]
    check(f"the finding's change names the workspace and the asset's owner ({orgs})", ORG in orgs and CLIENT in orgs)
    s, d = api(owner, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Changes findings {RUN}", "roleId": f"{ORG}--inspector", "scopes": ["read:findings"]})
    accounts.append(d["account"]["id"])
    tok = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": d["clientId"], "client_secret": d["secret"]}, timeout=30).json()["access_token"]
    got_f, _, _ = all_after(tok, start["cursor"])
    check(f"read:findings gets only findings ({sorted({c['kind'] for c in ours(got_f)})})", {c["kind"] for c in ours(got_f)} == {"finding"})
    other = DB.execute("select id from records where kind = 'assets' and coalesce(data->>'ownerOrg', data->>'domain') = %s and id <> %s and coalesce(data->>'deleted', 'false') <> 'true' limit 1", (ORG, ASSET)).fetchone()[0]
    s, d = api(owner, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Changes elsewhere {RUN}", "roleId": f"{ORG}--inspector", "scope": {"kind": "asset", "id": other}})
    accounts.append(d["account"]["id"])
    tok2 = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": d["clientId"], "client_secret": d["secret"]}, timeout=30).json()["access_token"]
    got_o, _, _ = all_after(tok2, start["cursor"])
    check(f"scoped to another asset: none of these ({len(ours(got_o))})", not ours(got_o))

    print("The Python client")
    shutil.copytree("/sdk/python", "/tmp/sdk-python")
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", "/tmp/sdk-python"], check=True)
    from deepdive_api import Client
    dd = Client(API.rsplit("/v1", 1)[0], token=owner)
    page = dd.changes(ORG, cursor=start["cursor"], kinds=["asset"])
    check(f"changes() ({[c['id'] for c in ours(page['changes'])]})", [c["id"] for c in ours(page["changes"])] == [ASSET])
finally:
    for acc in accounts:
        api(owner, "DELETE", f"/service-accounts/{acc}")
    api(owner, "PUT", "/operator/edition", {"level": tier_before})
    DB.execute("delete from records where id in (%s, %s, %s, %s)", (ASSET, TAG, PROJECT, FINDING))
    DB.execute("delete from record_changes where id in (%s, %s, %s, %s)", (ASSET, TAG, PROJECT, FINDING))
    DB.execute("delete from api_events where asset = %s", (ASSET,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
