"""The security review of 2026-11-30 (fix plan, phase 1): each attack it found, replayed against the dev stack, and
refused. Made-up records; removes what it makes.

  A1  a report's PDF can't read the report service's files or environment, nor reach inside the network:
      through the API (its own pictures inlined, anything else dropped) and calling the service directly without
      dataOnly (the service fetches nothing whatever it is told).
  T1  a profile photo or an asset's picture can't name another kind's file (an inspection's image, a final report):
      refused when written, and one already stored isn't signed.
  T2  an asset can't be moved into another organisation (ownerOrg is worked out, never sent).
  T3  a site or an asset can't be tied to another organisation's client or site.
  A2  no SVG, HTML or script uploaded as a picture or a video; one already stored is only ever a download.
  A3  a client's name on the Home map is shown as text, never run.
  A5  the 3D tiler serves a tileset's own kinds of file only: anything else an archive held is a download.
  I1  a sealed inspection's findings stay: removing a shape, cleaning up a class, removing a data set, re-measuring,
      sweeping orphans, AI runs are refused, and its annotations changing doesn't touch them.
  I2  an inspection isn't sealed while a machine's guess (the checker's here) waits for review.

A5 needs the tiler's own answers, made on the host and passed in TILER_CHECK (else it fails; dev/smoke/run.sh does it):
    TILER_CHECK=$(docker exec -i deepdive-dev-model-tiler-1 python - < dev/smoke/tiler_check.py)

    docker run --rm --network host --ipc=host -e TILER_CHECK -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/security_smoke.py"
"""
import hashlib, hmac, io, json, sys, time, zlib
sys.path.insert(0, "/smoke")
import psycopg, requests
from stack import PEOPLE, api, s3_get, s3_put, sign_in
import os
TILER_CHECK = os.environ.get("TILER_CHECK", "")   # the tiler's own answers, made on the host (the docker run line)

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"sec{int(time.time()) % 100000}"
SERVICE = "http://localhost:5001"
SERVICE_SECRET = "local-dev-service-secret-not-a-secret"   # made up: the dev stack's (docker-compose.yml)
results = []
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))
get = lambda kind, id: (DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def pdf_text(pdf: bytes) -> bytes:
    """Everything in a PDF, its compressed streams opened too (an attachment is a stream)."""
    out = [pdf]
    i = 0
    while True:
        s = pdf.find(b"stream", i)
        if s < 0: break
        start = pdf.find(b"\n", s) + 1
        e = pdf.find(b"endstream", start)
        if e < 0: break
        try: out.append(zlib.decompress(pdf[start:e].strip()))
        except Exception: pass
        i = e + 9
    return b"\n".join(out)


LEAKS = (b"SERVICE_SECRET", b"S3_SECRET_KEY", b"local-dev-password-s3", b"root:x:0:0")
EVIL = ('<link rel="attachment" href="file:///proc/self/environ">'
        '<link rel="attachment" href="file:///etc/passwd">'
        '<img src="file:///etc/passwd"><img src="http://files:8888/"><img src="http://api-pg:5014/health">'
        '<div style="background:url(file:///proc/self/environ)">x</div>')
T = sign_in("tester@example.com")
P, AS = f"{RUN}-p", f"{RUN}-a"
try:
    print("A1: the report service called directly, without dataOnly")
    body = json.dumps({"html": f"<html><body>{EVIL}</body></html>"}).encode()
    t = int(time.time())
    sig = hmac.new(SERVICE_SECRET.encode(), b"call:%d." % t + body, hashlib.sha256).hexdigest()
    rr = requests.post(f"{SERVICE}/v2/render-pdf", data=body, headers={"Content-Type": "application/json", "X-DeepDive-Signature": f"t={t},s={sig}"}, timeout=120)
    text = pdf_text(rr.content)
    check(f"it fetches nothing whatever it is told ({rr.status_code}; {[l.decode() for l in LEAKS if l in text]})", rr.status_code == 200 and not any(l in text for l in LEAKS))

    print("T1: file links only in their own folders")
    put("assets", AS, {"assetName": f"Made-up asset {RUN}", "domain": ORG, "siteId": "demo-site-1", "users": [A], "createdBy": A, "deleted": False})
    put("projects", P, {"name": f"Made-up inspection {RUN}", "domain": ORG, "assetId": AS, "inspectionDate": "2026-11-30", "deleted": False,
                        "people": {A: {"role": "owner", "readonly": False}}})
    OUT_UID = "vPCdsyIw3Akg1Q2aDggI2XXbOUcU"   # outsider@other.example, of another organisation (the dev stack's)
    OUT = sign_in("outsider@other.example")
    target = f"images/projects/{P}_own.png"
    s, e = api(OUT, "PATCH", "/me", {"photoURL": target})
    check(f"a profile photo naming an inspection's image: refused ({s})", s == 400)
    before_photo = (get("users", OUT_UID) or {}).get("photoURL")
    DB.execute("update records set data = jsonb_set(data, '{photoURL}', to_jsonb(%s::text)) where kind = 'users' and id = %s", (target, OUT_UID))
    s, prof = api(OUT, "GET", f"/people/{OUT_UID}")
    check(f"one already stored isn't signed ({s} {str(prof.get('photoURL'))[:60]})", s == 200 and not prof.get("photoURL"))
    DB.execute("update records set data = jsonb_set(data, '{photoURL}', %s::jsonb) where kind = 'users' and id = %s", (json.dumps(before_photo), OUT_UID))
    s, _ = api(T, "PATCH", f"/assets/{AS}", {"assetsImage": {"link": f"final-reports/{P}/x.pdf"}})
    check(f"an asset's picture naming a final report: refused ({s})", s == 400)

    print("T2, T3: assets and sites stay in their organisation")
    put("assets-company", f"{RUN}-oc", {"companyName": "Made-up other client", "domain": "other-org", "enterpriseId": "other-org"})
    put("sites", f"{RUN}-os", {"name": "Made-up other site", "domain": "other-org"})
    s, _ = api(T, "PATCH", f"/assets/{AS}", {"ownerOrg": "other-org", "assetName": f"Made-up asset {RUN}"})
    check(f"ownerOrg sent: not taken ({s}, {(get('assets', AS) or {}).get('ownerOrg')})", s == 200 and (get("assets", AS) or {}).get("ownerOrg") != "other-org")
    s1, _ = api(T, "PATCH", f"/assets/{AS}", {"companyId": f"{RUN}-oc"})
    s2, _ = api(T, "PATCH", f"/assets/{AS}", {"siteId": f"{RUN}-os"})
    check(f"another organisation's client or site on an asset: refused ({s1}, {s2})", s1 == 403 and s2 == 403)
    s1, r1 = api(T, "POST", "/sites", {"name": f"Made-up site {RUN}", "clientId": f"{RUN}-oc"})
    s2, r2 = api(T, "POST", "/assets", {"assetName": f"Made-up planted {RUN}", "companyId": f"{RUN}-oc"})
    s3, r3 = api(T, "POST", "/assets", {"assetName": f"Made-up planted {RUN}", "ownerOrg": "other-org"})
    planted = get("assets", r3.get("id") or "-") or {}
    check(f"a site or asset made for another organisation's client: refused ({s1}, {s2}); ownerOrg sent on a new asset: not taken ({s3}, {planted.get('ownerOrg')})",
          s1 == 403 and s2 == 403 and s3 == 201 and planted.get("ownerOrg") != "other-org")
    for x in (r1, r2, r3):
        if x.get("id"): DB.execute("delete from records where id = %s and kind in ('assets', 'sites')", (x["id"],))

    print("A2: active content never uploaded, never shown")
    s1, _ = api(T, "POST", f"/inspections/{P}/uploads", {"dataSetPath": f"projects/{P}/folders/{RUN}-ds", "files": [{"name": "x.svg", "type": "image/svg+xml", "size": 100}]})
    s2, _ = api(T, "POST", "/files/upload", {"purpose": "logo", "name": "x.svg", "type": "image/svg+xml", "size": 100})
    s3, _ = api(T, "POST", "/files/upload", {"purpose": "profile-picture", "name": "x.html", "type": "text/html", "size": 100})
    check(f"an SVG photo, an SVG logo, an HTML profile picture: refused ({s1}, {s2}, {s3})", s1 == 400 and s2 == 400 and s3 == 400)
    s3_put(f"profile/{RUN}-evil.svg", b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>", "image/svg+xml")
    before_photo = (get("users", A) or {}).get("photoURL")
    api(T, "PATCH", "/me", {"photoURL": f"profile/{RUN}-evil.svg"})
    s, prof = api(T, "GET", f"/people/{A}")
    link = prof.get("photoURL") or ""
    h = requests.get(link, timeout=20).headers if link.startswith("http") else {}
    check(f"one already stored: only a download ({h.get('Content-Disposition')}, {h.get('Content-Type')})",
          "attachment" in (h.get("Content-Disposition") or "") and "svg" not in (h.get("Content-Type") or ""))
    DB.execute("update records set data = jsonb_set(data, '{photoURL}', %s::jsonb) where kind = 'users' and id = %s", (json.dumps(before_photo), A))

    print("A5: the tiler's files")
    tiler = TILER_CHECK
    check(f"an .html in a tileset: a download, sandboxed ({tiler.strip()[:160]})", "x.html application/octet-stream attachment" in tiler and "tileset.json application/json None" in tiler and "sandbox" in tiler)

    print("A3: names on the Home map")
    CL = f"{RUN}-xc"
    put("assets-company", CL, {"companyName": '<img src=x onerror="window.__xss=1">Made-up client', "domain": ORG})
    DB.execute("update records set data = data || %s::jsonb where kind = 'assets' and id = %s", (json.dumps({"companyId": CL, "siteId": None, "latitude": 1.30, "longitude": 103.80}), AS))
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard/home", wait_ms=6000, viewport={"width": 1400, "height": 1000})
        page.locator("[data-view=map]").first.click(); page.wait_for_timeout(5000)
        page.evaluate("""() => document.querySelectorAll('.leaflet-marker-icon, path.leaflet-interactive').forEach(e => e.dispatchEvent(new MouseEvent('mouseover', {bubbles: true})))""")
        page.wait_for_timeout(800)
        tips = " | ".join(page.locator(".leaflet-tooltip").all_inner_texts())
        check(f"a client's name on the map: shown as text, never run (run: {page.evaluate('window.__xss')!r}; as text: {'<img' in tips}; {tips[:200]})",
              page.evaluate("window.__xss") is None and '<img src=x' in tips)
        b.close()

    print("I1: a sealed inspection's findings stay")
    P2, IMG = f"{RUN}-p2", f"{RUN}-img"
    put("projects", P2, {"name": f"Made-up sealed {RUN}", "domain": ORG, "assetId": AS, "inspectionDate": "2026-11-01", "deleted": False,
                         "people": {A: {"role": "owner", "readonly": False}}, "sealed": {"revision": 1, "at": {"$time": "2026-11-20T00:00:00Z"}}})
    put("datasets", f"projects/{P2}/folders/ds", {"name": "Photos", "kind": "dataset", "dataType": "rgb", "projectId": P2})
    put("images", IMG, {"projectId": P2, "assetId": AS, "domain": ORG, "folderPath": f"projects/{P2}/folders/ds", "fileName": "x.jpg", "deleted": False,
                        "mediumFileUrl": f"images/projects/{IMG}.jpg", "mediumFileSize": {"width": 640, "height": 480}})
    put("evidence", f"images_{IMG}", {"projectId": P2, "assetId": AS, "domain": ORG, "kind": "image", "source": {"collection": "images", "id": IMG}, "reviewStatus": "reviewed"})
    ANN = f"{RUN}-ann"
    poly = {"id": "p1", "tag": "Corrosion", "sensitive": "2", "rev": 1, "polygon": {"points": ["10", "10", "50", "10", "50", "50", "10", "50"], "closedType": "polygon"}}
    put("annotations", ANN, {"imageId": IMG, "projectId": P2, "polygons": [poly]})
    put("findings", f"{ANN}_p1", {"projectId": P2, "assetId": AS, "domain": ORG, "imageId": IMG, "annotationId": ANN, "evidenceId": f"images_{IMG}",
                                  "defectClass": "Corrosion", "severity": 2, "reviewStatus": "reviewed"})
    codes = {
        "remove a shape": api(T, "POST", f"/images/{IMG}/annotations/remove", {"polygonId": "p1"})[0],
        "clean up a class": api(T, "POST", f"/inspections/{P2}/class-cleanup", {"tagName": "Corrosion"})[0],
        "remove its data set": api(T, "POST", "/datasets/delete", {"path": f"projects/{P2}/folders/ds"})[0],
        "re-measure": api(T, "POST", "/findings/remeasure", {"evidenceId": f"images_{IMG}"})[0],
        "sweep orphans": api(T, "POST", f"/inspections/{P2}/orphan-findings")[0],
        "run AI": api(T, "POST", f"/inspections/{P2}/detect", {"scope": "all"})[0],
    }
    check(f"refused ({codes})", set(codes.values()) == {409})
    DB.execute("update records set data = jsonb_set(data, '{polygons}', '[]'::jsonb) where kind = 'annotations' and id = %s", (ANN,))
    time.sleep(8)
    check(f"its annotation changed behind it: the finding kept ({bool(get('findings', f'{ANN}_p1'))})", bool(get("findings", f"{ANN}_p1")))

    print("I2: not sealed while a guess waits")
    put("findings", f"{RUN}-chk", {"projectId": P, "assetId": AS, "domain": ORG, "defectClass": "Corrosion", "severity": 2, "origin": "checker", "reviewStatus": "unreviewed"})
    REP = f"{RUN}-rep"
    # locked and approved: the review that completes it would seal it (report-signing.ts sealIfReady)
    put("reports", REP, {"reportData": {"projectId": P}, "engine": "html", "freeze": True, "uid": "someone-else", "domain": ORG, "approver": [{"id": A}], "reviewer": []})
    s, e = api(T, "POST", f"/reports/{REP}/reviewed", {"type": "reviewer"})
    sealed = (get("projects", P) or {}).get("sealed")
    check(f"not sealed: its review is kept, the seal waits ({s}, sealed {sealed})", s == 200 and not sealed)
finally:
    DB.execute("delete from records where id in (%s, %s, %s, %s)", (f"{RUN}-oc", f"{RUN}-os", f"{RUN}-xc", f"{RUN}-rep"))
    DB.execute("delete from records where data->>'projectId' = %s or id = %s or id like %s", (f"{RUN}-p2", f"{RUN}-p2", f"projects/{RUN}-p2/%"))
    DB.execute("delete from records where id in (%s, %s, %s)", (f"{RUN}-img", f"images_{RUN}-img", f"{RUN}-chk"))
    DB.execute("delete from records where data->>'projectId' = %s", (P,))
    DB.execute("delete from records where id in (%s, %s)", (P, AS))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
