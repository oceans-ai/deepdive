"""Tags with their own place (step E4; functions/src/environment/tag-places.ts, api/environment.ts; docs/ENVIRONMENT.md),
with a made-up asset in the North Sea and made-up weather (no fetching):

  - a block placed by hand 40 km from its asset gets its own grid cell's weather; one placed from a file in the asset's
    cell; a string under a block takes the block's place; the asset's place for a tag with none above;
  - its cell fetched from then on (env_cells); a weather sensor on the far block first there, not at the asset;
  - severe weather at the far block's cell: an alert on the asset naming the block;
  - places from the georeferenced plant layout (a real local layout, EPSG:2154): each module at its point, the tags
    above at the middle of theirs, hand places kept; put back after;
  - a file naming no such tag refused; the screens: the Conditions "At" choice, the tag's place in the Tags & data map.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/tag_places_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, open_signed_in, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"tp{int(time.time()) % 100000}"
ASSET = f"{RUN}-park"
BA, BB, S1, BC = f"{RUN}-block-a", f"{RUN}-block-b", f"{RUN}-string-a1", f"{RUN}-block-c"
LAYOUT_ASSET = "YRq4JAxD4UJEFHc6xMxV"                      # a real local layout (EPSG:2154), its tags' places put back after
results = []
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
ago = lambda n: time.strftime("%Y-%m-%d", time.gmtime(time.time() - n * 86400))
CELL_A, CELL_B = "540_20", "543_26"                        # the asset's (54.0, 2.0) and the far block's (54.3, 2.6)


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def call(method, path, body=None):
    global owner
    for _ in range(10):
        s, b = api(owner, method, path, body)
        if s == 401:
            owner = sign_in("tester@example.com"); continue
        if s != 429:
            return s, b
        time.sleep(6)
    return s, b


def day_row(cell, temp):
    v = {"temp": [temp] * 24, "wind": [5.0] * 24, "precip": [0.0] * 24}
    DB.execute("""insert into env_days (cell, day, source, quality, data) values (%s, %s, 'open-meteo', 'final', %s)
                  on conflict (cell, day, source) do update set data = excluded.data""", (cell, ago(1), json.dumps({"v": v})))


def temp_of(env):
    d = next((x for x in env.get("days", []) if x["day"] == ago(1)), None)
    return (d or {}).get("s", {}).get("temp", {}).get("mean"), (d or {}).get("from", {}).get("temp")


owner = sign_in("tester@example.com")
saved_env = DB.execute("select data from records where kind = 'installation' and id = 'environment'").fetchone()
sensor = None
try:
    put("installation", "environment", {**(saved_env[0] if saved_env else {}), "mode": "public", "nonCommercial": True})
    put("assets", ASSET, {"assetName": f"Made-up solar park {RUN}", "domain": ORG, "siteId": "demo-site-1", "assetClass": "solar-block", "users": [A], "createdBy": A,
                          "latitude": 54.0, "longitude": 2.0, "deleted": False})
    for i, n, p in ((BA, "Block A", None), (BB, "Block B", None), (S1, "String A1", BA), (BC, "Block C", None)):
        put("asset_tags", i, {"assetId": ASSET, "name": n, "code": n.replace(" ", ""), "parentId": p, "domain": ORG, "deleted": False})
    day_row(CELL_A, 5.0); day_row(CELL_B, 12.0)

    print("Places")
    s, b = call("PUT", f"/tags/{BB}/place", {"lat": 54.31, "lon": 2.62})
    check(f"a block placed by hand ({s}; {b.get('place')})", s == 200 and b["place"]["from"] == "hand")
    s, bad = call("POST", f"/assets/{ASSET}/tag-places", {"csv": "tag,lat,lon\nNoSuchTag,54,2"})
    check(f"a file naming no such tag refused, nothing set ({s}: {bad.get('errors', [{}])[0].get('why')})", s == 400)
    s, b = call("POST", f"/assets/{ASSET}/tag-places", {"csv": "tag,lat,lon\nBlockA,54.012,2.021"})
    check(f"a block placed from a file ({s}; {b.get('set')} set)", s == 200 and b.get("set") == 1)
    s, pl = call("GET", f"/assets/{ASSET}/places")
    own = {t["name"]: t for t in pl.get("tags", [])}
    check(f"the asset's places: its own and its placed tags ({sorted(own)}; Block B its own weather {own.get('Block B', {}).get('ownCell')}, Block A {own.get('Block A', {}).get('ownCell')})",
          set(own) == {"Block A", "Block B"} and own["Block B"]["ownCell"] and not own["Block A"]["ownCell"] and pl["asset"]["cell"] == CELL_A)
    time.sleep(2)
    cells = {r[0] for r in DB.execute("select cell from env_cells where cell in (%s, %s)", (CELL_A, CELL_B)).fetchall()}
    check(f"the far block's cell fetched from now on ({sorted(cells)})", CELL_B in cells)

    print("Weather at each")
    w = lambda tag: call("GET", f"/tags/{tag}/environment?from={ago(2)}&to={ago(0)}")[1]
    eb, es1, ec = w(BB), w(S1), w(BC)
    ea = call("GET", f"/assets/{ASSET}/environment?from={ago(2)}&to={ago(0)}")[1]
    check(f"the far block: its own cell's weather ({temp_of(eb)[0]} °C, cell {eb.get('place', {}).get('cell')}); the asset: its own ({temp_of(ea)[0]} °C)",
          temp_of(eb)[0] == 12.0 and eb["place"]["cell"] == CELL_B and temp_of(ea)[0] == 5.0)
    check(f"a string takes its block's place ({es1.get('place', {}).get('from')}, {es1.get('place', {}).get('tagName')}); a block with none, the asset's ({ec.get('place', {}).get('from')})",
          es1["place"]["from"] == "parent tag" and es1["place"]["tagName"] == "Block A" and ec["place"]["from"] == "asset" and temp_of(ec)[0] == 5.0)
    s, d = call("POST", f"/assets/{ASSET}/sensors", {"name": "Block B thermometer", "measure": "temp", "tagId": BB})
    sensor = d["sensor"]["id"]
    call("POST", f"/sensors/{sensor}/readings", {"readings": [[f"{ago(1)}T{h:02d}:00:00Z", 20.0] for h in range(24)]})
    eb, ea = w(BB), call("GET", f"/assets/{ASSET}/environment?from={ago(2)}&to={ago(0)}")[1]
    check(f"a weather sensor on the far block first there ({temp_of(eb)}), not at the asset ({temp_of(ea)})",
          temp_of(eb)[0] == 20.0 and str(temp_of(eb)[1]).startswith("sensors:") and temp_of(ea)[0] == 5.0)

    print("Alerts")
    DB.execute("""insert into env_events (cell, day, kind, source, ref, severity, peak, unit, hours, details) values (%s, %s, 'storm', 'weather', '', 'severe', 34, 'm/s', 3, %s)
                  on conflict (cell, day, kind, source, ref) do update set severity = excluded.severity""", (CELL_B, ago(1), json.dumps({"label": "Storm"})))
    call("POST", f"/orgs/{ORG}/event-alerts/check", {})
    al = call("GET", f"/assets/{ASSET}/event-alerts")[1].get("alerts", [])
    check(f"severe weather at the far block: an alert naming it ({[a.get('headline') for a in al]})", al and "at Block B" in al[0]["headline"])

    print("From the plant layout")
    before = DB.execute("select count(*) from records where kind = 'asset_tags' and data->>'assetId' = %s and data ? 'place'", (LAYOUT_ASSET,)).fetchone()[0]
    s, r = call("POST", f"/assets/{LAYOUT_ASSET}/tag-places", {"fromLayout": True})
    mod = DB.execute("""select data->'place' from records where kind = 'asset_tags' and data->>'assetId' = %s and data->'plant'->>'level' = 'module' and data ? 'place' limit 1""",
                     (LAYOUT_ASSET,)).fetchone()
    up = DB.execute("""select data->>'name', data->'place' from records where kind = 'asset_tags' and data->>'assetId' = %s and data->'place'->>'from' = 'layout'
                         and not data->'place' ? 'layoutId' limit 1""",
                    (LAYOUT_ASSET,)).fetchone()
    check(f"each tag drawn on it at its point, the tags above at the middle ({s}; {r.get('placed')} placed, {r.get('above')} above; a module at {mod and (round(mod[0]['lat'], 4), round(mod[0]['lon'], 4))}; {up and up[0]})",
          s == 200 and r.get("placed", 0) >= 500 and r.get("above", 0) >= 1 and up and 48.3 < up[1]["lat"] < 48.6 and mod and 48.3 < mod[0]["lat"] < 48.6 and 4.3 < mod[0]["lon"] < 4.7 and before == 0)

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", f"/dashboard/assets/{ASSET}", wait_ms=4000, viewport={"width": 1400, "height": 1100})
        at = page.locator("[data-field=conditions-at]")
        at.wait_for(timeout=30000)
        at.select_option(BB)
        page.wait_for_timeout(2500)
        credit = page.locator("app-asset-conditions .ac__credit", has_text="Grid cell").first.inner_text()
        page.locator("[data-part=at]").scroll_into_view_if_needed(); page.screenshot(path="/out/tag-places-conditions.png", full_page=False)
        check(f"Conditions › At: the far block, its own place ({credit[-90:]!r})", "Block B's own place" in credit)
        page.goto(f"http://localhost:4200/dashboard/assets/{ASSET}/tags")
        page.locator("text=Block B").first.click()
        place = page.locator("[data-part=tag-place]")
        place.wait_for(timeout=30000)
        check(f"Tags & data map: its place and the way to change it ({place.inner_text()[:80]!r})",
              "54.31" in place.inner_text() and place.locator("[data-act=tag-place-set]").count() == 1 and place.locator("[data-act=tag-conditions]").count() == 1)
        page.screenshot(path="/out/tag-places-tag.png", full_page=False)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    if saved_env:
        put("installation", "environment", saved_env[0])
    else:
        DB.execute("delete from records where kind = 'installation' and id = 'environment'")
    DB.execute("update records set data = data - 'place' where kind = 'asset_tags' and data->>'assetId' = %s and data->'place'->>'from' = 'layout'", (LAYOUT_ASSET,))
    if sensor:
        DB.execute("delete from sensor_raw where sensor = %s", (sensor,)); DB.execute("delete from sensor_hours where sensor = %s", (sensor,))
    DB.execute("delete from records where kind in ('sensors', 'asset_tags', 'event_alerts') and data->>'assetId' = %s", (ASSET,))
    DB.execute("delete from records where kind = 'notifications' and data->>'title' like %s", (f"%{RUN}%",))
    DB.execute("delete from records where id = %s", (ASSET,))
    DB.execute("delete from record_changes where id like %s", (f"{RUN}%",))
    for t in ("env_days", "env_events", "env_cells"):
        DB.execute(f"delete from {t} where cell in (%s, %s)", (CELL_A, CELL_B))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
