"""CML links (functions/src/api/thickness.ts, frontend workspace/thickness.component.ts, tag-thickness.component.ts,
review/finding-panel.component.ts; docs/THICKNESS.md), on a made-up vessel with a made-up photo:

  - readings matched to the asset's CMLs by name, else by their code (a client's register), else new; how each row
    would go told before anything is saved (dryRun);
  - a row put on a tag picked for it: a label made by hand becomes a CML and holds the reading; one with parts under it
    refused; a code naming an existing CML adds no CML;
  - the import's preview: each row with where it goes (by name, by code, new) and a tag picked for the new one;
  - Review: the finding's CML / TML field picks a CML from the tree, records it and puts the finding at it; "UT at this
    place" shows that CML's readings, this inspection's marked; a photo tagged at a CML shows its readings too.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests pillow boto3 'psycopg[binary]==3.2.3' && python /smoke/cml_links_smoke.py"
"""
import io, json, os, sys, time, uuid
sys.path.insert(0, "/smoke")
import psycopg
from PIL import Image, ImageDraw, ImageFilter
from playwright.sync_api import sync_playwright
from stack import PEOPLE, Records, api, open_signed_in, put_at, s3_put, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"cl{int(time.time()) % 100000}"
results = []
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
get = lambda kind, id: (DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
tag_named = lambda asset, name: (DB.execute("select id, data from records where kind = 'asset_tags' and data->>'assetId' = %s and data->>'name' = %s", (asset, name)).fetchone() or [None, None])


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def call(method, path, body=None):
    global tok
    for _ in range(8):
        s, b = api(tok, method, path, body)
        if s == 401:
            tok = sign_in("tester@example.com"); continue
        if s != 429:
            return s, b
        time.sleep(6)
    return s, b


def photo():
    """A made-up close-up: grey painted steel with a rust patch (drawn, not a real picture)."""
    im = Image.new("RGB", (1600, 1200), (128, 132, 138))
    d = ImageDraw.Draw(im)
    for i in range(0, 1600, 40):
        d.line([(i, 0), (i - 300, 1200)], fill=(122, 126, 132), width=8)
    d.ellipse([620, 420, 1040, 760], fill=(139, 69, 19))
    d.ellipse([700, 480, 960, 700], fill=(160, 82, 45))
    im = im.filter(ImageFilter.GaussianBlur(3))
    b = io.BytesIO(); im.save(b, "JPEG", quality=90)
    return b.getvalue(), im


tok = sign_in("tester@example.com")
org = get("organisations", ORG)
packs_before = org.get("packs") or []
VES = f"{RUN}-ves"
made_projects = []
try:
    if "process" not in packs_before:
        DB.execute("update records set data = jsonb_set(data, '{packs}', %s::jsonb) where kind = 'organisations' and id = %s", (json.dumps(packs_before + ["process"]), ORG))
    put("assets", VES, {"assetName": f"Made-up separator {RUN}", "assetClass": "pressure-vessel", "domain": ORG, "siteId": "demo-site-1", "users": [A], "createdBy": A,
                        "deleted": False, "dateOfComm": "2015-01-01"})
    lib = get("profile_library", "pressure-vessel__v7")
    scale = (lib.get("severityScale") or {}).get("levels", [])
    classes = [{"id": str(uuid.uuid4()), "tag": d["name"], "sensitivity": True, "status": "active", "aiTag": False, "profileClassKey": d.get("key"),
                "levels": [{"level": l["level"], "label": l["label"], "title": l["label"], "condition": l.get("condition"), "color": "#c62828"} for l in scale]}
               for d in lib["defectClasses"]]
    for date in ("2022-05-10", "2025-05-12"):
        s, p = call("POST", f"/assets/{VES}/inspections", {"name": f"Made-up external {date[:4]} {RUN}", "inspectionDate": date, "projectType": "visual",
                                                           "inspectionTypeKey": "external-inspection", "profile": {"key": "pressure-vessel", "version": 7, "title": "Pressure vessel"},
                                                           "classes": classes})
        made_projects.append(p["id"])
    P1, P2 = made_projects
    call("POST", f"/inspections/{P1}/thickness/readings", {"rows": [{"cml": "N3-01", "component": "Nozzle N3", "readings": [10.1], "nominal": 11, "tmin": 7.2},
                                                                     {"cml": "S-01", "component": "Shell", "readings": [24.5], "nominal": 25, "tmin": 18.5}]})
    n3, _ = tag_named(VES, "N3-01")
    DB.execute("update records set data = data || '{\"code\": \"CML-0103\"}'::jsonb where kind = 'asset_tags' and id = %s", (n3,))
    # a label made by hand (a drawing's label, say), not a CML yet; and a part with something under it
    s, lab = call("POST", f"/assets/{VES}/tags", {"name": "Spot 7 (drawing label)", "kind": "component"})
    label = lab.get("id")
    shell, _ = tag_named(VES, "Shell")

    print("Matching")
    s, m = call("POST", f"/inspections/{P2}/thickness/readings", {"dryRun": True, "rows": [{"cml": "CML-0103", "readings": [9.2]}, {"cml": "s-01", "readings": [24.4]},
                                                                                           {"cml": "X-9", "readings": [8]}]})
    by = [(r["cml"], r["by"], r["tagName"]) for r in m.get("rows", [])]
    check(f"how each row would go: by code, by name, new ({by})", s == 200 and by == [("CML-0103", "code", "N3-01"), ("s-01", "name", "S-01"), ("X-9", "new", None)])
    check(f"nothing saved by the dry run ({DB.execute('select count(*) from records where kind = %s and data->>%s = %s', ('ut_readings', 'projectId', P2)).fetchone()[0]})",
          DB.execute("select count(*) from records where kind = 'ut_readings' and data->>'projectId' = %s", (P2,)).fetchone()[0] == 0)
    s, d = call("POST", f"/inspections/{P2}/thickness/readings", {"rows": [{"cml": "CML-0103", "readings": [9.2]}, {"cml": "Spot 7", "tagId": label, "readings": [12.4]}]})
    lt = get("asset_tags", label)
    r7 = get("ut_readings", f"{P2}__{label}")
    check(f"a code goes to its CML, no CML added ({d}); the label picked became a CML and holds the reading ({lt.get('kind')}, {r7 and r7['value']})",
          s == 200 and d.get("cmlsMade") == 0 and get("ut_readings", f"{P2}__{n3}")["value"] == 9.2 and lt.get("kind") == "cml" and r7 and r7["value"] == 12.4)
    s, b = call("POST", f"/inspections/{P2}/thickness/readings", {"rows": [{"cml": "x", "tagId": shell, "readings": [20]}]})
    check(f"a part with CMLs under it refused ({s}: {b.get('message', '')[:70]})", s == 400 and "parts under it" in b.get("message", ""))

    print("A photo with a finding")
    raw, im = photo()
    IMG = f"{RUN}-img"
    key = f"{RUN}-img"
    s3_put(f"images/projects/{key}.jpg", raw, "image/jpeg")
    med = im.resize((1280, 960)); b = io.BytesIO(); med.save(b, "JPEG"); s3_put(f"images/projects/{key}-medium.jpg", b.getvalue(), "image/jpeg")
    th = im.copy(); th.thumbnail((200, 200)); b = io.BytesIO(); th.save(b, "JPEG"); s3_put(f"images/projects/{key}-thumbnail.jpg", b.getvalue(), "image/jpeg")
    DS = f"{RUN}-ds"
    put_at(Records(), f"projects/{P2}/folders/{DS}", {"name": "Close-ups", "kind": "dataset", "dataType": "rgb", "createdAt": {"$time": "2025-05-12T09:00:00Z"}})
    put("images", IMG, {"projectId": P2, "folderPath": f"projects/{P2}/folders/{DS}", "fileName": "made-up-nozzle-N3.jpg", "deleted": False, "domain": ORG, "assetId": VES,
                        "fileUrl": f"images/projects/{key}.jpg", "rawFileUrl": f"images/projects/{key}.jpg", "mediumFileUrl": f"images/projects/{key}-medium.jpg",
                        "thumbFileUrl": f"images/projects/{key}-thumbnail.jpg", "originalFileSize": {"width": 1600, "height": 1200},
                        "mediumFileSize": {"width": 1280, "height": 960}, "thumbFileSize": {"width": 200, "height": 150}})
    pts = [str(v) for v in (500, 340, 830, 340, 830, 610, 500, 610)]
    ann = f"{RUN}-ann"
    put("annotations", ann, {"imageId": IMG, "projectId": P2, "polygons": [{"id": "p1", "tag": "Corrosion under insulation (CUI)", "sensitive": "3", "rev": 1, "note": "",
                                                                         "polygon": {"points": pts, "closedType": "polygon"}}]})
    fid = f"{ann}_p1"
    end = time.time() + 60
    while time.time() < end and not get("findings", fid):
        time.sleep(1)
    check(f"the finding made from the photo's outline ({bool(get('findings', fid))})", bool(get("findings", fid)))

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", f"/dashboard/projects/{P2}/thickness", wait_ms=3000, viewport={"width": 1500, "height": 1100})
        csv = "Point No.,Measured Thickness (mm)\nCML-0103,9.15\nS-01,24.35\nNEW-12,13.0\n"
        page.locator("[data-part=ut-file]").set_input_files(files=[{"name": "made-up.csv", "mimeType": "text/csv", "buffer": csv.encode()}])
        page.locator("[data-part=ut-preview] tr[data-row='NEW-12'][data-by=new]").wait_for(timeout=30000)
        bys = page.locator("[data-part=ut-preview] tbody tr").evaluate_all("rs => rs.map(r => r.getAttribute('data-row') + ':' + r.getAttribute('data-by'))")
        check(f"the preview: where each row goes ({bys}; {page.locator('[data-part=ut-match-sum]').inner_text()!r})", bys == ["CML-0103:code", "S-01:name", "NEW-12:new"])
        row = page.locator("[data-part=ut-preview] tr[data-row='NEW-12']")
        row.locator("[data-part=tag-picker]").click()
        page.locator("[data-field=tag-search]").fill("Spot 7"); page.locator("[data-field=tag-search]").press("Enter")
        page.locator("[data-part=ut-preview] tr[data-row='NEW-12'][data-by=picked]").wait_for(timeout=20000)
        check("a tag picked for the new row: it goes there", True)
        page.screenshot(path="/out/cml-links-import.png", full_page=False)
        page.locator("[data-act=ut-import-go]").click(); page.wait_for_timeout(3000)
        check(f"imported: the picked tag holds the reading, no CML added ({get('ut_readings', f'{P2}__{label}')['value']})",
              get("ut_readings", f"{P2}__{label}")["value"] == 13.0 and not tag_named(VES, "NEW-12")[0])

        page.goto(f"http://localhost:4200/dashboard/projects/{P2}/review?item=images_{IMG}&finding={fid}", wait_until="load")
        page.locator("[data-part=measurements]").wait_for(timeout=60000)
        if not page.locator("[data-measure=cml]").count():
            page.locator("[data-act=more-measurements]").click(); page.wait_for_timeout(300)
        page.locator("[data-measure=cml]").first.wait_for(timeout=10000)
        page.locator("[data-measure=cml] [data-part=tag-picker]").first.click()
        page.locator("[data-field=tag-search]").fill("N3-01"); page.locator("[data-field=tag-search]").press("Enter")
        end = time.time() + 20
        while time.time() < end and n3 not in (get("findings", fid).get("assetTagIds") or []):
            time.sleep(1)
        f = get("findings", fid)
        check(f"the finding's CML / TML picked from the tree: recorded and put at it ({(f.get('values') or {}).get('cml')}, at it {n3 in (f.get('assetTagIds') or [])})",
              (f.get("values") or {}).get("cml") == "N3-01" and n3 in (f.get("assetTagIds") or []))
        tt = page.locator("app-finding-panel [data-part=tag-thickness] [data-cml='N3-01']")
        tt.wait_for(timeout=30000)
        check(f"UT at this place: N3-01's readings, this inspection's marked ({tt.inner_text()[:80]!r}; {tt.locator('circle.here').count()} marked)",
              "9.15 mm" in tt.inner_text() and tt.locator("circle").count() == 2 and tt.locator("circle.here").count() == 1)
        tt.scroll_into_view_if_needed(); page.screenshot(path="/out/cml-links-review.png", full_page=False)
        # the photo itself at S-01
        DB.execute("update records set data = data || jsonb_build_object('manualTagIds', jsonb_build_array(%s::text), 'tagIds', jsonb_build_array(%s::text)) where kind = 'evidence' and id = %s",
                   (tag_named(VES, "S-01")[0], tag_named(VES, "S-01")[0], f"images_{IMG}"))
        page.goto(f"http://localhost:4200/dashboard/projects/{P2}/review?item=images_{IMG}", wait_until="load"); page.wait_for_timeout(5000)
        ev = page.locator("app-evidence-panel [data-part=tag-thickness] [data-cml='S-01']")
        ev.wait_for(timeout=60000)
        check(f"a photo at a CML: its readings with the photo ({ev.inner_text()[:60]!r})", "24.35 mm" in ev.inner_text())
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    for p in made_projects:
        DB.execute("delete from records where data->>'projectId' = %s", (p,))
        DB.execute("delete from records where kind = 'projects' and id = %s", (p,))
    for kind in ("asset_tags", "ut_readings", "findings", "evidence", "images"):
        DB.execute("delete from records where kind = %s and data->>'assetId' = %s", (kind, VES))
    DB.execute("delete from records where kind = 'assets' and id = %s", (VES,))
    DB.execute("update records set data = jsonb_set(data, '{packs}', %s::jsonb) where kind = 'organisations' and id = %s", (json.dumps(packs_before), ORG))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
