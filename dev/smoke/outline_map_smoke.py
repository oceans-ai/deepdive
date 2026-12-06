"""A finding's outline on the other picture of the same spot in reports (functions/src/outline-map.ts; api/report-media.ts
others; reports/render.ts pictures side by side), on the dev stack with made-up records (the images aren't stored:
reports draw "Image not available" with the outlines on it):

  - a dual camera's thermal and wide images of one capture, a finding on the thermal one: on the wide picture its
    outline mapped about the image centre, by the cameras' fields of view (the wide's 35 mm focal length, the thermal
    camera's field of view from the data set's equipment), dashed; the thermal picture's own outline solid;
  - both placed on the plant layout: mapped through the ground instead;
  - nothing saying the fields of view: no outline on the other picture (as before);
  - a picture of the other camera on its own (picture: visual) carries the mapped outline too;
  - Review, side by side without a plant layout: the thermal image's finding on the wide image beside it, mapped the
    same way, dashed, "≈" in its label.

Made-up records; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/outline_map_smoke.py"
"""
import base64, json, math, re, struct, sys, time, zlib
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, s3_delete_prefix, s3_put

KC, API = "http://localhost:8180/realms/deepdive", "http://localhost:5014"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"om{int(time.time()) % 100000}"
P = f"{RUN}-p"
SET = f"projects/{P}/folders/s1"
owner = PEOPLE["tester@example.com"]
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": "tester@example.com",
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
OUT = [300, 236, 340, 236, 340, 276, 300, 276]


def svgs():
    tpl = {"title": "x", "body": [{"type": "repeat", "source": "findings", "blocks": [
        {"type": "finding-image", "with": "twin", "mode": "whole", "heightMm": 50, "caption": False, "outline": True},
        {"type": "finding-image", "with": "none", "picture": "visual", "mode": "whole", "heightMm": 50, "caption": False, "outline": True}]}]}
    r = requests.post(f"{API}/v1/templates/render", json={"template": tpl, "inspectionId": P, "format": "html"}, headers={"Authorization": f"Bearer {tok}"}, timeout=120).json()
    return [base64.b64decode(x).decode("utf-8", "ignore") for x in re.findall(r'data:image/svg\+xml;base64,([A-Za-z0-9+/=]+)', r.get("html", ""))]


def polys(svg):
    """(points, dashed) of each red outline."""
    out = []
    for m in re.finditer(r'<polygon points="([^"]+)"([^>]*)/>', svg):
        if 'stroke="#ff1f4b"' not in m.group(2): continue
        pts = [float(v) for pair in m.group(1).split() for v in pair.split(",")]
        out.append((pts, "stroke-dasharray" in m.group(2)))
    return out


def png(w, h, rgb):
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def near(a, b, tol=1.5):
    return len(a) == len(b) and all(abs(x - y) <= tol for x, y in zip(a, b))


try:
    put("projects", P, {"name": f"Outlines {RUN}", "domain": "example.com", "assetId": "demo-turbine-b07", "inspectionDate": "2026-06-16",
                        "createdBy": owner, "people": {owner: {"role": "owner"}}, "deleted": False})
    put("datasets", SET, {"projectId": P, "name": "Dual camera (e2e)", "kind": "dataset", "dataType": "thermal",
                          "equipment": [{"id": "e", "kind": "camera", "name": "Made-up dual camera", "sensors": [{"kind": "thermal", "fov": "40.6 (horizontal)"},
                                                                                                                 {"kind": "wide", "fov": "82.9 (diagonal)"}]}]})
    T = {"projectId": P, "folderPath": SET, "domain": "example.com", "assetId": "demo-turbine-b07", "fileName": "DJI_20260616101010_0001_T.JPG",
         "mediumFileUrl": f"images/{RUN}/t.jpg", "mediumFileSize": {"width": 640, "height": 512}, "camera": "thermal", "metaData": {}}
    W = {"projectId": P, "folderPath": SET, "domain": "example.com", "assetId": "demo-turbine-b07", "fileName": "DJI_20260616101011_0001_W.JPG",
         "mediumFileUrl": f"images/{RUN}/w.jpg", "mediumFileSize": {"width": 1280, "height": 960}, "camera": "wide", "metaData": {"FocalLengthIn35mmFormat": 24}}
    put("images", f"{RUN}-t", T); put("images", f"{RUN}-w", W)
    put("findings", f"{RUN}-f", {"projectId": P, "assetId": "demo-turbine-b07", "domain": "example.com", "imageId": f"{RUN}-t", "defectClass": "Hot spot",
                                 "severity": 2, "status": "open", "geometry": {"shape": "polygon", "points": OUT}, "createdAt": {"$time": "2026-06-16T10:10:10.000Z"}})
    time.sleep(2)

    print("About the image centre, by the cameras' fields of view")
    tt = math.tan(math.radians(40.6 / 2)) * math.hypot(640, 512) / 640       # the thermal's half-diagonal, from its horizontal field of view
    tw = 21.633 / 24                                                         # the wide's, from its 35 mm focal length
    k = math.hypot(1280, 960) / math.hypot(640, 512) * tt / tw
    want = [v for i in range(0, 8, 2) for v in (640 + (OUT[i] - 320) * k, 480 + (OUT[i + 1] - 256) * k)]
    s = svgs()
    print("   ", len(s), "pictures;", [polys(x) for x in s][:3])
    own = [p for x in s for p in polys(x) if near(p[0], OUT)]
    mapped = [p for x in s for p in polys(x) if near(p[0], want)]
    check("the thermal picture: its own outline, solid", own and not own[0][1])
    check(f"the wide picture: the outline mapped about the centre, dashed ({[round(v, 1) for v in want[:2]]})", len(mapped) >= 1 and all(d for _, d in mapped))
    check("the wide picture on its own (picture: visual) too", len(mapped) == 2)

    print("Review, side by side without a plant layout")
    s3_put(f"images/{RUN}/t.png", png(640, 512, (120, 40, 40)), "image/png"); s3_put(f"images/{RUN}/w.png", png(1280, 960, (60, 90, 120)), "image/png")
    for k_, rec in (("t", T), ("w", W)):
        put("images", f"{RUN}-{k_}", {**rec, "mediumFileUrl": f"images/{RUN}/{k_}.png", "fileUrl": f"images/{RUN}/{k_}.png", "capture": "DJI_20260616101010_0001",
                                       "createdAt": {"$time": "2026-06-16T10:10:10.000Z"}})
        put("evidence", f"images_{RUN}-{k_}", {"projectId": P, "assetId": "demo-turbine-b07", "domain": "example.com", "kind": "image", "folderPath": SET,
                                               "fileName": rec["fileName"], "source": {"collection": "images", "id": f"{RUN}-{k_}"}})
    time.sleep(2)
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2500, viewport={"width": 1600, "height": 1000})
        try:
            page.evaluate("localStorage.setItem('review.captureView', 'side')")
            page.goto(f"http://localhost:4200/dashboard/projects/{P}/review?item=images_{RUN}-t", wait_until="load")
            got = None
            for _ in range(40):
                page.wait_for_timeout(1000)
                got = page.evaluate("""() => { const c = window.ng?.getComponent(document.querySelector('app-review-workspace'));
                  return c ? (c.twinShapes || []).map(s => ({ id: s.id, label: s.label, dashed: s.dashed, points: s.geometry?.points })) : null; }""")
                if got and any(x["id"].startswith("mapped:") for x in got): break
            m = [x for x in (got or []) if x["id"] == f"mapped:{RUN}-f"]
            print("   ", got)
            check("Review: the finding on the wide image beside it, mapped about the centre, dashed, \u2248", m and m[0]["dashed"] and m[0]["label"].startswith("\u2248")
                  and near(m[0]["points"], want))
            page.screenshot(path="/out/outline_map_review.png")
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
    put("images", f"{RUN}-t", T); put("images", f"{RUN}-w", W)

    print("Through the plant layout")
    put("images", f"{RUN}-t", {**T, "layout": {"layoutId": "L1", "method": "snap", "x": 100, "y": 100, "heading": 0, "gsd": 0.02, "w": 640, "h": 512}})
    put("images", f"{RUN}-w", {**W, "layout": {"layoutId": "L1", "method": "snap", "x": 100, "y": 100, "heading": 0, "gsd": 0.01, "w": 1280, "h": 960}})
    time.sleep(1)
    # thermal (300, 236) → ground (99.6, 100.4) → wide (600, 440), and so on
    want_g = [v for i in range(0, 8, 2) for v in (640 + (OUT[i] - 320) * 2, 480 + (OUT[i + 1] - 256) * 2)]
    check("both placed: mapped through the ground", any(near(p[0], want_g) and p[1] for x in svgs() for p in polys(x)))

    print("Nothing says the fields of view")
    put("images", f"{RUN}-t", T); put("images", f"{RUN}-w", {**W, "metaData": {}})
    db.execute("update records set data = data - 'equipment' where kind = 'datasets' and id = %s", (SET,))
    time.sleep(1)
    s = svgs()
    check("no outline on the other picture; the finding's own kept", not any(p[1] for x in s for p in polys(x)) and any(near(p[0], OUT) for x in s for p in polys(x)))
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind = 'evidence' and id like %s", (f"images_{RUN}%",))
    s3_delete_prefix(f"images/{RUN}/")
    db.execute("delete from records where kind = 'datasets' and id = %s", (SET,))
    for k_ in ("tags", "reports", "audit"):
        db.execute("delete from records where kind = %s and data->>'projectId' = %s", (k_, P))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
