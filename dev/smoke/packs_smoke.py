"""Industry packs (the industry packs plan, P1: functions/src/packs.ts, api/packs.ts; the setup guide and the
organisation page), on the dev stack, with a made-up organisation:

  - the packs: Generic, Solar, Offshore (with subsea classes), Wind (its role names and qualification types), each
    with word sets, asset classes, profiles, standards, equipment kinds and data sources;
  - an organisation made before packs: its packs from its word sets;
  - choosing packs: only administrators, known packs, at least one; the word sets follow; the roles take the main
    pack's names (Wind: Blade / Structural Engineer; Solar as main: Performance Engineer); qualification types from
    every pack;
  - in the browser: the organisation page's industry packs (the main one marked), one added and saved.

Made-up records; removes them (and puts the demo organisation's packs back).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/packs_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, demo_packs
import atexit
atexit.register(demo_packs())   # the demo organisation as Wind and Solar, the packs' own modules, for the run; put back after

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
TESTER = PEOPLE["tester@example.com"]
RUN = f"pk{int(time.time()) % 100000}"
ORG = f"{RUN}.example"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def token(email):
    return requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": email,
                                                                      "password": "local-dev-password"}, timeout=30).json()["access_token"]


TOK = {"tester": token("tester@example.com"), "reviewer": token("reviewer@example.com")}


def api(who, method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {TOK[who]}"}, timeout=60)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {}


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
demo = db.execute("select data from records where kind = 'organisations' and id = 'example.com'").fetchone()[0]
roles_of = lambda: {r[0]: r[1] for r in db.execute("select data->>'key', data->>'name' from records where kind = 'functional_roles' and data->>'orgId' = %s and not coalesce((data->>'retired')::boolean, false)", (ORG,)).fetchall()}
try:
    put("organisations", ORG, {"name": f"Packs org {RUN}", "accessModel": "grants", "kind": "vendor", "industryPresets": ["offshore-wind"], "memberIds": [], "roles": {}})
    put("functional_roles", f"{ORG}--adm", {"orgId": ORG, "key": "org-admin", "name": "Organisation Admin", "permissions": ["administer", "manage-access", "view"], "version": 1})
    put("memberships", f"{ORG}--{TESTER}", {"uid": TESTER, "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": TESTER, "orgId": ORG, "membershipId": f"{ORG}--{TESTER}", "roleId": f"{ORG}--adm", "scope": {"kind": "org", "id": ORG}, "start": now})
    time.sleep(2)

    print("The packs")
    s, packs = api("tester", "GET", "/v1/packs")
    by = {p["key"]: p for p in packs} if s == 200 else {}
    check(f"Generic, Solar, Offshore, Oil & gas and process, Wind ({list(by)})", list(by) == ["generic", "solar", "offshore", "process", "wind"])
    check("each with word sets, asset classes, profiles, standards, equipment kinds and data sources",
          all(p["wordSets"] and p["assetClasses"] and p["profiles"] and p["standards"] and p["equipmentKinds"] and p["dataSources"] for p in packs))
    check("Offshore: subsea too (risers, subsea structures) and substations", {"riser", "subsea-structure", "offshore-substation", "jacket"} <= set(by["offshore"]["assetClasses"]))
    check(f"Wind: its role names ({by['wind']['roleNames'][:2]}) and qualification types", "Blade / Structural Engineer" in by["wind"]["roleNames"]
          and "Wind Technician" in by["wind"]["roleNames"] and "GWO Basic Safety Training" in by["wind"]["qualificationNames"])

    print("An organisation's packs")
    s, o = api("tester", "GET", f"/v1/orgs/{ORG}/packs")
    check(f"one made before packs: from its word sets ({o.get('packs')})", s == 200 and o["packs"] == ["wind"] and o["mayChange"])
    s1, _ = api("tester", "PUT", f"/v1/orgs/{ORG}/packs", {"packs": ["nope"]})
    s2, _ = api("tester", "PUT", f"/v1/orgs/{ORG}/packs", {"packs": []})
    s3, _ = api("reviewer", "PUT", f"/v1/orgs/{ORG}/packs", {"packs": ["solar"]})
    check(f"refused: an unknown pack, none, not an administrator ({s1}, {s2}, {s3})", (s1, s2) == (400, 400) and s3 in (403, 404))
    s, r = api("tester", "PUT", f"/v1/orgs/{ORG}/packs", {"packs": ["wind", "solar"]})
    org = db.execute("select data from records where kind = 'organisations' and id = %s", (ORG,)).fetchone()[0]
    check(f"Wind and Solar: kept, their word sets ({org.get('packs')}, {org.get('industryPresets')})", s == 200 and org["packs"] == ["wind", "solar"]
          and org["industryPresets"] == ["offshore-wind", "solar"])
    rl = roles_of()
    check(f"the roles take the main pack's names ({rl.get('integrity-engineer')}, {rl.get('technician')})", rl.get("integrity-engineer") == "Blade / Structural Engineer"
          and rl.get("technician") == "Wind Technician" and rl.get("accountable-owner") == "Asset Manager")
    s, q = api("tester", "GET", f"/v1/orgs/{ORG}/qualification-types")
    keys = {t["key"] for t in (q.get("types") or q if isinstance(q, list) else q.get("types", []))}
    check(f"qualification types from every pack ({len(keys)})", {"gwo-bst", "thermography-l2", "chartered-engineer"} <= keys and "api-510" not in keys)
    api("tester", "PUT", f"/v1/orgs/{ORG}/packs", {"packs": ["solar", "wind"]})
    check(f"Solar made the main one: its names ({roles_of().get('integrity-engineer')})", roles_of().get("integrity-engineer") == "Performance Engineer")

    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2500, viewport={"width": 1500, "height": 1100})
        try:
            page.goto(f"{APP}/dashboard/admin/packs", wait_until="load")
            page.wait_for_selector("[data-part=org-packs] [data-pack=wind]", timeout=40000)
            card = lambda k: page.locator(f"[data-part=org-packs] [data-pack={k}]")
            check("the Industry packs page: its packs, the main one marked", card("wind").get_attribute("aria-checked") == "true"
                  and card("solar").get_attribute("aria-checked") == "true" and "main" in card("wind").inner_text().lower() and card("offshore").get_attribute("aria-checked") == "false")
            page.screenshot(path="/out/packs_org.png", full_page=True)
            card("offshore").click(); page.wait_for_timeout(300)
            page.locator("[data-act=save-packs]").click(); page.wait_for_timeout(2000)
            d = db.execute("select data from records where kind = 'organisations' and id = 'example.com'").fetchone()[0]
            check(f"Offshore added and saved, the main one kept ({d.get('packs')}, {d.get('industryPresets')})", d.get("packs") == [k for k in (demo.get("packs") or []) if k != "offshore"] + ["offshore"]
                  and "offshore-oil-gas" in d.get("industryPresets", []))
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    cur = db.execute("select data from records where kind = 'organisations' and id = 'example.com'").fetchone()[0]
    for k in ("packs", "industryPresets", "industryPreset", "rolePack", "deploymentMode"):
        if k in demo:
            cur[k] = demo[k]
        else:
            cur.pop(k, None)
    put("organisations", "example.com", cur)
    db.execute("delete from records where kind = 'functional_roles' and data->>'orgId' = %s", (ORG,))
    db.execute("delete from records where kind = 'memberships' and data->>'orgId' = %s", (ORG,))
    db.execute("delete from records where id like %s or id = %s", (f"{RUN}%", ORG))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
