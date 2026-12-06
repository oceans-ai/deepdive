"""Client brand kits (the reports plan, R7: functions/src/api/brand-kits.ts; Admin › Brand kits; the template's
"Whose brand"; the operators' "Who runs this copy"), on the dev stack, with a made-up client organisation, asset and
inspection reported on by the demo organisation:

  - who runs the copy: a service provider (the default) or the client; only operators set it;
  - a vendor's kit for a client: colours, fonts, logo; checked; listed with the client;
  - a template on our brand: unchanged; on the client's brand: the kit's colours, fonts and logo; the client's own
    kit, when it keeps one, wins over the vendor's;
  - the client runs the copy: the client's brand whatever the template says;
  - a locked report keeps the kit as it was;
  - in the browser: Admin › Brand kits, the editor's Whose brand, the operators' setting.

Made-up records; removes them (and puts the installation's setting back).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' pypdf==5.1.0 && python /smoke/brand_kits_smoke.py"
"""
import json, struct, sys, time, zlib
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import PEOPLE, open_signed_in, s3_delete_prefix

KC, API, APP = "http://localhost:8180/realms/deepdive", "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
TESTER = PEOPLE["tester@example.com"]
RUN = f"bk{int(time.time()) % 100000}"
VENDOR, CLIENT, A1, P = "example.com", f"{RUN}-client.example", f"{RUN}-asset", f"{RUN}-insp"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def png(rgb, w=40, h=16):
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


tok = requests.post(f"{KC}/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app", "username": "tester@example.com",
                                                                "password": "local-dev-password"}, timeout=30).json()["access_token"]
H = {"Authorization": f"Bearer {tok}"}


def api(method, path, body=None, raw=None):
    r = requests.request(method, f"{API}{path}", json=body if raw is None else None, data=raw, headers={**H, **({"Content-Type": "application/octet-stream"} if raw is not None else {})}, timeout=300)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {}


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
hosting_before = db.execute("select data from records where kind = 'installation' and id = 'hosting'").fetchone()
set_hosting = lambda v: put("installation", "hosting", {"hostedBy": v})
html_of = lambda tid: api("POST", "/v1/templates/render", {"templateId": tid, "which": "draft", "inspectionId": P, "format": "html"})[1].get("html", "")
GREEN, RED = "#0a7d4f", "#aa3300"
templates = []
# tester may be this installation's operator already: kept aside for the non-operator check, put back after
op_before = db.execute("select data from records where kind = 'operators' and id = %s", (TESTER,)).fetchone()
try:
    db.execute("delete from records where kind = 'operators' and id = %s", (TESTER,))
    db.execute("delete from records where kind = 'installation' and id = 'hosting'")
    put("organisations", CLIENT, {"name": f"Made-up Client {RUN}", "accessModel": "grants", "kind": "enterprise", "memberIds": [], "roles": {}})
    put("assets", A1, {"assetName": f"Made-up wind farm {RUN}", "domain": VENDOR, "ownerOrg": CLIENT, "industry": "Renewable energy", "assetType": "wind"})
    put("projects", P, {"name": f"Made-up survey {RUN}", "domain": VENDOR, "assetId": A1, "inspectionDate": "2026-06-16", "people": {TESTER: {"role": "owner"}}})
    time.sleep(3)

    print("Who runs the copy")
    check(f"a service provider, until set ({api('GET', '/v1/installation/hosting')[1]})", api("GET", "/v1/installation/hosting")[1].get("hostedBy") == "service-provider")
    check(f"only operators set it ({api('PUT', '/v1/operator/hosting', {'hostedBy': 'client'})[0]})", api("PUT", "/v1/operator/hosting", {"hostedBy": "client"})[0] == 403)

    print("A vendor's kit for a client")
    s, l = api("GET", f"/v1/orgs/{VENDOR}/brand-kits")
    c = next((x for x in l.get("clients", []) if x["key"] == f"org-{CLIENT}"), None)
    check(f"the client listed, no kit yet ({s})", s == 200 and c and not c["kit"] and not c["theirs"] and l["mayChange"])
    s1 = api("PUT", f"/v1/orgs/{VENDOR}/brand-kits/org-{CLIENT}", {"colours": {"primary": "green"}})[0]
    s2 = api("PUT", f"/v1/orgs/{VENDOR}/brand-kits/org-{CLIENT}", {"fonts": {"heading": "Comic Sans"}})[0]
    s3 = api("PUT", f"/v1/orgs/{VENDOR}/brand-kits/nope", {})[0]
    s4 = api("POST", f"/v1/orgs/{VENDOR}/brand-kits/org-{CLIENT}/logo?name=logo.png", raw=b"not an image")[0]
    check(f"checked: a colour, a font, which kit, the logo ({s1}, {s2}, {s3}, {s4})", (s1, s2, s3, s4) == (400, 400, 400, 400))
    s, _ = api("PUT", f"/v1/orgs/{VENDOR}/brand-kits/org-{CLIENT}", {"name": "Made-up green", "colours": {"primary": GREEN, "tableHead": "#e6f4ee"}, "fonts": {"heading": "Liberation Serif"}})
    s5, lg = api("POST", f"/v1/orgs/{VENDOR}/brand-kits/org-{CLIENT}/logo?name=logo.png", raw=png((10, 125, 79)))
    check(f"kept, with its logo ({s}, {s5})", s == 200 and s5 == 200 and lg["path"].startswith(f"brand-kits/{VENDOR}/org-{CLIENT}/"))
    l = api("GET", f"/v1/orgs/{VENDOR}/brand-kits")[1]
    k = next(x for x in l["clients"] if x["key"] == f"org-{CLIENT}")["kit"]
    check("listed with its colours and logo", k["colours"]["primary"] == GREEN and k["logo"])

    print("Templates: ours, or the client's")
    for use in ("ours", "client"):
        tid = api("POST", f"/v1/orgs/{VENDOR}/templates", {"starter": "standard", "title": f"{RUN} {use}"})[1]["id"]
        templates.append(tid)
        t = api("GET", f"/v1/templates/{tid}")[1]["draft"]
        t["brand"]["use"] = use
        api("PUT", f"/v1/templates/{tid}", {"template": t})
    ours, theirs = templates
    check("the setting kept", api("GET", f"/v1/templates/{theirs}")[1]["draft"]["brand"].get("use") == "client" and "use" not in api("GET", f"/v1/templates/{ours}")[1]["draft"]["brand"])
    h_ours, h_theirs = html_of(ours), html_of(theirs)
    check("ours: the template's colours", GREEN not in h_ours and "#2f5496" in h_ours)
    check("the client's: the kit's colours, fonts and logo", GREEN in h_theirs and "Liberation Serif" in h_theirs and "data:image/png;base64" in h_theirs)
    put("brand_kits", f"{CLIENT}--own", {"orgId": CLIENT, "key": "own", "name": "Their own", "colours": {"primary": RED}, "fonts": {}, "logo": None})
    time.sleep(1)
    check("the client's own kit wins over ours for them", RED in html_of(theirs) and GREEN not in html_of(theirs))
    l = api("GET", f"/v1/orgs/{VENDOR}/brand-kits")[1]
    check("listed: they keep their own", next(x for x in l["clients"] if x["key"] == f"org-{CLIENT}")["theirs"])
    db.execute("delete from records where kind = 'brand_kits' and id = %s", (f"{CLIENT}--own",))

    print("The client runs the copy")
    set_hosting("client")
    time.sleep(1)
    check("the client's brand whatever the template says", GREEN in html_of(ours))
    db.execute("delete from records where kind = 'installation' and id = 'hosting'")

    print("A locked report keeps the kit")
    api("PUT", f"/v1/inspections/{P}/template", {"parentId": theirs})
    api("POST", f"/v1/templates/{theirs}/publish", {})
    s, rep = api("POST", f"/v1/inspections/{P}/html-reports", {"name": f"Report {RUN}", "templateId": theirs})
    rid = rep.get("id")
    s2, lk = api("POST", f"/v1/html-reports/{rid}/lock", {"lock": True})
    kept = db.execute("select data->'reportData'->'brandKit'->'colours'->>'primary' from records where kind = 'reports' and id = %s", (rid,)).fetchone()
    check(f"kept when locked ({s}, {s2}, {kept})", kept and kept[0] == GREEN)

    print("In the browser")
    put("operators", TESTER, {"email": "tester@example.com", "createdAt": time.strftime("%Y-%m-%dT%H:%M:%SZ"), "madeBy": RUN})
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", wait_ms=2500, viewport={"width": 1500, "height": 1000})
        try:
            page.goto(f"{APP}/dashboard/admin/brand-kits", wait_until="load")
            page.wait_for_selector(f"[data-kit='org-{CLIENT}']", timeout=30000)
            page.locator(f"[data-kit='org-{CLIENT}']").click()
            page.wait_for_selector("[data-part=kit-editor]", timeout=5000)
            check("Admin › Brand kits: the client's kit, its logo", page.locator("[data-field=kit-name]").input_value() == "Made-up green"
                  and page.locator("[data-part=kit-logo]").count() == 1)
            page.locator("[data-colour=accent]").evaluate("(e) => { e.value = '#123456'; e.dispatchEvent(new Event('input', { bubbles: true })); }")
            page.locator("[data-act=kit-save]").click(); page.wait_for_timeout(1500)
            k = next(x for x in api("GET", f"/v1/orgs/{VENDOR}/brand-kits")[1]["clients"] if x["key"] == f"org-{CLIENT}")["kit"]
            check(f"changed and saved there ({k['colours'].get('accent')})", k["colours"].get("accent") == "#123456" and k["colours"]["primary"] == GREEN)
            page.screenshot(path="/out/brand_kits.png")
            page.goto(f"{APP}/dashboard/templates/{ours}/edit", wait_until="load")
            page.wait_for_selector("[role=tab]:has-text('Brand')", timeout=30000)
            page.locator("[role=tab]:has-text('Brand')").click()
            page.wait_for_selector("[data-part=brand-use]", timeout=5000)
            page.locator("[data-use=client]").click(); page.wait_for_timeout(300)
            page.locator("[data-act=save]").click(); page.wait_for_timeout(1500)
            check("the editor: Whose brand set to the client's", api("GET", f"/v1/templates/{ours}")[1]["draft"]["brand"].get("use") == "client")
            page.goto(f"{APP}/operator", wait_until="load")
            page.wait_for_selector("[data-card=hosting]", timeout=30000)
            page.locator("[data-card=hosting]").scroll_into_view_if_needed()
            page.get_by_text("The client itself").click(); page.wait_for_timeout(1500)
            check("operators: who runs this copy", api("GET", "/v1/installation/hosting")[1].get("hostedBy") == "client")
            page.screenshot(path="/out/operator_hosting.png")
            check(f"no page errors ({errors[:2]})", not errors)
        finally:
            ctx.close(); b.close()
finally:
    db.execute("delete from records where kind = 'operators' and id = %s and data->>'madeBy' = %s", (TESTER, RUN))
    if op_before:
        put("operators", TESTER, op_before[0])
    db.execute("delete from records where kind = 'installation' and id = 'hosting'")
    if hosting_before:
        put("installation", "hosting", hosting_before[0])
    ids = [r[0] for r in db.execute("select id from records where kind = 'html_templates' and (data->>'title' like %s or data->>'projectId' = %s)", (f"{RUN}%", P)).fetchall()]
    db.execute("delete from records where kind = 'html_template_versions' and data->>'templateId' = any(%s)", (ids,))
    db.execute("delete from records where kind = 'html_templates' and id = any(%s)", (ids,))
    db.execute("delete from records where kind in ('reports', 'seals') and data::text like %s", (f"%{P}%",))
    db.execute("delete from records where kind = 'brand_kits' and (id like %s or id like %s)", (f"{VENDOR}--org-{CLIENT}", f"{CLIENT}--%"))
    db.execute("delete from records where id like %s", (f"{RUN}%",))
    try:
        s3_delete_prefix(f"brand-kits/{VENDOR}/org-{CLIENT}/")
    except Exception as e:
        print("  (logo left:", e, ")")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
