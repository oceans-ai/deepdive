"""Findings' pictures and history in reports (the reports plan, R5: functions/src/api/report-media.ts, reports/render.ts
finding-image / gallery / timeline / chart), on the dev stack, with a made-up organisation, asset and two inspections:

  - a finding's image (its medium copy) outlined and cropped to it; its twin (the other camera, same capture, in the
    paired data set) beside it; an image that isn't stored shows as not available;
  - the asset's sealed inspection before: findings matched on asset tags, the change (worse, new), those not found
    again; the same spot then and now, and over time; the inspections by severity (chart and table);
  - the editor offers the new blocks, and says where finding images go.

Made-up records and images; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' pypdf==5.1.0 && python /smoke/report_media_smoke.py"
"""
import base64, json, re, struct, sys, time, zlib
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import open_signed_in, s3_put, s3_delete_prefix

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", "6xe9MyB81TGS9tHNhrka8941qKy2")  # gitleaks:allow (demo id)
RUN = f"rm{int(time.time()) % 100000}"
ORG, A1, P1, P2 = f"{RUN}.example", f"{RUN}-asset", f"{RUN}-2025", f"{RUN}-2026"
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
IMGS = {"th25": (128, 102, (120, 30, 90)), "th26": (128, 102, (200, 60, 40)), "vis26": (128, 96, (40, 140, 70))}
try:
    put("organisations", ORG, {"name": f"Media org {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("functional_roles", f"{ORG}--mgr", {"orgId": ORG, "key": "mgr", "name": "mgr", "permissions": ["view", "contribute", "review", "approve"], "version": 1})
    put("memberships", f"{ORG}--{AO[1]}", {"uid": AO[1], "orgId": ORG, "type": "employee", "status": "active", "start": now})
    put("role_grants", f"{RUN}-g", {"uid": AO[1], "orgId": ORG, "membershipId": f"{ORG}--{AO[1]}", "roleId": f"{ORG}--mgr", "scope": {"kind": "org", "id": ORG}, "start": now})
    put("assets", A1, {"assetName": f"Made-up PV block {RUN}", "domain": ORG, "ownerOrg": ORG, "industry": "Renewable energy", "assetType": "solar"})
    for name, (w, h, rgb) in IMGS.items():
        s3_put(f"images/{RUN}/{name}-medium.png", png(w, h, rgb), "image/png")
    sets = {"th25": f"projects/{P1}/folders/th", "th26": f"projects/{P2}/folders/th", "vis26": f"projects/{P2}/folders/vis"}
    put("datasets", sets["th26"], {"kind": "dataset", "name": "Thermal", "camera": "thermal", "pairedWith": sets["vis26"]})
    put("datasets", sets["vis26"], {"kind": "dataset", "name": "Visual", "camera": "visual", "pairedWith": sets["th26"]})
    for name, (w, h, _) in IMGS.items():
        pid = P1 if name.endswith("25") else P2
        cam = "wide" if name.startswith("vis") else "thermal"
        put("images", f"{RUN}-{name}", {"projectId": pid, "assetId": A1, "domain": ORG, "fileName": f"DJI_20260616101010_0007_{'W' if cam == 'wide' else 'T'}.JPG",
                                        "camera": cam, "capture": "DJI_20260616101010_0007", "folderPath": sets[name], "fileUrl": f"images/{RUN}/{name}-medium.png",
                                        "mediumFileUrl": f"images/{RUN}/{name}-medium.png", "mediumFileSize": {"width": w, "height": h}})
    put("images", f"{RUN}-gone", {"projectId": P2, "assetId": A1, "domain": ORG, "fileName": "x.jpg", "folderPath": sets["th26"],
                                  "mediumFileUrl": f"images/{RUN}/gone-medium.png", "mediumFileSize": {"width": 100, "height": 100}})
    put("projects", P1, {"name": "Survey 2025", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2025-06-20",
                         "people": {AO[1]: {"role": "owner"}}, "sealed": {"revision": 1, "at": {"$time": "2025-07-01T00:00:00.000Z"}}})
    put("projects", P2, {"name": "Survey 2026", "domain": ORG, "ownerOrg": ORG, "assetId": A1, "inspectionDate": "2026-06-16", "people": {AO[1]: {"role": "owner"}}})
    box = lambda x, y: {"shape": "rectangle", "points": [x, y, x + 12, y, x + 12, y + 10, x, y + 10]}
    F = [  # (id, project, image, tag, class, severity, label)
        ("old-hot", P1, "th25", "tag-a", "Hotspot", 1, "Minor"), ("old-soil", P1, "th25", "tag-z", "Soiling", 1, "Minor"),
        ("hot", P2, "th26", "tag-a", "Hotspot", 3, "Severe"), ("crack", P2, "gone", "tag-b", "Crack", 2, "Moderate")]
    for i, (fid, pid, img, tag, cls, sev, lab) in enumerate(F):
        put("findings", f"{RUN}-{fid}", {"projectId": pid, "assetId": A1, "domain": ORG, "imageId": f"{RUN}-{img}", "geometry": box(40 + i, 30 + i), "defectClass": cls,
                                         "severity": sev, "severityLabel": lab, "status": "open", "assetTagIds": [tag], "createdAt": {"$time": f"2026-06-1{i}T00:00:00.000Z"}})
    time.sleep(6)

    tpl = {"title": "Media check", "body": [
        {"type": "repeat", "source": "findings", "blocks": [
            {"type": "heading", "text": "{{finding.ref}} {{finding.class}} · {{finding.change}} (was {{finding.previousSeverity}})", "level": 2},
            {"type": "finding-image", "mode": "crop", "with": "twin", "heightMm": 50},
            {"type": "finding-image", "mode": "whole", "with": "previous", "heightMm": 40},
            {"type": "timeline", "visits": 4, "heightMm": 30}]},
        {"type": "gallery", "source": "findings", "columns": 2, "mode": "crop", "heightMm": 30},
        {"type": "chart", "chart": "severity-history", "heightMm": 50},
        {"type": "table", "source": "resolved", "columns": [{"label": "Then", "field": "ref"}, {"label": "Class", "field": "class"}]},
        {"type": "table", "source": "history", "columns": [{"label": "Inspection", "field": "name"}, {"label": "Severe", "field": "severe"}, {"label": "Minor", "field": "minor"}]},
        {"type": "text", "html": "<p>Since {{summary.previousInspection}}: {{summary.newFindings}} new, {{summary.worseFindings}} worse, {{summary.resolvedFindings}} not found again.</p>"},
    ]}
    r = api("POST", "/v1/templates/render", {"template": tpl, "inspectionId": P2, "format": "html"})
    h = r.json().get("html", "")
    check(f"rendered ({r.status_code})", r.status_code == 200 and "@@DDIMG" not in h)
    svgs = [base64.b64decode(m).decode("utf-8", "ignore") for m in re.findall(r'src="data:image/svg\+xml;base64,([A-Za-z0-9+/=]+)"', h)]
    with_png = lambda name: [x for x in svgs if base64.b64encode(png(*IMGS[name])).decode()[:200] in x]
    own = with_png("th26")
    check(f"the finding's image put in, outlined ({len(own)})", own and any("#ff1f4b" in x for x in own))
    crop = next((x for x in own if 'viewBox="0 0 128 102"' not in x), None)
    check("cropped to the finding (around it, not the whole image)", crop is not None and re.search(r'viewBox="\d+ \d+ (\d+) ', crop) and int(re.search(r'viewBox="\d+ \d+ (\d+) ', crop).group(1)) < 128)
    check("its twin, the visual image of the same capture, beside it", with_png("vis26") and "Visual" in h and "Thermal" in h)
    check("an image that isn't stored: not available", any("Image not available" in x for x in svgs))
    check("the change since the previous sealed inspection (matched on asset tags)", "F-001 Hotspot · worse (was Minor)" in h and "F-002 Crack · new" in h)
    check("then and now, the previous one's image", with_png("th25") and "Survey 2025" in h)
    check("over time", "over time" in h)
    check("not found again: the soiling of 2025", "Soiling" in h.split("Survey 2025")[-1] or "Soiling" in h)
    check("the summary", "Since Survey 2025: 1 new, 1 worse, 1 not found again." in h)
    check("the inspections by severity (chart and table)", any("<rect" in x and "Severe" in x for x in svgs) and "Survey 2026" in h)
    r = api("POST", "/v1/templates/render", {"template": tpl, "inspectionId": P2, "format": "pdf"})
    check(f"as a PDF ({r.json().get('pages')} pages)", r.status_code == 200 and r.json().get("pages", 0) >= 1)
    r = api("POST", "/v1/templates/render", {"template": tpl, "format": "html"})
    check("with made-up data too (previews)", r.status_code == 200 and "Image not available" not in "".join(base64.b64decode(m).decode("utf-8", "ignore")
          for m in re.findall(r'data:image/svg\+xml;base64,([A-Za-z0-9+/=]+)', r.json()["html"])))

    print("In the editor")
    s = api("POST", "/v1/orgs/example.com/templates", {"starter": "standard", "title": f"{RUN} media"})
    tid = s.json()["id"]
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, AO[0], wait_ms=2500, viewport={"width": 1440, "height": 1600})
        try:
            page.goto(f"{APP}/dashboard/templates/{tid}/edit", wait_until="load")
            page.wait_for_selector("[data-palette=finding-image]", timeout=30000)
            check("the new blocks in the palette", all(page.locator(f"[data-palette={k}]").count() == 1 for k in ("finding-image", "gallery", "timeline", "chart")))
            page.locator("[data-list=body] > [data-block]").first.locator(".bl__row").click()
            page.locator("[data-palette=finding-image]").click()
            check("a finding image outside a repeat: told where it goes", page.locator("[data-part=needs-repeat]").count() == 1)
            page.locator("[data-list='body~det'] [data-block=finding-image]").first.locator(".bl__row").click()
            check("inside the starter's findings: no warning", page.locator("[data-part=needs-repeat]").count() == 0 and page.locator("[data-props=finding-image]").count() == 1)
            page.screenshot(path="/out/media_editor.png")
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            b.close()
            db.execute("delete from records where kind = 'html_templates' and id = %s", (tid,))
finally:
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    db.execute("delete from records where kind = 'datasets' and id like %s", (f"projects/{RUN}%",))
    db.execute("delete from records where kind in ('role_grants', 'memberships', 'functional_roles') and data->>'orgId' = %s", (ORG,))
    s3_delete_prefix(f"images/{RUN}/")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
