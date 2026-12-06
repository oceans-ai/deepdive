"""The local stack, for the checks: Keycloak sign-ins, the platform API on Postgres (api-pg), its records,
the S3 file store, Mailpit. Made-up local values only (dev/docker-compose.yml).

    from stack import sign_in, api, Records, people, mails, clear_mail, s3_get

`api(token, method, path, body)` returns (status, json) like the older checks' http(); records are read and written
in Postgres directly (kind, id, data), times as {"$time": ISO}.
"""
import contextlib, json, time, urllib.error, urllib.parse, urllib.request

KC = "http://localhost:8180"
REALM = f"{KC}/realms/deepdive"
API = "http://localhost:5014/v1"
WS = "ws://localhost:5014/v1/live"
MAIL = "http://localhost:8026"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
S3 = "http://localhost:8333"
PASSWORD = "local-dev-password"
PROJECT = "demo-demo-tur-2026"          # the demo turbine's 2026 inspection (tester@example.com owns it)

# the demo people (Keycloak ids kept from the older sign-in)
PEOPLE = {"tester@example.com": "6xe9MyB81TGS9tHNhrka8941qKy2", "reviewer@example.com": "rW3FsZCMmoLBRURZF00RIwqBcxFJ",  # gitleaks:allow (demo user ids, not secrets)
          "client@client.example": "4XMUzLzExLLxpmra3pj0MmtjQOyD", "engineer@example.com": "2f02x5zQy3TtF3FxBpgtQ77EfzIo"}  # gitleaks:allow (demo user ids, not secrets)


def http(method, url, body=None, token=None, headers=None, raw=None, timeout=120):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    h = {"Content-Type": "application/json", **({"Authorization": f"Bearer {token}"} if token else {}), **(headers or {})}
    r = urllib.request.Request(url, method=method, data=data, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            b = resp.read()
            try:
                return resp.status, json.loads(b or b"{}")
            except ValueError:
                return resp.status, b
    except urllib.error.HTTPError as e:
        b = e.read()
        try:
            return e.code, json.loads(b or b"{}")
        except ValueError:
            return e.code, {}


def _admin_token():
    s, d = http("POST", f"{KC}/realms/master/protocol/openid-connect/token", raw=b"grant_type=password&client_id=admin-cli&username=admin&password=local-dev-admin",
                headers={"Content-Type": "application/x-www-form-urlencoded"})
    return d["access_token"]


def kc_admin(method, path, body=None):
    """Keycloak's admin API on the deepdive realm."""
    return http(method, f"{KC}/admin/realms/deepdive{path}", body, _admin_token())


def ensure_person(email, password="made-up-pass-1", first="Made-up", last="Person"):
    """A made-up sign-in in Keycloak (made once); its id."""
    s, found = kc_admin("GET", f"/users?email={urllib.request.quote(email)}&exact=true")
    if s == 200 and found:
        return found[0]["id"]
    kc_admin("POST", "/users", {"username": email, "email": email, "emailVerified": True, "enabled": True, "firstName": first, "lastName": last,
                                "credentials": [{"type": "password", "value": password, "temporary": False}], "requiredActions": []})
    return kc_admin("GET", f"/users?email={urllib.request.quote(email)}&exact=true")[1][0]["id"]


def remove_person(email):
    s, found = kc_admin("GET", f"/users?email={urllib.request.quote(email)}&exact=true")
    for u in (found if s == 200 else []):
        kc_admin("DELETE", f"/users/{u['id']}")


def sign_in(email, password=PASSWORD):
    """A Keycloak access token for the API (password grant: the local realm allows it for checks)."""
    form = urllib.parse.urlencode({"grant_type": "password", "client_id": "deepdive-app", "username": email, "password": password}).encode()
    s, d = http("POST", f"{REALM}/protocol/openid-connect/token", raw=form, headers={"Content-Type": "application/x-www-form-urlencoded"})
    assert s == 200, (email, s, d)
    return d["access_token"]


def api(token, method, path, body=None, **kw):
    return http(method, f"{API}{path}", body, token, **kw)


class Records:
    """The API's records in Postgres: get / put / list / delete by kind."""

    def __init__(self):
        import psycopg
        self.db = psycopg.connect(PG, autocommit=True)

    def get(self, kind, id):
        r = self.db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone()
        return r[0] if r else None

    def put(self, kind, id, data):
        self.db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                        (kind, id, json.dumps(data)))

    def merge(self, kind, id, data):
        self.db.execute("update records set data = data || %s::jsonb where kind = %s and id = %s", (json.dumps(data), kind, id))

    def where(self, kind, field, value):
        """Records of a kind whose (dotted) field equals value: [(id, data)]."""
        path = "{" + field.replace(".", ",") + "}"
        return [(r[0], r[1]) for r in self.db.execute("select id, data from records where kind = %s and data #> %s = %s::jsonb",
                                                       (kind, path, json.dumps(value))).fetchall()]

    def ids(self, kind, field, value):
        return [i for i, _ in self.where(kind, field, value)]

    def delete(self, kind, id):
        self.db.execute("delete from records where kind = %s and id = %s", (kind, id))

    def delete_like(self, pattern):
        self.db.execute("delete from records where id like %s", (pattern,))


def now(seconds_ago=0):
    return {"$time": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime(time.time() - seconds_ago))}


def mails(address):
    return http("GET", f"{MAIL}/api/v1/search?query=" + urllib.request.quote(f"to:{address}"))[1].get("messages", [])


def clear_mail(address):
    old = mails(address)
    if old:
        http("DELETE", f"{MAIL}/api/v1/messages", {"IDs": [m["ID"] for m in old]})


def mail_with(address, subject_has, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        hit = [m for m in mails(address) if subject_has.lower() in (m.get("Subject") or "").lower()]
        if hit:
            return hit[0]
        time.sleep(1)
    return None


def s3_get(path, bucket="deepdive"):
    """A stored file's bytes (the S3 store's made-up local keys)."""
    import boto3
    c = boto3.client("s3", endpoint_url=S3, aws_access_key_id="deepdive-local", aws_secret_access_key="local-dev-password-s3", region_name="us-east-1")
    return c.get_object(Bucket=bucket, Key=path)["Body"].read()


_PROJECT_CHILDREN = ("documents", "daily-reports", "daily-report-template", "image_groups", "initials", "measurements", "relations",
                     "timelines", "unprocessed-images")


def record_of(path):
    """A record path ("projects/P/folders/F", "technical-drawing/D/annotations/labels", "images/X") as the
    (kind, id) it was migrated to in Postgres."""
    parts = path.strip("/").split("/")
    if len(parts) == 2:
        return parts[0], parts[1]
    if parts[0] == "projects" and len(parts) >= 4 and parts[2] == "folders":
        return "datasets", path.strip("/")
    if parts[0] == "projects" and len(parts) == 4 and parts[2] in _PROJECT_CHILDREN:
        return f"project-{parts[2]}", parts[3]
    if len(parts) == 4 and parts[2:] == ["annotations", "labels"]:
        return "labels", path.strip("/")
    if parts[:2] == ["report-block", "template"] and len(parts) == 4:
        return "org-report-blocks", parts[3]
    if parts[:2] == ["configuration", "standard"] and len(parts) == 4:
        return "standard_classes", f"{parts[2]}-{parts[3]}"
    raise ValueError(f"no record for {path}")


def doc_at(db, path):
    """The record at a record path (None if absent)."""
    return db.get(*record_of(path))


def put_at(db, path, data, **extra):
    """Write the record at a record path (whole), adding projectId for an inspection's child records."""
    kind, id = record_of(path)
    parts = path.strip("/").split("/")
    if parts[0] == "projects" and len(parts) >= 4:
        data = {**data, "projectId": parts[1]}
    db.put(kind, id, {**data, **extra})


def delete_at(db, path):
    db.delete(*record_of(path))


APP = "http://localhost:4200"


def open_signed_in(browser, email, path=None, password=PASSWORD, viewport=None, wait_ms=5000, accept_dialogs=True):
    """A browser context signed in through Keycloak (the app on the platform API on Postgres); (ctx, page, errors).
    Opens `path` afterwards when given. Page errors are collected into `errors`."""
    import re
    ctx = browser.new_context(viewport=viewport or {"width": 1440, "height": 1000})
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)[:200]))
    if accept_dialogs:
        page.on("dialog", lambda d: d.accept())
    page.goto(f"{APP}/?signin=keycloak", wait_until="load")
    page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
    page.fill("#username", email)
    if not page.locator("#password").count():
        page.click("#kc-login"); page.wait_for_selector("#password")
    page.fill("#password", password); page.click("#kc-login")
    page.wait_for_url(re.compile(rf"^{APP}/dashboard.*"), timeout=60000); page.wait_for_timeout(wait_ms)
    if path:
        page.goto(f"{APP}{path}", wait_until="load")
    return ctx, page, errors


# --- added for the ported browser checks (append-only) ---

def s3_client():
    import boto3
    return boto3.client("s3", endpoint_url=S3, aws_access_key_id="deepdive-local", aws_secret_access_key="local-dev-password-s3", region_name="us-east-1")


def s3_put(path, data, content_type="application/octet-stream", bucket="deepdive"):
    """Store made-up bytes at a path in the S3 store ."""
    s3_client().put_object(Bucket=bucket, Key=path, Body=data, ContentType=content_type)


def s3_delete_prefix(prefix, bucket="deepdive"):
    """Remove every stored file under a prefix (a check's made-up files)."""
    c = s3_client()
    for page in c.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=prefix):
        for o in page.get("Contents", []):
            c.delete_object(Bucket=bucket, Key=o["Key"])


def s3_keys(prefix, bucket="deepdive"):
    c = s3_client()
    return [o["Key"] for page in c.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=prefix) for o in page.get("Contents", [])]


def browser_sign_in(page, email, password=PASSWORD, app="http://localhost:4200", settle=3000):
    """Sign a Playwright page in through Keycloak (the app opened with ?signin=keycloak, so it uses the API on Postgres)."""
    import re
    page.goto(f"{app}/?signin=keycloak", wait_until="load")
    page.wait_for_url(re.compile(rf"^{KC}/.*"), timeout=30000)
    page.fill("#username", email)
    if not page.locator("#password").count():
        page.click("#kc-login"); page.wait_for_selector("#password")
    page.fill("#password", password); page.click("#kc-login")
    page.wait_for_url(re.compile(rf"^{app}/dashboard.*"), timeout=60000)
    page.wait_for_timeout(settle)


def wait_until(fn, seconds=30, step=0.5):
    """fn's value once it is truthy, or its last value after `seconds`."""
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return fn()


def remove_inspection(db, project_id):
    """A made-up inspection and every record that carries its projectId (data sets, images, evidence, findings, tags,
    daily-report templates, activity, audit, ...)."""
    db.db.execute("delete from records where data->>'projectId' = %s", (project_id,))
    db.delete("projects", project_id)



def s3_delete(path, bucket="deepdive"):
    """Remove one stored file."""
    s3_client().delete_object(Bucket=bucket, Key=path)


def finished(db, q, seconds=900):
    """A queued task's result once it has finished (the work queue, functions/src/work): an endpoint that queues work
    answers {taskId, queued}; anything else is returned as it is."""
    if not isinstance(q, dict) or not q.get("taskId"):
        return q
    end = time.time() + seconds
    while time.time() < end:
        w = doc_at(db, f"work/{q['taskId']}") or {}
        if w.get("status") in ("done", "failed", "cancelled"):
            return w.get("result") or {"error": w.get("error"), "message": w.get("error")}
        time.sleep(1)
    return {"error": "still running", "message": "still running"}


def open_schematic(page, asset_id, key, inspection=None, seconds=30):
    """The asset's Tags & data map › Schematic (where a turbine's blade, tower, nacelle and subsea maps and a jacket's map
    are): that map (key: blades, tower, nacelle, subsea, jacket), for the inspection named (else the latest). Returns
    the map's locator; its findings are [data-finding] dots."""
    page.goto(f"{APP}/dashboard/assets/{asset_id}/tags", wait_until="load")
    btn = page.locator("[data-surface=schematic]")
    wait_until(lambda: btn.count() == 1, seconds)
    btn.click()
    if inspection:
        sel = page.locator("mat-select[aria-label=Inspection]")
        wait_until(lambda: sel.count() == 1, seconds)
        sel.click()
        page.locator("mat-option", has_text=inspection).first.click()
    tab = page.locator(f"[data-schematic={key}]")
    wait_until(lambda: tab.count() == 1, seconds)
    tab.click()
    return page.locator("[data-part=schematic]")


def pick_tag(picker, name):
    """Choose a tag in a tag picker (frontend shared/tag-picker): open it, search its name, take the first match."""
    picker.locator("[data-part=tag-picker]").click()
    box = picker.locator("[data-field=tag-search]")
    box.fill(name)
    picker.page.wait_for_timeout(250)
    box.press("Enter")
    picker.page.wait_for_timeout(250)


PLATFORM_ADMIN_UID = "fbvATFbF4adt7EIqvYcS86yOHT42"   # gitleaks:allow (platform-admin@example.com's demo id, not a secret)


def as_operator(uid=PLATFORM_ADMIN_UID):
    """Make an account one of the installation's operators for a run (the API's platform-wide routes are theirs since
    the security review's T11); call the returned function to put things back."""
    import psycopg
    db = psycopg.connect(PG, autocommit=True)
    had = db.execute("select 1 from records where kind = 'operators' and id = %s", (uid,)).fetchone()
    if not had:
        db.execute("insert into records (kind, id, data) values ('operators', %s, %s)", (uid, json.dumps({"uid": uid, "addedBy": "smoke"})))
    def back():
        if not had:
            db.execute("delete from records where kind = 'operators' and id = %s", (uid,))
        db.close()
    return back


_PACK_KEYS = ("packs", "industryPresets", "industryPreset", "rolePack", "classModules")


def demo_packs(packs=("wind", "solar"), org="example.com"):
    """The demo organisation with these packs (saved through the API, so its word sets follow) and the packs' own
    modules (no choice of its own) for a run; call the returned function to put back what it had. The pack smokes
    assumed the demo organisation was Wind and Solar as they left it, so a run that stopped half way (or a change made
    by hand in the app) left them failing on what it had: Offshore and Oil & gas added, a solar block's 3D model on
    (full runs up to 2026-12-05)."""
    import psycopg
    db = psycopg.connect(PG, autocommit=True)
    row = lambda: db.execute("select data from records where kind = 'organisations' and id = %s", (org,)).fetchone()[0]
    saved = {k: v for k, v in row().items() if k in _PACK_KEYS}
    s, r = api(sign_in("tester@example.com"), "PUT", f"/orgs/{org}/packs", {"packs": list(packs)})
    assert s == 200 and r.get("packs") == list(packs), (s, r)
    db.execute("update records set data = data - 'classModules' where kind = 'organisations' and id = %s", (org,))
    time.sleep(6)   # the API keeps what it read of the organisation and the tester's grants for 5 s (access.ts): the smoke's own set-up after this is read afresh

    def back():
        cur = {k: v for k, v in row().items() if k not in _PACK_KEYS}
        db.execute("update records set data = %s where kind = 'organisations' and id = %s", (json.dumps({**cur, **saved}), org))
        db.close()
    return back



# ---------- a made-up organisation on roles and grants (every organisation is, since migration 0006)

_ROLE_DEFS = {   # the default pack's roles and the team roles carried over (functions/src/identity/packs.ts, teams.ts)
    "org-admin": ["administer", "manage-access"], "inspector": ["view", "contribute", "review"], "viewer": ["view"],
    "technician": ["view", "contribute"], "integrity-engineer": ["view", "contribute", "review", "approve", "approve-critical"],
    "inspection-lead": ["view", "contribute", "review", "approve", "manage-access"],
    "inspection-editor": ["view", "contribute", "review", "manage-access"], "inspection-approver": ["view", "contribute", "review", "approve"],
}
_ORG_ROLE = {"owner": ["org-admin", "inspector"], "admin": ["org-admin", "inspector"], "engineer": ["inspector"], "viewer": ["viewer"]}
_TEAM_ROLE = {"owner": "inspection-lead", "editor": "inspection-editor", "project manager": "inspection-editor", "approver": "inspection-approver",
              "reviewer": "inspector", "viewer": "viewer", "project member": "technician"}


def on_grants(org_id, settle=6):
    """Put a made-up organisation written in the older shape (roles, an inspection's people, an asset's users) on roles
    and grants, as migration 0006 does for real ones (identity/migrate.ts moveToGrants, simplified): its roles, a
    membership and organisation-wide grants for each member by their role name, inspection-team grants from each of its
    inspections' people, and asset grants for an asset's listed users (a guest membership for anyone not a member).
    Waits for the API to read grants afresh (settle seconds). Removed with records whose orgId is the organisation."""
    import psycopg
    db = psycopg.connect(PG, autocommit=True)
    get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
    put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                            (kind, id, json.dumps(data)))
    org = get("organisations", org_id) or {}
    stamp = now(60)
    db.execute("update records set data = data || %s where kind = 'organisations' and id = %s", (json.dumps({"accessModel": "grants"}), org_id))
    for key, perms in _ROLE_DEFS.items():
        put("functional_roles", f"{org_id}--{key}", {"orgId": org_id, "key": key, "name": key.replace("-", " ").title(), "permissions": perms, "version": 1})
    members = set()

    def member(uid, kind="employee"):
        mid = f"{org_id}--{uid}"
        if get("memberships", mid) is None:
            put("memberships", mid, {"uid": uid, "orgId": org_id, "type": kind, "status": "active", "start": stamp})
        return mid

    def grant(uid, key, scope, mid):
        put("role_grants", f"{org_id}--{uid}--{key}--{scope['kind']}--{scope['id']}", {"uid": uid, "orgId": org_id, "membershipId": mid,
            "roleId": f"{org_id}--{key}", "scope": scope, "start": stamp, "grantedBy": "smoke"})
    for uid, role in (org.get("roles") or {}).items():
        if role not in _ORG_ROLE:
            continue
        mid = member(uid); members.add(uid)
        for key in _ORG_ROLE[role]:
            grant(uid, key, {"kind": "org", "id": org_id}, mid)
    for pid, p in db.execute("select id, data from records where kind = 'projects' and data->>'domain' = %s", (org_id,)).fetchall():
        for uid, who in (p.get("people") or {}).items():
            key = _TEAM_ROLE.get((who or {}).get("role"))
            if key:
                grant(uid, key, {"kind": "inspection", "id": pid}, member(uid, "employee" if uid in members else "guest"))
    for aid, a in db.execute("select id, data from records where kind = 'assets' and data->>'domain' = %s", (org_id,)).fetchall():
        for uid in a.get("users") or []:
            grant(uid, "technician", {"kind": "asset", "id": aid}, member(uid, "employee" if uid in members else "guest"))
    db.close()
    time.sleep(settle)


def off_grants(org_id):
    """Remove what on_grants made (and anything else keyed to the organisation: roles, memberships, grants)."""
    import psycopg
    db = psycopg.connect(PG, autocommit=True)
    db.execute("delete from records where kind in ('functional_roles', 'memberships', 'role_grants', 'role_versions') and data->>'orgId' = %s", (org_id,))
    db.close()


@contextlib.contextmanager
def not_operator(uid):
    """For checks of what someone who isn't one of the installation's operators can't do: the dev tester is an
    operator (operators record), so it is taken away for the checks and put back afterwards."""
    db = Records()
    saved = db.get("operators", uid)
    if saved is not None:
        db.delete("operators", uid)
    try:
        yield
    finally:
        if saved is not None:
            db.put("operators", uid, saved)
