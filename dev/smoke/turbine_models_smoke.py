"""A wind turbine's model from its sizes and drone photos placed on it (step D1: functions/src/api/turbine-models.ts,
services/photogrammetry/turbine), end to end on the dev stack with made-up data only: a made-up turbine and a made-up
inspection flight round its blades (dev/smoke/turbine_photos_gen.py: the photos drawn from the model, with what a DJI
drone records in them and a flight's errors), one finding marked on a photo of blade B.

  - refused: a model for someone who can't edit the asset; sizes out of range; photos from another asset's inspection;
  - Models & drawings (a wind turbine without a model) sends to Details › Turbine: a type picked, its hub height and
    flanges saved (kept on the asset): the model made and tiled; no Turbine maps tab;
  - the data set's photos placed on it from the screen: the rotor's heading, blade A's azimuth and the flight's errors
    found again; the model made again in that pose and tiled; the model drawn over some photos (the check pictures);
  - the finding placed on the model at its place on blade B;
  - its blade, distance from the root and side written into its measurements (D3); a side a person sets is kept;
  - a capture nudged on its check picture (D3): the model's layer moved with the arrow keys, saved: the capture's gimbal
    corrected, the photos placed again with the turbine kept; undone;
  - "Call the next blade A": the letters moved on, the model made again, the finding's blade with them;
  - visits (T1) and photos without GPS (T2): a second inspection of the turbine whose flight has no GPS, a made-up
    photogrammetry model of it (the first flight's cameras in a frame of their own: scaled, tilted, turned, moved, with
    the ground around the turbine as its mesh); its photos placed from the screen through that model: a visit of the
    turbine of its own (the turbine model keeps the first inspection's), blade A's azimuth and the scale found again;
    the turbine drawn over the photogrammetry model where it stands (only one tiled from its mesh);
    the maps take each inspection's; the turbine's sizes changed in Details (PUT /assets/:id/turbine) on both, each
    keeping its pose; deleted with it.

On the host (it makes the photos in the service's image first, then runs itself in Playwright's):
    python3 dev/smoke/turbine_models_smoke.py
"""
import json, math, os, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
try:
    import psycopg  # noqa: F401
    from playwright.sync_api import sync_playwright
except ImportError:
    root = os.path.abspath(os.path.join(HERE, '..', '..'))
    gen = os.path.expanduser('~/bakeoff-data/shots/turbine-gen')
    os.makedirs(gen, exist_ok=True)
    uid = f'{os.getuid()}:{os.getgid()}'
    if subprocess.call(['docker', 'run', '--rm', '-u', uid, '--entrypoint', 'python3', '-e', 'PYTHONPATH=/svc/lib:/svc/app',
                        '-v', f'{root}/services/photogrammetry:/svc/app:ro', '-v', f'{root}/dev/smoke:/smoke:ro', '-v', f'{gen}:/out',
                        'deepdive-dev-photogrammetry', '/smoke/turbine_photos_gen.py']):
        sys.exit(1)
    out = os.path.expanduser('~/bakeoff-data/shots/api')
    sys.exit(subprocess.call(['docker', 'run', '--rm', '--network', 'host', '--ipc=host', '-v', f'{root}/dev/smoke:/smoke:ro', '-v', f'{out}:/out',
                              '-v', f'{gen}:/gen:ro', 'mcr.microsoft.com/playwright/python:v1.49.0-noble', 'bash', '-c',
                              "pip install -q playwright==1.49.0 requests boto3 numpy 'psycopg[binary]==3.2.3' && python /smoke/turbine_models_smoke.py"]))

sys.path.insert(0, "/smoke")
import requests  # noqa: E402
from stack import PEOPLE, api, ensure_person, open_signed_in, remove_person, s3_delete_prefix, s3_get, s3_put, sign_in  # noqa: E402

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"tm{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P, OTHER, P2, P3 = f"{RUN}-wtg", f"{RUN}-p1", f"{RUN}-other", f"{RUN}-p2", f"{RUN}-p3"
SET, SET2, SET3 = f"projects/{P}/folders/{RUN}-set", f"projects/{P2}/folders/{RUN}-set2", f"projects/{P3}/folders/{RUN}-set3"
OUTSIDER = f"tm-outsider-{RUN}@example.com"
APP = "http://localhost:4200"
truth = json.load(open("/gen/truth.json"))
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())
models_of = lambda: [r[0] for r in db.execute("select id from records where kind = 'models' and data->>'assetId' = %s and coalesce(data->>'deleted', 'false') <> 'true'", (ASSET,)).fetchall()]


def wait(cond, secs, step=2):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = cond()
        except Exception:
            v = None
        if v: return v
        time.sleep(step)
    return None


def angdiff(a, b):
    return abs((a - b + 180) % 360 - 180)


def clear_toasts(page):
    """Pop-ups (a task finished, an error) said and taken away: they can lie over a button."""
    said = page.locator(".overlay-container .dd-toast__body").all_inner_texts()
    if said:
        print("  (pop-ups: " + " | ".join(t.replace("\n", " ")[:120] for t in said) + ")", flush=True)
    page.evaluate("document.querySelectorAll('.overlay-container > *').forEach(e => e.remove())")


def done(block):
    return lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)((get("models", M) or {}).get(block) or {})


M = None
try:
    site = truth["site"]
    put("assets", ASSET, {"assetName": f"Made-up WTG {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "wind-turbine", "latitude": site["lat"], "longitude": site["lon"], "users": [A], "createdBy": A, "deleted": False})
    put("assets", OTHER, {"assetName": f"Made-up other {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    for pid, aid in ((P, ASSET), (P2, OTHER)):
        put("projects", pid, {"name": f"Made-up blade survey {RUN}{'' if pid == P else ' (other)'}", "domain": "example.com", "ownerOrg": "example.com", "assetId": aid,
                              "inspectionDate": "2026-11-16", "deleted": False, "methods": ["visual"], "projectType": "visual",
                              "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", SET, {"projectId": P, "name": "Blade flight", "dataType": "rgb"})
    put("datasets", SET2, {"projectId": P2, "name": "Other flight", "dataType": "rgb"})
    img_id = {}
    for i, f in enumerate(sorted(os.listdir("/gen/photos"))):
        key, med = f"images/projects/{RUN}/{f}", f"images/projects/{RUN}/medium/{f}"
        s3_put(key, open(f"/gen/photos/{f}", "rb").read(), "image/jpeg")
        s3_put(med, open(f"/gen/medium/{f}", "rb").read(), "image/jpeg")
        img_id[f] = f"{RUN}-i{i}"
        put("images", img_id[f], {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": SET, "fileUrl": key, "mediumFileUrl": med, "fileName": f,
                                  "type": "image/jpeg", "deleted": False, "mediumFileSize": {"width": 1280, "height": 960}, "originalFileSize": {"width": 2000, "height": 1500}})
    fi = truth["finding"]
    u, v = fi["medium"]
    put("findings", f"{RUN}-f0", {"projectId": P, "assetId": ASSET, "domain": "example.com", "imageId": img_id[fi["image"]], "evidenceId": f"{RUN}-e0", "kind": "visual",
                                  "defectClass": "Made-up erosion", "severity": 2, "status": "open",
                                  "geometry": {"shape": "rectangle", "points": [u - 8, v - 8, u + 8, v - 8, u + 8, v + 8, u - 8, v + 8]},
                                  "createdAt": {"$time": "2026-11-16T10:00:00Z"}})
    print(f"Set up: {len(img_id)} made-up photos, a finding on {fi['image']} (blade B, {fi['distanceFromRoot']:.1f} m from the root)")

    tok = sign_in("tester@example.com")
    print("Refused")
    ensure_person(OUTSIDER)
    s, _ = api(sign_in(OUTSIDER, "made-up-pass-1"), "POST", f"/assets/{ASSET}/turbine-models", {"spec": {"rotorDiameter": 110, "hubHeight": 95}})
    check(f"a model for someone who can't edit the asset ({s})", s in (403, 404))
    s, d = api(tok, "POST", f"/assets/{ASSET}/turbine-models", {"spec": {"rotorDiameter": 900, "hubHeight": 95}})
    check(f"a rotor of 900 m ({s}: {d.get('message')})", s == 400 and "rotorDiameter" in (d.get("message") or ""))
    s, d = api(tok, "POST", f"/assets/{ASSET}/turbine-models", {"spec": {"hubHeight": 95}})
    check(f"no rotor size ({s})", s == 400)
    check("nothing made", not models_of())

    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader"])
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1000})
        print("Made from the asset's Details")
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load")
        three = page.locator("button", has_text="3D model").first
        wait(lambda: three.count() == 1, 30, 1)
        three.click()
        hint = page.locator("[data-part=turbine-in-details]")
        check("Models & drawings sends a turbine without a model to its Details", wait(lambda: hint.count() == 1, 20, 1)
              and page.locator("[data-act=make-turbine-open]").count() == 0 and page.locator("[data-view=blades]").count() == 0)
        hint.locator("a").click()
        setup = page.locator("[data-part=turbine-setup]")
        check("Details › Turbine", wait(lambda: setup.count() == 1 and setup.locator("[data-part=turbine-type]").count() == 1, 20, 1))
        setup.locator("[data-part=turbine-type]").select_option(label="Vestas V110")
        check("the type gives the rotor", setup.locator("[data-part=rotor]").input_value() == "110")
        setup.locator("[data-part=hub]").fill("95")
        setup.locator("[data-part=tower-flanges]").fill("30, 62")
        page.locator("button.save-button[type=submit]").click()
        mid = wait(lambda: (models_of() or [None])[0], 30, 1)
        M = mid
        rec = get("models", M) or {}
        check(f"made: {rec.get('title')!r}, kind {rec.get('kind')}, standing at the asset's place", rec.get("kind") == "turbine" and rec.get("title") == "Vestas V110 from its sizes"
              and rec.get("turbine", {}).get("site") == {"lat": site["lat"], "lon": site["lon"]})
        # the save sets the tower once the model is made (the record appears a moment before)
        tw = wait(lambda: ((get("models", M) or {}).get("turbine", {}).get("tower") or {}).get("flanges"), 60, 1)
        a_t = (get("assets", ASSET) or {}).get("turbine") or {}
        check(f"the turbine's facts kept on the asset: {a_t.get('type')}, {a_t.get('sizes')}, its model's tower flanges {tw}",
              a_t.get("type") == "Vestas V110" and a_t.get("sizes") == {"rotorDiameter": 110, "hubHeight": 95} and tw == [30, 62])
        t = wait(done("tiling"), 600, 3) or {}
        check(f"tiled ({t.get('status')}, {t.get('engine')}, {t.get('error') or ''})", t.get("status") == "ready")
        status = page.locator("[data-part=turbine-model-status]")
        check(f"Details says its model: {status.inner_text()!r}" if status.count() else "Details says its model",
              wait(lambda: status.count() == 1 and "Vestas V110 from its sizes" in status.inner_text(), 30, 1))
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models", wait_until="load")
        three = page.locator("button", has_text="3D model").first
        wait(lambda: three.count() == 1, 30, 1)
        three.click()
        page.wait_for_timeout(3000)
        spec_line = page.locator("[data-part=turbine-spec]")
        check(f"its line: {spec_line.inner_text()[:90]!r}" if spec_line.count() else "its line", wait(lambda: spec_line.count() == 1 and "rotor 110 m" in spec_line.inner_text(), 30, 1))

        print("Photos placed from the screen")
        s, d = api(tok, "POST", f"/models/{M}/turbine/photos", {"dataSet": SET2})
        check(f"refused: photos from another asset's inspection ({s})", s == 400)
        page.locator("[data-part=turbine-place]").click()
        form = page.locator("[data-part=turbine-place-form]")
        wait(lambda: form.count() == 1, 10, 0.5)
        sel = form.locator("select").first
        sel.select_option(label=f"Made-up blade survey {RUN}")
        setsel = page.locator("[data-part=turbine-place-set]")
        wait(lambda: setsel.locator("option").count() >= 2, 15, 0.5)
        setsel.select_option(label="Blade flight")
        clear_toasts(page)
        page.locator("[data-act=turbine-place-go]").click()
        c = wait(done("cameras"), 600, 3) or {}
        check(f"placed: {c.get('status')} {c.get('error') or ''}, {c.get('count')} cameras", c.get("status") == "ready" and c.get("count") == len(img_id))
        rec = get("models", M) or {}
        fit = rec.get("turbine", {}).get("fit") or {}
        pose, fs, q = fit.get("pose") or {}, fit.get("site") or {}, fit.get("quality") or {}
        err = truth["errors"]
        check(f"the rotor's heading {pose.get('yaw')}° (made {truth['pose']['yaw']}°), blade A {pose.get('azimuth')}° ({truth['pose']['azimuth']}°)",
              angdiff(pose.get("yaw", 0), truth["pose"]["yaw"]) < 2 and angdiff(pose.get("azimuth", 0), truth["pose"]["azimuth"]) < 2)
        check(f"the flight's errors: GPS ({fs.get('east')}, {fs.get('north')}) of ({err['east']}, {err['north']}), take-off {fs.get('up')} of {err['up']}, "
              f"compass {fs.get('yawBias')} of {err['yawBias']}", abs(fs["east"] - err["east"]) < 0.6 and abs(fs["north"] - err["north"]) < 0.6
              and abs(fs["up"] - err["up"]) < 0.6 and abs(fs["yawBias"] - err["yawBias"]) < 0.8)
        check(f"{q.get('onModel')} of {q.get('photos')} look at the model ({q.get('medianMissDeg')}° off); by part {q.get('byPart')}",
              q.get("onModel", 0) >= 0.9 * len(img_id) and all(q.get("byPart", {}).get(k, 0) > 10 for k in "ABC"))
        t = wait(lambda: (lambda r: r.get("tiling") if r.get("tiling", {}).get("status") in ("ready", "failed")
                          and abs((r.get("turbine", {}).get("spec") or {}).get("yaw", 0) - pose.get("yaw", -1)) < 0.01 else None)(get("models", M) or {}), 600, 3) or {}
        check(f"made again in that pose and tiled ({t.get('status')})", t.get("status") == "ready")
        tok = sign_in("tester@example.com")
        s, ck = api(tok, "GET", f"/models/{M}/turbine/checks")
        urls = [k["url"] for k in ck.get("checks") or []]
        got = requests.get(urls[0], timeout=30) if urls else None
        check(f"the model drawn over {len(urls)} photos ({', '.join(k['part'] for k in ck.get('checks') or [])}), a picture {got.headers.get('content-type') if got else None}",
              len(urls) >= 3 and got is not None and got.status_code == 200 and got.headers.get("content-type", "").startswith("image/jpeg"))

        print("The finding on the model")
        f3 = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") and (x.get("finishedAt") or 0) else None)((get("models", M) or {}).get("findings3d") or {}), 300) or {}
        s, r = api(tok, "GET", f"/models/{M}/findings")
        placed = r.get("placed") or []
        P0 = fi["point"]
        want = [P0[0], -P0[2], P0[1]]            # the viewer's frame (Obj2Tiles: x, -z, y)
        dist = math.dist(placed[0]["point"], want) if placed else None
        check(f"placed: {len(placed)}, {dist if dist is None else round(dist, 2)} m from its place on blade B (the blade's middle line; the mark on its surface)",
              len(placed) == 1 and dist is not None and dist < 1.5)
        w = (placed[0].get("where") or {}) if placed else {}
        check(f"where it is on the turbine: blade {w.get('blade')}, {w.get('distanceFromRoot')} m from the root (made {fi['distanceFromRoot']:.1f}), {w.get('bladeSide')}",
              w.get("part") == "blade" and w.get("blade") == fi["blade"] and abs(w.get("distanceFromRoot", -9) - fi["distanceFromRoot"]) < 1.5
              and w.get("bladeSide") == "Pressure side")
        # F4a part 2e: where the turbine's parts are in each photo (AI looks only there)
        rg = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)((get("models", M) or {}).get("regions3d") or {}), 300) or {}
        doc = json.loads(s3_get(rg["path"])) if rg.get("status") == "ready" else {}
        ims = doc.get("images") or {}
        mine = ims.get(img_id[fi["image"]], {}).get("parts") or {}
        cx, cy = fi["medium"]
        on_b = any(min(r[0::2]) - 12 <= cx <= max(r[0::2]) + 12 and min(r[1::2]) - 12 <= cy <= max(r[1::2]) + 12 for r in mine.get(f"blade-{fi['blade']}", []))
        check(f"its parts seen in each photo ({rg.get('status')} {rg.get('error') or ''}: {rg.get('inView')} of {rg.get('images')} photos show it); "
              f"the finding's photo shows {sorted(mine)}, the finding on blade {fi['blade']}'s",
              rg.get("status") == "ready" and len(ims) == len(img_id) and (rg.get("inView") or 0) >= 0.9 * len(img_id) and on_b)
        put("tags", f"{RUN}-classes", {"projectId": P, "tags": [{"id": "c1", "tag": "Leading edge erosion", "profileClassKey": "leading-edge-erosion",
                                                                "levels": [{"level": 1, "label": "Monitor", "condition": "minor"}], "status": "active"}]})
        s, d = api(tok, "POST", f"/inspections/{P}/detect", {"scope": "all"})
        run = wait(lambda: (lambda r: r if r and r.get("status") in ("ready", "failed") else None)(get("ai_runs", d.get("runId"))), 900, 3) or {}
        check(f"a detection run looks only at the turbine in its photos ({s}, {run.get('status')}: {run.get('regions')})",
              run.get("status") == "ready" and (run.get("regions") or {}).get("model", 0) == rg.get("inView") and (run.get("regions") or {}).get("whole", 1) == 0)
        tok = sign_in("tester@example.com")      # the run above outlasts a sign-in
        s, bm = api(tok, "GET", f"/assets/{ASSET}/blade-map?inspection={P}")
        it = (bm.get("items") or [{}])[0]
        check(f"on the blade map ({s}): {it.get('ref')} on blade {it.get('blade')} from {it.get('source')}", s == 200 and len(bm.get("items") or []) == 1
              and it.get("blade") == fi["blade"] and it.get("source") == "model")
        # D3: the place written into the finding's measurements, a person's value kept
        fv = wait(lambda: (lambda f: f if (f.get("valuesFrom") or {}).get("blade") else None)(get("findings", f"{RUN}-f0") or {}), 30, 1) or {}
        vals, src = fv.get("values") or {}, fv.get("valuesFrom") or {}
        check(f"written into its measurements: {vals} from {src}", vals.get("blade") == fi["blade"] and abs(vals.get("distanceFromRoot", -9) - fi["distanceFromRoot"]) < 1.5
              and vals.get("bladeSide") == "Pressure side" and src.get("blade") == "model" and src.get("distanceFromRoot") == "model"
              and not fv.get("updatedAt") and fv.get("rev") in (None, 1))
        s, _ = api(tok, "PATCH", f"/findings/{RUN}-f0", {"values": {"bladeSide": "Suction side"}})
        fv = get("findings", f"{RUN}-f0") or {}
        check(f"a person's side ({s}) is theirs: {fv.get('valuesFrom')}", s == 200 and "bladeSide" not in (fv.get("valuesFrom") or {})
              and (fv.get("values") or {}).get("bladeSide") == "Suction side")
        page.reload(wait_until="load")
        three = page.locator("button", has_text="3D model").first
        wait(lambda: three.count() == 1, 30, 1)
        three.click()
        photos_line = page.locator("[data-part=turbine-photos]")
        wait(lambda: photos_line.count() == 1 and "look at the model" in photos_line.inner_text(), 40, 1)
        check(f"the photos' line: {photos_line.inner_text()[:110]!r}" if photos_line.count() else "the photos' line",
              photos_line.count() == 1 and "Photos placed" in photos_line.inner_text())
        thumbs = page.locator("[data-part=turbine-checks] img")
        check(f"{thumbs.count()} check pictures shown", wait(lambda: thumbs.count() >= 3, 20, 1))
        page.wait_for_timeout(6000)
        page.screenshot(path="/out/turbine-model.png")
        thumbs.first.click()
        page.wait_for_timeout(800)
        page.screenshot(path="/out/turbine-check.png")
        page.locator(".big").click()

        print("A capture nudged by hand (D3)")
        tok = sign_in("tester@example.com")
        s, ck = api(tok, "GET", f"/models/{M}/turbine/checks")
        k0 = next((k for k in ck.get("checks") or [] if k.get("layer")), {})
        lay = requests.get(k0["layer"], timeout=30) if k0.get("layer") else None
        check(f"a check picture has the model on a clear layer ({lay.headers.get('content-type') if lay else None}) over its photo", bool(lay) and lay.status_code == 200
              and lay.headers.get("content-type") == "image/png" and bool(k0.get("photo")) and k0.get("fx"))
        fit0 = (get("models", M) or {}).get("turbine", {}).get("fit") or {}
        s, r = api(tok, "POST", f"/models/{M}/turbine/nudge", {"photo": k0.get("name"), "dx": 0.9, "dy": 0})
        check(f"refused: a nudge of most of the picture ({s})", s == 400)
        # the screen: the nudge view, the model moved with the arrow keys, saved
        page.locator("[data-part=turbine-checks] button").first.click()
        page.locator("[data-act=turbine-nudge]").click()
        stage = page.locator("[data-part=turbine-nudge-view] .stage")
        wait(lambda: stage.count() == 1, 10, 0.5)
        stage.focus()
        for _ in range(3): page.keyboard.press("Shift+ArrowRight")
        page.wait_for_timeout(300)
        page.screenshot(path="/out/turbine-nudge.png")
        page.locator("[data-act=turbine-nudge-save]").click()
        nd = wait(lambda: (lambda t: t if t.get("nudges") else None)((get("models", M) or {}).get("turbine") or {}), 20, 1) or {}
        n0 = (nd.get("nudges") or [{}])[0]
        check(f"saved from the screen: its capture ({len(n0.get('names') or [])} photos) turned {n0.get('yaw')}° (the model moved right: the camera was turned left)",
              n0.get("yaw") is not None and -3 < n0["yaw"] < 0 and abs(n0.get("pitch", 9)) < 0.05)
        c2 = wait(done("cameras"), 300) or {}
        fit1 = (get("models", M) or {}).get("turbine", {}).get("fit") or {}
        check(f"placed again ({c2.get('status')}) with the turbine kept where it was: {fit1.get('pose')} (was {fit0.get('pose')})",
              c2.get("status") == "ready" and fit1.get("pose") == fit0.get("pose") and fit1.get("site") == fit0.get("site") and fit1.get("at") != fit0.get("at"))
        tok = sign_in("tester@example.com")
        s, ck = api(tok, "GET", f"/models/{M}/turbine/checks")
        check(f"its check picture shown first, marked nudged ({[k.get('nudged') for k in ck.get('checks') or []][:3]}), {ck.get('nudges')} capture nudged",
              (ck.get("checks") or [{}])[0].get("name") == k0.get("name") and (ck.get("checks") or [{}])[0].get("nudged") and ck.get("nudges") == 1)
        f3_at = ((get("models", M) or {}).get("findings3d") or {}).get("finishedAt")
        wait(lambda: (lambda x: x.get("status") == "ready" and x.get("finishedAt") != f3_at)((get("models", M) or {}).get("findings3d") or {}), 180, 2)
        check(f"not made or tiled again for a nudge (tiling {((get('models', M) or {}).get('tiling') or {}).get('status')})",
              ((get("models", M) or {}).get("tiling") or {}).get("status") == "ready")
        tok = sign_in("tester@example.com")
        s, r = api(tok, "POST", f"/models/{M}/turbine/nudge", {"clearAll": True})
        c3 = wait(lambda: (lambda c: c if c.get("status") in ("ready", "failed") and c.get("taskId") == r.get("taskId") else None)((get("models", M) or {}).get("cameras") or {}), 300) or {}
        check(f"the nudges undone ({s}): placed again ({c3.get('status')}), none kept", s == 200 and c3.get("status") == "ready"
              and not (get("models", M) or {}).get("turbine", {}).get("nudges"))
        f3_at = ((get("models", M) or {}).get("findings3d") or {}).get("finishedAt")
        wait(lambda: (lambda x: x.get("status") == "ready" and x.get("finishedAt") != f3_at)((get("models", M) or {}).get("findings3d") or {}), 180, 2)
        page.reload(wait_until="load")
        three = page.locator("button", has_text="3D model").first
        wait(lambda: three.count() == 1, 30, 1)
        three.click()

        print("Which blade is A")
        az0 = (get("models", M) or {}).get("turbine", {}).get("spec", {}).get("azimuth")
        clear_toasts(page)
        page.locator("[data-part=turbine-rename]").click()
        ok = wait(lambda: angdiff(((get("models", M) or {}).get("turbine", {}).get("spec") or {}).get("azimuth", 0), (az0 + 120) % 360) < 0.05, 60, 1)
        check(f"the next blade called A: {az0}° → {((get('models', M) or {}).get('turbine', {}).get('spec') or {}).get('azimuth')}°", ok)
        t = wait(done("tiling"), 600, 3) or {}
        check(f"made and tiled again ({t.get('status')})", t.get("status") == "ready")
        old_blade = vals.get("blade")
        fv = wait(lambda: (lambda f: f if (f.get("values") or {}).get("blade") not in (None, old_blade) else None)(get("findings", f"{RUN}-f0") or {}), 300, 3) or {}
        vals2 = fv.get("values") or {}
        check(f"placed again: its blade {old_blade} → {vals2.get('blade')} (letters moved on), the person's side kept ({vals2.get('bladeSide')})",
              vals2.get("blade") not in (None, old_blade) and vals2.get("bladeSide") == "Suction side" and (fv.get("valuesFrom") or {}).get("blade") == "model")

        print("Another inspection without GPS, through a photogrammetry model (T1, T2)")
        import io, zipfile
        import numpy as np
        put("projects", P3, {"name": f"Made-up revisit {RUN}", "domain": "example.com", "ownerOrg": "example.com", "assetId": ASSET,
                             "inspectionDate": "2026-11-17", "deleted": False, "methods": ["visual"], "projectType": "visual",
                             "people": {A: {"role": "owner", "readonly": False}}})
        put("datasets", SET3, {"projectId": P3, "name": "Revisit flight", "dataType": "rgb"})
        for i, f in enumerate(sorted(img_id)):
            put("images", f"{RUN}-r{i}", {**get("images", img_id[f]), "projectId": P3, "folderPath": SET3})
        # the first flight's cameras (the turbine's frame) in a frame of their own, as photogrammetry without GPS finds them
        cams = json.loads(s3_get((get("models", M) or {})["cameras"]["path"]))
        k, th, tilt = 0.025, math.radians(70), math.radians(20)
        Rz = np.array([[math.cos(th), -math.sin(th), 0], [math.sin(th), math.cos(th), 0], [0, 0, 1]])
        Rx = np.array([[1, 0, 0], [0, math.cos(tilt), -math.sin(tilt)], [0, math.sin(tilt), math.cos(tilt)]])
        Rm, tm = Rx @ Rz, np.array([3.0, -2.0, 1.0])
        for c in cams["cameras"]:
            c["position"] = list(k * Rm @ np.array(c["position"]) + tm)
            c["rotation"] = (np.array(c["rotation"]) @ Rm.T).tolist()
            c.pop("geo", None)
        rng = np.random.default_rng(3)
        g = rng.uniform(-150, 150, (6000, 2))
        ground = (k * (np.c_[g, rng.normal(0, 0.05, len(g))] @ Rm.T)) + tm
        obj = "".join(f"v {x:.5f} {y:.5f} {z:.5f}\n" for x, y, z in ground) + "".join(f"f {i} {i + 1} {i + 2}\n" for i in range(1, len(ground) - 2, 3))
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("odm_texturing/odm_textured_model_geo.obj", obj)
        PG_M = f"{RUN}-pg"
        s3_put(f"models-source/{PG_M}/reconstruction/cameras.json", json.dumps(cams).encode(), "application/json")
        s3_put(f"models-source/{PG_M}/reconstruction/mesh.zip", buf.getvalue(), "application/zip")
        put("models", PG_M, {"assetId": ASSET, "type": "3D", "pipeline": "v2", "title": "Made-up photogrammetry", "projectId": P3, "upAxis": "+z",
                             "tiling": {"status": "waiting"}, "source": {"path": f"models-source/{PG_M}/reconstruction/mesh.zip", "fileName": "mesh.zip"},
                             "reconstruction": {"status": "ready", "dataSet": SET3, "dataSetName": "Revisit flight",
                                                "cameras": {"path": f"models-source/{PG_M}/reconstruction/cameras.json", "count": len(cams["cameras"])}}})
        root0 = get("models", M) or {}
        page.reload(wait_until="load")
        three = page.locator("button", has_text="3D model").first
        wait(lambda: three.count() == 1, 30, 1)
        three.click()
        tab = page.locator("[role=tab]", has_text="Vestas V110")
        wait(lambda: tab.count() == 1, 20, 1)
        tab.click()
        clear_toasts(page)
        page.locator("[data-part=turbine-place-other]").click()
        form = page.locator("[data-part=turbine-place-form]")
        wait(lambda: form.count() == 1, 10, 0.5)
        form.locator("select").first.select_option(label=f"Made-up revisit {RUN}")
        how = page.locator("[data-part=turbine-place-how]")
        check("offered: through the inspection's photogrammetry model", wait(lambda: how.count() == 1 and "photogrammetry" in how.inner_text(), 15, 0.5))
        clear_toasts(page)
        page.locator("[data-act=turbine-place-go]").click()
        V = wait(lambda: next((m for m in models_of() if (get("models", m) or {}).get("visitOf") == M), None), 30, 1)
        vrec = get("models", V) or {}
        check(f"a visit of the turbine for the inspection: {V} (visitOf {vrec.get('visitOf')}, {vrec.get('visitProject')})", V and vrec.get("visitProject") == P3)
        vc = wait(lambda: (lambda c: c if c.get("status") in ("ready", "failed") else None)((get("models", V) or {}).get("cameras") or {}), 900, 3) or {}
        vfit = ((get("models", V) or {}).get("turbine") or {}).get("fit") or {}
        vq, vp = vfit.get("quality") or {}, vfit.get("pose") or {}
        check(f"placed through it: {vc.get('status')} {vc.get('error') or ''}, {vq.get('onModel')} of {vq.get('photos')} on the model ({vq.get('medianMissDeg')}°), "
              f"from {vfit.get('from')}", vc.get("status") == "ready" and vq.get("onModel", 0) >= 0.85 * len(img_id) and (vfit.get("from") or {}).get("modelId") == PG_M)
        check(f"blade A's azimuth {vp.get('azimuth')}° (made {truth['pose']['azimuth']}°), scale {vq.get('scale')} (made {round(1 / k, 2)})",
              angdiff(vp.get("azimuth", 0), truth["pose"]["azimuth"]) < 2.5 and abs((vq.get("scale") or 0) * k - 1) < 0.04)
        root1 = get("models", M) or {}
        check("the turbine model keeps the first inspection's photos and pose", root1["cameras"]["dataSet"] == SET and root1["turbine"]["spec"]["yaw"] == root0["turbine"]["spec"]["yaw"])
        vt = wait(lambda: (lambda t: t if t.get("status") in ("ready", "failed") else None)((get("models", V) or {}).get("tiling") or {}), 600, 3) or {}
        check(f"the visit made in its own pose and tiled ({vt.get('status')})", vt.get("status") == "ready"
              and abs(((get("models", V) or {}).get("turbine", {}).get("spec") or {}).get("azimuth", -1) - vp.get("azimuth", -2)) < 0.01)
        tok = sign_in("tester@example.com")
        # the turbine drawn over the photogrammetry model: in the viewer's frame of an OBJ-tiled model, (x, -z, y);
        # brought back through the made-up frame, its foot is the turbine's and its top the model's height
        s, d = api(tok, "GET", f"/models/{PG_M}/turbine-overlay")
        check(f"no turbine drawn over a model not tiled from its mesh ({s})", s == 409)
        db.execute("""update records set data = data || '{"tiling": {"status": "ready", "engine": "obj2tiles"}}'::jsonb where kind = 'models' and id = %s""", (PG_M,))
        s, d = api(tok, "GET", f"/models/{PG_M}/turbine-overlay")
        ok = s == 200 and d.get("visitId") == V and d.get("projectId") == P3 and d.get("triangles", 0) > 1000
        if ok:
            import base64
            Q = np.frombuffer(base64.b64decode(d["positions"]), dtype=np.float32).reshape(-1, 3).astype(float)
            mesh = np.c_[Q[:, 0], Q[:, 2], -Q[:, 1]]                     # the viewer's frame back to the mesh's
            T = ((mesh - tm) @ Rm) / k                                    # and the made-up frame back to the turbine's
            low = T[T[:, 2] < T[:, 2].min() + 1]
            foot, top = low[:, :2].mean(0), T[:, 2].max()
            vobj = (get("models", V) or {}).get("turbine", {}).get("spec") or {}
            made_top = vobj.get("hubHeight", 0) + vobj.get("rotorDiameter", 0) / 2
            ok = np.linalg.norm(foot) < 1.5 and abs(T[:, 2].min()) < 1.5 and abs(top - made_top) < 2.5
            print(f"    overlay foot {foot.round(2)} m, bottom {T[:, 2].min():.2f} m, top {top:.1f} m (about {made_top:.1f})")
        check(f"the turbine drawn over the photogrammetry model, where it stands ({s}, {d.get('triangles')} triangles)", ok)
        s1, t1 = api(tok, "GET", f"/assets/{ASSET}/tower-map?inspection={P}")
        s3_, t3 = api(tok, "GET", f"/assets/{ASSET}/tower-map?inspection={P3}")
        check(f"each inspection's map on its own visit: {t1.get('modelId')}, {t3.get('modelId')}", s1 == 200 and s3_ == 200 and t1.get("modelId") == M and t3.get("modelId") == V)
        page.reload(wait_until="load")
        three = page.locator("button", has_text="3D model").first
        wait(lambda: three.count() == 1, 30, 1)
        three.click()
        tabs = page.locator("[role=tab]", has_text="Vestas V110")
        check(f"one tab for the turbine ({tabs.count()})", wait(lambda: tabs.count() == 1, 20, 1))
        tabs.click()
        picker = page.locator("[data-part=turbine-visit]")
        check("its inspections to pick from", wait(lambda: picker.count() == 1 and picker.locator("option").count() == 2, 20, 1))
        picker.select_option(label=f"Made-up revisit {RUN}")
        line = page.locator("[data-part=turbine-photos]")
        check(f"the visit shown: {line.inner_text()[:80]!r}" if line.count() else "the visit shown",
              wait(lambda: line.count() == 1 and "through Made-up photogrammetry" in line.inner_text(), 20, 1))
        page.wait_for_timeout(4000)
        page.screenshot(path="/out/turbine-visit.png")
        yaw_v = (get("models", V) or {})["turbine"]["spec"]["yaw"]
        s, r = api(tok, "PUT", f"/assets/{ASSET}/turbine", {"type": "Vestas V110", "sizes": {"rotorDiameter": 110, "hubHeight": 96}})
        r = {"visits": 1 if r.get("made") == "changed" else 0}
        both = wait(lambda: all(((get("models", m) or {}).get("turbine", {}).get("spec") or {}).get("hubHeight") == 96
                                and ((get("models", m) or {}).get("tiling") or {}).get("status") in ("ready", "failed") for m in (M, V)), 600, 3)
        check(f"the turbine's sizes changed on both ({s}, {r.get('visits')} visit), each keeping its pose", both
              and abs((get("models", V) or {})["turbine"]["spec"]["yaw"] - yaw_v) < 0.01
              and abs((get("models", M) or {})["turbine"]["spec"]["yaw"] - root1["turbine"]["spec"]["yaw"]) < 0.01)
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
        tok = sign_in("tester@example.com")
        s, d = api(tok, "DELETE", f"/asset-items/model/{M}")
        check(f"the turbine model deleted ({s} {d.get('message') or ''}), its visit with it", s == 200 and not get("models", M) and not get("models", V))
finally:
    s3_delete_prefix(f"images/projects/{RUN}/")
    for mid in models_of() if ASSET else []:
        s3_delete_prefix(f"models-source/{mid}/")
    db.execute("delete from records where kind = 'models' and data->>'assetId' = %s", (ASSET,))
    db.execute("delete from records where kind in ('images', 'findings', 'evidence') and id like %s", (f"{RUN}-%",))
    db.execute("delete from records where kind in ('tags', 'ai_runs', 'annotations', 'findings') and (id like %s or data->>'projectId' in (%s, %s))", (f"{RUN}-%", P, P3))
    db.execute("delete from records where kind = 'datasets' and (id like %s or id like %s or id like %s)", (f"projects/{P}/%", f"projects/{P2}/%", f"projects/{P3}/%"))
    s3_delete_prefix(f"models-source/{RUN}-pg/")
    db.execute("delete from records where kind in ('projects', 'assets') and id like %s", (f"{RUN}-%",))
    remove_person(OUTSIDER)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
