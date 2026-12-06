"""Bring the running local realm up to date with deepdive-realm.json's later additions (the file is imported only when
Keycloak first starts): the login theme, the API's admin client (deepdive-api) and its service account's rights (users; clients, for the
organisations' service accounts: api/service-accounts.ts), and
the terms step; Keycloak's own account pages switched off (accounts are managed in the app). Safe to run again. Made-up local values only.

    docker run --rm --network host -e APP_PASSWORD_GRANTS=1 -v "$PWD/dev/keycloak:/kc:ro" python:3.11-slim python /kc/update_realm.py

An installation (deploy/compose.yaml, its keycloak-setup step) runs the same script with its own settings, from the
environment; left out, the dev stack's:
    KC_URL                       Keycloak, as this script reaches it (http://localhost:8180)
    KC_ADMIN_USER, KC_ADMIN_PASSWORD   its bootstrap administrator (admin, local-dev-admin)
    REALM_FILE                   the realm's settings (/kc/deepdive-realm.json)
    CREATE_REALM=1               make the realm from REALM_FILE when it isn't there, without its made-up users
    APP_URL                      the app's address: the app's client's addresses (redirects, origins, the terms link)
    API_CLIENT_SECRET            the API's admin client's secret (the API's KEYCLOAK_ADMIN_CLIENT_SECRET)
    SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_SECURE, MAIL_FROM   where Keycloak's emails go, while it has none
    DEMO_COMPANY=0               leave out the made-up company sign-in (acme-idp)
"""
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

E = os.environ.get
KC, REALM = E("KC_URL", "http://localhost:8180").rstrip("/"), "deepdive"
want = json.load(open(E("REALM_FILE", "/kc/deepdive-realm.json")))
APP_URL = (E("APP_URL") or "").rstrip("/")
if E("API_CLIENT_SECRET"):
    next(c for c in want["clients"] if c["clientId"] == "deepdive-api")["secret"] = E("API_CLIENT_SECRET")
if APP_URL:
    a = next(c for c in want["clients"] if c["clientId"] == "deepdive-app")
    a.update({"rootUrl": APP_URL, "baseUrl": APP_URL, "redirectUris": [f"{APP_URL}/*"], "webOrigins": [APP_URL], "attributes": {**a.get("attributes", {}), "post.logout.redirect.uris": f"{APP_URL}/*"}})
if E("SMTP_HOST"):
    m = re.match(r"\s*(.*?)\s*<([^>]+)>\s*$", E("MAIL_FROM") or "")
    secure = (E("SMTP_SECURE") or "").lower()
    want["smtpServer"] = {"host": E("SMTP_HOST"), "port": E("SMTP_PORT") or "587", "from": m.group(2) if m else (E("MAIL_FROM") or "no-reply@localhost"),
                          "fromDisplayName": (m.group(1) if m and m.group(1) else "deepdive"), "ssl": str(secure in ("1", "true", "ssl", "tls")).lower(),
                          "starttls": str(secure == "starttls").lower(),
                          **({"auth": "true", "user": E("SMTP_USER"), "password": E("SMTP_PASSWORD") or ""} if E("SMTP_USER") else {"auth": "false"})}


def call(method, path, token=None, body=None, form=None):
    data, headers = None, {}
    if form is not None:
        data, headers["Content-Type"] = urllib.parse.urlencode(form).encode(), "application/x-www-form-urlencoded"
    elif body is not None:
        data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        with urllib.request.urlopen(urllib.request.Request(f"{KC}{path}", data=data, headers=headers, method=method), timeout=30) as r:
            raw = r.read()
            return r.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="replace")
    except (urllib.error.URLError, ConnectionError, TimeoutError) as e:   # not up yet
        return 0, str(e)


# Keycloak may still be starting (an installation's first start builds its database)
for _ in range(90):
    s, got = call("POST", "/realms/master/protocol/openid-connect/token",
                  form={"grant_type": "password", "client_id": "admin-cli", "username": E("KC_ADMIN_USER", "admin"), "password": E("KC_ADMIN_PASSWORD", "local-dev-admin")})
    if s == 200:
        break
    time.sleep(5)
else:
    raise SystemExit(f"Keycloak at {KC} did not answer: {s} {str(got)[:200]}")
tok = got["access_token"]
A = f"/admin/realms/{REALM}"
if call("GET", A, tok)[0] == 404 and E("CREATE_REALM") == "1":
    # without its made-up users, and without its required actions: given a list, a new realm has only those (no
    # setting a password, no verifying an email); Keycloak's own are registered, ours are added below
    print("realm made:", call("POST", "/admin/realms", tok, {k: v for k, v in want.items() if k not in ("users", "requiredActions")})[0])
# the mail server from the environment only while the realm has none: once set on the platform (Operator › Email), the
# API keeps the realm's the same (functions/src/mail-settings.ts), and a restart doesn't put the installer's back
has_smtp = bool(((call("GET", A, tok)[1] or {}).get("smtpServer") or {}).get("host"))
call("PUT", A, tok, {"loginTheme": want.get("loginTheme"), **({"emailTheme": want["emailTheme"]} if want.get("emailTheme") else {}),
                     **({"smtpServer": want["smtpServer"]} if E("SMTP_HOST") and not has_smtp else {})})
print("themes set")

api = next(c for c in want["clients"] if c["clientId"] == "deepdive-api")
found = call("GET", f"{A}/clients?clientId=deepdive-api", tok)[1]
if not found:
    print("client:", call("POST", f"{A}/clients", tok, api)[0])
    found = call("GET", f"{A}/clients?clientId=deepdive-api", tok)[1]
else:
    call("PUT", f"{A}/clients/{found[0]['id']}", tok, {**found[0], **api})
    print("client updated")
cid = found[0]["id"]
sa = call("GET", f"{A}/clients/{cid}/service-account-user", tok)[1]
rm = call("GET", f"{A}/clients?clientId=realm-management", tok)[1][0]["id"]
roles = [call("GET", f"{A}/clients/{rm}/roles/{n}", tok)[1] for n in ("manage-users", "view-users", "query-users", "manage-clients", "view-clients", "query-clients")]
print("service account rights:", call("POST", f"{A}/users/{sa['id']}/role-mappings/clients/{rm}", tok, roles)[0])
# Keycloak 26.8.2 (CVE-2026-19688) takes admin calls only with tokens carrying the admin API's audience, which its built-in
# client scope kc-admin-api adds; only admin-cli gets it by itself, so without it every call of the API's is refused (401)
kc_admin = next((s for s in call("GET", f"{A}/client-scopes", tok)[1] if s.get("name") == "kc-admin-api"), None)
if kc_admin:
    print("admin API scope:", call("PUT", f"{A}/clients/{cid}/default-client-scopes/{kc_admin['id']}", tok)[0])

# the realm's password policy (also for installations made before it changed)
realm_now = call("GET", A, tok)[1]
if realm_now.get("passwordPolicy") != want.get("passwordPolicy"):
    print("password policy:", call("PUT", A, tok, {**realm_now, "passwordPolicy": want.get("passwordPolicy")})[0])

have = {a["alias"]: a for a in call("GET", f"{A}/authentication/required-actions", tok)[1]}
for a in want.get("requiredActions", []):
    if a["alias"] in have:
        print(a["alias"], call("PUT", f"{A}/authentication/required-actions/{a['alias']}", tok, {**have[a['alias']], "enabled": a["enabled"], "defaultAction": a["defaultAction"]})[0])
    else:
        call("POST", f"{A}/authentication/register-required-action", tok, {"providerId": a["providerId"], "name": a["name"]})
        print(a["alias"], "registered")

# invitations note on new accounts who invited them, to what (identity/keycloak-admin.ts), for the set-up email: the
# realm keeps such attributes (unmanaged), editable by admins only
s, profile = call("GET", f"{A}/users/profile", tok)
if s == 200 and profile.get("unmanagedAttributePolicy") != "ADMIN_EDIT":
    print("user profile:", call("PUT", f"{A}/users/profile", tok, {**profile, "unmanagedAttributePolicy": "ADMIN_EDIT"})[0])

# the app's own address on its client (the terms step links to the app's terms page)
app = next(c for c in want["clients"] if c["clientId"] == "deepdive-app")
found = call("GET", f"{A}/clients?clientId=deepdive-app", tok)[1][0]
# the app's client: sign-in through the browser only. A password sent straight to the token endpoint is the API's alone
# (its confidential client checks a person's current password: identity/keycloak-admin.ts checkPassword; security
# review A12); APP_PASSWORD_GRANTS=1 keeps it on the app's client (the development stack's checks use it)
print("deepdive-app's addresses:", call("PUT", f"{A}/clients/{found['id']}", tok, {**found, "rootUrl": app.get("rootUrl"), "baseUrl": app.get("baseUrl"),
      "directAccessGrantsEnabled": E("APP_PASSWORD_GRANTS") == "1",
      **({k: app[k] for k in ("redirectUris", "webOrigins", "attributes")} if APP_URL else {})})[0])
found = call("GET", f"{A}/clients?clientId=deepdive-app", tok)[1][0]

# the browser sign-in with the invitation step first ("deepdive browser": a copy of Keycloak's browser flow; the step
# signs an invited newcomer in with their invitation's ticket until they have a password, else steps aside)
FLOW = "deepdive browser"
q = urllib.parse.quote(FLOW)
if not any(f["alias"] == FLOW for f in call("GET", f"{A}/authentication/flows", tok)[1]):
    print("flow copied:", call("POST", f"{A}/authentication/flows/browser/copy", tok, {"newName": FLOW})[0])
execs = call("GET", f"{A}/authentication/flows/{q}/executions", tok)[1]
if not any(e.get("providerId") == "deepdive-invitation" for e in execs):
    print("invitation step:", call("POST", f"{A}/authentication/flows/{q}/executions/execution", tok, {"provider": "deepdive-invitation"})[0])
    execs = call("GET", f"{A}/authentication/flows/{q}/executions", tok)[1]
step = next(e for e in execs if e.get("providerId") == "deepdive-invitation")
if step.get("requirement") != "ALTERNATIVE":
    call("PUT", f"{A}/authentication/flows/{q}/executions", tok, {**step, "requirement": "ALTERNATIVE"})
for _ in range(10):
    top = [e for e in call("GET", f"{A}/authentication/flows/{q}/executions", tok)[1] if e.get("level") == 0]
    if top[0].get("providerId") == "deepdive-invitation":
        break
    call("POST", f"{A}/authentication/executions/{step['id']}/raise-priority", tok)
print("browser flow:", call("PUT", A, tok, {"browserFlow": FLOW})[0])

# company sign-in (identity D1; functions/src/api/sso.ts): Keycloak Organizations on (each enterprise with company
# sign-in is one: its verified email domains and its company's identity provider); the API's service account manages
# organizations and identity providers; the app's tokens carry which organization someone signed in through
print("organizations:", call("PUT", A, tok, {"organizationsEnabled": True})[0])
roles = [call("GET", f"{A}/clients/{rm}/roles/{n}", tok)[1] for n in ("manage-realm", "manage-identity-providers", "view-realm")]
print("service account, organizations and identity providers:", call("POST", f"{A}/users/{sa['id']}/role-mappings/clients/{rm}", tok, roles)[0])
scopes = call("GET", f"{A}/client-scopes", tok)[1]
org_scope = next((s for s in scopes if s["name"] == "organization"), None)
if not org_scope:
    print("organization scope:", call("POST", f"{A}/client-scopes", tok, {
        "name": "organization", "protocol": "openid-connect", "attributes": {"include.in.token.scope": "true"},
        "protocolMappers": [{"name": "organization", "protocol": "openid-connect", "protocolMapper": "oidc-organization-membership-mapper",
                             "config": {"access.token.claim": "true", "id.token.claim": "true", "introspection.token.claim": "true", "claim.name": "organization"}}]})[0])
    org_scope = next(s for s in call("GET", f"{A}/client-scopes", tok)[1] if s["name"] == "organization")
print("organization scope on deepdive-app:", call("PUT", f"{A}/clients/{found['id']}/default-client-scopes/{org_scope['id']}", tok)[0])

# a made-up company's own sign-in, for trying company sign-in locally: realm acme-idp (Acme Energy, acme.example)
# with a client the deepdive realm brokers through and two made-up employees. Local only.
CO = "acme-idp"
if E("DEMO_COMPANY", "1") != "1":
    print("company realm: left out (an installation)")
elif call("GET", f"/admin/realms/{CO}", tok)[0] != 200:
    print("company realm:", call("POST", "/admin/realms", tok, {
        "realm": CO, "enabled": True, "displayName": "Acme Energy (made-up company sign-in)",
        "clients": [{"clientId": "deepdive-broker", "enabled": True, "publicClient": False, "secret": "local-dev-broker-secret",  # gitleaks:allow
                     "redirectUris": ["http://localhost:8180/realms/deepdive/broker/*"], "standardFlowEnabled": True, "directAccessGrantsEnabled": False}],
        "users": [{"username": u, "email": u, "emailVerified": True, "enabled": True, "firstName": f, "lastName": "Acme",
                   "credentials": [{"type": "password", "value": "local-dev-password", "temporary": False}]}  # gitleaks:allow
                  for u, f in (("alice@acme.example", "Alice"), ("bob@acme.example", "Bob"))],
    })[0])
else:
    print("company realm: there")

# MFA and session limits (identity D4; functions/src/api/security.ts). Sessions: 12 h idle, 7 days at most (the
# defaults; an organisation may set stricter ones, which the API enforces). A second step (an authenticator app or a
# passkey) is asked for only when the app asks for it (acr_values=mfa: the organisation's policy needs it, or the person
# has set one up): the sign-in's steps sit in Level of Authentication conditions, password at level 1 ("pwd"), the
# second step at level 2 ("mfa"), so a signed-in person asked to step up gives only the second step. Tokens carry acr.
# A sign-in attempt lasts 30 minutes (accessCodeLifespanLogin); the theme's sign-in page starts afresh a little before
# (themes/deepdive/login/theme.properties ddFreshAfterSeconds, js/fresh.js), so a page left open overnight signs in at once.
# the brand, always in small letters (user 2026-11-27): the realm's name on its pages and its emails' sender name
realm_now = call("GET", A, tok)[1]
smtp = {**(realm_now.get("smtpServer") or {})}
if smtp.get("fromDisplayName"):
    smtp["fromDisplayName"] = smtp["fromDisplayName"].replace("DeepDIVE", "deepdive").replace("DeepDive", "deepdive")
print("brand:", call("PUT", A, tok, {"displayName": "deepdive", **({"smtpServer": smtp} if smtp else {})})[0])
print("sessions:", call("PUT", A, tok, {"ssoSessionIdleTimeout": 12 * 3600, "ssoSessionMaxLifespan": 7 * 24 * 3600, "accessCodeLifespanLogin": 1800,
                                        "webAuthnPolicyPasswordlessRpEntityName": "deepdive", "webAuthnPolicyRpEntityName": "deepdive",
                                        "otpPolicyType": "totp", "otpPolicyAlgorithm": "HmacSHA1", "otpPolicyPeriod": 30, "otpPolicyDigits": 6,
                                        "otpPolicyLookAheadWindow": 1, "otpPolicyInitialCounter": 0, "otpSupportedApplications": ["totpAppGoogleName", "totpAppMicrosoftAuthenticatorName", "totpAppFreeOTPName"]})[0])
ex = lambda: call("GET", f"{A}/authentication/flows/{q}/executions", tok)[1]
forms = next(e for e in ex() if e.get("level") == 0 and e.get("displayName") == f"{FLOW} forms")


def sub_flow(parent, name, requirement):
    """A sub-flow `name` under the flow `parent` (its alias), made once, with this requirement."""
    pq = urllib.parse.quote(parent)
    if not any(e.get("displayName") == name for e in call("GET", f"{A}/authentication/flows/{pq}/executions", tok)[1]):
        call("POST", f"{A}/authentication/flows/{pq}/executions/flow", tok, {"alias": name, "type": "basic-flow", "provider": "registration-page-form", "description": name})
    e = next(e for e in call("GET", f"{A}/authentication/flows/{pq}/executions", tok)[1] if e.get("displayName") == name)
    if e["requirement"] != requirement:
        call("PUT", f"{A}/authentication/flows/{pq}/executions", tok, {**e, "requirement": requirement})
    return e


def step(flow, provider, requirement, config=None):
    """The step `provider` directly in the flow `flow` (its alias), made once, with this requirement (and config)."""
    fq = urllib.parse.quote(flow)
    direct = lambda: [e for e in call("GET", f"{A}/authentication/flows/{fq}/executions", tok)[1] if e.get("level") == 0]
    if not any(e.get("providerId") == provider for e in direct()):
        call("POST", f"{A}/authentication/flows/{fq}/executions/execution", tok, {"provider": provider})
    e = next(e for e in direct() if e.get("providerId") == provider)
    if e["requirement"] != requirement:
        call("PUT", f"{A}/authentication/flows/{fq}/executions", tok, {**e, "requirement": requirement})
    if config is not None:
        e = next(e for e in direct() if e.get("providerId") == provider)
        if e.get("authenticationConfig"):
            c = call("GET", f"{A}/authentication/config/{e['authenticationConfig']}", tok)[1]
            call("PUT", f"{A}/authentication/config/{c['id']}", tok, {**c, "config": config})
        else:
            call("POST", f"{A}/authentication/executions/{e['id']}/config", tok, {"alias": re.sub(r"[^a-z0-9-]+", "-", f"{flow} {provider}".lower()), "config": config})
    return e


FORMS = f"{FLOW} forms"
fx = lambda: call("GET", f"{A}/authentication/flows/{urllib.parse.quote(FORMS)}/executions", tok)[1]
# out: the password form directly in the forms, and the old "ask for a one-time code when one is set up"
for e in fx():
    if e.get("level") == 0 and (e.get("providerId") == "auth-username-password-form" or e.get("displayName") == f"{FLOW} Browser - Conditional OTP"):
        print("removed", e.get("displayName"), call("DELETE", f"{A}/authentication/executions/{e['id']}", tok)[0])
L1, L2, SECOND = "deepdive password (level 1)", "deepdive second step (level 2)", "deepdive second step: app or passkey"
sub_flow(FORMS, L1, "CONDITIONAL")
step(L1, "conditional-level-of-authentication", "REQUIRED", {"loa-condition-level": "1", "loa-max-age": str(7 * 24 * 3600)})
step(L1, "auth-username-password-form", "REQUIRED")
sub_flow(FORMS, L2, "CONDITIONAL")
step(L2, "conditional-level-of-authentication", "REQUIRED", {"loa-condition-level": "2", "loa-max-age": str(12 * 3600)})
sub_flow(L2, SECOND, "REQUIRED")
# two ways, each a sub-flow (a step inside one is REQUIRED, so someone with neither yet is asked to set one up): an
# authenticator app first (offered to set up), a passkey; Keycloak picks the one the person has ("try another way")
for e in call("GET", f"{A}/authentication/flows/{urllib.parse.quote(SECOND)}/executions", tok)[1]:
    if e.get("level") == 0 and e.get("providerId") in ("auth-otp-form", "webauthn-authenticator"):
        call("DELETE", f"{A}/authentication/executions/{e['id']}", tok)
APP_WAY, KEY_WAY = "deepdive second step by app", "deepdive second step by passkey"
sub_flow(SECOND, APP_WAY, "ALTERNATIVE")
step(APP_WAY, "auth-otp-form", "REQUIRED")
sub_flow(SECOND, KEY_WAY, "ALTERNATIVE")
step(KEY_WAY, "webauthn-authenticator", "REQUIRED")
for e in fx():
    print("  " * e["level"], e.get("displayName"), e["requirement"])

# the levels' names in tokens (acr: "pwd" or "mfa"), and the app's tokens carry acr, auth_time and sid
app = call("GET", f"{A}/clients/{found['id']}", tok)[1]
attrs = {**app.get("attributes", {}), "acr.loa.map": json.dumps({"pwd": 1, "mfa": 2})}
print("acr levels on deepdive-app:", call("PUT", f"{A}/clients/{found['id']}", tok, {**app, "attributes": attrs})[0])
for name in ("acr", "basic"):
    s = next((s for s in scopes if s["name"] == name), None)
    if s:
        print(f"{name} scope on deepdive-app:", call("PUT", f"{A}/clients/{found['id']}/default-client-scopes/{s['id']}", tok)[0])
for a in ("CONFIGURE_TOTP", "webauthn-register"):
    r = call("GET", f"{A}/authentication/required-actions/{a}", tok)
    if r[0] == 200 and not r[1].get("enabled"):
        call("PUT", f"{A}/authentication/required-actions/{a}", tok, {**r[1], "enabled": True})
# which identity provider the session came through (company sign-in: its own MFA counts; the API reads idp)
mappers = call("GET", f"{A}/clients/{found['id']}/protocol-mappers/models", tok)[1]
if not any(m["name"] == "identity provider" for m in mappers):
    print("idp in tokens:", call("POST", f"{A}/clients/{found['id']}/protocol-mappers/models", tok, {
        "name": "identity provider", "protocol": "openid-connect", "protocolMapper": "oidc-usersessionmodel-note-mapper",
        "config": {"user.session.note": "identity_provider", "claim.name": "idp", "jsonType.label": "String",
                   "access.token.claim": "true", "id.token.claim": "true", "introspection.token.claim": "true"}})[0])

# Keycloak's own account pages are off: people manage their account in the app (onboarding O4: the profile's
# "Sign-in and security", functions/src/api/my-account.ts). Adding a second step still uses Keycloak's set-up step,
# started from the app with kc_action (application-initiated actions, on deepdive-app).
for cid_name in ("account-console", "account"):
    c = next((c for c in call("GET", f"{A}/clients?clientId={cid_name}", tok)[1] or []), None)
    if c and c.get("enabled", True):
        print(f"{cid_name} switched off:", call("PUT", f"{A}/clients/{c['id']}", tok, {**c, "enabled": False})[0])
