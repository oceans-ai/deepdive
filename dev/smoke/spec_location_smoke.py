"""An asset's Specification (Details: subclass, the client's class, a structure's parts saved with the page's one Save),
standards by subclass (functions/src/standards-applied.ts referenceFor; frontend models/subclasses.ts) and picking a
place on a map (shared/location-picker.ts), on made-up records:

  - the library's tank profile: its atmospheric standards for atmospheric tanks only, API 510 for pressurised ones;
  - a new inspection of a sphere starts with API 510 and not API 653, of a fixed-roof tank the other way round, of a
    tank whose subclass isn't given with both; a standard not for its subclass can still be chosen;
  - Details: no "Equipment class" fold-out; Specification with the class's subclasses to pick from, the client's class;
    a jacket's structure saved by the page's Save; the inspection form offers a sphere's standards only;
  - Pick on map (Details, a site's form): an address searched (the geocoder answered by the test, nothing leaves the
    machine), its first result pinned, the pin moved by a click, "Use this place": the latitude and longitude and, as
    the location was empty, the address; saved.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/spec_location_smoke.py"
"""
import json, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"sl{int(time.time()) % 100000}"
PROFILE = f"example.com__{RUN}-tank__v1"
SPH, ROOF, TANK, JK = f"{RUN}-sph", f"{RUN}-roof", f"{RUN}-tank", f"{RUN}-jk"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def wait(fn, seconds=20, step=0.5):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return fn()


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": AO[0],
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]


def api(method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=120)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {"text": r.text[:200]}


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
codes = lambda p: [s["code"] for s in (get("projects", p) or {}).get("standards") or []]
made = []

# the geocoder, answered here (Nominatim's shapes)
FOUND = [{"lat": "55.4660", "lon": "8.4520", "display_name": "Made-up harbour road 1, Esbjerg, Denmark", "boundingbox": ["55.4650", "55.4670", "8.4500", "8.4540"]},
         {"lat": "55.4700", "lon": "8.4600", "display_name": "Made-up second result, Esbjerg", "boundingbox": ["55.4690", "55.4710", "8.4590", "8.4610"]}]
PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000" "1f15c4890000000d49444154789c6360000002000100" "05fe02fea7d6a5c10000000049454e44ae426082")


def fake_world(page, asked):
    def geocode(route):
        url = route.request.url
        asked.append(url)
        body = FOUND if "/search" in url else {"display_name": "Made-up reverse address, Esbjerg"}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(body))
    page.route("**/nominatim.openstreetmap.org/**", geocode)
    page.route("**/tile.openstreetmap.org/**", lambda r: r.fulfill(status=200, content_type="image/png", body=PNG))


try:
    lib = db.execute("select data from records where kind = 'profile_library' and data->>'key' = 'atmospheric-storage-tank' order by (data->>'version')::int desc limit 1").fetchone()[0]
    only = {r["code"]: r.get("subclasses") for r in lib["references"]}
    check(f"the library's tank profile v{lib['version']}: API 653 for atmospheric tanks ({only.get('API 653')}), API 510 for pressurised ({only.get('API 510')})",
          "Fixed roof (atmospheric)" in (only.get("API 653") or []) and "Sphere (pressurised)" not in (only.get("API 653") or [])
          and only.get("API 510") == ["Sphere (pressurised)", "Bullet (pressurised)"] and only.get("ISO 12944") is None)
    put("asset_profiles", PROFILE, {"domain": "example.com", "key": f"{RUN}-tank", "version": 1, "status": "active", "title": "Made-up tank profile",
                                    "assetClasses": ["storage-tank"], "references": lib["references"], "components": [],
                                    "severityScale": {"name": "Made-up", "levels": [{"level": 1, "label": "Minor", "condition": "minor"}]}, "defectClasses": []})
    base = {"domain": "example.com", "siteId": "demo-site-1", "users": [AO[1]], "createdBy": AO[1], "deleted": False}
    put("assets", SPH, {**base, "assetName": f"Made-up sphere {RUN}", "assetClass": "storage-tank", "eqSubClass": "Sphere (pressurised)"})
    put("assets", ROOF, {**base, "assetName": f"Made-up roof tank {RUN}", "assetClass": "storage-tank", "eqSubClass": "Fixed roof (atmospheric)"})
    put("assets", TANK, {**base, "assetName": f"Made-up tank {RUN}", "assetClass": "storage-tank"})
    put("assets", JK, {**base, "assetName": f"Made-up jacket {RUN}", "assetClass": "jacket"})
    time.sleep(2)
    prof = {"id": PROFILE, "key": f"{RUN}-tank", "version": 1, "title": "Made-up tank profile"}
    new = lambda aid, **b: api("POST", f"/v1/assets/{aid}/inspections", {"name": f"Survey {RUN}", "inspectionDate": "2026-11-20", "profile": prof, "classes": [], **b})

    print("Standards by subclass")
    out = {}
    for aid in (SPH, ROOF, TANK):
        s, b = new(aid); made.append(b.get("id")); out[aid] = codes(b.get("id"))
    check(f"a sphere: API 510, not the atmospheric ones ({out[SPH]})", "API 510" in out[SPH] and not {"API 653", "EEMUA 159", "EN 14015"} & set(out[SPH])
          and "ISO 12944" in out[SPH])
    check(f"a fixed-roof tank: API 653, not API 510 ({out[ROOF]})", "API 653" in out[ROOF] and "EEMUA 159" in out[ROOF] and "API 510" not in out[ROOF])
    check(f"a tank whose subclass isn't given: both ({out[TANK]})", "API 653" in out[TANK] and "API 510" in out[TANK])
    s, _ = api("PATCH", f"/v1/inspections/{made[1]}", {"standards": ["API 653", "API 510"]})
    check(f"one not for its subclass can still be chosen ({s}, {codes(made[1])})", s == 200 and "API 510" in codes(made[1]))

    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, AO[0], wait_ms=2500, viewport={"width": 1440, "height": 1100})
        asked = []
        fake_world(page, asked)
        try:
            print("Details › Specification")
            page.goto(f"{APP}/dashboard/assets/{ROOF}/details", wait_until="load")
            spec = page.locator("[data-part=specification]")
            check("a Specification section, no Equipment class fold-out", wait(lambda: spec.count() == 1, 30) and page.get_by_role("button", name="Equipment class").count() == 0)
            sub = spec.locator("[data-part=asset-subclass]")
            opts = page.locator("datalist#subclasses option").evaluate_all("els => els.map(e => e.value)")
            check(f"its subclass, and the class's to pick from ({sub.input_value()!r}; {len(opts)} offered)", sub.input_value() == "Fixed roof (atmospheric)"
                  and "Sphere (pressurised)" in opts and len(opts) == 6)
            sub.fill("Sphere (pressurised)")
            spec.locator("[data-part=asset-client-class]").fill("TK-SPH")
            page.locator("button.save-button[type=submit]").click()
            check("saved", wait(lambda: (get("assets", ROOF) or {}).get("eqSubClass") == "Sphere (pressurised)" and get("assets", ROOF).get("eqClass") == "TK-SPH", 15))
            page.screenshot(path="/out/spec-section.png", full_page=True)

            print("The inspection form")
            page.goto(f"{APP}/dashboard/assets/{SPH}/inspections/new", wait_until="load")
            st = page.locator("[data-part=standards-applied] [data-standard]")
            wait(lambda: st.count() > 0, 40)
            listed = st.evaluate_all("els => els.map(e => e.dataset.standard)")
            check(f"a sphere's standards only ({listed})", "API 510" in listed and "API 653" not in listed and "EEMUA 159" not in listed)
            hint = page.locator("[data-part=standards-from]")
            check(f"it says so ({hint.inner_text()[-60:]!r})", "for a sphere (pressurised)" in hint.inner_text())

            print("A jacket's structure saved with the page")
            page.goto(f"{APP}/dashboard/assets/{JK}/details", wait_until="load")
            sb = page.locator("[data-part=specification] [data-part=jacket-setup] [data-part=jacket-seabed]")
            check("the jacket inside Specification, no Save of its own", wait(lambda: sb.count() == 1, 30) and page.locator("[data-act=jacket-save]").count() == 0)
            sb.fill("-61")
            page.locator("button.save-button[type=submit]").click()
            check("the page's Save saved it", wait(lambda: ((get("assets", JK) or {}).get("jacket") or {}).get("seabed") == -61, 15))

            print("Pick on map")
            page.goto(f"{APP}/dashboard/assets/{TANK}/details", wait_until="load")
            btn = page.locator("[data-act=pick-place]")
            check("Details offers Pick on map", wait(lambda: btn.count() == 1, 30))
            btn.click()
            dlg = page.locator("app-location-picker")
            wait(lambda: dlg.count() == 1, 10)
            dlg.locator("[data-part=place-search]").fill("Esbjerg harbour")
            dlg.locator("[data-act=place-search]").click()
            res = dlg.locator("[data-part=place-results] button")
            n = wait(lambda: res.count() == 2 and 2, 10)
            check(f"the address searched: {n or res.count()} results", n == 2 and any("/search" in u and "Esbjerg" in u for u in asked))
            lat = dlg.locator("[data-part=place-lat]")
            check(f"its first result pinned ({lat.input_value()})", wait(lambda: lat.input_value() == "55.466", 5))
            page.wait_for_timeout(600)
            page.screenshot(path="/out/location-picker.png")
            box = dlg.locator("[data-part=place-map]").bounding_box()
            page.mouse.click(box["x"] + box["width"] * 0.7, box["y"] + box["height"] * 0.4)
            moved = wait(lambda: lat.input_value() not in ("", "55.466") and lat.input_value(), 5)
            check(f"the pin moved by a click ({moved})", bool(moved))
            dlg.locator("[data-act=place-use]").click()
            check("closed", wait(lambda: dlg.count() == 0, 10))
            check("the reverse lookup asked once, for the clicked place", sum("/reverse" in u for u in asked) == 1)
            la = page.locator("input[name=latitude]").input_value()
            loc = page.locator("input[name=location]").input_value()
            check(f"the form has its place ({la}) and, as it had none, its address ({loc!r})", la and abs(float(la) - float(moved)) < 1e-6
                  and loc == "Made-up reverse address, Esbjerg")
            page.locator("button.save-button[type=submit]").click()
            a = wait(lambda: (lambda x: x if x.get("latitude") else None)(get("assets", TANK) or {}), 15) or {}
            check(f"saved ({a.get('latitude')}, {a.get('longitude')}, {a.get('location')!r})", abs(float(a.get("latitude") or 0) - float(moved)) < 1e-6
                  and a.get("location") == "Made-up reverse address, Esbjerg")
            page.goto(f"{APP}/dashboard/sites/demo-site-1/edit", wait_until="load")
            check("a site's form offers it too", wait(lambda: page.locator("[data-act=pick-place]").count() == 1, 30))
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            page.screenshot(path="/out/spec-location-failed.png", full_page=True)
            raise
        finally:
            b.close()
finally:
    for pid in made:
        if pid:
            db.execute("delete from records where kind in ('projects', 'tags', 'audit') and (id = %s or data->>'projectId' = %s)", (pid, pid))
    db.execute("delete from records where kind = 'assets' and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind = 'asset_profiles' and id = %s", (PROFILE,))

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
