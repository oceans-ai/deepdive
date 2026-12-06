"""deepdive's sign-in pages on Keycloak (dev/keycloak/themes/deepdive; platform plan, step 3, slice 4): every page a
person meets (sign in, wrong password, forgot password, the email's link to a new password, completing their profile at
a first sign-in, signing out) in the Field instrument look, light and dark, and at phone width; nothing loaded from
outside Keycloak (fonts bundled); the light/dark choice kept.

Needs the dev stack's Postgres profile (keycloak with the theme, mail) and the frontend dev server. Makes made-up
people in the realm (and the profiles the app makes for them) and removes them. Screenshots to /out (keycloak_theme_*.png).

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 'psycopg[binary]==3.2.3' && python /smoke/keycloak_theme_smoke.py"
"""
import json, re, time, urllib.parse, urllib.request
import psycopg
from playwright.sync_api import sync_playwright

APP, KC, MAIL, REALM = "http://localhost:4200", "http://localhost:8180", "http://localhost:8026", "deepdive"
RUN = f"th{int(time.time()) % 100000}"
PW = "made-up pw for the theme check 1"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def call(method, url, token=None, body=None, form=None):
    data, headers = None, {}
    if form is not None:
        data, headers["Content-Type"] = urllib.parse.urlencode(form).encode(), "application/x-www-form-urlencoded"
    elif body is not None:
        data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw and r.headers.get_content_type() == "application/json" else raw), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers


admin = call("POST", f"{KC}/realms/master/protocol/openid-connect/token",
             form={"grant_type": "password", "client_id": "admin-cli", "username": "admin", "password": "local-dev-admin"})[1]["access_token"]
made = []


def person(name, **extra):
    email = f"{RUN}-{name}@example.com"
    u = {"username": email, "email": email, "emailVerified": True, "enabled": True,
         "credentials": [{"type": "password", "value": PW, "temporary": False}], **extra}
    s, _, h = call("POST", f"{KC}/admin/realms/{REALM}/users", admin, u)
    assert s == 201, s
    made.append(h["Location"].rsplit("/", 1)[1])
    return email


full = person("full", firstName="Made", lastName="Up")
bare = person("bare")                                   # no name: Keycloak asks at the first sign-in


def to_sign_in(page):
    page.goto(f"{APP}/?signin=keycloak", wait_until="load")
    page.wait_for_url(re.compile(rf"^{KC}/realms/{REALM}/protocol/openid-connect/auth.*"), timeout=30000)
    page.wait_for_load_state("networkidle")


def looks(page, what):
    """The theme's CSS and fonts are on, the page fits, and nothing came from outside."""
    st = page.evaluate("""() => ({
      font: getComputedStyle(document.body).fontFamily, bg: getComputedStyle(document.body).backgroundColor,
      wordmark: !!document.querySelector('.dd-wordmark'), title: (document.querySelector('#kc-page-title')||{}).textContent,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      fonts: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family + ' ' + f.weight) })""")
    check(f"{what}: themed ('{(st['title'] or '').strip()}', {st['bg']}, fonts {sorted(set(st['fonts']))[:3]})",
          st["wordmark"] and "Barlow" in st["font"] and any("Barlow" in f for f in st["fonts"]) and not st["overflow"])
    return st


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1280, "height": 820})
    page = ctx.new_page()
    errors, outside = [], []
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    page.on("request", lambda r: outside.append(r.url) if r.frame.url.startswith(KC) and not r.url.startswith(KC) and not r.is_navigation_request() else None)
    try:
        print("Sign in, light")
        page.emulate_media(color_scheme="light")
        to_sign_in(page)
        light = looks(page, "sign in (light)")
        check("light: the page is the light surface", light["bg"] == "rgb(235, 235, 238)")
        check("labels and button are short and plain", page.locator("label[for=username]").inner_text().strip().lower() == "email"
              and page.locator("#kc-login").get_attribute("value") == "Sign in")
        page.screenshot(path="/out/keycloak_theme_1_signin_light.png")

        print("Wrong password")
        page.fill("#username", full); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password"))); page.fill("#password", "not it"); page.click("#kc-login")
        page.wait_for_load_state("networkidle")
        err = page.locator(".dd-field-error")
        check(f"says so beside the fields ('{err.inner_text().strip() if err.count() else ''}')", err.count() == 1 and "Wrong email or password" in err.inner_text())
        check("and marks them", page.locator("#password[aria-invalid=true]").count() == 1)
        page.screenshot(path="/out/keycloak_theme_2_wrong_password.png")

        print("Dark")
        page.emulate_media(color_scheme="dark")
        to_sign_in(page)
        dark = looks(page, "sign in (system dark)")
        check("dark: follows the system", dark["bg"] == "rgb(18, 18, 22)")
        page.screenshot(path="/out/keycloak_theme_3_signin_dark.png")
        page.click("#dd-mode")
        bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
        page.reload(wait_until="networkidle")
        bg2 = page.evaluate("getComputedStyle(document.body).backgroundColor")
        check(f"the switch turns it light and the choice is kept ({bg}, after reload {bg2})", bg == bg2 == "rgb(235, 235, 238)")
        page.click("#dd-mode")                                  # back to following dark for the rest
        page.evaluate("localStorage.removeItem('deepdive.mode')")

        print("Forgot password")
        page.click("text=Forgot password?")
        page.wait_for_load_state("networkidle")
        looks(page, "forgot password")
        page.screenshot(path="/out/keycloak_theme_4_forgot.png")
        page.fill("#username", full); page.click("input[type=submit]")
        page.wait_for_load_state("networkidle")
        sent = page.locator(".dd-alert-success")
        check(f"says the email is on its way ('{sent.inner_text().strip()[:60] if sent.count() else ''}')", sent.count() == 1)
        page.screenshot(path="/out/keycloak_theme_5_sent.png")
        link = None
        for _ in range(20):
            _, msgs, _ = call("GET", f"{MAIL}/api/v1/search?query=" + urllib.parse.quote(f"to:{full}"))
            if msgs and msgs.get("messages"):
                _, m, _ = call("GET", f"{MAIL}/api/v1/message/{msgs['messages'][0]['ID']}")
                link = re.search(r"https?://localhost:8180/[^\s\"<>]+", m.get("Text", "")).group(0)
                break
            time.sleep(1)
        check("the email arrives with its link", bool(link))
        page.goto(link, wait_until="networkidle")
        looks(page, "the email's link: a new password")
        page.screenshot(path="/out/keycloak_theme_6_new_password.png")
        page.fill("#password-new", PW + "x"); page.fill("#password-confirm", PW + "x")
        page.click("input[type=submit]")
        page.wait_for_load_state("networkidle")
        check(f"the new password signs in and returns to the app ({page.url[:50]})", page.url.startswith(APP) or "auth/callback" in page.url)
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000)

        print("Sign out")
        page.goto(f"{APP}/dashboard/home", wait_until="load"); page.wait_for_timeout(3000)
        page.locator("mat-icon", has_text=re.compile(r"^logout$")).first.click()
        page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
        page.wait_for_load_state("networkidle")
        if page.locator("#kc-logout").count():
            looks(page, "sign out")
            page.screenshot(path="/out/keycloak_theme_7_signout.png")
            page.click("#kc-logout"); page.wait_for_load_state("networkidle")
        else:
            check("signed out straight back to sign in", page.locator("#username").count() == 1)

        print("A first sign-in without a name, on a phone")
        phone = b.new_context(viewport={"width": 375, "height": 760}, is_mobile=True, has_touch=True)
        page = phone.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
        page.on("request", lambda r: outside.append(r.url) if r.frame.url.startswith(KC) and not r.url.startswith(KC) and not r.is_navigation_request() else None)
        page.emulate_media(color_scheme="light")
        to_sign_in(page)
        looks(page, "sign in (phone)")
        page.screenshot(path="/out/keycloak_theme_8_phone.png", full_page=True)
        page.fill("#username", bare); (page.locator("#password").count() or (page.click("#kc-login"), page.wait_for_selector("#password"))); page.fill("#password", PW); page.click("#kc-login")
        page.wait_for_load_state("networkidle")
        st = looks(page, "complete your profile (phone)")
        check("asks for the missing name", page.locator("#firstName").count() == 1 and page.locator("#lastName").count() == 1)
        page.screenshot(path="/out/keycloak_theme_9_profile_phone.png", full_page=True)
        page.fill("#firstName", "Made"); page.fill("#lastName", "Up Bare")
        page.locator("input[type=submit]").first.click()
        page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000)
        check("then into the app", "/dashboard" in page.url)
        phone.close()

        check(f"the sign-in pages load nothing but their own files (fonts bundled, no CDN) ({sorted(set(outside))[:3]})", not outside)
        check(f"no page errors ({errors[:2]})", not errors)
    except Exception:
        page.screenshot(path="/out/keycloak_theme_failed.png", full_page=True)
        raise
    finally:
        b.close()
        db = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
        for uid in made:
            call("DELETE", f"{KC}/admin/realms/{REALM}/users/{uid}", admin)
            db.execute("delete from records where kind = 'users' and id = %s", (uid,))   # the profile the app made

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
