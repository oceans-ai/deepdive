"""A finding's pictures by kind, and its layout (functions/src/reports/render.ts finding-image picture / first,
api/report-media.ts others and kinds, cameras.ts PICTURE_KINDS; template-editor findingLayout; api/html-reports.ts
arrange with layout blocks), on the dev stack, with a made-up organisation, asset and inspection:

  - a finding image shows one picture: thermal, visual, the camera it was found on, the other camera, or any kind
    of picture (a made-up "uv" camera: kinds aren't fixed); a kind the capture hasn't got shows an empty frame;
  - every camera of the capture side by side (not the zoom), in the order asked (visual first, or as found);
  - template settings kept, wrong ones dropped;
  - a report's sections: columns, a box, space and page breaks added and laid out (column widths), a finding's parts
    moved into them; still no other new blocks, nor other blocks' settings changed;
  - in the editor: the Add panel stays in view while the outline scrolls; a block dragged from it into a finding's
    section at the bottom; the ready-made layouts; Which picture and Order;
  - in the report's Sections tab: Add layout, column widths, saved.

Made-up records and images; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' pypdf==5.1.0 && python /smoke/finding_layouts_smoke.py"
"""
import base64, json, re, struct, sys, time, zlib
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import open_signed_in, s3_put, s3_delete_prefix

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2")  # gitleaks:allow (demo id)
RUN = f"fl{int(time.time()) % 100000}"
ORG, A1, P2 = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-2026"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def png(w, h, rgb):
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": AO[0],
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]
api = lambda method, path, body=None: requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=300)
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
now = {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - 60))}
# made-up images of one capture: thermal (the finding's), visual, zoom, and a "uv" camera
IMGS = {"th": (128, 102, (200, 60, 40), "thermal", "T"), "vis": (128, 96, (40, 140, 70), "wide", "W"),
        "zoom": (64, 48, (30, 30, 160), "zoom", "Z"), "uv": (96, 80, (150, 150, 20), "uv", "U")}
tid = None
try:
    put("organisations", ORG, {"name": f"Layout org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("functional_roles", f"{ORG}--mgr", {"orgId": ORG, "key": "mgr", "name": "mgr", "permissions": ["view", "contribute", "review", "approve"], "version": 1})
    put("memberships", f"{ORG}--{AO[1]}", {"uid": AO[1], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": AO[1], "orgId": ORG, "membershipId": f"{ORG}--{AO[1]}", "roleId": f"{ORG}--mgr", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("assets", A1, {"assetName": f"Made-up PV block {RUN}", "domain": ORG, "ownerOrg": ORG, "industry": "Renewable energy", "assetType": "other"})   # the general starter (not a pack's)
    sets = {"th": f"projects/{P2}/folders/th", "vis": f"projects/{P2}/folders/vis"}
    put("datasets", sets["th"], {"kind": "dataset", "name": "Thermal", "camera": "thermal", "pairedWith": sets["vis"]})
    put("datasets", sets["vis"], {"kind": "dataset", "name": "Visual", "camera": "visual", "pairedWith": sets["th"]})
    for name, (w, h, rgb, cam, suf) in IMGS.items():
        s3_put(f"images/{RUN}/{name}-medium.png", png(w, h, rgb), "image/png")
        put("images", f"{RUN}-{name}", {"projectId": P2, "assetId": A1, "domain": ORG, "fileName": f"DJI_20260616101010_0007_{suf}.JPG",
                                        "camera": cam, "capture": "DJI_20260616101010_0007", "folderPath": sets["th" if name == "th" else "vis"],
                                        "fileUrl": f"images/{RUN}/{name}-medium.png", "mediumFileUrl": f"images/{RUN}/{name}-medium.png",
                                        "mediumFileSize": {"width": w, "height": h}})
    put("projects", P2, {"name": "Survey 2026", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-16", "people": {AO[1]: {"role": "owner"}}})
    put("findings", f"{RUN}-hot", {"projectId": P2, "assetId": A1, "domain": ORG, "imageId": f"{RUN}-th", "defectClass": "Hotspot", "severity": 3,
                                   "severityLabel": "Severe", "status": "open", "geometry": {"shape": "rectangle", "points": [40, 30, 52, 30, 52, 40, 40, 40]},
                                   "createdAt": {"$time": "2026-06-16T00:00:00.000Z"}})
    time.sleep(6)

    print("Pictures by kind")

    def shown(block):
        """The pictures one finding image block puts in (by made-up image), and its labels."""
        r = api("POST", "/v1/templates/render", {"template": {"title": "x", "body": [{"type": "repeat", "source": "findings", "blocks": [block]}]},
                                                 "inspectionId": P2, "format": "html"})
        h = r.json().get("html", "")
        svgs = [base64.b64decode(m).decode("utf-8", "ignore") for m in re.findall(r'src="data:image/svg\+xml;base64,([A-Za-z0-9+/=]+)"', h)]
        names = [n for x in svgs for n, v in IMGS.items() if base64.b64encode(png(*v[:3])).decode()[:200] in x]
        outlined = [n for x in svgs for n, v in IMGS.items() if base64.b64encode(png(*v[:3])).decode()[:200] in x and "#ff1f4b" in x]
        subs = re.findall(r'<div class="sub">([^<]*)</div>', h)
        return r.status_code, names, subs, outlined, h

    img = lambda **kw: {"type": "finding-image", "mode": "whole", "heightMm": 40, "caption": False, **kw}
    s, n, subs, out, _ = shown(img(**{"with": "none", "picture": "visual"}))
    check(f"visual only: the visual picture of the capture ({s} {n} {subs})", s == 200 and n == ["vis"] and subs == ["Visual"])
    s, n, subs, out, _ = shown(img(**{"with": "none", "picture": "thermal"}))
    check(f"thermal only: the finding's own, outlined ({n} {out})", n == ["th"] and out == ["th"])
    s, n, subs, out, _ = shown(img(**{"with": "none", "picture": "other"}))
    check(f"the other camera: visual, not the zoom ({n})", n == ["vis"])
    s, n, subs, out, _ = shown(img(**{"with": "none"}))
    check(f"as found: the finding's own ({n})", n == ["th"])
    s, n, subs, out, _ = shown(img(**{"with": "none", "picture": "zoom"}))
    check(f"the zoom, when asked for ({n})", n == ["zoom"])
    s, n, subs, out, _ = shown(img(**{"with": "none", "picture": "uv"}))
    check(f"a kind not built in (a made-up uv camera) works the same way ({n} {subs})", n == ["uv"] and subs == ["UV"])
    s, n, subs, out, h = shown(img(**{"with": "none", "picture": "el"}))
    check(f"a kind the capture hasn't got: an empty frame ({n})", not n and "No electroluminescence image" in h)
    s, n, subs, out, _ = shown(img(**{"with": "twin"}))
    check(f"every camera side by side, as found: the finding's first, no zoom ({n} {subs})", n[0] == "th" and "zoom" not in n and set(n) == {"th", "vis", "uv"})
    check("only the finding's own picture outlined", out == ["th"])
    s, n, subs, out, _ = shown(img(**{"with": "twin", "first": "visual"}))
    check(f"visual first ({n} {subs})", n[0] == "vis" and subs[0] == "Visual")

    print("Template settings")
    t = {"title": "x", "body": [{"id": "r", "type": "repeat", "source": "findings", "blocks": [
        img(id="a", **{"with": "none", "picture": "thermal"}), img(id="b", **{"with": "twin", "first": "visual", "picture": "visual"}),
        img(id="c", **{"with": "none", "picture": "Not a kind!"}), img(id="d", **{"with": "previous", "first": "visual"})]}]}
    s, *_ = shown(t["body"][0]["blocks"][2])
    check(f"a wrong picture is ignored, not an error ({s})", s == 200)
    r = api("POST", f"/v1/orgs/example.com/templates", {"starter": "standard", "title": f"{RUN} layouts"})
    tid = r.json()["id"]
    full = api("GET", f"/v1/templates/{tid}").json()["draft"]
    full["body"] = t["body"]
    r = api("PUT", f"/v1/templates/{tid}", {"template": full})
    got = {b["id"]: b for b in api("GET", f"/v1/templates/{tid}").json()["draft"]["body"][0]["blocks"]}
    check(f"kept: picture with one picture, first with the pair; dropped otherwise ({r.status_code})",
          got["a"].get("picture") == "thermal" and got["b"].get("first") == "visual" and "picture" not in got["b"]
          and "picture" not in got["c"] and "first" not in got["d"])
    cat = api("GET", "/v1/templates/catalogue").json()
    check("the kinds of picture in the catalogue", [k["key"] for k in cat.get("pictureKinds", [])][:2] == ["thermal", "visual"])

    print("A report's sections: layout blocks")
    r = api("POST", f"/v1/inspections/{P2}/html-reports", {"name": f"Report {RUN}"})
    rid = r.json().get("id")
    g = api("GET", f"/v1/html-reports/{rid}").json()
    body = g["body"]
    det = next(b for b in body if b["id"] == "det")
    parts = {b["id"]: b for b in det["blocks"]}
    lay = json.loads(json.dumps(body))
    d2 = next(b for b in lay if b["id"] == "det")
    d2["blocks"] = [parts["det-fh"], {"id": "L1", "type": "columns", "columns": [{"width": 60, "blocks": [parts["det-img"]]}, {"width": 40, "blocks": [parts["det-f"]]}]},
                    *[b for b in det["blocks"] if b["id"] not in ("det-fh", "det-img", "det-f")]]
    lay += [{"id": "L2", "type": "spacer", "heightMm": 12}, {"id": "L3", "type": "page-break"},
            {"id": "L4", "type": "box", "padMm": 4, "blocks": [next(b for b in body if b["type"] == "heading")]}]
    first_heading = next(b for b in body if b["type"] == "heading")["id"]
    lay = [b for b in lay if b["id"] != first_heading]
    r = api("PUT", f"/v1/html-reports/{rid}/arrangement", {"body": lay})
    check(f"columns in a finding's section, its parts in them; space, a page break, a box around a heading ({r.status_code} {r.json().get('message', '')})", r.status_code == 200)
    lay2 = json.loads(json.dumps(lay))
    c = next(b for b in next(b for b in lay2 if b["id"] == "det")["blocks"] if b["id"] == "L1")
    c["columns"][0]["width"], c["columns"][1]["width"] = 45, 55
    next(b for b in lay2 if b["id"] == "L2")["heightMm"] = 20
    r = api("PUT", f"/v1/html-reports/{rid}/arrangement", {"body": lay2})
    check(f"layout changed: column widths, a space's height ({r.status_code})", r.status_code == 200)
    bad = json.loads(json.dumps(lay2))
    next(b for b in next(b for b in bad if b["id"] == "det")["blocks"] if b["id"] == "L1")["columns"][1]["blocks"][0]["columns"] = 1
    s1 = api("PUT", f"/v1/html-reports/{rid}/arrangement", {"body": bad}).status_code
    bad = json.loads(json.dumps(lay2)); bad.append({"id": "X1", "type": "finding-image", "mode": "crop", "with": "twin", "heightMm": 40})
    s2 = api("PUT", f"/v1/html-reports/{rid}/arrangement", {"body": bad}).status_code
    bad = json.loads(json.dumps(lay2)); l1 = next(b for b in next(b for b in bad if b["id"] == "det")["blocks"] if b["id"] == "L1")
    bad.append(l1["columns"][0]["blocks"].pop())
    s3 = api("PUT", f"/v1/html-reports/{rid}/arrangement", {"body": bad}).status_code
    check(f"still not other blocks' settings ({s1}), other new blocks ({s2}), nor a finding's part out of its section ({s3})", (s1, s2, s3) == (400, 400, 400))
    pdf = api("GET", f"/v1/html-reports/{rid}/pdf?which=draft")
    check(f"the draft makes ({pdf.status_code})", pdf.status_code == 200 and pdf.json().get("pdf"))

    print("In the editor")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, AO[0], wait_ms=2500, viewport={"width": 1500, "height": 950})
        try:
            tid2 = api("POST", f"/v1/orgs/example.com/templates", {"starter": "standard", "title": f"{RUN} layouts 2"}).json()["id"]
            page.goto(f"{APP}/dashboard/templates/{tid2}/edit", wait_until="load")
            page.wait_for_selector("[data-list='body~det']", timeout=30000)
            page.wait_for_timeout(800)
            # the finding's section at the bottom of the outline, below the Add panel (blocks after it, e.g. the
            # Standard report's Wall thickness since 1.0.3, would otherwise scroll it up behind the panel)
            page.locator("[data-list='body~det'] > [data-id=det-f] > .bl__row").evaluate("e => e.scrollIntoView({ block: 'end' })")
            page.wait_for_timeout(300)
            pal = page.locator("[data-palette=columns]").bounding_box()
            fh = page.locator("[data-list='body~det'] > [data-id=det-fh] > .bl__row").bounding_box()
            check(f"scrolled to the findings: the Add panel still in view ({int(pal['y'])}, the section at {int(fh['y'])})", 0 < pal["y"] < 400 and fh["y"] < 950)
            page.screenshot(path="/out/fl_add_panel.png")
            # a space dragged from the panel into the finding's section
            src = page.locator("[data-palette=spacer]").bounding_box()
            dst = page.locator("[data-list='body~det'] > [data-id=det-f] > .bl__row").bounding_box()
            page.mouse.move(src["x"] + 20, src["y"] + 10); page.mouse.down()
            page.mouse.move(src["x"] + 24, src["y"] + 16, steps=3)
            page.mouse.move(dst["x"] + 60, dst["y"] + dst["height"] * 0.7, steps=20); page.wait_for_timeout(200); page.mouse.up(); page.wait_for_timeout(500)
            check("a block dragged from the Add panel into a finding's section", page.locator("[data-list='body~det'] > [data-block=spacer]").count() == 1)
            # the layouts
            page.locator("[data-list=body] > [data-id=det] > .bl__row").click()
            page.wait_for_selector("[data-part=finding-layouts]", timeout=5000)
            check("the ready-made layouts on 'for each finding'", page.locator("[data-part=finding-layouts] [data-layout]").count() == 6)
            page.screenshot(path="/out/fl_layouts.png")
            shape = lambda: page.evaluate("""() => {
              const out = []; for (const el of document.querySelectorAll("[data-list='body~det'] > [data-block]")) {
                const cols = [...el.querySelectorAll(':scope > .bl__inner > app-block-list')].map(l => [...l.querySelectorAll(':scope > .bl > [data-block]')].map(x => x.dataset.block));
                out.push(cols.length ? cols : el.dataset.block); } return out; }""")
            page.locator("[data-layout=three-across]").click(); page.wait_for_timeout(300)
            s3 = shape()
            check(f"three across: thermal | visual | details ({s3})", s3[0] == "heading" and s3[1] == [["finding-image"], ["finding-image"], ["fields"]])
            page.locator("[data-list='body~det'] [data-block=columns] app-block-list").first.locator("[data-block=finding-image] .bl__row").click()
            check("its first picture: thermal only", "thermal only" in page.locator("[data-list='body~det'] [data-block=columns]").inner_text().lower())
            page.locator("[data-list=body] > [data-id=det] > .bl__row").click()
            page.locator("[data-layout=pictures-left]").click(); page.wait_for_timeout(300)
            sl = shape()
            check(f"pictures left ({sl})", sl[1] == [["finding-image"], ["fields"]] and sl.count("finding-image") == 1)
            page.locator("[data-layout=visual-above]").click(); page.wait_for_timeout(300)
            sv = shape()
            check(f"visual above ({sv})", sv[1] == "finding-image" and sv[2] == [["finding-image"], ["fields"]])
            page.locator("[data-layout=stacked]").click(); page.wait_for_timeout(300)
            ss = shape()
            check(f"stacked: no columns left, nothing lost ({ss})", ss[:3] == ["heading", "fields", "finding-image"] and "spacer" in ss and "text" in ss)
            page.locator("[data-act=undo]").click(); page.wait_for_timeout(300)
            check("undo goes back", shape()[1] == "finding-image")
            # Which picture, Order
            page.locator("[data-list=body] > [data-id=det] > .bl__row").click()
            page.locator("[data-layout=pictures-right]").click(); page.wait_for_timeout(300)
            page.locator("[data-list='body~det'] [data-block=columns] [data-block=finding-image] > .bl__row").first.click()
            page.locator("[data-prop=first]").click(); page.locator("mat-option:has-text('Visual first')").click(); page.wait_for_timeout(200)
            page.screenshot(path="/out/fl_picture_props.png")
            page.locator("[data-prop=picture]").click(); page.locator("mat-option:has-text('Thermal only')").click(); page.wait_for_timeout(200)
            check("Which picture: thermal only, no order then", page.locator("[data-prop=first]").count() == 0)
            page.locator("[data-act=save]").click(); page.wait_for_timeout(1500)
            saved = api("GET", f"/v1/templates/{tid2}").json()["draft"]["body"]
            dd = next(x for x in saved if x["id"] == "det")["blocks"]
            col = next(x for x in dd if x["type"] == "columns")
            check(f"saved: details | thermal ({[c['blocks'][0]['type'] for c in col['columns']]})",
                  col["columns"][0]["blocks"][0]["type"] == "fields" and col["columns"][1]["blocks"][0].get("picture") == "thermal")

            print("In the report's Sections tab")
            page.goto(f"{APP}/dashboard/reports/{rid}", wait_until="load")
            page.wait_for_selector("[role=tab]:has-text('Sections')", timeout=60000)
            page.locator("[role=tab]:has-text('Sections')").click()
            page.wait_for_selector("[data-part=arrange] [data-id=det]", timeout=20000)
            page.locator("[data-part=arrange] [data-list='body~det'] > [data-id=det-fh] > .bl__row").click()
            page.locator("[data-act=add-layout]").click()
            page.locator("[data-layout-block=columns]").click(); page.wait_for_timeout(300)
            newcol = page.locator("[data-part=arrange] [data-list='body~det'] > [data-block=columns]")
            check("Add layout: columns after the chosen block, inside the finding's section", newcol.count() == 2)
            check("its layout settings shown", page.locator("[data-part=layout-settings] input[aria-label='Width share']").count() == 2)
            w = page.locator("[data-part=layout-settings] input[aria-label='Width share']")
            w.nth(0).fill("30"); w.nth(1).fill("70"); page.wait_for_timeout(200)
            page.locator("[data-part=arrange] [data-list='body~det'] > [data-id=det-fh] > .bl__row").click()
            check("other blocks' settings not shown here", page.locator("[data-part=layout-settings]").count() == 0)
            page.locator("[data-act=add-layout]").click()
            page.locator("[data-layout-block=page-break]").click(); page.wait_for_timeout(200)
            page.screenshot(path="/out/fl_report_sections.png")
            page.locator("[data-act=save-arrangement]").click(); page.wait_for_timeout(2500)
            g = api("GET", f"/v1/html-reports/{rid}").json()
            d = next(x for x in g["body"] if x["id"] == "det")["blocks"]
            cols = [x for x in d if x["type"] == "columns"]
            check(f"saved: the new columns ({[[c.get('width') for c in x['columns']] for x in cols]}) and the page break",
                  any([c.get("width") for c in x["columns"]] == [30, 70] for x in cols) and any(x["type"] == "page-break" for x in d))
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    ids = [r[0] for r in db.execute("select id from records where kind = 'html_templates' and (data->>'title' like %s or data->>'projectId' = %s)",
                                    (f"{RUN}%", P2)).fetchall()]
    db.execute("delete from records where kind = 'html_template_versions' and data->>'templateId' = any(%s)", (ids,))
    db.execute("delete from records where kind = 'html_templates' and id = any(%s)", (ids,))
    db.execute("delete from records where kind = 'reports' and data->>'projectId' = %s", (P2,))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind = 'datasets' and id like %s", (f"projects/{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))
    s3_delete_prefix(f"images/{RUN}/")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
