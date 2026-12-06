"""The report template editor (the reports plan, R3: frontend template-editor/, functions/src/api/template-library.ts
images, functions/src/reports render styles), on the dev stack:

  - template images: uploaded by those who may change the template, kept under templates/<orgId>/, checked to be
    what they say (PNG, JPEG, SVG without scripts); only an organisation's own template images go into reports
    (a template naming another's, or any other stored file, gets nothing);
  - the brand's new looks: cover background / photo / full bleed, header and footer bands, text tones, coloured boxes;
  - in the browser: the editor opens with the cover, header, footer and body; blocks dragged in from the palette,
    added, moved, undone and redone; a heading changed; a placeholder clicked into it; the brand's colour (with the
    contrast warning), a logo uploaded, a cover layout chosen; saved and published; the PDF shows it all;
  - a site's version opens with the brand locked; an inspection's version from its Reports tab.

Made-up templates and images on the demo organisation; removes them.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 'psycopg[binary]==3.2.3' pypdf==5.1.0 boto3 && python /smoke/template_editor_smoke.py"
"""
import base64, io, struct, sys, time, zlib
sys.path.insert(0, "/smoke")
from pypdf import PdfReader
from playwright.sync_api import sync_playwright
from stack import API, PROJECT, Records, api, ensure_person, http, remove_person, s3_delete_prefix, sign_in, open_signed_in

APP = "http://localhost:4200"
RUN = f"te{int(time.time()) % 100000}"
ORG, SITE = "example.com", "demo-site-1"
OUT = f"{RUN}-outsider@example.com"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def png(w=60, h=24, rgb=(59, 42, 110)):
    """A made-up PNG of one colour."""
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def upload(tok, tid, name, data):
    return http("POST", f"{API}/templates/{tid}/images?name={name}", token=tok, raw=data, headers={"Content-Type": "application/octet-stream"})


db = Records()
starter_copies = []
T = sign_in("tester@example.com")
ensure_person(OUT)
O = sign_in(OUT, "made-up-pass-1")
open("/tmp/logo.png", "wb").write(png())
try:
    s, r = api(T, "POST", f"/orgs/{ORG}/templates", {"starter": "standard", "title": f"{RUN} Brand"})
    tid = r["id"]

    print("Template images")
    s, r = upload(T, tid, "logo.png", png())
    logo = r.get("path", "")
    check(f"uploaded, under the organisation's templates ({s}, {logo})", s == 200 and logo.startswith(f"templates/{ORG}/{tid}/") and logo.endswith("logo.png"))
    s, r = upload(T, tid, "fake.png", b"not an image at all")
    check(f"what it says it is ({s})", s == 400)
    s, r = upload(T, tid, "x.svg", b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    check(f"SVG without scripts ({s})", s == 400)
    s, r = upload(T, tid, "x.gif", b"GIF89a")
    check(f"PNG, JPEG or SVG only ({s})", s == 400)
    s, r = upload(O, tid, "logo.png", png())
    check(f"not by someone who can't change the template ({s})", s in (403, 404))
    s, r = api(T, "GET", f"/templates/{tid}/image-link?path={logo}")
    check("a link to show it in the editor", s == 200 and r.get("url", "").startswith("http"))
    s, r = api(T, "GET", f"/templates/{tid}/image-link?path=reports/anything.pdf")
    check(f"only its own images ({s})", s == 404)

    print("Only an organisation's own template images go into reports")
    s, full = api(T, "GET", f"/templates/{tid}")
    t = full["draft"]
    t["brand"]["logo"] = "templates/not-mine.example/x/logo.png"
    s, r = api(T, "PUT", f"/templates/{tid}", {"template": t})
    check(f"a template can't be saved naming another's images ({s})", s == 400 and "uploaded" in r.get("message", ""))
    t["brand"]["logo"] = logo
    s, r = api(T, "POST", "/templates/render", {"template": t, "format": "html"})
    check("its own logo in the report", s == 200 and "data:image/png;base64," in r["html"])
    for other in ("templates/not-mine.example/x/logo.png", "projects/demo/images/photo.png", f"templates/{ORG}/../reports/x.png"):
        t["brand"]["logo"] = other
        s, r = api(O, "POST", "/templates/render", {"template": t, "format": "html"}) if other.startswith(f"templates/{ORG}") else api(T, "POST", "/templates/render", {"template": t, "format": "html"})
        check(f"nothing from {other.split('/')[0]}/{other.split('/')[1]}… ({s})", s == 200 and "data:image/png;base64," not in r["html"])
    t["brand"]["logo"] = logo
    s, r = api(O, "POST", "/templates/render", {"template": t, "format": "html"})
    check("nor this organisation's, for someone outside it", s == 200 and "data:image/png;base64," not in r["html"])

    print("The brand's looks")
    t2 = dict(t)
    t2["brand"] = dict(t["brand"], coverStyle={"background": "#102030", "bleed": True, "frame": False, "image": logo},
                       headerStyle={"background": "#3b2a6e", "ink": "#ffffff"}, footerStyle={"rule": "#3b2a6e"})
    t2["body"] = [{"type": "box", "fill": "primary", "border": False, "blocks": [{"type": "text", "html": "<p>Banded</p>", "tone": "light"}]},
                  {"type": "heading", "text": "Accent heading", "level": 1, "tone": "accent", "align": "center"}]
    s, r = api(T, "POST", "/templates/render", {"template": t2, "format": "html"})
    h = r.get("html", "")
    check("cover: colour, photo, to the edges", 'class="cover bleed no-frame"' in h and "background-color:#102030" in h and "background-image:url(" in h and "margin: 0mm" in h)
    check("header band and footer line", ".run-header { background:#3b2a6e" in h and "border-top: 1.2pt solid #3b2a6e" in h)
    check("a coloured band with white text, an accent heading", 'class="box a-left f-primary no-border"' in h and 'class="text t-light"' in h and 'class="h t-accent a-center"' in h)
    s, r = api(T, "POST", "/templates/render", {"template": dict(t, brand=dict(t["brand"], headerStyle={"background": "purple"})), "format": "check"})
    check(f"only colours like #3b2a6e ({s})", s == 400)

    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=3000, viewport={"width": 1440, "height": 2400})
        try:
            page.goto(f"{APP}/dashboard/admin/templates", wait_until="load")
            page.wait_for_selector(f"[data-template='{RUN} Brand']", timeout=30000)
            before = {t["id"] for t in api(T, "GET", f"/orgs/{ORG}/templates?retired=1")[1]}
            page.locator("[data-starter=short]").click()
            page.locator("[data-act=edit-starter]").click()
            page.wait_for_url("**/dashboard/templates/*/edit", timeout=30000)
            copy = page.url.split("/templates/")[1].split("/")[0]
            starter_copies.append(copy)
            page.wait_for_selector("[data-list=body] [data-block]", timeout=30000)
            check("a starting template's Edit makes the organisation's copy and opens it", copy not in before
                  and api(T, "GET", f"/templates/{copy}")[1].get("basedOn") == {"starter": "short"})
            page.goto(f"{APP}/dashboard/admin/templates", wait_until="load")
            page.wait_for_selector("[data-starter=short]", timeout=30000)
            page.locator("[data-starter=short]").click()
            page.wait_for_function("() => document.querySelector('[data-act=edit-starter]')?.textContent.includes('your copy')", timeout=30000)
            page.locator("[data-act=edit-starter]").click()
            page.wait_for_url(f"**/dashboard/templates/{copy}/edit", timeout=30000)
            check("and the second time opens that copy again", len({t["id"] for t in api(T, "GET", f"/orgs/{ORG}/templates?retired=1")[1]} - before) == 1)
            page.goto(f"{APP}/dashboard/admin/templates", wait_until="load")
            page.wait_for_selector(f"[data-template='{RUN} Brand']", timeout=30000)
            page.locator(f"[data-template='{RUN} Brand']").click()
            page.wait_for_selector("[data-act=edit]", timeout=30000)
            page.locator("[data-act=edit]").click()
            page.wait_for_url(f"**/dashboard/templates/{tid}/edit", timeout=30000)
            page.wait_for_selector("[data-list=body] [data-block]", timeout=30000)
            areas = page.locator("[data-area]").evaluate_all("els => els.map(e => e.dataset.area)")
            check(f"the editor: cover, header, footer and the report ({areas})", areas == ["cover", "coverFoot", "header", "footer", "body"])
            page.locator("[data-area=header]").click()
            check("the header's blocks, folded until opened", page.locator("[data-list=header] [data-block=columns]").count() == 1 and page.locator("[data-list=cover]").count() == 0)
            page.locator("[data-area=header]").click()
            page.wait_for_selector("iframe[data-part=pdf]", timeout=120000)
            check("with a live preview", page.locator("iframe[data-part=pdf]").get_attribute("src").startswith("blob:"))
            body = lambda: page.locator("[data-list=body] > [data-block]").count()
            n0 = body()
            # drag "Heading" from the palette to the top of the report
            src = page.locator("[data-palette=heading]").bounding_box()
            dst = page.locator("[data-list=body] > [data-block]").first.bounding_box()
            page.mouse.move(src["x"] + 20, src["y"] + 10); page.mouse.down()
            for i in range(1, 16):
                page.mouse.move(src["x"] + 20 + (dst["x"] + 40 - src["x"] - 20) * i / 15, src["y"] + 10 + (dst["y"] + dst["height"] / 4 - src["y"] - 10) * i / 15)
                page.wait_for_timeout(30)
            page.mouse.up(); page.wait_for_timeout(500)
            rows = lambda: page.locator("[data-list=body] > [data-block]")
            kinds = lambda: rows().evaluate_all("els => els.map(e => e.dataset.block)")
            at = lambda text: next((i for i, t in enumerate(rows().all_inner_texts()) if text in t), -1)
            k = at("New section")
            check(f"a block dragged in from the palette, near the top of the report ({n0} → {body()}, at {k})", body() == n0 + 1 and 0 <= k <= 1)
            check("and chosen, its settings shown", page.locator("[data-props=heading]").count() == 1)
            page.fill("[data-prop=text]", "Executive summary ")
            page.locator("[data-prop=text]").focus()
            page.locator(".mat-mdc-tab", has_text="Placeholders").click()
            page.locator("[data-placeholder='asset.name']").click()
            page.locator(".mat-mdc-tab", has_text="Sections").click()
            val = page.locator("[data-prop=text]").input_value()
            check(f"a placeholder clicked in ({val!r})", val == "Executive summary {{asset.name}}")
            check("the outline follows", at("Executive summary") == k)
            check("unsaved changes shown", "Unsaved" in page.locator("[data-part=state]").inner_text())
            page.locator("[data-palette=text]").click()
            check("a block added after the chosen one", kinds()[k + 1] == "text" and body() == n0 + 2)
            page.locator("[data-act=undo]").click()
            check("undone", body() == n0 + 1)
            page.locator("[data-act=redo]").click()
            check("and redone", body() == n0 + 2)
            rows().nth(k + 1).locator(".bl__row").click()
            rows().nth(k + 1).locator("[data-act=remove]").click()
            rows().nth(k).locator(".bl__row").click(); rows().nth(k).locator("[data-act=down]").click()
            check("moved down", at("Executive summary") == k + 1 and body() == n0 + 1)
            k += 1

            page.locator(".mat-mdc-tab", has_text="Brand").click()
            page.locator("[aria-label='Primary (headings, bands) (hex)']").fill("#f5e663"); page.keyboard.press("Tab")
            page.wait_for_timeout(300)
            check("a hard-to-read colour warned about", page.locator("[data-part=contrast]").count() >= 1)
            page.locator("[aria-label='Primary (headings, bands) (hex)']").fill("#2d5f4a"); page.keyboard.press("Tab")
            page.wait_for_timeout(300)
            check("a readable one not", page.locator("[data-part=contrast]").count() == 0)
            page.locator("[data-act=upload-logo] ~ input[type=file]").set_input_files("/tmp/logo.png")
            page.wait_for_selector("img[data-part=logo]", timeout=30000)
            check("a logo uploaded and shown", True)
            page.locator("[data-cover=band]").click()
            page.locator("mat-dialog-container button", has_text="Use it").click()
            page.wait_for_timeout(400)
            page.locator(".mat-mdc-tab", has_text="Sections").click()
            page.locator("[data-area=cover]").click()
            check("a cover layout chosen", "Band (primary)" in page.locator("[data-list=cover]").inner_text())
            page.screenshot(path="/out/editor_1.png")
            page.locator("[data-act=save]").click()
            page.wait_for_function("() => document.querySelector('[data-part=state]').textContent.includes('Draft')", timeout=30000)
            s, saved = api(T, "GET", f"/templates/{tid}")
            d = saved["draft"]
            check("saved", d["body"][k]["text"] == "Executive summary {{asset.name}}" and d["brand"]["colours"]["primary"] == "#2d5f4a"
                  and d["brand"]["logo"].startswith(f"templates/{ORG}/{tid}/") and any(x.get("fill") == "primary" for x in d["brand"]["cover"]))
            page.locator("[data-act=publish]").click()
            page.wait_for_function("() => document.querySelector('[data-part=state]').textContent.includes('Published v1')", timeout=30000)
            s, r = api(T, "POST", "/templates/render", {"templateId": tid, "format": "pdf"}, timeout=300)
            text = "\n".join(pg.extract_text() or "" for pg in PdfReader(io.BytesIO(base64.b64decode(r["pdf"]))).pages)
            s, h = api(T, "POST", "/templates/render", {"templateId": tid, "format": "html"})
            check("published: the report has the new section, the logo and colours", "Executive summary Block A inverter field" in text
                  and "data:image/png;base64," in h["html"] and "#2d5f4a" in h["html"])
            page.screenshot(path="/out/editor_2_published.png")
            check(f"no page errors ({errors[:2]})", not errors)

            s, r = api(T, "POST", f"/sites/{SITE}/templates", {"parentId": tid, "title": f"{RUN} Site"})
            sv = r["id"]
            page.goto(f"{APP}/dashboard/templates/{sv}/edit", wait_until="load")
            page.wait_for_selector("[data-list=body] [data-block]", timeout=30000)
            check("a site's version: its sections only", page.locator("[data-area]").evaluate_all("els => els.map(e => e.dataset.area)") == ["body"]
                  and "site version" in page.locator("[data-part=level]").inner_text().lower())
            page.locator(".mat-mdc-tab", has_text="Brand").click()
            check("the brand locked there", page.locator("[data-part=brand-locked]").count() == 1 and page.locator("fieldset.bb").evaluate("e => e.disabled"))
            page.locator(".mat-mdc-tab", has_text="Sections").click()
            page.locator("[data-palette=page-break]").click()
            page.locator("[data-act=save]").click()
            page.wait_for_function("() => document.querySelector('[data-part=state]').textContent.includes('Draft')", timeout=30000)
            s, sd = api(T, "GET", f"/templates/{sv}")
            check("its sections saved", sd["draft"]["body"][-1]["type"] == "page-break" and sd["draft"]["brand"]["colours"]["primary"] == "#2d5f4a")

            api(T, "POST", f"/templates/{sv}/retire", {"retired": True})
            api(T, "PUT", f"/templates/{tid}/applies", {"default": True, "industries": [], "assetTypes": [], "standards": [], "siteIds": [], "assetIds": []})
            page.goto(f"{APP}/dashboard/projects/{PROJECT}/reports", wait_until="load")
            page.wait_for_selector("[data-act=edit-own]", timeout=60000)
            page.locator("[data-act=edit-own]").click()
            page.wait_for_url("**/dashboard/templates/*/edit?back=*", timeout=30000)
            page.wait_for_selector("[data-part=level]", timeout=30000)
            check("an inspection's own version from its Reports tab", "inspection" in page.locator("[data-part=level]").inner_text().lower()
                  and page.locator("[data-area]").count() == 1)
            page.screenshot(path="/out/editor_3_inspection.png")
            page.locator("[data-act=back]").click()
            page.wait_for_url(f"**/dashboard/projects/{PROJECT}/reports", timeout=30000)
            check("and back to the Reports tab", True)
        except Exception:
            page.screenshot(path="/out/editor_failed.png", full_page=True)
            raise
        finally:
            b.close()
finally:
    ids = [r[0] for r in db.db.execute("select id from records where kind = 'html_templates' and (data->>'title' like %s or data->>'parentId' in "
                                       "(select id from records where kind = 'html_templates' and data->>'title' like %s))", (f"{RUN}%", f"{RUN}%")).fetchall()]
    ids += starter_copies
    db.db.execute("delete from records where kind = 'html_template_versions' and data->>'templateId' = any(%s)", (ids,))
    db.db.execute("delete from records where kind = 'html_templates' and id = any(%s)", (ids,))
    db.db.execute("delete from records where kind = 'html_templates' and data->>'level' = 'inspection' and data->>'projectId' = %s", (PROJECT,))
    try:
        for i in ids:
            s3_delete_prefix(f"templates/{ORG}/{i}/")
    except Exception as e:
        print("  (images left:", e, ")")
    remove_person(OUT)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
