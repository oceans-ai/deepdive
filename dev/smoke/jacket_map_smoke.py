"""The jacket map (step D6: functions/src/jacket.ts, functions/src/jacket-map.ts, functions/src/api/jacket-map.ts), on
made-up records: an offshore jacket (described from the API and the screen), an inspection, findings with their Member
or node, Face and elevation (Offshore pack).

  - the structure: refused when it doesn't hold together (levels, seabed, spacing, legs, bracing) or for someone who
    can't edit; its members named (legs, horizontals, X diagonals and crossings, leg nodes); three legs: faces A-B…;
  - where each finding is: on its member at its elevation (worked out here from the batter), a node (as people type
    it), a leg on the face asked for, its face at its elevation, its elevation alone (the "face?" column); counted
    when nothing places it;
  - a jacket's finding asks for Member or node first (not a pipeline's);
  - reports: the jacket-map block (all faces, one), its caption; on a jacket not described it says so; the Offshore
    anomaly recipe has it and a Member column; the editor's preview;
  - the old Jacket map link opens the Tags & data map, whose Jacket map has the findings; the structure changed in
    Details › Jacket.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 pillow 'psycopg[binary]==3.2.3' && python /smoke/jacket_map_smoke.py"
"""
import io, json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright
from stack import PEOPLE, api, ensure_person, open_schematic, open_signed_in, remove_person, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"jk{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, P, OTHER, P2 = f"{RUN}-wtg", f"{RUN}-p1", f"{RUN}-solar", f"{RUN}-p2"
SET = f"projects/{P}/folders/{RUN}-set"
M = f"{RUN}-model"
OUTSIDER = f"jk-outsider-{RUN}@example.com"
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())
n = 0


def finding(p, a, cls, sev, **extra):
    global n
    n += 1
    put("findings", f"{RUN}-f{n}", {"projectId": p, "assetId": a, "domain": "example.com", "defectClass": cls, "severity": sev, "status": "open",
                                    "evidenceId": f"{RUN}-e{n}", "createdAt": {"$time": f"2026-11-17T10:{n:02d}:00.000Z"}, **extra})
    return f"{RUN}-f{n}"



def landed(page, pattern, secs):
    """Wait for the page to reach an address (a redirect): page.url alone doesn't change while a check sleeps."""
    try:
        page.wait_for_url(pattern, timeout=secs * 1000)
    except Exception:
        pass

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


try:
    put("assets", ASSET, {"assetName": f"Made-up jacket {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "jacket", "users": [A], "createdBy": A, "deleted": False})
    put("assets", OTHER, {"assetName": f"Made-up pipeline {RUN}", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                          "assetClass": "pipeline", "users": [A], "createdBy": A, "deleted": False})
    for pid, aid in ((P, ASSET), (P2, OTHER)):
        put("projects", pid, {"name": f"Made-up jacket survey {RUN}{'' if pid == P else ' (pipeline)'}", "domain": "example.com", "ownerOrg": "example.com", "assetId": aid,
                              "inspectionDate": "2026-11-17", "deleted": False, "methods": ["visual"], "projectType": "visual",
                              "people": {A: {"role": "owner", "readonly": False}}})
    put("datasets", SET, {"projectId": P, "name": "ROV stills", "dataType": "rgb"})
    im = Image.new("RGB", (1280, 960), (20, 60, 80)); ImageDraw.Draw(im).line([0, 900, 1280, 100], fill=(160, 150, 120), width=60)
    b = io.BytesIO(); im.save(b, "JPEG", quality=70)
    key = f"images/projects/{RUN}/brace.jpg"
    s3_put(key, b.getvalue(), "image/jpeg")
    IMG = f"{RUN}-img"
    put("images", IMG, {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": SET, "fileUrl": key, "mediumFileUrl": key, "thumbFileUrl": key,
                        "fileName": "ROV_0001.jpg", "type": "image/jpeg", "deleted": False, "mediumFileSize": {"width": 1280, "height": 960}})
    put("evidence", f"images_{IMG}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "kind": "image", "title": "ROV_0001.jpg", "folderPath": SET,
                                      "source": {"collection": "images", "id": IMG}, "fileUrl": key, "thumbUrl": key, "tagIds": []})
    f_diag = finding(P, ASSET, "Made-up coating breakdown", 2, values={"jacketMember": "D2a Row A", "elevation": -18})      # F-001
    f_node = finding(P, ASSET, "Made-up weld crack", 3, values={"jacketMember": "node b1  l3"})                          # F-002
    f_leg = finding(P, ASSET, "Made-up dent", 2, values={"jacketMember": "A1", "jacketFace": "Row 1", "elevation": -40})  # F-003
    f_face = finding(P, ASSET, "Made-up debris", 1, values={"jacketFace": "Row 2", "elevation": -25})                 # F-004
    f_elev = finding(P, ASSET, "Made-up marine growth", 1, values={"elevation": -6})                                   # F-005
    f_none = finding(P, ASSET, "Made-up corrosion", 2, imageId=IMG, evidenceId=f"images_{IMG}", kind="visual",
                     geometry={"shape": "rectangle", "points": [600, 400, 680, 400, 680, 470, 600, 470]})              # F-006: no place
    finding(P2, OTHER, "Made-up corrosion", 2)
    tok = sign_in("tester@example.com")
    J = {"legs": 4, "levels": [{"name": "L1", "elevation": 12}, {"name": "L2", "elevation": -10}, {"name": "L3", "elevation": -30}, {"name": "L4", "elevation": -52}],
         "seabed": -54, "datum": "LAT", "topSpacing": 12, "bottomSpacing": 20, "bracing": "X"}

    print("The structure")
    s, r = api(tok, "GET", f"/assets/{ASSET}/jacket-map?inspection={P}")
    check(f"not described yet: no map ({s}, {r.get('svg')})", s == 200 and r.get("svg") is None and r.get("jacket") is None)
    for body, why in (({**J, "levels": J["levels"][:1]}, "one level"), ({**J, "seabed": -40}, "the seabed above the lowest level"),
                      ({**J, "topSpacing": 0}, "no leg spacing"), ({**J, "legs": 5}, "five legs"), ({**J, "bracing": "Y"}, "Y bracing"),
                      ({**J, "levels": [{"name": "L1", "elevation": 5}, {"name": "L2", "elevation": 5}]}, "two levels at one elevation")):
        s, e = api(tok, "PUT", f"/assets/{ASSET}/jacket", body)
        check(f"refused: {why} ({s}: {e.get('message')})", s == 400)
    ensure_person(OUTSIDER)
    s, _ = api(sign_in(OUTSIDER, "made-up-pass-1"), "PUT", f"/assets/{ASSET}/jacket", J)
    check(f"refused: someone who can't edit ({s})", s in (403, 404))
    s, r = api(tok, "PUT", f"/assets/{ASSET}/jacket", {**J, "levels": list(reversed(J["levels"]))})
    mem = r.get("members") or []
    check(f"described ({s}): levels put top first, {len(mem)} members named ({', '.join(m for m in mem if 'Row A' in m)[:120]}…)",
          s == 200 and [l["name"] for l in r["jacket"]["levels"]] == ["L1", "L2", "L3", "L4"]
          and {"Leg A1", "Leg B2", "H1 Row A", "D1a Row A", "D3b Row 2", "Node X2 Row 1", "Node B1 L3"} <= set(mem))
    s, r3 = api(tok, "PUT", f"/assets/{OTHER}/jacket", {**J, "legs": 3, "bracing": "K"})
    m3 = r3.get("members") or []
    check(f"three legs, K-braced: faces A-B, B-C, C-A ({[m for m in m3 if m.startswith('D1')][:4]})",
          s == 200 and "D1a Face A-B" in m3 and "Node K1 Face C-A" in m3 and "Leg C" in m3 and not any("Row" in m for m in m3))

    print("Where each finding is")
    s, r = api(tok, "GET", f"/assets/{ASSET}/jacket-map?inspection={P}")
    items = {i["ref"]: i for i in r.get("items") or []}
    # D2a Row A runs from leg A1 at L2 (-10) to leg A2 at L3 (-30); the batter widens the face from 12 m at +12 to 20 m at -54
    half = lambda e: (12 + (20 - 12) * (12 - e) / 66) / 2
    t = (-18 + 10) / -20
    want_x = -half(-10) + (half(-30) + half(-10)) * t
    d = items.get("F-001", {})
    check(f"F-001 on D2a Row A at -18 m: x {d.get('x', 0):.2f} (worked out {want_x:.2f})", d.get("face") == "Row A" and abs(d.get("x", 99) - want_x) < 0.01 and d.get("y") == -18)
    nd = items.get("F-002", {})
    check(f"F-002 'node b1  l3' read as Node B1 L3: {nd.get('member')} on {nd.get('face')} at {nd.get('y')} m", nd.get("member") == "Node B1 L3" and nd.get("y") == -30)
    lg = items.get("F-003", {})
    check(f"F-003 leg A1 on the face asked for (Row 1) at -40 m ({lg.get('face')}, x {lg.get('x', 0):.2f})", lg.get("face") == "Row 1" and abs(lg.get("x", 0) + half(-40)) < 0.01)
    fc = items.get("F-004", {})
    check(f"F-004 its face at its elevation ({fc.get('face')}, {fc.get('x')}, {fc.get('y')})", fc.get("face") == "Row 2" and fc.get("x") == 0 and fc.get("y") == -25)
    el = items.get("F-005", {})
    check(f"F-005 its elevation only: the 'face?' column ({el.get('face')})", "F-005" in items and el.get("face") is None)
    check(f"F-006 without a place: counted ({r.get('unplaced')})", r.get("unplaced") == 1 and "F-006" not in items)
    svg = r.get("svg") or ""
    check(f"the SVG: {len(re.findall('data-finding=', svg))} dots, 4 faces, the datum and the seabed",
          len(re.findall("data-finding=", svg)) == 5 and all(f">{f}<" in svg for f in ("Row A", "Row B", "Row 1", "Row 2")) and "LAT 0.0" in svg and "seabed −54.0 m" in svg)
    s, r1 = api(tok, "GET", f"/assets/{ASSET}/jacket-map?inspection={P}&faces=Row%20A")
    check(f"Row A alone: its dot and the 'face?' one ({len(re.findall('data-finding=', r1.get('svg') or ''))})", len(re.findall("data-finding=", r1.get("svg") or "")) == 2 and ">Row B<" not in r1["svg"])

    print("Reports")
    R = lambda body, P_: api(tok, "POST", "/templates/render", {"template": {"title": "x", "body": body}, "inspectionId": P_, "format": "html"})
    s, h = R([{"id": "b1", "type": "jacket-map", "faces": "all", "caption": True}], P)
    html = h.get("html") or ""
    check(f"the block ({s}): {len(re.findall('data-finding=', html))} dots, its caption", s == 200 and len(re.findall("data-finding=", html)) == 5 and "1 finding without a place" in html)
    s, h = R([{"id": "b1", "type": "jacket-map", "faces": "Row 2", "caption": False}], P)
    check("one face, no caption", len(re.findall("data-finding=", h.get("html") or "")) == 2 and "without a place" not in (h.get("html") or ""))
    db.execute("update records set data = data - 'jacket' where kind = 'assets' and id = %s", (OTHER,))
    s, h = R([{"id": "b1", "type": "jacket-map", "faces": "all", "caption": True}], P2)
    check(f"not a described jacket: nothing drawn, said ({h.get('warnings')})", "<svg" not in (h.get("html") or "") and any("Jacket map" in w for w in h.get("warnings") or []))
    s, cat = api(tok, "GET", "/templates/catalogue")
    rec = {x["key"]: x for x in cat.get("recipes") or []}
    blocks = rec.get("offshore-anomalies", {}).get("blocks", [])
    check("the Offshore anomaly register has the jacket map and a Member column",
          any(b.get("type") == "jacket-map" for b in blocks) and any(c.get("field") == "jacketMember" for b in blocks for c in b.get("columns") or []))
    s, h = api(tok, "POST", "/templates/render", {"template": {"title": "x", "body": [{"id": "b1", "type": "jacket-map", "faces": "all", "caption": True}]}, "format": "html"})
    check("the editor's preview (sample data) draws a made-up jacket", len(re.findall("data-finding=", h.get("html") or "")) == 3)

    print("On the screen")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2000, viewport={"width": 1440, "height": 1300})
        page.goto(f"{APP}/dashboard/assets/{ASSET}/models?view=jacket", wait_until="load")
        landed(page, f"**/assets/{ASSET}/tags", 20)
        check(f"the old Jacket map link opens the Tags & data map ({page.url.split('/dashboard/')[-1]})", wait(lambda: page.url.endswith(f"/assets/{ASSET}/tags"), 20))
        m = open_schematic(page, ASSET, "jacket")
        dots = m.locator("[data-finding]")
        check(f"Tags & data map › Jacket map: {dots.count()} dots", wait(lambda: dots.count() == 5, 30))
        page.wait_for_timeout(500)
        page.screenshot(path="/out/jacket-map.png", full_page=True)
        page.goto(f"{APP}/dashboard/assets/{ASSET}/details", wait_until="load")
        sb = page.locator("[data-part=jacket-setup] [data-part=jacket-seabed]")
        check("Details › Jacket shows its structure", wait(lambda: sb.count() == 1 and sb.input_value() != "", 30))
        sb.fill("-56")
        page.locator("button.save-button[type=submit]").click()
        check("the seabed changed in Details", wait(lambda: ((get("assets", ASSET) or {}).get("jacket") or {}).get("seabed") == -56, 10))
        page.goto(f"{APP}/dashboard/projects/{P}/review?item=images_{IMG}&finding={f_none}", wait_until="load")
        page.wait_for_selector("[data-part=measurements]", timeout=60000); page.wait_for_timeout(1000)
        asked = page.locator("[data-part=measurements] [data-measure]").evaluate_all("els => els.map(e => e.dataset.measure)")
        check(f"a jacket's corrosion asks for its member first ({asked[:3]})", asked[:2] == ["jacketMember", "elevation"])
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
