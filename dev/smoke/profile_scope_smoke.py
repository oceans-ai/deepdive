"""One active profile per kind of asset at each level, the nearest level winning (functions/src/profile-scope.ts;
api/profiles.ts scope and active; ProfileService.profileFor; Admin › Standards and profiles; the inspection form), with
made-up jacket profiles (a kind the demo organisation has none for), a made-up client, site and assets:

  - at one level, a second active profile for the same kind is refused (profile-clash) unless it replaces the first
    (switched off); switching that one on again: refused while the other is there;
  - made a client's own, it can be on beside the organisation's; a site's own too (a country's rules);
  - an asset takes its site's, else its client's, else the organisation's: the new inspection form says which; the
    inspection records where it came from;
  - Admin › Standards and profiles: each profile's level, the one switched off marked; the profile's "Applies to";
  - the client's and the site's pages: their own profiles and what each kind of their assets takes; "Give it its own"
    copies the profile for the site.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests 'psycopg[binary]==3.2.3' && python /smoke/profile_scope_smoke.py"
"""
import json, sys, time, re
sys.path.insert(0, "/smoke")
import psycopg
from stack import api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG = "example.com"
RUN = f"ps{int(time.time()) % 100000}"
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def put(kind, id, data):
    DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))


def get(kind, id):
    r = DB.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone()
    return r[0] if r else None


owner = sign_in("tester@example.com")
uid = DB.execute("select id from records where kind = 'users' and data->>'email' = 'tester@example.com'").fetchone()[0]
CLIENT, SITE, OTHER_SITE = f"{RUN}-client", f"{RUN}-site", f"{RUN}-site2"
A_SITE, A_CLIENT, A_ORG = f"{RUN}-a1", f"{RUN}-a2", f"{RUN}-a3"
put("assets-company", CLIENT, {"companyName": f"Made-up client {RUN}", "domain": ORG, "users": [uid], "createdBy": uid})
put("sites", SITE, {"name": f"Made-up Norwegian site {RUN}", "domain": ORG, "users": [uid], "clientId": CLIENT, "country": "Norway"})
put("sites", OTHER_SITE, {"name": f"Made-up UK site {RUN}", "domain": ORG, "users": [uid], "clientId": CLIENT, "country": "United Kingdom"})
base = {"domain": ORG, "users": [uid], "createdBy": uid, "deleted": False, "assetClass": "jacket", "assetType": "jacket"}
put("assets", A_SITE, {**base, "assetName": f"Jacket at the Norwegian site {RUN}", "companyId": CLIENT, "siteId": SITE})
put("assets", A_CLIENT, {**base, "assetName": f"Jacket of the client {RUN}", "companyId": CLIENT, "siteId": OTHER_SITE})
put("assets", A_ORG, {**base, "assetName": f"Jacket of our own {RUN}"})
KEYS = {k: f"{k}-{RUN}" for k in ("org1", "org2", "client", "site")}


def profile(key, title, **more):
    return {"key": key, "title": title, "industry": "Offshore", "assetClasses": ["jacket"], "components": [], "defectClasses": [],
            "severityScale": {"name": "Four levels", "levels": [{"level": 1, "label": "Minor", "condition": "minor"}]}, **more}


def save(key, title, replace=False, scope=None):
    body = {"profile": profile(key, title), "previousVersion": None, "changeNote": "made-up", "replace": replace, **({"scope": scope} if scope else {})}
    return api(owner, "POST", f"/orgs/{ORG}/profiles", body)


made = []
try:
    print("One per kind at each level")
    s, r = save(KEYS["org1"], f"Jacket A {RUN}")
    made.append(r.get("id")); P1 = r.get("id")
    check(f"the organisation's first jacket profile ({s})", s == 201)
    s, r = save(KEYS["org2"], f"Jacket B {RUN}")
    check(f"a second for all assets: refused, asked to replace ({s}, {r.get('code')}: {r.get('message', '')[:70]})", s == 409 and r.get("code") == "profile-clash" and "replace" in r.get("message", ""))
    s, r = save(KEYS["org2"], f"Jacket B {RUN}", replace=True)
    made.append(r.get("id")); P2 = r.get("id")
    check(f"replacing it: the first switched off ({s}, {get('asset_profiles', P1).get('status')})", s == 201 and get("asset_profiles", P1)["status"] == "inactive")
    s, r = api(owner, "POST", f"/profiles/{P1}/active", {"active": True})
    check(f"switching the first on again: refused while the other is there ({s})", s == 409 and r.get("code") == "profile-clash")
    s, r = api(owner, "POST", f"/profiles/{P1}/scope", {"scope": {"kind": "client", "id": CLIENT}})
    s2, _ = api(owner, "POST", f"/profiles/{P1}/active", {"active": True})
    p1 = get("asset_profiles", P1)
    check(f"made the client's own, it is on beside the organisation's ({s}, {s2}; {p1.get('scope')}, {p1.get('status')})",
          s == 200 and s2 == 200 and p1["scope"] == {"kind": "client", "id": CLIENT, "name": f"Made-up client {RUN}"} and p1["status"] == "active")
    s, r = save(KEYS["site"], f"Jacket Norway {RUN}", scope={"kind": "site", "id": SITE})
    made.append(r.get("id")); P3 = r.get("id")
    check(f"a site's own (its country's rules) ({s}, {get('asset_profiles', P3).get('scope', {}).get('name') if P3 else None})", s == 201 and get("asset_profiles", P3)["scope"]["kind"] == "site")
    s, r = api(owner, "POST", f"/profiles/{P1}/scope", {"scope": {"kind": "site", "id": "nowhere"}})
    check(f"a site not the organisation's: refused ({s})", s == 400)

    print("The nearest level")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard", viewport={"width": 1400, "height": 1100})
        said = {}
        for a, want in ((A_SITE, f"Jacket Norway {RUN}"), (A_CLIENT, f"Jacket A {RUN}"), (A_ORG, f"Jacket B {RUN}")):
            page.goto(f"{APP}/dashboard/assets/{a}/inspections/new", wait_until="load")
            page.locator(".setup-line button", has_text="Change").wait_for(timeout=60000); page.wait_for_timeout(800)
            page.locator(".setup-line button", has_text="Change").click()
            line = page.locator("[data-part=profile-applies]")
            line.wait_for(timeout=60000); page.wait_for_timeout(500)
            said[a] = line.inner_text()
        check(f"the site's asset takes the site's ({said[A_SITE][:80]!r})", f"Jacket Norway {RUN}" in said[A_SITE] and "(site)" in said[A_SITE])
        check(f"the client's asset elsewhere takes the client's ({said[A_CLIENT][:80]!r})", f"Jacket A {RUN}" in said[A_CLIENT] and "(client)" in said[A_CLIENT])
        check(f"our own takes the organisation's ({said[A_ORG][:80]!r})", f"Jacket B {RUN}" in said[A_ORG] and "(client)" not in said[A_ORG] and "(site)" not in said[A_ORG])
        # an inspection of the client's asset records where its profile came from
        page.goto(f"{APP}/dashboard/assets/{A_CLIENT}/inspections/new", wait_until="load")
        page.locator(".kinds .kind.on, [data-part=profile-applies]").first.wait_for(timeout=60000); page.wait_for_timeout(800)
        page.fill("#inspection-name", f"Scoped profile {RUN}")
        page.get_by_role("button", name="Create").click()
        page.wait_for_url(re.compile(r".*/dashboard/projects/[^/]+"), timeout=30000)
        pid = re.search(r"/dashboard/projects/([^/?]+)", page.url).group(1)
        prof = (get("projects", pid) or {}).get("profile") or {}
        check(f"the inspection records it came from the client ({prof.get('key')}, {prof.get('from')}, {prof.get('scopeName')})",
              prof.get("key") == KEYS["org1"] and prof.get("from") == "client" and prof.get("scopeName") == f"Made-up client {RUN}")
        page.goto(f"{APP}/dashboard/admin/profiles", wait_until="load")
        row = lambda t: page.locator("a.profile-row", has_text=t)
        row(f"Jacket Norway {RUN}").wait_for(timeout=60000); page.wait_for_timeout(1000)
        check("Admin: each profile's level (site, client, all assets)",
              row(f"Jacket Norway {RUN}").locator("[data-scope=site]").count() == 1 and row(f"Jacket A {RUN}").locator("[data-scope=client]").count() == 1
              and row(f"Jacket B {RUN}").locator("[data-scope=org]").count() == 1)
        page.goto(f"{APP}/dashboard/admin/profiles/{KEYS['org1']}", wait_until="load")
        page.locator("[data-part=profile-scope]").wait_for(timeout=60000)
        check(f"its page says which assets it is for ({page.locator('[data-part=profile-scope]').inner_text()!r}), Applies to offered",
              f"Made-up client {RUN}" in page.locator("[data-part=profile-scope]").inner_text() and page.locator("[data-act=profile-scope]").count() == 1)
        page.screenshot(path="/out/profile-scope.png", full_page=True)

        print("On the client's and the site's pages")
        page.goto(f"{APP}/dashboard/clients/{CLIENT}", wait_until="load")
        panel = page.locator("[data-part=place-profiles]"); panel.locator("tr[data-kind=jacket]").wait_for(timeout=60000); page.wait_for_timeout(800)
        jt = panel.locator("tr[data-kind=jacket]").inner_text()
        check(f"client page: its own listed; its jackets take the site's and its own ({jt[:110]!r})",
              panel.locator(f"[data-own='{KEYS['org1']}']").count() == 1 and f"Jacket Norway {RUN}" in jt and f"Jacket A {RUN}" in jt and "this client's own" in jt)
        page.screenshot(path="/out/profile-scope-client.png", full_page=True)
        page.goto(f"{APP}/dashboard/sites/{OTHER_SITE}", wait_until="load")
        panel = page.locator("[data-part=place-profiles]"); panel.locator("tr[data-kind=jacket]").wait_for(timeout=60000); page.wait_for_timeout(800)
        jt = panel.locator("tr[data-kind=jacket]").inner_text()
        check(f"site page: its jacket takes the client's ({jt[:100]!r}), no own yet", f"Jacket A {RUN}" in jt and "(client)" in jt and panel.locator("[data-own]").count() == 0)
        panel.locator("[data-act=own-profile-jacket]").click()
        page.wait_for_url(re.compile(rf".*/dashboard/admin/profiles/{KEYS['org1']}-.+"), timeout=30000)
        ckey = page.url.rstrip("/").split("/")[-1]
        copy = DB.execute("select data from records where kind = 'asset_profiles' and data->>'key' = %s", (ckey,)).fetchone()
        copy = copy[0] if copy else {}
        check(f"given its own: a copy for the site ({ckey}, {copy.get('scope')}, {copy.get('status')})",
              copy.get("scope", {}).get("kind") == "site" and copy["scope"].get("id") == OTHER_SITE and copy.get("status") == "active" and copy.get("assetClasses") == ["jacket"])
        page.goto(f"{APP}/dashboard/sites/{OTHER_SITE}", wait_until="load")
        panel = page.locator("[data-part=place-profiles]"); panel.locator(f"[data-own='{ckey}']").wait_for(timeout=60000)
        jt = panel.locator("tr[data-kind=jacket]").inner_text()
        check(f"the site's jacket now takes the site's own ({jt[:100]!r}), nothing more to give", "this site's own" in jt and panel.locator("[data-act=own-profile-jacket]").count() == 0)
        page.screenshot(path="/out/profile-scope-site.png", full_page=True)
        check(f"no page errors ({errors})", not errors)
        b.close()
    DB.execute("delete from records where kind = 'projects' and id = %s", (pid,))
finally:
    DB.execute("delete from records where kind = 'asset_profiles' and data->>'key' like %s", (f"%-{RUN}%",))
    for kind, id in (("assets", A_SITE), ("assets", A_CLIENT), ("assets", A_ORG), ("sites", SITE), ("sites", OTHER_SITE), ("assets-company", CLIENT)):
        DB.execute("delete from records where kind = %s and id = %s", (kind, id))
    DB.execute("delete from records where kind = 'projects' and data->>'assetId' = any(%s)", ([A_SITE, A_CLIENT, A_ORG],))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
