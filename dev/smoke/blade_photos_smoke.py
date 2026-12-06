"""Zoom grids and where a photo looks on a blade (step D3: functions/src/zoom-grids.ts, functions/src/api/zoom-grids.ts),
on made-up records and made-up pictures: a wind turbine, an inspection with a drone's wide shot followed by a 2 × 2 grid
of zoom shots from the same hover (DJI-style metadata, as exiftool reads it), a wide shot on its own and a phone photo
with no metadata.

  - the grid found: its wide shot, its zoom shots in order, where each lies on the wide shot (from the gimbal's angles
    and the lenses: checked against the same sums done here), a zoom shot's finding drawn on the wide shot;
  - the photos outside grids listed (the lone wide shot, the phone photo);
  - where it looks, said by a person: two points on the blade and their distances from the root. The grid's zoom shots'
    findings get Blade, Distance from root and Blade side from it (marked 'photo'); the model's values replaced, a
    person's kept; a finding moved gets its place again; the phone photo's finding too; on the blade map ('photo');
  - refused: points too close, a distance out of range, someone who can't edit, a sealed inspection;
  - Review › On the turbine: on a zoom shot, its grid's wide shot with its 4 boxes and the finding, a box opening that
    zoom shot in Review; on the phone photo, placed from the screen (two clicks, two distances), its finding placed;
  - the turbine's maps (blade, tower, nacelle) on the Tags & data map.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/blade_photos_smoke.py"
"""
import io, json, math, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_schematic, open_signed_in, remove_person, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"bp{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P = f"{RUN}-wtg", f"{RUN}-p1"
SET = f"projects/{P}/folders/{RUN}-set"
OUTSIDER = f"bp-outsider-{RUN}@example.com"
APP = "http://localhost:4200"
W, H = 1280, 960
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())


def wait(cond, secs, step=0.5):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = cond()
            if v: return v
        except Exception:
            pass
        time.sleep(step)
    return None


# ---- the same sums as zoom-grids.ts, done here: a camera's axes and focal length; a pixel of one seen by another
def camera(yaw, pitch, f35, w=W, h=H):
    y, p = math.radians(yaw), math.radians(pitch)
    fwd = [math.sin(y) * math.cos(p), math.cos(y) * math.cos(p), math.sin(p)]
    right = [math.cos(y), -math.sin(y), 0]
    down = [math.sin(y) * math.sin(p), math.cos(y) * math.sin(p), -math.cos(p)]
    return {"r": [right, down, fwd], "f": math.hypot(w, h) / 2 / (21.633 / f35), "w": w, "h": h}


def across(a, b, u, v):
    x, y = u - a["w"] / 2, v - a["h"] / 2
    d = [x * a["r"][0][i] + y * a["r"][1][i] + a["f"] * a["r"][2][i] for i in range(3)]
    dot = lambda p, q: sum(p[i] * q[i] for i in range(3))
    z = dot(d, b["r"][2])
    return (b["w"] / 2 + b["f"] * dot(d, b["r"][0]) / z) / b["w"], (b["h"] / 2 + b["f"] * dot(d, b["r"][1]) / z) / b["h"]


def along(marks, x, y, aspect=H / W):
    """The distance from the root at (x, y), in proportion along the line through the two marks (as zoom-grids.ts)."""
    a, b = marks
    ux, uy = b["x"] - a["x"], (b["y"] - a["y"]) * aspect
    t = ((x - a["x"]) * ux + (y - a["y"]) * aspect * uy) / (ux * ux + uy * uy)
    return a["d"] + t * (b["d"] - a["d"])


def picture(text, shade):
    im = Image.new("RGB", (W, H), shade)
    d = ImageDraw.Draw(im)
    d.rectangle([600, 40, 680, 920], fill=(235, 235, 235))         # a blade, upright
    d.text((20, 20), text, fill=(255, 255, 255))
    b = io.BytesIO(); im.save(b, "JPEG", quality=70)
    return b.getvalue()


WIDE = {"yaw": 90.0, "pitch": 0.0, "f35": 24.0}
ZOOMS = [(88.5, 1.5), (91.5, 1.5), (88.5, -1.5), (91.5, -1.5)]          # rows top to bottom, left to right
img = {}


def image(key, name, meta, t, shade):
    iid = f"{RUN}-{key}"
    path, med = f"images/projects/{RUN}/{name}", f"images/projects/{RUN}/medium/{name}"
    data = picture(name, shade)
    s3_put(path, data, "image/jpeg"); s3_put(med, data, "image/jpeg")
    md = {**meta, **({"DateTimeOriginal": f"2026:11:17 10:{t // 60:02d}:{t % 60:02d}"} if t is not None else {})}
    put("images", iid, {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": SET, "fileUrl": path, "mediumFileUrl": med, "thumbFileUrl": med,
                        "fileName": name, "type": "image/jpeg", "deleted": False, "mediumFileSize": {"width": W, "height": H},
                        "originalFileSize": {"width": W, "height": H}, "metaData": md})
    put("evidence", f"images_{RUN}-{key}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "source": {"collection": "images", "id": iid}, "kind": "image"})
    img[key] = iid
    return iid


def drone(src, yaw, pitch, f35):
    return {"ImageSource": src, "GimbalYawDegree": yaw, "GimbalPitchDegree": f"{pitch:+.2f}", "GimbalRollDegree": "+0.00",
            "FocalLengthIn35mmFormat": f"{f35:g} mm", "DigitalZoomRatio": 1, "GpsLatitude": 1.3, "GpsLongitude": 103.8, "Model": "Made-up drone"}


n = 0


def finding(key, x, y, cls="Made-up erosion", sev=2, **extra):
    global n
    n += 1
    fid = f"{RUN}-f{n}"
    put("findings", fid, {"projectId": P, "assetId": ASSET, "domain": "example.com", "imageId": img[key], "evidenceId": f"images_{RUN}-{key}", "kind": "visual",
                          "defectClass": cls, "severity": sev, "status": "open", "geometry": {"shape": "rectangle", "points": [x - 10, y - 10, x + 10, y - 10, x + 10, y + 10, x - 10, y + 10]},
                          "createdAt": {"$time": f"2026-11-17T10:{n:02d}:00.000Z"}, **extra})
    return fid


try:
    put("assets", ASSET, {"assetName": f"Made-up WTG {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up blade photos {RUN}", "domain": "example.com", "ownerOrg": "example.com", "assetId": ASSET, "inspectionDate": "2026-11-17",
                        "deleted": False, "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", SET, {"projectId": P, "name": "Blade photos", "dataType": "rgb"})
    image("w", "DJI_20261117100000_0000_W.JPG", drone("WideCamera", WIDE["yaw"], WIDE["pitch"], WIDE["f35"]), 0, (60, 90, 120))
    for i, (yw, pt) in enumerate(ZOOMS):
        image(f"z{i + 1}", f"DJI_20261117100{2 + 2 * i:03d}_{i + 1:04d}_SUPR.JPG", drone("ZoomCamera", yw, pt, 200), 2 + 2 * i, (70, 100, 130))
    image("lone", "DJI_20261117101000_0005_W.JPG", drone("WideCamera", 90, 0, 24), 600, (50, 80, 110))
    image("phone", "IMG_0001.jpg", {}, None, (90, 90, 90))
    f_zoom = finding("z1", 640, 480)                                              # the middle of zoom shot 1
    f_model = finding("z4", 640, 300, values={"blade": "C", "distanceFromRoot": 5}, valuesFrom={"blade": "model", "distanceFromRoot": "model"})
    f_person = finding("z2", 640, 480, values={"blade": "A"})                   # a person's blade
    f_phone = finding("phone", 640, 240, cls="Made-up crack", sev=3)
    tok = sign_in("tester@example.com")
    ensure_person(OUTSIDER)
    tok_out = sign_in(OUTSIDER, "made-up-pass-1")
    wc = camera(**WIDE)

    print("The zoom grid")
    s, r = api(tok, "GET", f"/inspections/{P}/zoom-grids")
    grids = r.get("grids") or []
    g = grids[0] if grids else {}
    check(f"found ({s}): {len(grids)} grid, its wide shot {g.get('wide', {}).get('name')}, {len(g.get('zooms') or [])} zoom shots",
          s == 200 and len(grids) == 1 and g["wide"]["imageId"] == img["w"] and [z["imageId"] for z in g["zooms"]] == [img[f"z{i}"] for i in range(1, 5)])
    worst = 0.0
    for z, (yw, pt) in zip(g.get("zooms") or [], ZOOMS):
        zc = camera(yw, pt, 200)
        want = [v for c in ((0, 0), (W, 0), (W, H), (0, H)) for v in across(zc, wc, *c)]
        worst = max(worst, max(abs(a - b) for a, b in zip(z.get("quad") or [9] * 8, want)))
    q1 = (g.get("zooms") or [{}])[0].get("quad") or []
    check(f"where each zoom shot lies on the wide shot, as worked out here (worst {worst:.5f} of the width); shot 1 top left {q1[:2]}",
          worst < 0.0005 and q1 and q1[0] < 0.5 and q1[1] < 0.5)
    fz = next((f for f in g.get("findings") or [] if f["id"] == f_zoom), {})
    cx = sum(fz.get("points", [0])[0::2]) / max(1, len(fz.get("points", [0])[0::2])); cy = sum(fz.get("points", [0, 0])[1::2]) / max(1, len(fz.get("points", [0, 0])[1::2]))
    want = across(camera(*ZOOMS[0], 200), wc, 640, 480)
    check(f"a zoom shot's finding drawn on the wide shot at ({cx:.4f}, {cy:.4f}) (worked out {want[0]:.4f}, {want[1]:.4f}), {fz.get('ref')}",
          fz and abs(cx - want[0]) < 0.001 and abs(cy - want[1]) < 0.001 and fz.get("evidenceId") == f"images_{RUN}-z1")
    s, ph = api(tok, "GET", f"/inspections/{P}/blade-photos")
    names = sorted(p["name"] for p in ph.get("photos") or [])
    check(f"the photos outside grids ({s}): {names}", s == 200 and names == ["DJI_20261117101000_0005_W.JPG", "IMG_0001.jpg"] and ph.get("total") == 2)
    s, _ = api(tok_out, "GET", f"/inspections/{P}/zoom-grids")
    check(f"refused: someone outside the inspection ({s})", s in (403, 404))

    print("Where it looks, said by a person")
    marks = [{"x": 0.5, "y": 0.9, "d": 10}, {"x": 0.5, "y": 0.1, "d": 30}]       # 10 m near the bottom, 30 m near the top
    for body, why in (({"blade": "B", "marks": [{"x": 0.5, "y": 0.5, "d": 10}, {"x": 0.505, "y": 0.5, "d": 30}]}, "points too close"),
                      ({"blade": "B", "marks": [{"x": 0.5, "y": 0.9, "d": 10}, {"x": 0.5, "y": 0.1, "d": 300}]}, "a distance of 300 m"),
                      ({"blade": "D", "marks": marks}, "blade D")):
        s, r = api(tok, "PUT", f"/images/{img['w']}/blade-place", body)
        check(f"refused: {why} ({s}: {r.get('message')})", s == 400)
    s, _ = api(tok_out, "PUT", f"/images/{img['w']}/blade-place", {"blade": "B", "marks": marks})
    check(f"refused: someone who can't edit ({s})", s in (403, 404))
    s, r = api(tok, "PUT", f"/images/{img['w']}/blade-place", {"blade": "B", "bladeSide": "Pressure side", "marks": marks})
    check(f"the grid's wide shot placed ({s}): {r.get('written')} findings written (the person's blade left)", s == 200 and r.get("written") == 3)
    fv = get("findings", f_zoom) or {}
    want_d = 10 + (0.9 - want[1]) / 0.8 * 20
    v = fv.get("values") or {}
    check(f"a zoom shot's finding: blade {v.get('blade')}, {v.get('distanceFromRoot')} m (worked out {want_d:.1f}), {v.get('bladeSide')}, from {fv.get('valuesFrom')}",
          v.get("blade") == "B" and abs(v.get("distanceFromRoot", -9) - want_d) < 0.15 and v.get("bladeSide") == "Pressure side"
          and fv.get("valuesFrom") == {"blade": "photo", "distanceFromRoot": "photo", "bladeSide": "photo"})
    fm = get("findings", f_model) or {}
    check(f"the model's values replaced: {fm.get('values')} from {fm.get('valuesFrom')}", (fm.get("values") or {}).get("blade") == "B"
          and (fm.get("valuesFrom") or {}).get("distanceFromRoot") == "photo")
    fp = get("findings", f_person) or {}
    check(f"a person's blade kept: {fp.get('values')} from {fp.get('valuesFrom')}", (fp.get("values") or {}).get("blade") == "A"
          and "blade" not in (fp.get("valuesFrom") or {}) and (fp.get("values") or {}).get("distanceFromRoot") is not None)
    # moved up the zoom shot: further from the root
    s, _ = api(tok, "PATCH", f"/findings/{f_zoom}", {"geometry": {"shape": "rectangle", "points": [630, 50, 650, 50, 650, 70, 630, 70]}})
    d2 = ((get("findings", f_zoom) or {}).get("values") or {}).get("distanceFromRoot")
    up = across(camera(*ZOOMS[0], 200), wc, 640, 60)
    want_d2 = 10 + (0.9 - up[1]) / 0.8 * 20
    check(f"moved ({s}): its place again, {d2} m (worked out {want_d2:.1f})", s == 200 and d2 is not None and abs(d2 - want_d2) < 0.15)
    s, r = api(tok, "PUT", f"/images/{img['phone']}/blade-place", {"blade": "C", "marks": [{"x": 0.47, "y": 0.04, "d": 40}, {"x": 0.53, "y": 0.96, "d": 20}]})
    vp = (get("findings", f_phone) or {}).get("values") or {}
    want_p = along([{"x": 0.47, "y": 0.04, "d": 40}, {"x": 0.53, "y": 0.96, "d": 20}], 0.5, 240 / H)
    check(f"the phone photo placed ({s}): its finding on blade {vp.get('blade')}, {vp.get('distanceFromRoot')} m (worked out {want_p:.1f})",
          s == 200 and vp.get("blade") == "C" and abs(vp.get("distanceFromRoot", -9) - want_p) < 0.2)
    s, bm = api(tok, "GET", f"/assets/{ASSET}/blade-map?inspection={P}")
    srcs = sorted((i["ref"], i["blade"], i["source"]) for i in bm.get("items") or [])
    check(f"on the blade map ({s}): {srcs}", s == 200 and ("F-001", "B", "photo") in srcs and ("F-004", "C", "photo") in srcs)
    s, r = api(tok, "PUT", f"/images/{img['phone']}/blade-place", {"clear": True})
    vp = (get("findings", f_phone) or {}).get("values") or {}
    check(f"cleared ({s}): the photo's values taken off its finding ({vp})", s == 200 and not vp.get("blade"))
    pr = get("projects", P)
    put("projects", P, {**pr, "sealed": {"revision": 1}})
    s, r = api(tok, "PUT", f"/images/{img['phone']}/blade-place", {"blade": "C", "marks": marks})
    check(f"refused: a sealed inspection ({s})", s == 409)
    put("projects", P, pr)

    print("Review › On the turbine; the maps on the Tags & data map")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1100})
        m = open_schematic(page, ASSET, "blades")
        wait(lambda: m.count() == 1, 20)
        maps = page.locator("[data-schematic]").evaluate_all("els => els.map(e => e.dataset.schematic)")
        check(f"the turbine's maps on the data map ({maps})", maps[:3] == ["blades", "tower", "nacelle"])
        # a zoom shot in Review: its grid
        page.goto(f"{APP}/dashboard/projects/{P}/review?item=images_{RUN}-z1", wait_until="load")
        btn = page.locator("[data-act=on-turbine]")
        wait(lambda: btn.count() == 1, 60)
        btn.click()
        boxes = page.locator("[data-part=on-turbine] [data-part=photo-overlay] [data-zoom]")
        ok = wait(lambda: boxes.count() == 4, 20)
        check(f"a zoom shot in Review › On the turbine: its grid's wide shot with {boxes.count()} boxes", ok)
        check("its findings drawn on it", wait(lambda: page.locator(f"[data-part=on-turbine] [data-finding='{f_zoom}']").count() == 1, 10))
        pl = page.locator("[data-part=on-turbine] [data-part=photo-place]")
        check(f"where it looks: {pl.inner_text()!r}" if pl.count() else "where it looks", pl.count() == 1 and "Blade B" in pl.inner_text())
        page.wait_for_timeout(800)
        page.screenshot(path="/out/blade-zoom-grid.png")
        page.locator("[data-part=on-turbine] [data-zoom='3'] polygon").dispatch_event("click")
        check(f"a box opens its zoom shot in Review ({page.url.split('review')[-1][:60]})",
              wait(lambda: f"{RUN}-z3" in page.url and page.locator("[data-part=on-turbine]").count() == 0, 15))
        # a phone photo: say where it looks
        page.goto(f"{APP}/dashboard/projects/{P}/review?item=images_{RUN}-phone", wait_until="load")
        wait(lambda: btn.count() == 1, 60)
        btn.click()
        page.locator("[data-part=on-turbine] [data-act=photo-place]").click()
        form = page.locator("[data-part=photo-place-form]")
        form.locator("select").first.select_option("A")
        form.locator("select").nth(1).select_option("Suction side")
        pic = page.locator("[data-part=on-turbine] .bp__pic")
        for i, fy in enumerate((0.1, 0.9)):                     # the form grows as a point is added: the picture moves
            bb = pic.bounding_box()
            pic.click(position={"x": bb["width"] * 0.5, "y": bb["height"] * fy})
            wait(lambda: page.locator(f"[data-mark='{i}']").count() == 1, 5, 0.2)
        page.locator("[data-mark='0']").fill("30")
        page.locator("[data-mark='1']").fill("10")
        page.wait_for_timeout(300)
        page.screenshot(path="/out/blade-photo-place.png")
        page.locator("[data-act=photo-place-save]").click()
        want_s = 30 + (240 / H - 0.1) / 0.8 * -20
        got = wait(lambda: (lambda v: v if v.get("blade") == "A" else None)((get("findings", f_phone) or {}).get("values") or {}), 15) or {}
        check(f"the phone photo placed from Review: blade {got.get('blade')}, {got.get('distanceFromRoot')} m (about {want_s:.1f}), {got.get('bladeSide')}",
              got.get("blade") == "A" and got.get("bladeSide") == "Suction side" and abs(got.get("distanceFromRoot", -9) - want_s) < 0.6)
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    s3_delete_prefix(f"images/projects/{RUN}/")
    db.execute("delete from records where kind in ('findings', 'images', 'evidence') and (id like %s or id like %s)", (f"{RUN}-%", f"images_{RUN}-%"))
    db.execute("delete from records where kind = 'datasets' and id like %s", (f"projects/{P}/%",))
    db.execute("delete from records where kind in ('projects', 'assets') and id like %s", (f"{RUN}-%",))
    remove_person(OUTSIDER)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
