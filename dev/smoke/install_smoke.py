"""An installation from deploy/ (compose.yaml, make-env.sh: step 4a of the help and setup plan), from its first page to
signed in, through its one address:

  - the web server: the app, its settings (/config.json: the installation's addresses), sign-in at /sign-in (the issuer
    the API checks), Keycloak's admin console not public, the API at /v1, a stored file by a signed link at /deepdive;
  - its own secrets, not the dev stack's made-up ones;
  - the first run (/setup): the setup code, the installation check (database, sign-in, its emails, storage, the
    bundled services: no hosted fallback), a test email to the outbox, the installer's account through Keycloak into
    the app, as the operator;
  - the library that comes with deepdive, published at the start.

Its settings are the installation's .env, passed in:

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" --env-file deploy/.env -e APP=http://localhost:8088 \\
      -e OUTBOX=http://localhost:8027 -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests boto3 && python /smoke/install_smoke.py"
"""
import os, re, sys, time
import boto3, requests
from botocore.config import Config
from playwright.sync_api import sync_playwright

E = os.environ.get
APP, OUTBOX, CODE = E("APP", E("PUBLIC_URL")).rstrip("/"), E("OUTBOX", "http://localhost:8026"), E("SETUP_CODE")
RUN = f"in{int(time.time()) % 100000}"
INSTALLER, PW = f"{RUN}-installer@example.com", "made-up installer pw 1"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


print("The one address")
r = requests.get(f"{APP}/", timeout=30)
check(f"the app ({r.status_code})", r.status_code == 200 and "<app-root" in r.text)
r = requests.get(f"{APP}/dashboard/home", timeout=30)
check(f"its routes are the app's ({r.status_code})", r.status_code == 200 and "<app-root" in r.text)
cfg = requests.get(f"{APP}/config.json", timeout=30).json()
check(f"its settings: the installation's addresses ({cfg})", cfg["keycloak"]["issuer"] == f"{APP}/sign-in/realms/deepdive" and cfg["keycloak"]["apiUrl"] == APP
      and cfg["modelTilerUrl"] == f"{APP}/tiler")
wk = requests.get(f"{APP}/sign-in/realms/deepdive/.well-known/openid-configuration", timeout=30)
check(f"sign-in at /sign-in, its issuer the one the app and the API use ({wk.status_code} {wk.json().get('issuer') if wk.ok else ''})",
      wk.ok and wk.json()["issuer"] == f"{APP}/sign-in/realms/deepdive")
r = requests.get(f"{APP}/sign-in/admin/master/console/", timeout=30)
check(f"Keycloak's admin console not public ({r.status_code})", r.status_code == 404)
r = requests.get(f"{APP}/v1/setup", timeout=30)
check(f"the API at /v1: not set up yet ({r.status_code} {r.text[:80]})", r.ok and r.json().get("needed") is True)
for bad in ("local-dev-password", "local-dev-service-secret-not-a-secret", "local-dev-api-client-secret", "local-dev-setup-code"):
    if bad in (E("POSTGRES_PASSWORD"), E("SERVICE_SECRET"), E("API_CLIENT_SECRET"), E("SETUP_CODE")):
        check(f"its own secrets, not the dev stack's ({bad})", False)
check("its own secrets, made for it", all(len(E(k) or "") >= 32 for k in ("POSTGRES_PASSWORD", "SERVICE_SECRET", "API_CLIENT_SECRET", "SECRETS_KEY", "S3_SECRET_KEY")))

# a stored file, by a link signed for the installation's address (as the API signs them: files.ts S3_PUBLIC_ENDPOINT)
s3 = boto3.client("s3", endpoint_url=APP, aws_access_key_id=E("S3_ACCESS_KEY"), aws_secret_access_key=E("S3_SECRET_KEY"), region_name="us-east-1",
                  config=Config(s3={"addressing_style": "path"}, signature_version="s3v4"))
key = f"install-check/{RUN}.txt"
put = s3.generate_presigned_url("put_object", Params={"Bucket": "deepdive", "Key": key, "ContentType": "text/plain"}, ExpiresIn=600)
up = requests.put(put, data=b"made-up", headers={"Content-Type": "text/plain"}, timeout=30)
got = requests.get(s3.generate_presigned_url("get_object", Params={"Bucket": "deepdive", "Key": key}, ExpiresIn=600), timeout=30)
check(f"a file up and back by signed links at /deepdive ({up.status_code}, {got.status_code})", up.ok and got.ok and got.content == b"made-up")
forged = requests.get(f"{APP}/deepdive/{key}", timeout=30)
check(f"not without a signature ({forged.status_code})", forged.status_code in (401, 403))
# each processing service's own key: only its folders (security review A9; deploy/files/start.sh)
def as_service(name, var):
    c = boto3.client("s3", endpoint_url=APP, aws_access_key_id=f"deepdive-{name}", aws_secret_access_key=E(var) or "x", region_name="us-east-1",
                     config=Config(s3={"addressing_style": "path"}, signature_version="s3v4"))
    def link(op, k):
        url = c.generate_presigned_url(op, Params={"Bucket": "deepdive", "Key": k, **({"ContentType": "text/plain"} if op == "put_object" else {})}, ExpiresIn=600)
        return (requests.put(url, data=b"x", headers={"Content-Type": "text/plain"}, timeout=30) if op == "put_object" else requests.get(url, timeout=30)).status_code
    return link
th = as_service("thermal", "S3_SECRET_THERMAL")
own, others_read, others_write = th("put_object", f"thermal/{RUN}.i16"), th("get_object", key), th("put_object", f"reports/{RUN}.pdf")
check(f"the thermal service's key: its own folder ({own}); not another's, to read ({others_read}) or write ({others_write})",
      own == 200 and others_read == 403 and others_write == 403)
s3.delete_object(Bucket="deepdive", Key=key)
s3.delete_object(Bucket="deepdive", Key=f"thermal/{RUN}.i16")

print("The first run")
with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1280, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    # every Content-Security-Policy refusal on any page (the security review of 2026-11-30, A4)
    page.add_init_script("""window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + (e.blockedURI || '') + ' ' + (e.sourceFile || '')));""")
    csp_seen = []
    def csp_now():
        try: csp_seen.extend(page.evaluate("window.__csp || []"))
        except Exception: pass
    try:
        page.goto(f"{APP}/setup", wait_until="networkidle"); page.wait_for_timeout(2000)
        check("the installation asks to be set up", page.get_by_text("Set up deepdive").count() == 1)
        page.fill("input[name=code]", CODE); page.fill("input[name=email]", INSTALLER)
        page.get_by_role("button", name="Next").click()
        page.wait_for_selector("[data-check=database]", timeout=60000); page.wait_for_timeout(1500)
        state = {e.get_attribute("data-check"): e.get_attribute("data-state") for e in page.locator("[data-check]").all()}
        check(f"the check: database, sign-in, its emails, storage ({ {k: state.get(k) for k in ('database', 'sign-in', 'sign-in-mail', 'storage')} })",
              all(state.get(k) == "ok" for k in ("database", "sign-in", "sign-in-mail", "storage")))
        svc = {k: v for k, v in state.items() if k.startswith("service:")}
        check(f"the bundled services answer: no hosted fallback ({svc})", svc and all(v == "ok" for v in svc.values()))
        page.screenshot(path="/out/install_1_check.png", full_page=True)
        page.get_by_role("button", name="Send test email").click()
        page.wait_for_selector("[data-check=mail][data-state=ok]", timeout=90000)
        found = []
        for _ in range(30):
            found = requests.get(f"{OUTBOX}/api/v1/search", params={"query": f"to:{INSTALLER}"}, timeout=10).json().get("messages", [])
            if found:
                break
            time.sleep(1)
        check(f"a test email, kept in the outbox ({len(found)})", len(found) >= 1)
        page.get_by_role("button", name="Next").click()
        # the Email step: the outbox in use (no mail server yet); their provider set, tested and saved (the outbox stands in)
        page.locator("[data-part=mail-now]").wait_for(timeout=30000)
        check(f"the Email step: no mail server yet, emails kept on the machine ({page.locator('[data-part=mail-now]').inner_text()[:60]!r})",
              "kept on this machine" in page.locator("[data-part=mail-now]").inner_text())
        page.select_option("[data-field=mail-provider]", "own")
        page.fill("[data-field=mail-host]", "outbox"); page.fill("[data-field=mail-port]", "1025"); page.select_option("[data-field=mail-security]", "none")
        page.fill("[data-field=mail-from]", f"deepdive@{RUN}.example.com"); page.fill("[data-field=mail-test-to]", f"{RUN}-mail@example.com")
        page.click("[data-act=mail-test]"); page.locator("[data-part=mail-result][data-ok=true]").wait_for(timeout=60000)
        page.click("[data-act=mail-save]"); page.locator("[data-part=mail-saved]").wait_for(timeout=60000)
        got = requests.get(f"{OUTBOX}/api/v1/search", params={"query": f"to:{RUN}-mail@example.com"}, timeout=10).json().get("messages", [])
        check(f"their provider tested (from its sender) and saved, sign-in's too ({got and got[0]['From']['Address']}; {page.locator('[data-part=mail-saved]').inner_text()[:50]!r})",
              got and got[0]["From"]["Address"] == f"deepdive@{RUN}.example.com" and "password resets" in page.locator("[data-part=mail-saved]").inner_text())
        page.screenshot(path="/out/install_1b_email.png", full_page=True)
        page.click("[data-act=setup-email-next]"); page.wait_for_timeout(500)
        page.locator("[data-field=setup-support-email]").wait_for(timeout=20000)
        parts = {li.get_attribute("data-key"): li.get_attribute("data-part-state") for li in page.locator("[data-part=setup-parts] li").all()}
        check(f"This installation: the optional parts not installed shown as off ({parts})", len(parts) == 4 and all(v == "off" for v in parts.values()))
        page.click("[data-act=setup-installation-next]"); page.wait_for_timeout(500)
        page.fill("input[name=name]", "Made-up Installer"); page.fill("input[name=orgName]", f"Made-up Integrity {RUN}")
        page.locator("[data-pack=wind]").check()
        page.get_by_role("button", name="Set up").click()
        page.wait_for_url(re.compile(rf"^{APP}/sign-in/.*"), timeout=60000); page.wait_for_load_state("networkidle")
        seen = []
        for _ in range(8):
            if not page.url.startswith(f"{APP}/sign-in"):
                break
            if page.locator("#password-new").count():
                seen.append("password"); page.fill("#password-new", PW); page.fill("#password-confirm", PW)
                page.locator("input[type=submit], button[type=submit]").first.click()
            elif page.locator("#kc-accept").count():
                seen.append("terms"); page.click("#kc-accept")
            elif page.locator("#firstName").count():
                seen.append("profile"); page.fill("#firstName", "Made-up"); page.fill("#lastName", "Installer")
                page.locator("input[type=submit]").first.click()
            elif page.locator("#username").count():
                seen.append("sign in"); break
            else:
                seen.append("?"); page.screenshot(path="/out/install_x.png")
            page.wait_for_load_state("networkidle")
        check(f"through sign-in at the installation's address ({' > '.join(seen)})", {"password", "terms"} <= set(seen) and "sign in" not in seen)
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(8000)
        page.screenshot(path="/out/install_2_home.png")
        check("into the app, at their organisation", f"Made-up Integrity {RUN}" in page.locator("body").inner_text())
        page.goto(f"{APP}/operator", wait_until="load")
        page.wait_for_selector("[data-card=installation] [data-check=database]", timeout=60000)
        check("the operator page: its edition, and the licence card", page.locator("[data-card=installation] [data-part=edition]").count() == 1
              and page.locator("[data-card=licence] [data-part=licence-edition]").count() == 1)
        page.goto(f"{APP}/dashboard/admin/profiles", wait_until="load"); page.wait_for_timeout(6000)
        body = page.locator("body").inner_text()
        check("the library that comes with deepdive, to adopt from", "library" in body.lower())
        page.goto(f"{APP}/help", wait_until="load"); page.wait_for_timeout(3000)
        check("the help centre", page.locator("[data-part=help-search], input[type=search]").count() >= 1)
        # a password straight to the token endpoint: refused on the app's own client (sign-in is through the browser), taken
        # on the API's confidential client (its secret from deploy/.env: how the API checks a current password; review A12)
        app_grant = requests.post(f"{APP}/sign-in/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-app",
                                                                                                     "username": INSTALLER, "password": PW}, timeout=30)
        check(f"the app's client takes no password sent straight to it ({app_grant.status_code})", app_grant.status_code in (400, 401))
        tk = requests.post(f"{APP}/sign-in/realms/deepdive/protocol/openid-connect/token", data={"grant_type": "password", "client_id": "deepdive-api",
                                                                                              "client_secret": E("API_CLIENT_SECRET"), "username": INSTALLER, "password": PW}, timeout=30)
        # their own token, the app's (signed in through the browser): the API takes only tokens issued to the app
        user_token = page.evaluate("() => (JSON.parse(sessionStorage.getItem('deepdive.oidc.tokens') || '{}').access || '')")
        me = requests.get(f"{APP}/v1/operator/me", headers={"Authorization": f"Bearer {user_token}"}, timeout=30) if user_token else None
        check(f"the password they set is theirs ({tk.status_code}); signed in, an operator ({me and me.json()})", tk.ok and me is not None and me.json().get("operator") is True)
        # the sample organisation, made inside the installation (its photos in the platform's image)
        H = {"Authorization": f"Bearer {user_token}"}
        for key in ("oil-gas", "renewables"):
            r = requests.post(f"{APP}/v1/operator/samples/{key}", headers=H, json={}, timeout=30)
            st = r.json() if r.ok else {}
            for _ in range(150):
                if st.get("state") != "building": break
                time.sleep(2); st = next(x for x in requests.get(f"{APP}/v1/operator/samples", headers=H, timeout=30).json()["samples"] if x["key"] == key)
            check(f"the {key} sample made here ({r.status_code} {st.get('state')} {st.get('error') or ''})", st.get("state") == "ready")
        v = requests.get(f"{APP}/v1/version", timeout=10).json()
        check(f"its version from VERSION ({v.get('version')})", v.get("version") not in (None, "", "local", "development"))
        # its licence (functions/src/licence.ts): Community without one; no edition switch and no development licence on
        # an installation; a licence Oceans.ai signed (LICENCE, issued for the check) unlocks its edition, removed: Community
        lic = requests.get(f"{APP}/v1/operator/licence", headers=H, timeout=30).json()
        sw = requests.put(f"{APP}/v1/operator/edition", headers=H, json={"level": "enterprise"}, timeout=30)
        dev = requests.put(f"{APP}/v1/operator/licence", headers=H, json={"licence": E("DEV_LICENCE") or "x", "acceptTerms": 1}, timeout=30)
        check(f"Community without a licence ({lic.get('tier')}); the edition switch refused ({sw.status_code} {sw.json().get('code')}); a development licence refused ({dev.status_code}: {str(dev.json().get('message'))[:50]})",
              lic.get("tier") == "community" and not lic.get("devSwitch") and sw.status_code == 403 and dev.status_code == 400 and (not E("DEV_LICENCE") or "development" in str(dev.json().get("message"))))
        if E("LICENCE"):
            got = requests.put(f"{APP}/v1/operator/licence", headers=H, json={"licence": E("LICENCE"), "acceptTerms": 1}, timeout=30).json()
            v2 = requests.get(f"{APP}/v1/version", timeout=10).json()
            gone = requests.delete(f"{APP}/v1/operator/licence", headers=H, timeout=30).json()
            check(f"a licence signed by Oceans.ai: {got.get('tier')} for {(got.get('licence') or {}).get('customer')} (the version: {v2.get('edition')}); removed: {gone.get('tier')}",
                  got.get("tier") == "professional" and got.get("state") == "valid" and "rofessional" in str(v2.get("edition")) and gone.get("tier") == "community")
        # the security headers and the app under its policy (A4): the main screens, the sample's asset, Review, help
        h = requests.get(f"{APP}/", timeout=20).headers
        hf = requests.get(f"{APP}/deepdive/none", timeout=20).headers
        check(f"the app's policy and headers ({(h.get('Content-Security-Policy') or '')[:60]}…; {h.get('X-Frame-Options')}; files: {(hf.get('Content-Security-Policy') or '')[:30]})",
              "script-src 'self'" in (h.get("Content-Security-Policy") or "") and "frame-ancestors 'none'" in h.get("Content-Security-Policy", "")
              and h.get("X-Frame-Options") == "DENY" and "sandbox" in (hf.get("Content-Security-Policy") or ""))
        csp_now()
        st = next(x for x in requests.get(f"{APP}/v1/operator/samples", headers=H, timeout=30).json()["samples"] if x["key"] == "renewables")
        requests.put(f"{APP}/v1/me/home", headers=H, json={"orgId": st["orgId"]}, timeout=30)
        page.goto(f"{APP}/dashboard/home", wait_until="load"); page.wait_for_timeout(6000); csp_now()
        check(f"a sample opens on its Home, not the guided setup ({page.url})", "/dashboard/home" in page.url and "Block A" in page.locator("body").inner_text())
        if page.locator("[data-view=map]").count():
            page.locator("[data-view=map]").first.click(); page.wait_for_timeout(4000); csp_now()
        # an inspection with photos, in Review: its pictures load through the stored files' address under its policy
        page.goto(f"{APP}/dashboard/home", wait_until="load"); page.wait_for_timeout(4000)
        if page.locator("[data-view=list]").count(): page.locator("[data-view=list]").first.click(); page.wait_for_timeout(3000)
        hrefs = [a.get_attribute("href") for a in page.locator("a[href*='/dashboard/assets/']").all()]
        loaded = []
        for href in [h for h in hrefs if h][:2]:
            page.goto(APP + href.split("?")[0].replace("/overview", "") + "/activities", wait_until="load"); page.wait_for_timeout(5000); csp_now()
            for ins in [a.get_attribute("href") for a in page.locator("a[href*='/dashboard/projects/']").all()][:2]:
                pid = ins.split("/dashboard/projects/")[1].split("/")[0]
                page.goto(f"{APP}/dashboard/projects/{pid}/review", wait_until="load"); page.wait_for_timeout(9000); csp_now()
                loaded += page.evaluate("() => [...document.images].filter(i => i.src.includes('/deepdive/')).map(i => i.complete && i.naturalWidth > 0)")
        check(f"photos load in Review ({sum(loaded)} of {len(loaded)})", loaded and all(loaded))
        jodit = page.evaluate("typeof window.Jodit")
        page.goto(f"{APP}/help", wait_until="load"); page.wait_for_timeout(3000); csp_now()
        page.screenshot(path="/out/install_3_csp.png")
        check(f"the editor bundled, not fetched ({jodit})", jodit == "function")
        check(f"no policy refusals on its screens ({len(csp_seen)}: {sorted(set(csp_seen))[:4]})", not csp_seen)
        check(f"no page errors ({errors[:2]})", not errors)
    except Exception:
        page.screenshot(path="/out/install_failed.png", full_page=True)
        raise
    finally:
        b.close()

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
