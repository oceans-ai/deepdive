"""Word files as report templates (the reports plan, R7c: functions/src/reports/docx-import.ts, api/template-library.ts
importWord; the editor's notes and placeholder suggestions), on the dev stack, with made-up Word files:

  - a Word template: its title, headings (levels), paragraphs with bold, a placeholder split across differently
    formatted runs, Word placeholders mapped ({{assetName}} → {{asset.name}}), a list, a label / placeholder table as
    a details table, a fixed table kept as a table, a picture stored as the template's image, a page break, an unknown
    placeholder noted; in the organisation's brand; notes kept until the first save;
  - not a Word file: refused; only administrators;
  - a finished old report: its fixed wording that is one of the previewed data's details offered as the placeholder,
    put in with one click;
  - in the browser: New template › From a Word file, into the editor with its notes.

Made-up files and templates in the demo organisation; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' pypdf==5.1.0 python-docx==1.1.2 && python /smoke/word_import_smoke.py"
"""
import io, struct, sys, time, zlib
sys.path.insert(0, "/smoke")
import psycopg, requests
from docx import Document
from docx.shared import Mm
from playwright.sync_api import sync_playwright
from stack import open_signed_in, s3_delete_prefix

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"wi{int(time.time()) % 100000}"
ORG = "example.com"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def png(rgb, w=60, h=30):
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def word_template():
    d = Document()
    d.add_heading(f"{RUN} Made-up survey template", 0)
    d.add_heading("Introduction", 1)
    p = d.add_paragraph("This report covers ")
    p.add_run("the asset").bold = True
    p.add_run(" named ")
    p.add_run("{{asset")
    r = p.add_run("Name}}"); r.italic = True
    p.add_run(" for {{companyName}}.")
    d.add_paragraph("First point", style="List Bullet")
    d.add_paragraph("Second point", style="List Bullet")
    d.add_heading("Details", 2)
    t = d.add_table(rows=2, cols=2)
    t.cell(0, 0).text, t.cell(0, 1).text = "Client", "{{companyName}}"
    t.cell(1, 0).text, t.cell(1, 1).text = "Report date", "{{date}}"
    d.add_heading("Ratings", 2)
    t2 = d.add_table(rows=3, cols=3)
    for i, row in enumerate([["Rating", "Meaning", "Action"], ["1", "Minor", "Monitor"], ["3", "Severe", "Repair now"]]):
        for j, v in enumerate(row):
            t2.cell(i, j).text = v
    d.add_paragraph("Unknown here: {{mysteryField}}")
    d.add_picture(io.BytesIO(png((200, 60, 40))), width=Mm(30))
    d.add_page_break()
    d.add_heading("Findings", 1)
    d.add_paragraph("See the table of findings.")
    b = io.BytesIO(); d.save(b)
    return b.getvalue()


def old_report():
    d = Document()
    d.add_heading("Old report", 0)
    d.add_paragraph("We inspected Block A inverter field at Kilnmoor Solar Park for Contoso Renewables.")
    b = io.BytesIO(); d.save(b)
    return b.getvalue()


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": "tester@example.com",
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]


def upload(data, name, org=ORG, token=None):
    r = requests.post(f"{API}/v1/orgs/{org}/templates/import-word?name={name}", data=data, timeout=120,
                      headers={"Authorization": f"Bearer {token or tok}", "Content-Type": "application/octet-stream"})
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {}


def api(method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=120)
    return r.status_code, r.json()


db = psycopg.connect(PG, autocommit=True)
folders = []
try:
    print("A Word template")
    s, r = upload(word_template(), f"{RUN}-template.docx")
    check(f"brought in ({s}, {r.get('blocks')} blocks, {r.get('placeholders')})", s == 200 and r.get("id") and r["blocks"] >= 10)
    tid = r.get("id")
    g = api("GET", f"/v1/templates/{tid}")[1]
    d = g["draft"]
    body = d["body"]
    types = [b["type"] for b in body]
    print("   ", types)
    heads = [(b["text"], b["level"]) for b in body if b["type"] == "heading"]
    check(f"headings and their levels ({heads})", (f"{RUN} Made-up survey template", 1) in heads and ("Introduction", 1) in heads and ("Details", 2) in heads)
    intro = next(b for b in body if b["type"] == "text" and "This report covers" in b["html"])
    check(f"a placeholder split across runs kept, Word placeholders mapped ({intro['html'][:120]})", "{{asset.name}}" in intro["html"] and "{{client.name}}" in intro["html"])
    check("the list as a list", any(b["type"] == "text" and "<li>First point</li>" in b["html"] for b in body))
    fields = next((b for b in body if b["type"] == "fields"), None)
    check(f"the label / placeholder table as a details table ({fields and fields['rows']})", fields and fields["rows"] == [
        {"label": "Client", "field": "client.name"}, {"label": "Report date", "field": "report.date"}])
    check("the fixed table kept as a table", any(b["type"] == "text" and "<table>" in b["html"] and "Repair now" in b["html"] for b in body))
    img = next((b for b in body if b["type"] == "image"), None)
    check(f"the picture as the template's image ({img and img.get('src')})", img and img["src"].startswith(f"templates/{ORG}/import-"))
    if img: folders.append("/".join(img["src"].split("/")[:3]) + "/")
    check("the page break", "page-break" in types and types.index("page-break") < max(i for i, b in enumerate(body) if b["type"] == "heading"))
    notes = g.get("importNotes") or []
    check(f"notes: the unknown placeholder, the fixed table, the header ({len(notes)})", any("{{mysteryField}}" in n for n in notes)
          and any("fixed table" in n for n in notes) and any("header" in n for n in notes))
    check("in the organisation's brand (not the starter's)", d["brand"]["colours"]["primary"] and d.get("kind") == "inspection")
    s, ren = api("POST", "/v1/templates/render", {"templateId": tid, "which": "draft", "format": "check"})
    check(f"it renders; the unknown one reported ({ren.get('unknown')})", s == 200 and ren.get("unknown") == ["mysteryField"])
    api("PUT", f"/v1/templates/{tid}", {"template": d})
    check("the notes go once it is saved", not api("GET", f"/v1/templates/{tid}")[1].get("importNotes"))

    print("Refused")
    s1, _ = upload(b"not a zip", "x.docx")
    s2, _ = upload(b"PK\x03\x04 broken", "x.docx")
    check(f"not a Word file ({s1}, {s2})", s1 == 400 and s2 == 400)
    s3, _ = upload(word_template(), "x.docx", org="other.example")
    check(f"only the organisation's administrators ({s3})", s3 == 403)

    print("A finished old report, and in the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2500, viewport={"width": 1500, "height": 1000})
        try:
            page.goto(f"{APP}/dashboard/admin/templates", wait_until="load")
            page.wait_for_selector("[data-act=new]", timeout=30000)
            page.locator("[data-act=new]").click()
            check("New template › From a Word file", page.locator("[data-new=word]").count() == 1)
            page.keyboard.press("Escape")
            open(f"/tmp/{RUN}-old-report.docx", "wb").write(old_report())
            page.locator("[data-part=word-file]").set_input_files(f"/tmp/{RUN}-old-report.docx")
            page.wait_for_function("location.pathname.endsWith('/edit')", timeout=60000)
            page.wait_for_selector("[data-part=checks]", timeout=60000)
            # the made-up data: its details match the old report's wording
            page.locator("mat-button-toggle:has-text('Sample data')").click()
            page.wait_for_timeout(4000)
            page.locator("[data-part=checks] summary").click()
            m = page.locator("[data-check^='match:']")
            check(f"its fixed wording offered as placeholders ({m.count()})", m.count() >= 3)
            check("the notes shown", page.locator("[data-check^='import:']").count() >= 1)
            page.screenshot(path="/out/word_import_checks.png")
            asset = page.locator("[data-check^='match:'][data-check$=':asset.name']")
            asset.locator("[data-fix='Use {{asset.name}}']").click(); page.wait_for_timeout(300)
            page.locator("[data-act=save]").click(); page.wait_for_timeout(1500)
            oid = page.url.split("/templates/")[1].split("/")[0]
            t = api("GET", f"/v1/templates/{oid}")[1]["draft"]
            check("one put in: the asset's name as its placeholder", any("We inspected {{asset.name}} at" in x.get("html", "") for x in t["body"]))
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    ids = [r[0] for r in db.execute("select id from records where kind = 'html_templates' and (data->>'title' like %s or data->'basedOn'->>'word' like %s)",
                                    (f"{RUN}%", f"{RUN}%")).fetchall()]
    db.execute("delete from records where kind = 'html_template_versions' and data->>'templateId' = any(%s)", (ids,))
    db.execute("delete from records where kind = 'html_templates' and id = any(%s)", (ids,))
    for f in folders:
        try:
            s3_delete_prefix(f)
        except Exception as e:
            print("  (images left:", e, ")")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
