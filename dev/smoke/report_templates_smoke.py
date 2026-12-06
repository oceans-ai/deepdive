"""Report templates as HTML (the reports plan, R1: functions/src/reports, functions/src/api/templates.ts,
workspace/report-templates-page.component.ts), on the dev stack:

  - the catalogue (placeholders by level, collections, the Word placeholders mapped) and the starters (the Word templates);
  - a starter made into a PDF with made-up data: cover, contents with page numbers, running header and footer, SAMPLE;
  - with the demo inspection's data: its details filled in, values escaped, marked DRAFT; someone who can't see it can't;
  - templates checked: rich text cleaned (no scripts, styles, event handlers, javascript: links, images), unknown
    placeholders reported, unusable templates refused;
  - in the browser: Report templates in Administration, the starters previewed, the placeholders listed.

Made-up people and cover details; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 'psycopg[binary]==3.2.3' pypdf==5.1.0 && python /smoke/report_templates_smoke.py"
"""
import base64, io, sys, time
sys.path.insert(0, "/smoke")
from pypdf import PdfReader
from playwright.sync_api import sync_playwright
from stack import PROJECT, api, ensure_person, remove_person, sign_in, open_signed_in

APP = "http://localhost:4200"
RUN = f"rt{int(time.time()) % 100000}"
OTHER = f"{RUN}-other@example.com"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def pdf_text(b64):
    r = PdfReader(io.BytesIO(base64.b64decode(b64)))
    return len(r.pages), [p.extract_text() or "" for p in r.pages]


T = sign_in("tester@example.com")
ensure_person(OTHER)
initials_id = None
try:
    print("What templates can use")
    s, cat = api(T, "GET", "/templates/catalogue")
    keys = {f["key"] for f in cat.get("fields", [])}
    check(f"placeholders by level ({len(keys)})", s == 200 and {"asset.name", "site.name", "client.logo", "inspection.dates", "report.documentNumber"} <= keys
          and {f["level"] for f in cat["fields"]} >= {"organisation", "client", "site", "asset", "inspection", "report"})
    check("collections for repeating blocks: findings, team, revisions", {c["key"] for c in cat["collections"]} >= {"findings", "team", "revisions"})
    check("the Word placeholders mapped ({{assetName}} → asset.name)", cat["legacy"].get("assetName") == "asset.name" and cat["legacy"].get("documentNumber") == "report.documentNumber")
    s, st = api(T, "GET", "/templates/starters")
    check(f"starters from the Word templates ({[x['key'] for x in st]})", s == 200 and {"standard", "short"} <= {x["key"] for x in st}
          and all(x["basedOn"].endswith(".docx") for x in st if x["template"]["kind"] == "inspection" and not x.get("pack")))

    print("A starter with made-up data")
    s, r = api(T, "POST", "/templates/render", {"starter": "standard", "format": "pdf"}, timeout=300)
    pages, text = pdf_text(r.get("pdf", "")) if s == 200 else (0, [])
    allt = "\n".join(text)
    check(f"a PDF ({s}, {pages} pages, {len(r.get('warnings', []))} warnings)", s == 200 and pages >= 3 and r.get("pages") == pages and not r.get("warnings"))
    check("cover: the inspection, the client, the revision table", "Aerial thermography" in text[0] and "Contoso Renewables" in text[0] and "Approver" in text[0])
    check("contents with page numbers", "Table of Contents" in text[1] and "Asset being inspected" in text[1] and "Introduction" in text[1])
    check("running header on later pages, not the cover (document number)", "NW-KSP-2026-014" in text[1] and "Doc No" in text[1] and "Doc No" not in text[0])
    check(f"footer: confidentiality and Page x of {pages}", f"Page 2 of {pages}" in text[1] and "prior written permission" in text[1] and "Page 1 of" not in text[0])
    check("sections numbered, tables filled", "2.1" in allt and "Asset information" in allt and "KSP-BLK-A" in allt and "F-001" in allt and "Hotspot" in allt)
    check("marked SAMPLE", "SAMPLE" in allt)
    s, r = api(T, "POST", "/templates/render", {"starter": "short", "format": "pdf"}, timeout=300)
    check("the short starter too", s == 200 and pdf_text(r["pdf"])[0] >= 2)

    print("With the demo inspection's data")
    s, ini = api(T, "POST", f"/inspections/{PROJECT}/initials", {"documentNumber": f"MU-{RUN}", "revision": "B",
                                                                  "author": "<script>alert(1)</script>Made-up Author", "createdTime": {"$time": "2099-01-01T00:00:00.000Z"}})
    initials_id = ini.get("id")
    s, r = api(T, "POST", "/templates/render", {"starter": "standard", "format": "html", "inspectionId": PROJECT})
    html = r.get("html", "")
    check(f"its details filled in ({s})", s == 200 and f"MU-{RUN}" in html and "DRAFT" in html)
    check("values escaped", "<script>alert(1)" not in html and "&lt;script&gt;alert(1)&lt;/script&gt;Made-up Author" in html)
    check(f"what it has no value for is listed ({len(r.get('warnings', []))})", isinstance(r.get("warnings"), list) and all(w.startswith("No value for") for w in r["warnings"]))
    s, r = api(T, "POST", "/templates/render", {"starter": "standard", "format": "pdf", "inspectionId": PROJECT}, timeout=300)
    check("as a PDF", s == 200 and f"MU-{RUN}" in "\n".join(pdf_text(r["pdf"])[1]))
    s, r = api(sign_in(OTHER, "made-up-pass-1"), "POST", "/templates/render", {"starter": "standard", "format": "html", "inspectionId": PROJECT})
    check(f"not by someone who can't see the inspection ({s})", s == 404 and "html" not in r)
    s, r = api(None, "POST", "/templates/render", {"starter": "standard", "format": "html"})
    check(f"not without signing in ({s})", s == 401)

    print("Templates checked")
    mine = {"title": "Made-up template", "body": [
        {"type": "heading", "text": "Notes for {{asset.name}}", "level": 1, "numbered": True},
        {"type": "text", "html": '<p style="color:red" onclick="steal()">Hello <b>there</b></p><script>alert(2)</script>'
                                 '<img src="https://made-up.example/x.png"><a href="javascript:alert(3)">x</a><a href="https://made-up.example/ok">ok</a>'
                                 '<p>{{asset.nope}} {{site.name}}</p>'},
        {"type": "repeat", "source": "findings", "filter": [{"field": "severity", "op": "gte", "value": 2}],
         "blocks": [{"type": "text", "html": "<p>{{finding.ref}}: {{finding.class}}</p>"}]},
        {"type": "image", "src": "https://made-up.example/remote.png"},
    ]}
    s, r = api(T, "POST", "/templates/render", {"template": mine, "format": "html"})
    html = r.get("html", "")
    body = html.split("<main>")[-1]
    check(f"a template of one's own ({s})", s == 200 and "Notes for Block A inverter field" in body and "<b>there</b>" in body)
    check("no scripts, styles, event handlers or images from the text", "<script" not in body and "onclick" not in body and 'style="color' not in body
          and "made-up.example/x.png" not in body and "made-up.example/remote.png" not in body)
    check("no javascript: links; web links kept", "javascript:" not in body and 'href="https://made-up.example/ok"' in body)
    check(f"unknown placeholders reported ({r.get('warnings')})", any("asset.nope" in w for w in r.get("warnings", [])) and "Kilnmoor Solar Park" in body)
    check("repeating blocks filtered (severity 2 and up)", "F-001: Hotspot" in body and "F-002: Cracked glass" in body and "F-003" not in body)
    s, r = api(T, "POST", "/templates/render", {"template": {"title": "x", "body": [{"type": "marquee"}]}, "format": "check"})
    check(f"unknown kinds of block refused ({s}: {r.get('message', '')[:60]})", s == 400 and "marquee" in r.get("message", ""))
    s, r = api(T, "POST", "/templates/render", {"template": {"body": []}, "format": "check"})
    check(f"a template needs a title ({s})", s == 400)
    s, r = api(T, "POST", "/templates/render", {"template": {"title": "x", "brand": {"fonts": {"body": "Comic Sans"}, "colours": {"primary": "red"}}}, "format": "check"})
    check(f"fonts and colours only from what the brand allows ({s})", s == 400 and "font" in r.get("message", "") and "colour" in r.get("message", ""))

    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=3000)
        try:
            page.goto(f"{APP}/dashboard/admin/templates", wait_until="load")
            page.wait_for_selector("[data-starter=standard]", timeout=30000)
            check("Report templates in Administration", page.locator(".admin__link", has_text="Report templates").count() == 1)
            page.wait_for_selector("iframe[data-part=pdf]", timeout=120000)
            check("the first starter previewed as a PDF", page.locator("iframe[data-part=pdf]").get_attribute("src").startswith("blob:")
                  and "pages" in page.locator(".rt__preview").inner_text())
            page.locator("[data-level=asset] summary").click()
            check("the placeholders listed", "asset.commissioned" in page.locator("[data-level=asset]").inner_text())
            page.screenshot(path="/out/templates_1_page.png", full_page=True)
            first = page.locator("iframe[data-part=pdf]").get_attribute("src")
            page.locator("[data-starter=short]").click()
            page.wait_for_function("s => document.querySelector('iframe[data-part=pdf]')?.src !== s", arg=first, timeout=120000)
            check("another starter previewed", page.locator("[data-starter=short].is-on").count() == 1)
            page.wait_for_function("() => { const b = [...document.querySelectorAll('[data-part=source] button')].find(x => x.textContent.includes('An inspection'));"
                                   " return b && !b.disabled; }", timeout=60000)
            page.locator("[data-part=source] mat-button-toggle", has_text="An inspection").click()
            page.wait_for_timeout(500)
            page.wait_for_selector(".rt__busy", state="detached", timeout=120000)
            check("with an inspection's data", page.locator("[data-part=inspection]").count() == 1 and "DRAFT" in page.locator(".rt__preview").inner_text())
            page.screenshot(path="/out/templates_2_inspection.png", full_page=True)
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            page.screenshot(path="/out/templates_failed.png", full_page=True)
            raise
        finally:
            b.close()
finally:
    if initials_id:
        api(T, "DELETE", f"/inspections/{PROJECT}/initials/{initials_id}")
    remove_person(OTHER)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
