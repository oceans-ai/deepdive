"""Which assets live hardest (functions/src/commercial/weather-fleet.ts; Home's list and map; the asset's Conditions;
docs/ENVIRONMENT.md), with four made-up assets in very different places (the Sahara, the North Sea, Svalbard,
Singapore), 30 days of Open-Meteo's free API each:

  - Community: none; Professional: each placed asset's drivers over the last 12 months, as its exposure profile says,
    ranked against the organisation's others: dust highest in the Sahara, waves only at sea, wetness and rain in the
    tropics; a score and band; the drivers that make it so;
  - an asset's own rank, without the others';
  - the screens: Home's list (its column, the harshest first), the map coloured by exposure, the asset's Conditions.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/fleet_exposure_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from stack import api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG = "example.com"
RUN = f"fx{int(time.time()) % 100000}"
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def put(kind, id, data):
    DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))


def get(kind, id):
    r = DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone()
    return r[0] if r else None


saved = {k: get("installation", k) for k in ("environment", "edition")}
owner = sign_in("tester@example.com")
uid = DB.execute("select id from records where kind = 'users' and data->>'email' = 'tester@example.com'").fetchone()[0]
PLACES = {"sahara": (23.0, 12.0, "230_120"), "northsea": (55.512, 7.488, "555_75"), "svalbard": (78.22, 15.63, "782_156"), "singapore": (1.30, 103.80, "13_1038")}
IDS = {k: f"{RUN}-{k}" for k in PLACES}
for k, (la, lo, _) in PLACES.items():
    put("assets", IDS[k], {"domain": ORG, "users": [uid], "createdBy": uid, "deleted": False, "assetClass": "wind-turbine", "assetType": "wind-turbine",
                           "assetName": f"Made-up {k} {RUN}", "latitude": la, "longitude": lo})
CELLS = [c for (_, _, c) in PLACES.values()]
try:
    api(owner, "PUT", "/operator/environment", {"mode": "public", "nonCommercial": True, "backfillDays": 30, "minHours": 1})
    api(owner, "POST", "/operator/environment/run", {"all": True}, timeout=900)

    print("The ranking")
    put("installation", "edition", {**(saved["edition"] or {}), "level": "community", "label": "Community"})
    s, f = api(owner, "GET", f"/orgs/{ORG}/exposure-fleet")
    check(f"Community: none ({f.get('tier')})", s == 200 and f["tier"] == "community" and f["assets"] == {})
    put("installation", "edition", {**(saved["edition"] or {}), "level": "professional", "label": "Professional"})
    s, f = api(owner, "GET", f"/orgs/{ORG}/exposure-fleet", timeout=300)
    A = {k: f.get("assets", {}).get(IDS[k]) for k in PLACES}
    check(f"each placed asset ranked ({f.get('compared')} compared, the last 12 months from {f.get('from')})", s == 200 and all(A.values()) and f["compared"] >= 4)
    s, x = api(owner, "GET", f"/assets/{IDS['northsea']}/exposure?from={f['from']}&to={f['to']}")
    p = x["profile"]
    d = A["northsea"]["drivers"]
    check(f"its drivers as its exposure profile says (wetness {d['wetness']['value']} = {p['wetness']['hours']}, freeze-thaw {d['freezeThaw']['value']}, waves {d['waves']['value']})",
          d["wetness"]["value"] == p["wetness"]["hours"] and d["freezeThaw"]["value"] == p["temperature"]["freezeThaw"] and d["waves"]["value"] == p["sea"]["hoursOver4m"])
    dust = {k: A[k]["drivers"]["dust"]["pct"] for k in PLACES if A[k]["drivers"]["dust"]["pct"] is not None}
    check(f"dust highest in the Sahara ({dust})", dust and max(dust, key=dust.get) == "sahara")
    check(f"waves only at sea (Sahara {A['sahara']['drivers']['waves']['value']}, North Sea {A['northsea']['drivers']['waves']['value']})",
          A["sahara"]["drivers"]["waves"]["value"] is None and A["northsea"]["drivers"]["waves"]["value"] is not None)
    rain = {k: A[k]["drivers"]["rain"]["value"] for k in ("sahara", "singapore")}
    check(f"rain: the tropics over the desert ({rain})", rain["singapore"] > rain["sahara"])
    bands = {k: (A[k]["score"], A[k]["band"], A[k]["top"]) for k in PLACES}
    check(f"a score and band each, the drivers that make it so ({bands})", all(A[k]["band"] in ("harsh", "above", "average", "mild") and isinstance(A[k]["score"], int) for k in PLACES)
          and all(set(A[k]["top"]) <= {d["key"] for d in f["drivers"]} for k in PLACES))
    s, r = api(owner, "GET", f"/assets/{IDS['sahara']}/exposure-rank")
    check(f"an asset's own rank, not the others' ({r.get('rank', {}).get('band')}, keys {sorted(r)})", s == 200 and r["rank"]["score"] == A["sahara"]["score"] and "assets" not in r)

    print("The screens")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    harshest = max(PLACES, key=lambda k: A[k]["score"])
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", f"/dashboard/assets/{IDS['sahara']}/overview", viewport={"width": 1400, "height": 1000})
        rk = page.locator("[data-part=conditions] [data-part=exposure-rank]")
        rk.wait_for(timeout=60000)
        check(f"the asset's Conditions: its rank ({rk.inner_text()!r})", rk.get_attribute("data-band") == A["sahara"]["band"] and "placed assets" in rk.inner_text())
        page.goto(f"{APP}/dashboard?view=list", wait_until="load")
        cell = page.locator(f"a.asset[href$='/assets/{IDS['sahara']}'] [data-exposure]")
        cell.wait_for(timeout=60000)
        check(f"Home's list: an Exposure column ({cell.get_attribute('data-exposure')})", cell.get_attribute("data-exposure") == A["sahara"]["band"])
        page.locator("[data-act=sort-exposure]").first.click(); page.wait_for_timeout(500)
        order = page.locator("a.asset").evaluate_all("els => els.map(e => e.getAttribute('href').split('/').pop())")
        mine = [o for o in order if o.startswith(RUN)]
        check(f"the harshest first when chosen ({[o.split('-')[-1] for o in mine]}, harshest {harshest})", mine and mine[0] == IDS[harshest])
        page.goto(f"{APP}/dashboard?view=map", wait_until="load")
        page.locator("[data-colour=exposure]").wait_for(timeout=60000)
        page.locator("[data-colour=exposure]").click(); page.wait_for_timeout(800)
        check("the map coloured by exposure, its legend", page.locator(".maplegend").inner_text().count("Harsh") == 1 and "last 12 months" in page.locator(".maplegend").inner_text())
        page.screenshot(path="/out/fleet-exposure-map.png")
        check(f"no page errors ({errors})", not errors)
        b.close()
finally:
    for k, val in saved.items():
        if val is None:
            DB.execute("delete from records where kind = 'installation' and id = %s", (k,))
        else:
            put("installation", k, val)
    for i in IDS.values():
        DB.execute("delete from records where kind = 'assets' and id = %s", (i,))
    for t in ("env_days", "env_events", "env_cells", "env_forecasts"):
        DB.execute(f"delete from {t} where cell = any(%s)", (CELLS,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
