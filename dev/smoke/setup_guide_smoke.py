"""A new organisation's guided setup (onboarding O2: frontend workspace/setup-guide.component.ts, functions/src/api/
setup-guide.ts), on the dev stack:

  - an operator sets up a new organisation (it inspects for clients) and invites its administrator, who accepts;
  - signed in, the administrator lands on the guided setup; the organisation (Solar words and role names), a client
    and its site, an asset one at a time, more from a spreadsheet (checked first: new, already there, unknown types),
    then a colleague invited; Home after it shows no "finish setting up";
  - through the API: only its owners and admins change the guide; only its people import assets; a dry run makes nothing.

Made-up people and organisations; removes what it makes.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/setup_guide_smoke.py"
"""
import json, re, sys, time
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import ensure_person, remove_person, sign_in, open_signed_in

API, MAIL = "http://localhost:5014", "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"sg{int(time.time()) % 100000}"
OP, ADMIN, MATE = f"{RUN}-operator@example.com", f"{RUN}-owner@example.com", f"{RUN}-mate@example.com"
OUT = ("outsider@other.example", "vPCdsyIw3Akg1Q2aDggI2XXbOUcU")
CSV = "/tmp/assets.csv"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


db = psycopg.connect(PG, autocommit=True)
rec = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
org = None
op_uid = ensure_person(OP)
admin_uid = ensure_person(ADMIN)
db.execute("insert into records (kind, id, data) values ('operators', %s, %s) on conflict (kind, id) do update set data = excluded.data",
           (op_uid, json.dumps({"uid": op_uid, "email": OP, "name": "Made-up operator", "createdBy": "smoke"})))
try:
    H = {"Authorization": f"Bearer {sign_in(OP, 'made-up-pass-1')}"}
    r = requests.post(f"{API}/v1/operator/orgs", json={"name": f"Made-up Inspections {RUN}", "kind": "vendor", "adminEmail": ADMIN}, headers=H, timeout=60)
    org = r.json().get("orgId")
    check(f"a new organisation starts its guided setup ({r.status_code})", r.status_code == 201 and (rec("organisations", org) or {}).get("setupGuide", {}).get("status") == "open")
    msg = None
    for _ in range(30):
        found = requests.get(f"{MAIL}/api/v1/search", params={"query": f"to:{ADMIN}"}, timeout=10).json().get("messages", [])
        if found:
            msg = requests.get(f"{MAIL}/api/v1/message/{found[0]['ID']}", timeout=10).json(); break
        time.sleep(1)
    t = re.search(r"/join/([A-Za-z0-9_-]{20,})", (msg or {}).get("HTML", ""))
    AH = {"Authorization": f"Bearer {sign_in(ADMIN, 'made-up-pass-1')}"}
    r = requests.post(f"{API}/v1/invitations/by-token/{t.group(1) if t else 'x'}/accept", headers=AH, timeout=30)
    check(f"its administrator accepts ({r.status_code})", r.status_code == 200)

    print("Through the API")
    OH = {"Authorization": f"Bearer {sign_in(OUT[0], 'local-dev-password')}"}
    r = requests.patch(f"{API}/v1/orgs/{org}/setup-guide", json={"status": "done"}, headers=OH, timeout=30)
    check(f"someone else can't change its guide ({r.status_code})", r.status_code == 403)
    r = requests.post(f"{API}/v1/orgs/{org}/import-assets", json={"rows": [{"asset": "X"}]}, headers=OH, timeout=30)
    check(f"nor import its assets ({r.status_code})", r.status_code == 403)
    r = requests.post(f"{API}/v1/orgs/{org}/import-assets", json={"rows": [{"site": "Dry site", "asset": "Dry asset"}], "dryRun": True}, headers=AH, timeout=30)
    made = db.execute("select count(*) from records where kind = 'assets' and data->>'domain' = %s", (org,)).fetchone()[0]
    check(f"a dry run says what it would make, and makes nothing ({r.json()})", r.status_code == 200 and r.json().get("assets") == 1
          and r.json().get("sites") == 1 and made == 0)
    r = requests.patch(f"{API}/v1/orgs/{org}/setup-guide", json={"completed": ["nonsense"]}, headers=AH, timeout=30)
    check(f"only its steps ({r.status_code})", r.status_code == 400)

    print("In the browser")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, ADMIN, password="made-up-pass-1", wait_ms=6000)
        try:
            check(f"the administrator lands on the guided setup ({page.url})", page.url.endswith("/dashboard/setup"))
            page.wait_for_selector("[data-step=organisation]", timeout=20000); page.wait_for_timeout(1500)
            check("it knows the organisation works for clients", page.get_by_role("radio", name=re.compile("for clients")).is_checked())
            page.wait_for_selector("[data-pack=solar]", timeout=10000)
            page.locator("[data-pack=solar]").click()   # the Generic pack it starts with gives way to Solar
            check("the Solar pack: the main one, its role names", "Asset Manager" in page.locator("[data-part=pack-roles]").inner_text()
                  and "main" in page.locator("[data-pack=solar]").inner_text().lower())
            page.screenshot(path="/out/guide_1_org.png", full_page=True)
            page.get_by_role("button", name="Save and continue").click()
            page.wait_for_selector("[data-step=sites]", timeout=20000)
            o = rec("organisations", org)
            roles = [x["name"] for x in (rec("functional_roles", r[0]) for r in db.execute(
                "select id from records where kind = 'functional_roles' and data->>'orgId' = %s", (org,)).fetchall())]
            check(f"the owner's profile has the industry, so no profile banner ({(rec('users', admin_uid) or {}).get('industries')})",
                  (rec("users", admin_uid) or {}).get("industries") == ["Renewable energy"] and page.get_by_text("Add the industries you work in").count() == 0)
            check(f"saved: the Solar pack, its words and role names ({o.get('packs')}, {o.get('industryPresets')}; {sorted(roles)[:3]}…)",
                  o.get("packs") == ["solar"] and o.get("industryPresets") == ["solar"] and "Asset Manager" in roles and "organisation" in o["setupGuide"]["completed"])

            page.fill("#sg-client", "Made-up Solar Client"); page.fill("#sg-site", "Made-up Plant A")
            page.get_by_role("button", name="Add", exact=True).click(); page.wait_for_timeout(2500)
            check("a client and its site", db.execute("select count(*) from records where kind = 'sites' and data->>'domain' = %s and data->>'name' = 'Made-up Plant A'",
                                                     (org,)).fetchone()[0] == 1)
            page.screenshot(path="/out/guide_2_sites.png", full_page=True)
            page.get_by_role("button", name="Continue").click()
            page.wait_for_selector("[data-step=assets]", timeout=20000)

            page.fill("#sg-asset", "Block 01")
            page.locator("#sg-asset-type").click(); page.get_by_role("option", name="Block", exact=True).click()
            page.get_by_role("button", name="Add", exact=True).click(); page.wait_for_timeout(2500)
            a = db.execute("select data from records where kind = 'assets' and data->>'domain' = %s and data->>'assetName' = 'Block 01'", (org,)).fetchone()
            check(f"an asset, at the site, a Block ({a and a[0].get('assetClass')})", a and a[0].get("assetClass") == "solar-block" and a[0].get("siteId"))

            page.locator("mat-button-toggle", has_text="From a spreadsheet").click()
            with open(CSV, "w") as f:
                f.write("Client,Site,Asset,Type\n"
                        "Made-up Solar Client,Made-up Plant A,Block 01,Block\n"            # already there
                        "Made-up Solar Client,Made-up Plant A,Block 02,Block\n"
                        "Made-up Solar Client,Made-up Plant B,Inverter 1,Inverter station\n"
                        "Another made-up client,Made-up Plant C,Mystery thing,Gizmo\n")      # unknown type
            with page.expect_download() as dl:
                page.get_by_role("button", name="Download the template").click()
            check(f"a template to fill in ({dl.value.suggested_filename})", dl.value.suggested_filename == "deepdive-assets.xlsx")
            page.set_input_files("[data-input=sheet]", CSV)
            page.wait_for_selector("[data-preview] .sg__counts b:nth-of-type(2)", timeout=20000); page.wait_for_timeout(1000)
            counts = page.locator("[data-preview] .sg__counts").inner_text()
            check(f"checked first: 3 new, 1 already there, 2 new sites, 1 new client ({counts.strip()})",
                  re.search(r"new: 3 assets, 2 sites, 1 client\b", counts) and "already there: 1" in counts)
            check("an unknown type is pointed out", "Gizmo" in page.locator("[data-preview] .warn").inner_text())
            page.screenshot(path="/out/guide_3_sheet.png", full_page=True)
            page.locator("[data-act=import]").click(); page.wait_for_timeout(4000)
            n = db.execute("select count(*) from records where kind = 'assets' and data->>'domain' = %s", (org,)).fetchone()[0]
            check(f"added: 4 assets in all, none twice ({n})", n == 4)
            page.get_by_role("button", name="Continue").click()
            page.wait_for_selector("[data-step=team]", timeout=20000); page.wait_for_timeout(1000)

            page.locator("input[type=email]").first.fill(MATE)
            page.locator("[data-act=invite]").click(); page.wait_for_timeout(4000)
            inv = db.execute("select data from records where kind = 'invitations' and data->>'orgId' = %s and data->>'email' = %s", (org, MATE)).fetchone()
            check("a colleague invited, with a role", inv and inv[0].get("grants"))
            check(f"and the industries ticked for them, from the kinds of asset chosen ({inv and inv[0].get('profileIndustries')})",
                  inv and inv[0].get("profileIndustries") == ["Renewable energy"])
            page.wait_for_selector("[data-step=done]", timeout=20000)
            page.screenshot(path="/out/guide_4_done.png", full_page=True)
            check("all four steps done", "All set" in page.locator("[data-step=done]").inner_text())
            page.locator("[data-act=finish]").click(); page.wait_for_timeout(4000)
            check(f"Home, with no 'finish setting up' ({(rec('organisations', org) or {}).get('setupGuide', {}).get('status')})",
                  page.url.endswith("/dashboard/home") and page.locator("[data-guide]").count() == 0
                  and rec("organisations", org)["setupGuide"]["status"] == "done")
            page.screenshot(path="/out/guide_5_home.png")
            check(f"no page errors ({errors[:2]})", not errors)
        except Exception:
            page.screenshot(path="/out/guide_failed.png", full_page=True)
            raise
        finally:
            b.close()
finally:
    if org:
        managed = [r[0] for r in db.execute("select id from records where kind = 'organisations' and data->>'managedBy' = %s", (org,)).fetchall()]
        for o in [org] + managed:
            db.execute("delete from records where id = %s and kind in ('organisations', 'domain_control', 'domain-users')", (o,))
            for k in ("role_grants", "memberships", "functional_roles", "invitations", "accountability"):
                db.execute("delete from records where kind = %s and data->>'orgId' = %s", (k, o))
            db.execute("delete from records where kind = 'engagements' and (data->>'vendor' = %s or data->>'enterprise' = %s)", (o, o))
        for k in ("assets", "sites", "assets-company"):
            db.execute("delete from records where kind = %s and data->>'domain' = %s", (k, org))
    db.execute("delete from records where kind = 'operators' and id = %s", (op_uid,))
    for e in (ADMIN, OP, MATE):
        u = db.execute("select id from records where kind = 'users' and data->>'email' = %s", (e,)).fetchall()
        for (i,) in u:
            db.execute("delete from records where kind = 'users' and id = %s", (i,))
        remove_person(e)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
