"""Standards values (editions plan, 2026-11-23: functions/src/standards-values.ts, api/standards-values.ts, the licence
declaration in api/profiles.ts stampDeclaration and rulesets.ts ruleSetProblems), on the dev stack, with a made-up
copy of the solar profile in the demo organisation:

  - a profile started from the IEC TS 62446-3 template: "values to enter", and it can't scan until the organisation
    declares the edition it holds and that it holds a licensed copy;
  - the declaration: who made it and when are set by the server (not what the browser sends), kept while the edition
    stays the same, cleared when withdrawn;
  - reports say where the thermal values come from (inspection.thermalValues);
  - thickness rules: draft until confirmed;
  - Admin › Standards values in the browser.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/standards_values_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"sv{int(time.time()) % 100000}"
KEY = f"{RUN}-solar"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": AO[0],
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]
api = lambda method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=120)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
one = lambda sql, *a: (db.execute(sql, a).fetchone() or [None])[0]
had_rules = one("select data->'thicknessRules' from records where kind = 'organisations' and id = 'example.com'")
text = lambda h: re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", h))

try:
    lib = one("select data from records where kind = 'profile_library' and data->>'key' = 'solar-pv-block' order by (data->>'version')::int desc limit 1")
    tpl = one("select data from records where kind = 'thermal_rule_sets' and data->>'key' = 'iec-62446-3-template' order by (data->>'version')::int desc limit 1")
    check("the library has the solar profile and the IEC template", bool(lib and tpl and tpl.get("template")))
    prof = {k: lib.get(k) for k in ("industry", "assetClasses", "summary", "components", "severityScale", "defectClasses", "references", "report",
                                    "retentionYears", "note", "inspectionTypes", "schedule", "thermal")}
    # its own made-up kind of asset: one active profile per kind, so the organisation's solar profile isn't replaced
    prof.update(key=KEY, title=f"Made-up solar {RUN}", assetClasses=[f"{RUN}-block"])
    pv = dict(json.loads(json.dumps(tpl.get("settings") or {})), method="pv-iea-t13", source=tpl["source"])
    pv["ruleSet"] = {"key": tpl["key"], "version": tpl.get("version"), "title": tpl["title"], "source": tpl["source"], "licence": tpl.get("licence", ""),
                     "custom": False, "template": True}
    prof["thermal"] = dict(prof.get("thermal") or {}, pv=pv)

    def save(prev, decl):
        p = json.loads(json.dumps(prof))
        if decl is not None:
            p["thermal"]["pv"]["ruleSet"]["declaration"] = decl
        r = api("POST", "/v1/orgs/example.com/profiles", {"profile": p, "previousVersion": prev})
        return r.status_code

    def row():
        d = api("GET", "/v1/orgs/example.com/standards-values").json()
        return d, next((t for t in d.get("thermal", []) if t["profileKey"] == KEY), {})

    print("A profile started from the template")
    check("saved", save(None, None) == 201)
    d, t = row()
    print("    ", t.get("state"), "|", "; ".join(t.get("problems", []))[:200])
    check("values to enter, and no scanning before the declaration", t.get("state") == "missing" and any("licence declaration" in x for x in t.get("problems", [])))
    check("the templates of standards are listed", any(x["key"] == "iec-62446-3-template" for x in d.get("templates", [])))

    print("The declaration")
    check("saved with a declaration (and a made-up who/when the server must not keep)",
          save(1, {"holdsLicence": True, "edition": "Made-up edition 2017", "by": "someone-else", "at": "2001-01-01T00:00:00Z"}) == 201)
    v2 = one("select data->'thermal'->'pv'->'ruleSet'->'declaration' from records where kind = 'asset_profiles' and id = %s", f"example.com__{KEY}__v2")
    print("    ", v2)
    check("who and when set by the server", v2 and v2["by"] == AO[1] and not str(v2["at"]).startswith("2001") and v2.get("org"))
    d, t = row()
    check(f"declared: from the organisation's licensed copy ({t.get('text', '')[:120]})", t.get("state") == "declared" and "Made-up edition 2017" in t.get("text", "")
          and not any("licence declaration" in x for x in t.get("problems", [])))
    check("same edition again: who and when kept", save(2, {"holdsLicence": True, "edition": "Made-up edition 2017"}) == 201
          and one("select data->'thermal'->'pv'->'ruleSet'->'declaration'->>'at' from records where kind = 'asset_profiles' and id = %s", f"example.com__{KEY}__v3") == v2["at"])

    print("In a report")
    put("assets", f"{RUN}-a", {"assetName": f"Made-up block {RUN}", "domain": "example.com", "ownerOrg": "example.com", "assetClass": "solar-block"})
    put("projects", f"{RUN}-p", {"name": f"Made-up thermography {RUN}", "domain": "example.com", "ownerOrg": "example.com", "assetId": f"{RUN}-a",
                                 "inspectionDate": "2026-06-16", "people": {AO[1]: {"role": "owner"}},
                                 "profile": {"id": f"example.com__{KEY}__v3", "key": KEY, "version": 3, "title": prof["title"]}})
    tmpl = {"title": "x", "body": [{"id": "v", "type": "text", "html": "<p>{{inspection.thermalValues}}</p>"}]}
    h = text(api("POST", "/v1/templates/render", {"template": tmpl, "inspectionId": f"{RUN}-p", "format": "html"}).json().get("html", ""))
    print("    ", h[-220:])
    check("the report names where the values come from", "licensed copy (Made-up edition 2017)" in h)

    print("Withdrawn")
    check("saved without the licence", save(3, {"holdsLicence": False, "edition": "Made-up edition 2017"}) == 201)
    d, t = row()
    check("values to enter again", t.get("state") == "missing"
          and one("select data->'thermal'->'pv'->'ruleSet'->'declaration' from records where kind = 'asset_profiles' and id = %s", f"example.com__{KEY}__v4") is None)

    print("Thickness rules")
    db.execute("update records set data = data - 'thicknessRules' where kind = 'organisations' and id = 'example.com'")
    check("draft until confirmed", row()[0]["thickness"]["state"] == "draft")
    r = api("PUT", "/v1/orgs/example.com/thickness-rules", {"fraction": 0.5, "maxYears": 10, "rate": "max", "baseline": "first", "confirmed": True,
                                                            "basis": "Made-up code A, edition 1"})
    th = row()[0]["thickness"]
    check(f"confirmed, by whom ({th.get('text')})", r.ok and th["state"] == "confirmed" and "Made-up code A" in th["text"])

    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, AO[0], wait_ms=2500, viewport={"width": 1400, "height": 1000})
        try:
            page.goto(f"{APP}/dashboard/admin/standards-values", wait_until="load")
            page.wait_for_selector(f"[data-profile='{KEY}']", timeout=40000)
            check("Admin › Standards values: the profile, values to enter", page.locator(f"[data-profile='{KEY}']").get_attribute("data-state") == "missing")
            check("the thickness rules' state", "Confirmed" in page.locator("[data-part=thickness-values]").inner_text())
            page.screenshot(path="/out/standards_values.png", full_page=True)
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    db.execute("delete from records where kind = 'asset_profiles' and data->>'key' = %s", (KEY,))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    if had_rules is None:
        db.execute("update records set data = data - 'thicknessRules' where kind = 'organisations' and id = 'example.com'")
    else:
        db.execute("update records set data = jsonb_set(data, '{thicknessRules}', %s) where kind = 'organisations' and id = 'example.com'", (json.dumps(had_rules),))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
