"""Service accounts (step C4d: functions/src/api/service-accounts.ts, identity/keycloak-admin.ts), end to end on the
dev stack: an organisation's script calling the API with client credentials, made-up records only (a small made-up
mesh and an OPF camera file written here).

  - refused: someone who doesn't manage the organisation's access; a role of another organisation; an Accountable
    Owner role; a second account of the same name;
  - made: client id and secret once, its role on one asset, a profile in its name;
  - the script: a token by client credentials, then a model uploaded and tiled request, its camera file read, all as
    the account (the model's createdBy is the account); refused on another asset and on managing service accounts;
    the organisation's MFA policy for people doesn't stop it;
  - a new secret: the old one gives no token, the new one does;
  - revoked: its current token refused at once, no new token, its role ended;
  - the admin card in Sign-in and security lists it.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/service_accounts_smoke.py"
"""
import io, json, sys, time, zipfile
sys.path.insert(0, "/smoke")
import psycopg, requests
from playwright.sync_api import sync_playwright
from stack import API, PEOPLE, api, ensure_person, open_signed_in, remove_person, s3_delete_prefix, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
TOKEN_URL = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"
ORG = "example.com"
RUN = f"sa{int(time.time()) % 100000}"
A = PEOPLE["tester@example.com"]
ASSET, OTHER = f"{RUN}-mast", f"{RUN}-other"
OUTSIDER = f"sa-outsider-{RUN}@example.com"
APP = "http://localhost:4200"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (lambda r: r[0] if r else None)(db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone())


def token_for(client_id, secret):
    r = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": client_id, "client_secret": secret}, timeout=30)
    return r.json().get("access_token") if r.status_code == 200 else None


def call(tok, method, path, body=None):
    r = requests.request(method, f"{API}{path}", json=body, headers={"Authorization": f"Bearer {tok}"}, timeout=60)
    try:
        return r.status_code, r.json()
    except ValueError:
        return r.status_code, {}


def wait(cond, secs, step=2):
    end = time.time() + secs
    while time.time() < end:
        try:
            v = cond()
        except Exception:
            v = None
        if v: return v
        time.sleep(step)
    return None


accounts, models, saved_policy = [], [], None


def restore_policy():
    db.execute("update records set data = case when %s::jsonb is null then data - 'security' else jsonb_set(data, '{security}', %s::jsonb) end where kind = 'organisations' and id = %s",
               (json.dumps(saved_policy["security"]) if saved_policy["security"] is not None else None,
                json.dumps(saved_policy["security"]) if saved_policy["security"] is not None else None, ORG))
try:
    for aid, name in ((ASSET, "Made-up mast"), (OTHER, "Made-up other mast")):
        put("assets", aid, {"assetName": f"{name} {RUN}", "domain": ORG, "ownerOrg": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine",
                            "users": [A], "createdBy": A, "deleted": False})
    tok = sign_in("tester@example.com")

    print("Refused")
    ensure_person(OUTSIDER)
    s, d = api(sign_in(OUTSIDER, "made-up-pass-1"), "POST", f"/orgs/{ORG}/service-accounts", {"name": "x", "roleId": f"{ORG}--inspector"})
    check(f"someone who doesn't manage the organisation's access ({s})", s in (403, 404))
    s, d = api(tok, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Upload script {RUN}", "roleId": "demo-client-1--viewer"})
    check(f"a role of another organisation ({s}: {d.get('message')})", s == 404)
    s, d = api(tok, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Upload script {RUN}", "roleId": f"{ORG}--accountable-owner"})
    check(f"an Accountable Owner role ({s}: {d.get('message')})", s == 400 and "Accountable" in str(d.get("message")))

    print("Made")
    s, d = api(tok, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Upload script {RUN}", "roleId": f"{ORG}--inspector", "scope": {"kind": "asset", "id": ASSET}})
    acct = d.get("account") or {}
    if acct.get("id"): accounts.append(acct["id"])
    check(f"made ({s}): {d.get('clientId')}, secret {'given' if d.get('secret') else 'missing'}, token at {d.get('tokenUrl')}",
          s == 200 and str(d.get("clientId", "")).startswith("svc-") and len(d.get("secret") or "") >= 20 and d.get("tokenUrl") == TOKEN_URL)
    check(f"its role: {acct.get('roleName')} on {acct.get('scope')}", acct.get("roleName") == "Inspector" and acct.get("scope") == {"kind": "asset", "id": ASSET})
    client_id, secret, uid = d.get("clientId"), d.get("secret"), acct.get("uid")
    s, d2 = api(tok, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"upload SCRIPT {RUN}", "roleId": f"{ORG}--inspector"})
    check(f"a second account of the same name ({s})", s == 409)
    prof = get("users", uid) or {}
    check(f"a profile in its name: {prof.get('displayName')!r}", prof.get("displayName") == f"Upload script {RUN} (service account)")
    s, lst = api(tok, "GET", f"/orgs/{ORG}/service-accounts")
    check(f"listed without its secret ({s})", s == 200 and any(a["id"] == acct.get("id") for a in lst.get("accounts", [])) and secret not in json.dumps(lst)
          and not any("secret" in a for a in lst.get("accounts", [])))

    print("The script")
    st = token_for(client_id, secret)
    check("a token by client credentials", bool(st))
    # the organisation asks people for a second step: the script is not a person
    saved_policy = {"security": (get("organisations", ORG) or {}).get("security")}
    s, _ = api(tok, "PATCH", f"/orgs/{ORG}/security", {"mfa": "everyone"})
    check(f"(the organisation now asks everyone for MFA: {s})", s == 200)
    s, perms = call(st, "GET", f"/me/permissions?asset={ASSET}")
    check(f"its permissions on its asset despite MFA for people ({s}): {perms.get('permissions')}", s == 200 and "contribute" in (perms.get("permissions") or []))
    # back as it was (in the records: the people here have no second step to ask for it), then past the 30 s policy cache
    restore_policy(); saved_policy = None
    time.sleep(31)
    s, other = call(st, "GET", f"/me/permissions?asset={OTHER}")
    check(f"nothing on another asset ({s}): {other.get('permissions')}", s == 200 and not other.get("permissions"))
    # a model and its camera file, as a script would send them
    mesh = io.BytesIO()
    with zipfile.ZipFile(mesh, "w") as z:
        z.writestr("mesh/model.obj", "v 0 0 0\nv 10 0 0\nv 0 10 0\nv 10 10 2\nf 1 2 3\nf 2 4 3\n")
        z.writestr("mesh/offset.xyz", "500000 6000000 0\n")
    data = mesh.getvalue()
    s, m = call(st, "POST", f"/assets/{ASSET}/models", {"title": f"Made-up mast model {RUN}", "fileName": "mesh.zip", "size": len(data)})
    check(f"a model made as the account ({s})", s == 200 and m.get("modelId"))
    M = m.get("modelId")
    if M: models.append(M)
    up = requests.put(m.get("uploadUrl"), data=data, headers={"Content-Type": "application/octet-stream"}, timeout=60) if m.get("uploadUrl") else None
    s, _ = call(st, "POST", f"/models/{M}/source", {"engine": "auto"})
    check(f"its file stored and tiling asked for ({up.status_code if up else None}, {s})", up is not None and up.status_code < 300 and s == 200)
    rec = get("models", M) or {}
    check(f"the model's createdBy is the account", rec.get("createdBy") == uid)
    opf = io.BytesIO()
    with zipfile.ZipFile(opf, "w") as z:
        z.writestr("opf/project.opf", json.dumps({"format": "application/opf-project+json", "version": "1.0", "items": [
            {"id": "cl", "type": "camera_list", "resources": [{"uri": "cl.json", "format": "application/opf-camera-list+json"}], "sources": []},
            {"id": "ic", "type": "input_cameras", "resources": [{"uri": "ic.json", "format": "application/opf-input-cameras+json"}], "sources": []},
            {"id": "srf", "type": "scene_reference_frame", "resources": [{"uri": "srf.json", "format": "application/opf-scene-reference-frame+json"}], "sources": []},
            {"id": "cal", "type": "calibration", "resources": [{"uri": "cal.json", "format": "application/opf-calibrated-cameras+json"}], "sources": [{"id": "srf", "type": "scene_reference_frame"}]}]}))
        z.writestr("opf/cl.json", json.dumps({"format": "application/opf-camera-list+json", "version": "1.0", "cameras": [{"id": i, "uri": f"IMG_{i}.JPG"} for i in range(3)]}))
        z.writestr("opf/ic.json", json.dumps({"format": "application/opf-input-cameras+json", "version": "1.0", "captures": [], "sensors": [{"id": 1, "name": "x", "image_size_px": [4000, 3000], "internals": {"type": "perspective"}}]}))
        z.writestr("opf/srf.json", json.dumps({"format": "application/opf-scene-reference-frame+json", "version": "1.0", "crs": {"definition": "EPSG:32632"},
                                               "base_to_canonical": {"shift": [-500000, -6000000, 0], "scale": [1, 1, 1], "swap_xy": False}}))
        z.writestr("opf/cal.json", json.dumps({"format": "application/opf-calibrated-cameras+json", "version": "1.0",
                                               "cameras": [{"id": i, "sensor_id": 1, "position": [3 + i * 2, 5, 60], "orientation_deg": [0, 0, 0]} for i in range(3)],
                                               "sensors": [{"id": 1, "internals": {"type": "perspective", "focal_length_px": 3000, "principal_point_px": [2000, 1500],
                                                                                    "radial_distortion": [0, 0, 0], "tangential_distortion": [0, 0]}}]}))
    cam = opf.getvalue()
    s, t = call(st, "POST", f"/models/{M}/cameras", {"fileName": "opf.zip", "size": len(cam), "software": "Pix4D"})
    up = requests.put(t.get("uploadUrl"), data=cam, headers={"Content-Type": "application/octet-stream"}, timeout=60) if t.get("uploadUrl") else None
    s, _ = call(st, "POST", f"/models/{M}/cameras/stored", {})
    c = wait(lambda: (lambda x: x if x.get("status") in ("ready", "failed") else None)((get("models", M) or {}).get("cameras") or {}), 180) or {}
    al = (c.get("summary") or {}).get("alignment") or {}
    check(f"its camera file read as the account: {c.get('status')} {c.get('error') or ''}, {c.get('count')} cameras, {al.get('how')}",
          c.get("status") == "ready" and c.get("count") == 3 and al.get("lined") is True and c.get("requestedBy") == uid)
    s, d = call(st, "POST", f"/assets/{OTHER}/models", {"fileName": "mesh.zip", "size": 10})
    check(f"refused on another asset ({s})", s in (403, 404))
    s, d = call(st, "POST", f"/orgs/{ORG}/service-accounts", {"name": "Its own", "roleId": f"{ORG}--org-admin"})
    check(f"refused managing service accounts ({s})", s == 403)

    print("A new secret")
    s, n = api(tok, "POST", f"/service-accounts/{acct.get('id')}/secret")
    check(f"given ({s})", s == 200 and n.get("secret") and n["secret"] != secret)
    check("the old secret gives no token", token_for(client_id, secret) is None)
    st2 = token_for(client_id, n.get("secret"))
    check("the new one does", bool(st2) and call(st2, "GET", f"/me/permissions?asset={ASSET}")[0] == 200)

    print("Revoked")
    s, _ = api(tok, "DELETE", f"/service-accounts/{acct.get('id')}")
    check(f"revoked ({s})", s == 200)
    s, d = call(st2, "GET", f"/me/permissions?asset={ASSET}")
    check(f"its current token refused at once ({s}: {d.get('message')})", s == 401 and "revoked" in str(d.get("message")))
    check("no new token", token_for(client_id, n.get("secret")) is None)
    grants = db.execute("select data from records where kind = 'role_grants' and data->>'uid' = %s", (uid,)).fetchall()
    check(f"its role ended ({len(grants)} grants, all ended)", grants and all(g[0].get("end") for g in grants))

    print("In the app")
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard/admin/security#service-accounts", wait_ms=2000, viewport={"width": 1400, "height": 1000})
        card = page.locator("#service-accounts")
        wait(lambda: card.count() == 1 and card.locator(f"[data-account='Upload script {RUN}']").count() == 1, 30, 1)
        row = card.locator(f"[data-account='Upload script {RUN}']")
        check(f"the card lists it: {row.inner_text()[:120]!r}" if row.count() else "the card lists it", row.count() == 1 and "Revoked" in row.inner_text() and "Inspector" in row.inner_text())
        check("the form offers the organisation's roles", card.locator("[data-field=sa-role] option", has_text="Inspector").count() == 1)
        card.scroll_into_view_if_needed()
        page.screenshot(path="/out/service-accounts.png", full_page=True)
        check(f"no page errors ({errors[:2]})", not errors)
        b.close()
finally:
    if saved_policy:
        restore_policy(); time.sleep(31)
    t = sign_in("tester@example.com")
    for a in accounts:
        api(t, "DELETE", f"/service-accounts/{a}")
        rec = get("service_accounts", a) or {}
        if rec.get("uid"):          # made-up test accounts: their records go too (real ones stay, revoked, for the record)
            for kind in ("role_grants", "memberships"):
                db.execute("delete from records where kind = %s and data->>'uid' = %s", (kind, rec["uid"]))
            db.execute("delete from records where kind = 'users' and id = %s", (rec["uid"],))
        db.execute("delete from records where kind = 'service_accounts' and id = %s", (a,))
    for m in models:
        s3_delete_prefix(f"models-source/{m}/")
        db.execute("delete from records where kind = 'models' and id = %s", (m,))
    db.execute("delete from records where kind = 'assets' and id like %s", (f"{RUN}-%",))
    remove_person(OUTSIDER)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
