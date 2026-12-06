"""Who can see and change what, on the new stack (Postgres, Keycloak, S3): the platform API's reads (its live
connection, /v1/live) and writes, its organisation, deletion and defect routes, signed uploads, the tiler's passes.

Runs as the demo owner, the client member, a made-up user of another organisation, a newly invited made-up engineer
and reviewer, and an anonymous visitor, and checks each allowed and refused action. The browser no longer reads or
writes the database itself, so what the security rules alone decided is no longer checked here. Adds its own made-up
fixtures (ids starting with access-test-) and removes them, and the made-up people.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q boto3 websocket-client==1.8.0 'psycopg[binary]==3.2.3' >/dev/null 2>&1 && python /smoke/access_smoke.py"
"""
import base64, io, json, struct, sys, time, urllib.error, urllib.request
from websocket import create_connection
from stack import PEOPLE, S3, WS, API, Records, api, ensure_person, http, not_operator, remove_person, sign_in

TILER = "http://localhost:5012"
ORG = "example.com"
ENGINEER, REVIEWER, OUTSIDER = "access-engineer@made-up.example", "access-reviewer@made-up.example", "access-outsider@made-up.example"
db = Records()
results = []


def apicall(method, path, body, token):
    return api(token, method, path, body)


def check(who, what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {who}: {what}", flush=True)


def live(token, topic, seconds=20):
    """What the live connection sends for a topic, as the browser gets it: {kind: [records]}; None when refused
    (denied, or not signed in)."""
    kinds = set(topic.get("kinds") or [topic.get("kind")])
    if topic.get("type") == "record" and topic.get("kind") == "path":
        kinds = {"path"}
    try:
        ws = create_connection(WS, timeout=seconds)
    except Exception:
        return None
    got = {}
    try:
        ws.send(json.dumps({"op": "auth", "token": token or ""}))
        end = time.time() + seconds
        while time.time() < end:
            m = json.loads(ws.recv())
            if m["op"] == "ready":
                ws.send(json.dumps({"op": "sub", "id": "s", "topic": topic}))
            elif m["op"] == "change" and m.get("reset"):
                got[m["kind"]] = m.get("upsert") or []
                if kinds <= set(got):
                    return got
            elif m["op"] == "denied":
                return None
            elif m["op"] == "error":
                return {"error": m.get("message")}
        return got or None
    except Exception:
        return None
    finally:
        try: ws.close()
        except Exception: pass


def seen(token, topic, kind=None):
    """The ids the caller is sent for one kind of a topic (empty when refused)."""
    g = live(token, topic) or {}
    return {d.get("id") for d in g.get(kind or topic.get("kind") or topic["kinds"][0], []) or []}


def refused(token, topic, kind=None):
    g = live(token, topic)
    return g is None or not (g.get(kind or topic.get("kind") or topic["kinds"][0]) or [])


def rec(kind, id, token):
    return live(token, {"type": "record", "kind": kind, "id": id})


def can_read(kind, id, token):
    g = rec(kind, id, token)
    return bool(g and g.get(kind))


def s3():
    import boto3
    return boto3.client("s3", endpoint_url=S3, aws_access_key_id="deepdive-local", aws_secret_access_key="local-dev-password-s3", region_name="us-east-1")


def s3_drop(prefix):
    c = s3()
    for o in c.list_objects_v2(Bucket="deepdive", Prefix=prefix).get("Contents", []) or []:
        c.delete_object(Bucket="deepdive", Key=o["Key"])


def put_bytes(url, data, content_type):
    r = urllib.request.Request(url, data=data, method="PUT", headers={"Content-Type": content_type})
    try:
        with urllib.request.urlopen(r, timeout=120) as resp:
            return resp.status
    except urllib.error.HTTPError as e:
        return e.code


def raw_status(url, method="GET"):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, method=method), timeout=30) as resp:
            return resp.status
    except urllib.error.HTTPError as e:
        return e.code


def wait(fn, seconds=30, step=0.5):
    end = time.time() + seconds
    while True:
        v = fn()
        if v or time.time() > end:
            return v
        time.sleep(step)


def person(email, name):
    uid = ensure_person(email)
    token = sign_in(email, "made-up-pass-1")
    api(token, "GET", "/me/permissions")          # the profile is made on first use (ensureProfile)
    if db.get("users", uid):
        db.merge("users", uid, {"email": email, "displayName": name})
    else:
        db.put("users", uid, {"email": email, "displayName": name})
    return token, uid


def join(email, name, role, owner):
    """A made-up person invited to the organisation, who accepts."""
    token, uid = person(email, name)
    st, b = apicall("POST", f"/orgs/{ORG}/invites", {"email": email, "role": role}, owner)
    invite = (b or {}).get("inviteId")
    return token, uid, st, invite


def accept(invite, token):
    if db.get("org_invites", invite or "none"):
        return apicall("POST", f"/invites/{invite}/respond", {"accept": True}, token)[0]
    return apicall("POST", f"/invitations/{invite}/accept", {}, token)[0]      # an organisation on grants


def leave_no_trace(uid):
    for kind in ("memberships", "role_grants", "invitations", "org_invites"):
        for i, _ in db.where(kind, "uid", uid):
            db.delete(kind, i)


def main():
    owner, owner_uid = sign_in("tester@example.com"), PEOPLE["tester@example.com"]
    client, client_uid = sign_in("client@client.example"), PEOPLE["client@client.example"]
    outsider, outsider_uid = person(OUTSIDER, "Made-up outsider")

    # fixtures: a second client of the organisation with its own asset and inspection
    db.put("assets-company", "access-test-client-2", {"companyName": "Other Client (access test)", "domain": ORG, "users": [owner_uid], "createdBy": owner_uid})
    db.put("assets", "access-test-asset-2", {"assetName": "Other client asset (access test)", "domain": ORG, "companyId": "access-test-client-2",
                                              "users": [owner_uid], "createdBy": owner_uid})
    db.put("projects", "access-test-project-2", {"name": "Other client inspection (access test)", "assetId": "access-test-asset-2", "domain": ORG,
                                                  "companyId": "access-test-client-2", "deleted": False,
                                                  "people": {owner_uid: {"role": "owner", "readonly": False}}})
    shared_asset, shared_project = "demo-turbine-b07", "demo-demo-tur-2026"   # client demo-client-1
    # the client member may see demo-client-1 only (reset, in case it was changed in the app)
    org = db.get("organisations", ORG)
    db.merge("organisations", ORG, {"clientAccess": {**(org.get("clientAccess") or {}), client_uid: ["demo-client-1"]}})

    print("Owner")
    check("owner", "reads both clients' assets", can_read("assets", shared_asset, owner) and can_read("assets", "access-test-asset-2", owner))
    ids = seen(owner, {"type": "scoped", "kind": "assets"})
    check("owner", "lists every asset of the organisation", {shared_asset, "access-test-asset-2"} <= ids)
    check("owner", "changes the organisation's word set (through the API)",
          apicall("PATCH", f"/orgs/{ORG}", {"industryPreset": "offshore-wind"}, owner)[0] == 200)
    st2, made_insp = apicall("POST", f"/assets/{shared_asset}/inspections", {"name": "New inspection (access test)", "inspectionDate": "2026-11-07"}, owner)
    check("owner", f"creates an inspection in the organisation (through the API) ({st2})", st2 == 201)
    st2, made_asset = apicall("POST", "/assets", {"assetName": "New asset (access test)"}, owner)
    check("owner", f"creates an asset in the organisation (through the API) ({st2})", st2 == 201)
    check("owner", "cannot give themselves another organisation", apicall("PATCH", "/me", {"domain": "access-test-org"}, owner)[0] == 403)

    print("Client member (may see demo-client-1 only)")
    check("client", "reads the shared asset and its inspection", can_read("assets", shared_asset, client) and can_read("projects", shared_project, client))
    check("client", "reads the shared site", "demo-site-1" in seen(client, {"type": "scoped", "kind": "sites"}))
    check("client", "cannot read another client's asset", not can_read("assets", "access-test-asset-2", client))
    check("client", "cannot read another client's inspection", not can_read("projects", "access-test-project-2", client))
    ids = seen(client, {"type": "scoped", "kind": "assets"})
    check("client", "lists the shared client's assets, not the whole organisation's", shared_asset in ids and "access-test-asset-2" not in ids)
    check("client", "cannot change the shared asset", apicall("PATCH", f"/assets/{shared_asset}", {"assetName": "hacked"}, client)[0] == 403)
    check("client", "cannot create an inspection",
          apicall("POST", f"/assets/{shared_asset}/inspections", {"name": "x", "inspectionDate": "2026-11-07"}, client)[0] == 403)
    check("client", "cannot change organisation settings", apicall("PATCH", f"/orgs/{ORG}", {"industryPreset": "solar"}, client)[0] == 403)
    check("client", "cannot invite people", apicall("POST", f"/orgs/{ORG}/invites", {"email": "x@client.example", "role": "engineer"}, client)[0] == 403)

    for kind, i in (("projects", made_insp.get("id") or made_insp.get("projectId")), ("assets", made_asset.get("id") or made_asset.get("assetId"))):
        if i:
            db.delete(kind, i)
            if kind == "projects":
                for k in ("tags", "reports", "accountability"):
                    for x in db.ids(k, "projectId", i):
                        db.delete(k, x)

    print("User of another organisation")
    check("outsider", "cannot read the organisation's asset", not can_read("assets", shared_asset, outsider))
    check("outsider", "cannot read the organisation's inspection", not can_read("projects", shared_project, outsider))
    check("outsider", "cannot read the organisation's profiles", live(outsider, {"type": "org", "orgId": ORG, "kind": "profiles"}) is None)
    check("outsider", "does not list the organisation's assets", shared_asset not in seen(outsider, {"type": "scoped", "kind": "assets"}))
    check("outsider", "cannot change the organisation's asset", apicall("PATCH", f"/assets/{shared_asset}", {"description": "x"}, outsider)[0] == 403)

    print("Invited engineer")
    engineer, engineer_uid, st, invite = join(ENGINEER, "Invited Engineer", "engineer", owner)
    try:
        check("owner", f"invites an engineer ({st})", st == 201 and invite)
        mine = live(engineer, {"type": "mine", "kind": "myInvites"}) or {}
        check("engineer", "sees the invitation", invite in {d.get("id") for d in mine.get("myInvites", [])})
        check("engineer", "cannot read assets before accepting", not can_read("assets", "access-test-asset-2", engineer))
        st = accept(invite, engineer)
        check("engineer", f"accepts ({st})", st == 200)
        time.sleep(6)   # the platform API keeps an organisation's roles for 5 s (access.ts)
        check("engineer", "reads and changes any asset of the organisation (through the API)",
              can_read("assets", "access-test-asset-2", engineer) and apicall("PATCH", "/assets/access-test-asset-2", {"description": "checked"}, engineer)[0] == 200)
        st, _ = apicall("PUT", f"/orgs/{ORG}/members/{engineer_uid}", {"role": "viewer"}, owner)
        time.sleep(6)
        check("viewer", f"after becoming a viewer ({st}): reads but cannot change",
              can_read("assets", "access-test-asset-2", engineer) and apicall("PATCH", "/assets/access-test-asset-2", {"description": "x"}, engineer)[0] == 403)
        st, _ = apicall("PUT", f"/orgs/{ORG}/members/{owner_uid}", {"role": "admin"}, owner)
        # 409 (needs at least one owner); on grants 403 (no one changes their own roles)
        check("owner", f"cannot demote the last owner ({st})", st in (409, 403) and db.get("organisations", ORG)["roles"].get(owner_uid) == "owner")
        st, _ = apicall("DELETE", f"/orgs/{ORG}/members/{engineer_uid}", None, owner)
        check("owner", f"removes the member ({st})", st == 200)
        time.sleep(6)
        check("removed", "loses access", not can_read("assets", "access-test-asset-2", engineer))
    finally:
        leave_no_trace(engineer_uid)

    print("Inspection content: images, annotations, reports, linked images")
    db.put("images", "access-test-image-1", {"projectId": shared_project, "assetId": shared_asset, "deleted": False, "fileName": "a.jpg"})
    db.put("images", "access-test-image-2", {"projectId": "access-test-project-2", "assetId": "access-test-asset-2", "deleted": False, "fileName": "b.jpg"})
    db.put("annotations", "access-test-ann-1", {"imageId": "access-test-image-1", "projectId": shared_project, "polygons": []})
    db.put("annotations", "access-test-ann-2", {"imageId": "access-test-image-2", "projectId": "access-test-project-2", "polygons": []})
    db.put("annotations", "access-test-ann-3", {"imageId": "access-test-image-1", "notes": []})   # older records have no projectId
    db.put("reports", "access-test-report-1", {"uid": owner_uid, "reportData": {"projectId": shared_project}, "title": "r1"})
    db.put("reports", "access-test-report-2", {"uid": owner_uid, "reportData": {"projectId": "access-test-project-2"}, "title": "r2"})
    db.put("link-images", "access-test-link-2", {"assetId": "access-test-asset-2", "modelId": "m", "projectId": "access-test-project-2"})
    insp = lambda pid, *kinds: {"type": "inspection", "projectId": pid, "kinds": list(kinds)}

    check("client", "lists the shared inspection's images", "access-test-image-1" in seen(client, insp(shared_project, "images")))
    check("client", "cannot list another client's images", refused(client, insp("access-test-project-2", "images")))
    check("outsider", "cannot list the organisation's images", refused(outsider, insp(shared_project, "images")))
    ids = seen(client, {"type": "record", "kind": "imageAnnotations", "id": "access-test-image-1"})
    check("client", "reads annotations of a shared image (with and without projectId)", {"access-test-ann-1", "access-test-ann-3"} <= ids)
    check("owner", "reads annotations of images of both clients",
          "access-test-ann-1" in seen(owner, {"type": "record", "kind": "imageAnnotations", "id": "access-test-image-1"})
          and "access-test-ann-2" in seen(owner, {"type": "record", "kind": "imageAnnotations", "id": "access-test-image-2"}))
    check("client", "cannot read another client's annotations", refused(client, {"type": "record", "kind": "imageAnnotations", "id": "access-test-image-2"}))
    check("outsider", "cannot read annotations", refused(outsider, {"type": "record", "kind": "imageAnnotations", "id": "access-test-image-1"}))
    check("client", "reads the shared inspection's reports", "access-test-report-1" in seen(client, insp(shared_project, "reports")))
    check("client", "cannot read another client's report", refused(client, insp("access-test-project-2", "reports")))
    check("outsider", "cannot list reports", refused(outsider, insp(shared_project, "reports")))
    check("owner", "reads their own reports", "access-test-report-1" in seen(owner, insp(shared_project, "reports"))
          and "access-test-report-2" in seen(owner, insp("access-test-project-2", "reports")))
    check("client", "cannot read another client's linked images",
          refused(client, {"type": "asset", "assetId": "access-test-asset-2", "kind": "linkImages", "modelId": "m", "projectId": "access-test-project-2"}))

    check("client", "reads the shared asset's tags", live(client, {"type": "asset", "assetId": shared_asset, "kind": "assetTags"}) is not None)
    check("outsider", "cannot read the asset's tags", refused(outsider, {"type": "asset", "assetId": shared_asset, "kind": "assetTags"}))
    check("client", "cannot add tags", apicall("POST", f"/assets/{shared_asset}/tags", {"name": "x"}, client)[0] == 403)
    st2, made_tag = apicall("POST", f"/assets/{shared_asset}/tags", {"name": "Access test tag"}, owner)
    check("owner", f"adds tags (through the API) ({st2})", st2 == 201)
    db.delete("asset_tags", (made_tag or {}).get("id", "none"))

    # a client sees only the findings people stood behind (client-view.ts: checked only, by default)
    asset_findings = {"type": "asset", "assetId": shared_asset, "kind": "findings"}
    fids, all_ids = set(seen(client, asset_findings)), set(seen(owner, asset_findings))
    checked = {i for i, d in db.where("findings", "assetId", shared_asset) if d.get("reviewStatus") == "checked"}
    check("client", f"sees only the shared asset's checked findings ({len(fids)} of {len(all_ids)})", len(all_ids) > 0 and fids <= checked)
    view_was = (db.get("organisations", ORG) or {}).get("clientView")
    made = "access-test-reviewed-finding"                # a made-up reviewed finding on the shared inspection
    db.put("findings", made, {"projectId": shared_project, "assetId": shared_asset, "domain": ORG, "defectClass": "Crack", "severity": 1,
                              "reviewStatus": "reviewed", "origin": "workspace", "kind": "visual", "status": "open", "deleted": False})
    db.merge("organisations", ORG, {"clientView": "reviewed"})
    reviewed = set(seen(client, asset_findings))
    db.merge("organisations", ORG, {"clientView": view_was or "checked"})
    db.delete("findings", made)
    check("client", f"reads the shared asset's reviewed findings when the organisation shows those ({len(reviewed)})", made in reviewed and reviewed <= all_ids | {made})
    check("outsider", "cannot read findings", refused(outsider, {"type": "asset", "assetId": shared_asset, "kind": "findings"}))
    # findings are changed through the platform API (functions/src/api/findings.ts)
    if fids:
        before = db.get("findings", fids[0]) or {}
        tag = {"tagId": "access-test-tag", "action": "link"}
        check("client", "cannot place findings at tags", apicall("POST", f"/findings/{fids[0]}/tags", tag, client)[0] == 403)
        check("owner", "places findings at tags", apicall("POST", f"/findings/{fids[0]}/tags", tag, owner)[0] == 200)
        db.merge("findings", fids[0], {k: before.get(k) or [] for k in ("manualTagIds", "excludedTagIds")})

    print("Review workspace")
    evs = [i for i, e in db.where("evidence", "projectId", shared_project) if e.get("assetId") == shared_asset]
    images = [i for i in evs if (db.get("evidence", i) or {}).get("kind") == "image"]
    if images:
        mark = {"evidenceId": images[0], "geometry": {"shape": "point", "points": [10, 10]}, "defectClass": "Crack", "severity": 1}
        check("client", "cannot add findings", apicall("POST", "/findings", mark, client)[0] == 403)
        check("outsider", "cannot add findings", apicall("POST", "/findings", mark, outsider)[0] == 403)
        st, made = apicall("POST", "/findings", mark, owner)
        check("owner", f"adds a finding in the review workspace ({st})", st == 201)
        wid = made.get("id", "none") if isinstance(made, dict) else "none"
        check("owner", "changes its severity, note and review", apicall("PATCH", f"/findings/{wid}", {"severity": 2, "note": "x", "reviewStatus": "reviewed"}, owner)[0] == 200)
        check("owner", "cannot move it to another asset", apicall("PATCH", f"/findings/{wid}", {"assetId": "other-asset"}, owner)[0] == 400)
        check("owner", "cannot set its severity label (the server does)", apicall("PATCH", f"/findings/{wid}", {"severityLabel": "Severe"}, owner)[0] == 400)
        check("client", "cannot change it", apicall("PATCH", f"/findings/{wid}", {"severity": 3}, client)[0] == 403)
        check("client", "cannot delete it", apicall("DELETE", f"/findings/{wid}", None, client)[0] == 403)
        check("owner", "deletes it", apicall("DELETE", f"/findings/{wid}", None, owner)[0] == 200)
    else:
        check("owner", "an image in the shared inspection to mark findings on", False)
    if evs:
        # evidence is changed through the platform API (functions/src/api/evidence.ts)
        was = (db.get("evidence", evs[0]) or {}).get("reviewStatus")
        check("client", "cannot mark an image reviewed", apicall("PATCH", f"/evidence/{evs[0]}", {"reviewStatus": "reviewed"}, client)[0] == 403)
        check("owner", "marks an image reviewed", apicall("PATCH", f"/evidence/{evs[0]}", {"reviewStatus": "reviewed"}, owner)[0] == 200)
        check("owner", "cannot change where an image came from", apicall("PATCH", f"/evidence/{evs[0]}", {"parentId": "x"}, owner)[0] == 400)
        apicall("PATCH", f"/evidence/{evs[0]}", {"reviewStatus": was or "unreviewed"}, owner)
    sv = {"domain": ORG, "projectId": shared_project, "name": "Severe (access test)", "filter": {"conditions": ["severe"]}}
    check("client", "cannot save a view", apicall("POST", "/views", sv, client)[0] == 403)
    st, made = apicall("POST", "/views", sv, owner)
    view_id = (made or {}).get("id", "none")
    check("owner", f"saves a view ({st})", st == 201 and (db.get("saved_views", view_id) or {}).get("createdBy") == owner_uid)
    check("outsider", "cannot read the inspection's views", refused(outsider, insp(shared_project, "views")))
    check("client", "cannot delete it", apicall("DELETE", f"/views/{view_id}", None, client)[0] == 403)
    check("owner", "deletes it", apicall("DELETE", f"/views/{view_id}", None, owner)[0] == 200)

    print("Comments, notifications, history")
    target = {"type": "inspection", "id": shared_project, "label": "x"}
    body = {"projectId": shared_project, "target": target, "text": "access test", "mentions": []}
    check("outsider", "cannot comment", apicall("POST", "/comments", body, outsider)[0] == 403)
    st, made = apicall("POST", "/comments", body, owner)
    cid = (made or {}).get("id", "none")
    check("owner", f"comments (as themselves) ({st})", st == 201 and (db.get("comments", cid) or {}).get("authorId") == owner_uid)
    check("outsider", "cannot read comments", refused(outsider, insp(shared_project, "comments")))
    check("client", "cannot edit someone else's comment", apicall("PATCH", f"/comments/{cid}", {"text": "changed"}, client)[0] == 403)
    check("owner", "edits their comment", apicall("PATCH", f"/comments/{cid}", {"text": "edited"}, owner)[0] == 200)
    check("owner", "resolves it", apicall("PATCH", f"/comments/{cid}", {"resolved": True}, owner)[0] == 200)
    db.delete("comments", cid)
    db.put("notifications", "access-n", {"userId": owner_uid, "type": "mention", "title": "t", "body": "b", "read": False})
    check("client", "is not sent someone else's notifications", "access-n" not in seen(client, {"type": "mine", "kind": "activityNotifications"}))
    check("owner", "is sent theirs", "access-n" in seen(owner, {"type": "mine", "kind": "activityNotifications"}))
    check("owner", "marks theirs read (through the API); no one else can",
          apicall("POST", "/activity-notifications/access-n/read", {}, owner)[0] == 200 and apicall("POST", "/activity-notifications/access-n/read", {}, client)[0] == 404)
    db.delete("notifications", "access-n")
    db.put("audit", "access-a", {"projectId": shared_project, "domain": ORG, "summary": "s", "action": "changed"})
    check("owner", "reads the history", "access-a" in seen(owner, insp(shared_project, "audit")))
    check("outsider", "cannot read the history", refused(outsider, insp(shared_project, "audit")))
    db.delete("audit", "access-a")

    # an inspection member from outside the organisation (here the client, added to the inspection for these checks)
    st, _ = apicall("POST", f"/inspections/{shared_project}/people", {"userId": client_uid, "role": "editor", "email": "client@client.example"}, owner)
    check("owner", f"adds someone from outside the organisation to the inspection ({st})", st == 200)
    time.sleep(6)
    try:
        st, made = apicall("POST", "/views", sv, client)
        member_view = (made or {}).get("id", "none")
        check("inspection member", f"saves a view for the inspection ({st})", st == 201)
        check("inspection member", "cannot save a view for all inspections", apicall("POST", "/views", {**sv, "projectId": None}, client)[0] == 403)
        org_view = (apicall("POST", "/views", {**sv, "projectId": None}, owner)[1] or {}).get("id", "none")
        check("inspection member", "sees the inspection's views", member_view in seen(client, insp(shared_project, "views")))
        check("inspection member", "cannot see views for all inspections", org_view not in seen(client, insp(shared_project, "orgViews")))
        for v in (member_view, org_view):
            db.delete("saved_views", v)
    finally:
        apicall("DELETE", f"/inspections/{shared_project}/people/{client_uid}", None, owner)

    print("API routes that were HTTP functions")
    check("anonymous", "cannot delete data sets", apicall("POST", "/datasets/delete", {"path": f"projects/{shared_project}/folders/x"}, None)[0] == 401)
    check("outsider", "cannot delete data sets in the inspection", apicall("POST", "/datasets/delete", {"path": f"projects/{shared_project}/folders/x"}, outsider)[0] == 403)
    check("owner", "cannot delete an inspection itself as a data set", apicall("POST", "/datasets/delete", {"path": f"projects/{shared_project}"}, owner)[0] == 400)
    check("client", "reads the shared inspection's annotations", live(client, insp(shared_project, "annotations")) is not None
          and not (live(client, insp(shared_project, "annotations")) or {}).get("error"))
    check("outsider", "cannot read annotations of the inspection", refused(outsider, insp(shared_project, "annotations")))
    st, _ = apicall("POST", f"/inspections/{shared_project}/people", {"userId": outsider_uid, "role": "owner", "readonly": False, "email": OUTSIDER}, outsider)
    check("outsider", f"cannot add themselves to an inspection ({st})", st == 403)
    check("client", "cannot delete an asset", apicall("DELETE", f"/assets/{shared_asset}", None, client)[0] == 403)

    print("Uploads (signed links)")
    set_path = "projects/access-test-project-2/folders/access-test-set"
    db.put("datasets", set_path, {"projectId": "access-test-project-2", "name": "Access test set", "kind": "dataset", "dataType": "rgb", "deleted": False})
    files = [{"name": "access-test.jpg", "type": "image/jpeg", "size": 4}]
    check("outsider", "cannot upload images into the organisation's inspection",
          apicall("POST", f"/inspections/{shared_project}/uploads", {"dataSetPath": f"projects/{shared_project}/folders/x", "files": files}, outsider)[0] == 403)
    check("client", "cannot upload images into the shared inspection",
          apicall("POST", f"/inspections/{shared_project}/uploads", {"dataSetPath": f"projects/{shared_project}/folders/x", "files": files}, client)[0] == 403)
    st, b = apicall("POST", "/inspections/access-test-project-2/uploads", {"dataSetPath": set_path, "files": files}, owner)
    f = ((b or {}).get("files") or [{}])[0]
    put = put_bytes(f["uploadUrl"], b"\xff\xd8\xff\xd9", "image/jpeg") if f.get("uploadUrl") else 0
    check("owner", f"uploads images into their inspection ({st}, stored {put})", st == 200 and put == 200)
    for i in db.ids("images", "projectId", "access-test-project-2"):
        p = (db.get("images", i) or {}).get("upload", {}).get("path") or f.get("path")
        if p: s3_drop(p)
        db.delete("images", i)
    db.delete("datasets", set_path)

    print("3D models")
    def tiler(method, path, token=None, body=None):
        return http(method, f"{TILER}{path}", body, token)

    def tiled(model_id, timeout=180):
        """The model's tiling record once the tiler has finished (ready or failed)."""
        end = time.time() + timeout
        while time.time() < end:
            t = (db.get("models", model_id) or {}).get("tiling") or {}
            if t.get("status") in ("ready", "failed"):
                return t
            time.sleep(2)
        return {"status": "timeout"}

    def one_triangle_glb():
        """A made-up model: one triangle."""
        positions = struct.pack("<9f", 0, 0, 0, 1, 0, 0, 0, 1, 0)
        gltf = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
                "meshes": [{"primitives": [{"attributes": {"POSITION": 0}}]}],
                "buffers": [{"byteLength": len(positions)}], "bufferViews": [{"buffer": 0, "byteLength": len(positions)}],
                "accessors": [{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0, 0, 0], "max": [1, 1, 0]}]}
        js = json.dumps(gltf).encode(); js += b" " * (-len(js) % 4)
        body = struct.pack("<II", len(js), 0x4E4F534A) + js + struct.pack("<II", len(positions), 0x004E4942) + positions
        return struct.pack("<III", 0x46546C67, 2, 12 + len(body)) + body

    def cube_obj_zip():
        """A made-up model: a cube as OBJ, zipped as the app uploads OBJ models."""
        import zipfile
        v = [(x, y, z) for x in (0, 1) for y in (0, 1) for z in (0, 1)]
        faces = [(1, 2, 4, 3), (5, 7, 8, 6), (1, 5, 6, 2), (3, 4, 8, 7), (1, 3, 7, 5), (2, 6, 8, 4)]
        obj = "".join(f"v {x} {y} {z}\n" for x, y, z in v) + "".join(f"f {a} {b} {c}\nf {a} {c} {d}\n" for a, b, c, d in faces)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("cube.obj", obj)
        return buf.getvalue()

    new_model = lambda name, size: {"title": "Access test model", "fileName": name, "size": size}
    check("client", "cannot add a model to the shared asset", apicall("POST", f"/assets/{shared_asset}/models", new_model("x.glb", 10), client)[0] == 403)
    check("outsider", "cannot add a model to the organisation's asset", apicall("POST", f"/assets/{shared_asset}/models", new_model("x.glb", 10), outsider)[0] == 403)
    results_models, made_models = {}, []
    for key, name, data in [("glb", "triangle.glb", one_triangle_glb()), ("obj", "cube.zip", cube_obj_zip())]:
        st, m = apicall("POST", f"/assets/{shared_asset}/models", new_model(name, len(data)), owner)
        model_id = (m or {}).get("modelId", "none"); made_models.append(model_id)
        check("owner", f"adds a model record, with a link to upload its file ({name}) ({st})", st == 200 and (m or {}).get("uploadUrl"))
        check("owner", f"uploads the model file ({name})", bool(m.get("uploadUrl")) and put_bytes(m["uploadUrl"], data, "application/octet-stream") == 200)
        check("outsider", f"cannot record the upload ({name})", apicall("POST", f"/models/{model_id}/source", {}, outsider)[0] == 403)
        check("client", f"cannot start tiling ({name})", apicall("POST", f"/models/{model_id}/tiling", {}, client)[0] == 403)
        check("owner", f"cannot start tiling on the tiler directly ({name})",
              tiler("POST", "/jobs", owner, {"jobId": "x", "modelId": model_id, "source": {"path": m.get("path")}})[0] == 403)
        st, b = apicall("POST", f"/models/{model_id}/source", {}, owner)
        check("owner", f"records the upload and starts tiling ({name}) ({st} {b if st != 200 else ''})", st == 200)
        results_models[key] = (model_id, tiled(model_id))
    # the services that read no records take calls from the platform API only (signed: functions/src/api/services.ts)
    check("owner", "the thermal service takes no call that isn't the API's (a temperature map)",
          http("POST", "http://localhost:5003/temperature_map/", {"imageId": "x", "image": {"fileUrl": "http://example.invalid/x.jpg"}}, owner)[0] == 403)
    check("owner", "the layout service takes no call that isn't the API's",
          http("POST", "http://localhost:5006/analyse/", {"layoutId": "x", "layout": {"source": {"path": "x.dxf"}}}, owner)[0] == 403)
    (glb_id, glb), (obj_id, obj) = results_models["glb"], results_models["obj"]
    check("tiler", f"serves a small GLB as it is ({glb.get('status')}, {glb.get('format')}, {glb.get('error')})", glb.get("status") == "ready" and glb.get("format") == "glb")
    check("tiler", f"tiles an OBJ with Obj2Tiles ({obj.get('status')}, {obj.get('format')}, {obj.get('engine')}, {obj.get('error')})",
          obj.get("status") == "ready" and obj.get("format") == "3dtiles" and obj.get("engine") == "obj2tiles")
    if obj.get("status") == "ready":
        tile_path = f"/tiles/{obj_id}/{obj['version']}/{obj['entry']}"
        st, p = apicall("GET", f"/assets/{shared_asset}/model-pass", None, client)
        client_pass = (p or {}).get("token") if st == 200 else None
        check("client", "gets a tile pass for the shared asset's models", bool(client_pass) and obj_id in p.get("models", []))
        st, body = tiler("GET", tile_path, client_pass)
        check("client", "streams the shared asset's tileset", st == 200 and (b'"root"' in body if isinstance(body, bytes) else "root" in body))
        check("outsider", "gets no tile pass for the asset", apicall("GET", f"/assets/{shared_asset}/model-pass", None, outsider)[0] == 403)
        check("outsider", "cannot stream the tileset with a sign-in alone", tiler("GET", tile_path, outsider)[0] == 401)
        if client_pass:
            head, mid, sig = client_pass.split(".")
            forged = base64.urlsafe_b64encode(json.dumps({"u": "x", "m": [obj_id], "e": 4102444800}).encode()).decode().rstrip("=")
            check("outsider", "cannot stream the tileset with a forged pass", tiler("GET", tile_path, f"{head}.{forged}.{sig}")[0] == 401)
        check("anonymous", "cannot stream the tileset", tiler("GET", tile_path)[0] == 401)
        check("anonymous", "cannot read stored tilesets from the file store directly",
              raw_status(f"{S3}/deepdive/tilesets/{obj_id}/{obj['version']}.3tz") in (401, 403))
    else:
        print("   tiling result:", obj)

    print("Deleting tags, drawings and models")
    def tag_named(name, timeout=30):
        return wait(lambda: next((i for i, t in db.where("asset_tags", "assetId", shared_asset) if t.get("name") == name), None), timeout)
    db.put("asset_tags", "access-test-linked-tag", {"assetId": shared_asset, "domain": ORG, "name": "Access test linked tag", "nameKey": "access test linked tag"})
    db.put("findings", "access-test-finding", {"assetId": shared_asset, "domain": ORG, "projectId": shared_project, "assetTagIds": ["access-test-linked-tag"],
                                                "severity": 1, "defectClass": "Access test"})
    st, b = apicall("DELETE", "/asset-items/tag/access-test-linked-tag", None, owner)
    check("owner", f"cannot delete a tag with findings linked to it ({st})", st == 409 and "finding" in (b or {}).get("message", ""))
    db.put("models", "access-test-del-model", {"assetId": shared_asset, "title": "Access test model", "pipeline": "v2", "createdBy": owner_uid})
    db.put("labels", "models/access-test-del-model/annotations/labels", {"label": [{"id": "access-test-label", "title": "Access test placed tag", "point3d": [0, 0, 0]}]})
    placed = tag_named("Access test placed tag")
    check("tag sync", "makes a tag from a label on a model", placed is not None)
    st, usage = apicall("GET", "/asset-items/model/access-test-del-model/usage", None, client)
    check("client", f"sees what is linked to a model of the shared asset ({st})", st == 200 and (usage or {}).get("canDelete") is False)
    check("owner", "cannot delete a model with tags placed on it", apicall("DELETE", "/asset-items/model/access-test-del-model", None, owner)[0] == 409)
    check("client", "cannot delete a tag", apicall("DELETE", f"/asset-items/tag/{placed}", None, client)[0] == 403)
    check("owner", "deletes a tag with nothing linked", apicall("DELETE", f"/asset-items/tag/{placed}", None, owner)[0] == 200)
    labels = db.get("labels", "models/access-test-del-model/annotations/labels") or {}
    check("owner", "deleting a tag takes its label off the model", not labels.get("label"))
    time.sleep(3)   # let the tag sync settle
    check("tag sync", "does not bring the deleted tag back", tag_named("Access test placed tag", timeout=3) is None)
    st = apicall("DELETE", "/asset-items/model/access-test-del-model", None, owner)[0]
    m = db.get("models", "access-test-del-model")
    check("owner", f"deletes a model with nothing linked ({st})", st == 200 and (m is None or m.get("deleted") is True))
    db.put("technical-drawing", "access-test-del-drawing", {"assetId": shared_asset, "fileName": "access-test.png"})
    db.put("labels", "technical-drawing/access-test-del-drawing/annotations/labels",
           {"label": [{"id": "access-test-dlabel", "title": "Access test drawing tag", "point": {"x": 1, "y": 1}}]})
    tag_named("Access test drawing tag")
    st, b = apicall("DELETE", "/asset-items/drawing/access-test-del-drawing", None, owner)
    check("owner", f"cannot delete a drawing with tags placed on it ({st})", st == 409 and "placed" in (b or {}).get("message", ""))
    db.delete("findings", "access-test-finding")
    db.delete("asset_tags", "access-test-linked-tag")
    db.delete("labels", "technical-drawing/access-test-del-drawing/annotations/labels")
    db.delete("technical-drawing", "access-test-del-drawing")
    db.delete("labels", "models/access-test-del-model/annotations/labels")
    db.delete("models", "access-test-del-model")
    for name in ("Access test drawing tag", "Access test placed tag"):
        dt = tag_named(name, timeout=2)
        if dt: db.delete("asset_tags", dt)

    print("Unlinking a finding from a tag")
    db.put("asset_tags", "access-test-unlink-tag", {"assetId": shared_asset, "domain": ORG, "name": "Access test unlink tag", "nameKey": "access test unlink tag",
                                                     "placements": [{"refType": "model", "refId": "access-test-unlink-model", "labelId": "access-test-unlink-label"}]})
    db.put("link-images", "access-test-unlink-link", {"assetId": shared_asset, "projectId": shared_project, "modelId": "access-test-unlink-model",
                                                       "access-test-unlink-label": {"images": ["access-test-unlink-image"]}})
    db.put("findings", "access-test-unlink-finding", {"assetId": shared_asset, "domain": ORG, "projectId": shared_project, "imageId": "access-test-unlink-image",
                                                       "assetTagIds": ["access-test-unlink-tag"], "manualTagIds": [], "severity": 1, "defectClass": "Access test"})
    def finding_tags(want, timeout=15):
        end = time.time() + timeout
        while True:
            tags = (db.get("findings", "access-test-unlink-finding") or {}).get("assetTagIds") or []
            if tags == want or time.time() > end:
                return tags
            time.sleep(1)
    tag_call = lambda action, tok: apicall("POST", "/findings/access-test-unlink-finding/tags", {"tagId": "access-test-unlink-tag", "action": action}, tok)[0]
    check("client", "cannot unlink a finding of the shared asset", tag_call("unlink", client) == 403)
    check("owner", "unlinks a finding linked through its image", tag_call("unlink", owner) == 200)
    check("finding sync", "keeps the unlinked finding off the tag", finding_tags([]) == [])
    check("owner", "links it again by hand", tag_call("link", owner) == 200)
    check("finding sync", "puts it back at the tag", finding_tags(["access-test-unlink-tag"]) == ["access-test-unlink-tag"])
    print("Same defect links")
    db.put("findings", "access-test-same-finding", {"assetId": shared_asset, "domain": ORG, "projectId": shared_project, "imageId": "access-test-unlink-image",
                                                     "assetTagIds": [], "manualTagIds": [], "severity": 1, "defectClass": "Access test"})
    link = lambda body, tok: apicall("POST", "/defects/same", body, tok)[0]
    check("outsider", "cannot change same-defect links", link({"findingId": "access-test-unlink-finding", "sameAsId": None}, outsider) == 403)
    check("client", "cannot change same-defect links", link({"findingId": "access-test-unlink-finding", "sameAsId": None}, client) == 403)
    check("owner", "cannot link a finding to itself", link({"findingId": "access-test-unlink-finding", "sameAsId": "access-test-unlink-finding"}, owner) == 400)
    check("owner", "cannot link two findings of one inspection", link({"findingId": "access-test-unlink-finding", "sameAsId": "access-test-same-finding"}, owner) == 400)
    check("owner", "takes a finding out of its chain", link({"findingId": "access-test-unlink-finding", "sameAsId": None}, owner) == 200)
    for kind, i in [("findings", "access-test-same-finding"), ("findings", "access-test-unlink-finding"), ("link-images", "access-test-unlink-link"),
                    ("asset_tags", "access-test-unlink-tag")]:
        db.delete(kind, i)

    print("Asset class profiles")
    check("owner", "reads the profile library", "wind-turbine__v1" in seen(owner, {"type": "global", "kind": "profileLibrary"}))
    with not_operator(owner_uid):
        check("owner", "cannot publish library profiles (Oceans AI only)", apicall("POST", "/library/profiles", {"profile": {"key": "x"}}, owner)[0] == 403)
    prof = {"key": "access-test-profile", "title": "Access test profile", "assetClasses": ["wind-turbine"]}
    pid = f"{ORG}__access-test-profile__v1"
    for v in (1, 2):
        db.delete("asset_profiles", f"{ORG}__access-test-profile__v{v}")
    st, b = apicall("POST", f"/orgs/{ORG}/profiles", {"profile": prof, "previousVersion": None}, owner)
    check("owner", f"adds an organisation profile (through the API) ({st})", st == 201)
    check("client", "cannot add one", apicall("POST", f"/orgs/{ORG}/profiles", {"profile": {"key": "access-test-x", "title": "x"}, "previousVersion": None}, client)[0] == 403)
    g = live(client, {"type": "org", "orgId": ORG, "kind": "profiles"})
    # on grants a client is its own organisation (managed by the vendor): the vendor's profiles aren't its to read; it
    # sees what its inspections use through them (decided with the move to grants, identity A3)
    check("client", f"doesn't read the vendor's own profiles ({'refused' if g is None else len(g.get('profiles', []))})", pid not in {d.get("id") for d in (g or {}).get("profiles", [])})
    check("outsider", "cannot read the organisation's profiles", live(outsider, {"type": "org", "orgId": ORG, "kind": "profiles"}) is None)
    check("owner", "a new version supersedes the last (through the API)",
          apicall("POST", f"/orgs/{ORG}/profiles", {"profile": prof, "previousVersion": 1}, owner)[0] == 201
          and (db.get("asset_profiles", pid) or {}).get("status") == "superseded")
    for v in (1, 2):
        db.delete("asset_profiles", f"{ORG}__access-test-profile__v{v}")

    print("Standards review: reviewers, proposals from inspections, locking")
    reviewer, reviewer_uid, st, invite = join(REVIEWER, "Standards Reviewer", "engineer", owner)
    proj = "access-test-standard-project"
    spid = f"{ORG}__access-test-standard__v1"
    reviewers_before = (db.get("organisations", ORG) or {}).get("standardsReviewers") or []
    try:
        accept(invite, reviewer)
        time.sleep(6)   # the platform API keeps an organisation's roles for 5 s (access.ts)
        scale = {"name": "Test scale", "levels": [{"level": 1, "label": "Minor", "action": "", "condition": "minor"},
                                                  {"level": 2, "label": "Major", "action": "Repair", "condition": "severe"}]}
        sprof = {"key": "access-test-standard", "title": "Access test standard", "assetClasses": ["wind-turbine"], "severityScale": scale,
                 "defectClasses": [{"key": "crack", "name": "Crack", "description": "A crack"}, {"key": "dent", "name": "Dent", "description": "A dent"}]}
        sbody = {"profile": sprof, "previousVersion": None}
        db.delete("asset_profiles", spid)
        db.merge("organisations", ORG, {"standardsReviewers": []})
        time.sleep(6)
        check("engineer", "cannot manage profiles before becoming a reviewer", apicall("POST", f"/orgs/{ORG}/profiles", sbody, reviewer)[0] == 403)
        check("engineer", "cannot make themselves a reviewer", apicall("PATCH", f"/orgs/{ORG}", {"standardsReviewers": [reviewer_uid]}, reviewer)[0] == 403)
        check("owner", "makes the engineer a standards reviewer", apicall("PATCH", f"/orgs/{ORG}", {"standardsReviewers": [reviewer_uid]}, owner)[0] == 200)
        time.sleep(6)
        st, b = apicall("POST", f"/orgs/{ORG}/profiles", sbody, reviewer)
        check("reviewer", f"saves a profile version ({st} {b if st != 201 else ''})", st == 201)
        check("reviewer", "locks and unlocks the profile", apicall("POST", f"/profiles/{spid}/policy", {"policy": "locked"}, reviewer)[0] == 200
              and apicall("POST", f"/profiles/{spid}/policy", {"policy": "open"}, reviewer)[0] == 200)
        check("client", "cannot lock the profile", apicall("POST", f"/profiles/{spid}/policy", {"policy": "locked"}, client)[0] == 403)

        db.put("projects", proj, {"name": "Standards test inspection", "assetId": shared_asset, "domain": ORG, "companyId": "demo-client-1", "deleted": False,
                                  "people": {owner_uid: {"role": "owner"}}, "profile": {"key": "access-test-standard", "version": 1}})
        lv = [{"level": 1, "title": "Minor", "label": "Minor", "action": "", "condition": "minor"},
              {"level": 2, "title": "Major", "label": "Major", "action": "Repair", "condition": "severe"}]
        def classes(dent_description="A dent", extra=None):
            out = [{"id": "c1", "tag": "Crack", "description": "A crack", "levels": lv, "profileClassKey": "crack", "status": "active"},
                   {"id": "c2", "tag": "Dent", "description": dent_description, "levels": lv, "profileClassKey": "dent", "status": "active", "lastModifiedBy": reviewer_uid}]
            return out + (extra or [])
        def proposals(want, timeout=30):
            state, docs = {}, {}
            for _ in range(timeout * 2):
                docs = {i: d for i, d in db.where("profile_proposals", "projectId", proj)}
                state = {i.split("__")[-1]: d.get("status") for i, d in docs.items()}
                if want(state):
                    break
                time.sleep(0.5)
            return state, docs
        added = {"id": "c3", "tag": "Leading edge erosion", "description": "Erosion on the leading edge", "levels": lv[:1], "status": "active", "uuid": owner_uid}
        db.put("tags", "access-test-standard-tags", {"projectId": proj, "tags": classes("A dent deeper than 2 mm", [added])})
        state, docs = proposals(lambda s: s.get("c2") == "open" and s.get("c3") == "open")
        check("proposals", f"a changed and an added class are proposed (the unchanged one isn't) ({state})", state == {"c2": "open", "c3": "open"})
        ch = docs.get(f"{proj}__c2", {})
        check("proposals", "the change says what changed and who changed it",
              ch.get("changes") == ["description"] and ch.get("proposedByName") in ("Standards Reviewer", REVIEWER))
        check("reviewer", "sees the inspection's proposals",
              f"{proj}__c2" in seen(reviewer, {"type": "org", "orgId": ORG, "kind": "inspectionProposals", "projectId": proj}))
        check("client", "cannot read proposals", live(client, {"type": "org", "orgId": ORG, "kind": "openProposals"}) is None)
        check("reviewer", "rejects a proposal, saying what it falls under (through the API)",
              apicall("POST", f"/proposals/{proj}__c3/decide", {"status": "rejected", "note": "covered by Erosion", "classKey": "crack"}, reviewer)[0] == 200)
        def tag_field(tag_id, timeout=30):
            for _ in range(timeout * 2):
                t = next((x for x in (db.get("tags", "access-test-standard-tags") or {}).get("tags", []) if x.get("id") == tag_id), {})
                if t.get("local"):
                    return t
                time.sleep(0.5)
            return {}
        check("proposals", "the rejected class is kept to the inspection, under the reviewer's choice", tag_field("c3").get("rollsUpTo") == "crack")
        check("client", "cannot decide on a proposal", apicall("POST", f"/proposals/{proj}__c2/decide", {"status": "accepted"}, client)[0] == 403)
        db.put("tags", "access-test-standard-tags", {"projectId": proj, "tags": classes("A dent", [added])})
        state, _ = proposals(lambda s: s.get("c2") == "withdrawn")
        check("proposals", f"undoing the change withdraws it; the rejection stands ({state})", state == {"c2": "withdrawn", "c3": "rejected"})
        apicall("POST", f"/profiles/{spid}/policy", {"policy": "locked"}, reviewer)
        db.put("tags", "access-test-standard-tags", {"projectId": proj, "tags": classes("Changed while locked", [added])})
        time.sleep(4)
        state, _ = proposals(lambda s: True, timeout=1)
        check("proposals", "nothing is proposed while the profile is locked", state.get("c2") == "withdrawn")
        db.put("findings", "access-test-sev-finding", {"projectId": proj, "assetId": shared_asset, "domain": ORG, "defectClass": "Dent",
                                                        "severity": 2, "severityLabel": "Major", "condition": "severe", "status": "open"})
        relabelled = [dict(l) for l in lv]; relabelled[1].update(title="Major damage", label="Major damage")
        tags_now = classes("Changed while locked", [added]); tags_now[1]["levels"] = relabelled
        db.put("tags", "access-test-standard-tags", {"projectId": proj, "tags": tags_now})
        label = wait(lambda: (db.get("findings", "access-test-sev-finding") or {}).get("severityLabel") == "Major damage", 20)
        check("findings", "renaming a level in the inspection updates its findings' severity label", label)
        db.delete("findings", "access-test-sev-finding")
        check("reviewer", "sets the profile to open", apicall("POST", f"/profiles/{spid}/policy", {"policy": "open"}, reviewer)[0] == 200)
        check("reviewer", "cannot set an unknown policy", apicall("POST", f"/profiles/{spid}/policy", {"policy": "anything"}, reviewer)[0] == 400)
        local = {"id": "c4", "tag": "Bird strike", "description": "One-off", "levels": lv, "status": "active", "local": True,
                 "localReason": "Client asks for it separately", "rollsUpTo": "dent"}
        tags_now = classes("A dent", [added, local])
        db.put("tags", "access-test-standard-tags", {"projectId": proj, "tags": tags_now})
        db.put("findings", "access-test-local-finding", {"projectId": proj, "assetId": shared_asset, "domain": ORG, "defectClass": "Bird strike",
                                                          "severity": 1, "status": "open"})
        db.put("findings", "access-test-sev-finding", {"projectId": proj, "assetId": shared_asset, "domain": ORG, "defectClass": "Dent",
                                                        "severity": 2, "status": "open"})
        tags_now[3]["description"] = "One-off (touched)"      # a change to trigger the refresh with the findings in place
        tags_now[3]["rollsUpTo"] = "crack"
        db.put("tags", "access-test-standard-tags", {"projectId": proj, "tags": tags_now})
        keys = {}
        for _ in range(40):
            keys = {f: {k: (db.get("findings", f) or {}).get(k) for k in ("classKey", "standardClassKey")} for f in ("access-test-local-finding", "access-test-sev-finding")}
            if keys["access-test-local-finding"]["standardClassKey"] == "crack" and keys["access-test-sev-finding"]["standardClassKey"] == "dent": break
            time.sleep(0.5)
        check("findings", "a standard class's findings carry its key", keys["access-test-sev-finding"] == {"classKey": "dent", "standardClassKey": "dent"})
        check("findings", f"a class kept to the inspection counts under the class it falls under ({keys['access-test-local-finding']})",
              keys["access-test-local-finding"] == {"classKey": None, "standardClassKey": "crack"})
        topic = {"type": "org", "orgId": ORG, "kind": "inspectionClasses", "key": "access-test-standard"}
        ok = wait(lambda: f"{proj}__c4" in seen(reviewer, topic), 30, 1)   # made by a job from the inspection's classes
        check("reviewer", "sees the classes kept to inspections", ok)
        check("client", "cannot read them", live(client, topic) is None)
        state, _ = proposals(lambda s: True, timeout=1)
        check("proposals", "a class kept to the inspection isn't proposed", "c4" not in state)
        for kind, i in [("findings", "access-test-local-finding"), ("findings", "access-test-sev-finding"), ("inspection_classes", f"{proj}__c4")]:
            db.delete(kind, i)
        apicall("PUT", f"/orgs/{ORG}/members/{reviewer_uid}", {"role": "viewer"}, owner)
        time.sleep(6)
        check("viewer", "a reviewer made a viewer stops reviewing", apicall("POST", f"/profiles/{spid}/policy", {"policy": "open"}, reviewer)[0] == 403)
        apicall("DELETE", f"/orgs/{ORG}/members/{reviewer_uid}", None, owner)
        check("owner", "removing a member takes them off the reviewers",
              reviewer_uid not in ((db.get("organisations", ORG) or {}).get("standardsReviewers") or []))
    finally:
        for kind, i in [("projects", proj), ("tags", "access-test-standard-tags"), ("profile_proposals", f"{proj}__c2"),
                        ("profile_proposals", f"{proj}__c3"), ("asset_profiles", spid), ("inspection_classes", f"{proj}__c4")]:
            db.delete(kind, i)
        db.merge("organisations", ORG, {"standardsReviewers": [u for u in reviewers_before if u != reviewer_uid]})
        leave_no_trace(reviewer_uid)

    print("Not signed in")
    check("anonymous", "cannot read annotations", live(None, insp(shared_project, "annotations")) is None)
    check("anonymous", "cannot use the API", apicall("PATCH", f"/assets/{shared_asset}", {"description": "x"}, None)[0] == 401)

    # remove content fixtures so they don't show up in the demo inspection or on the dashboard
    for kind, i in [("images", "access-test-image-1"), ("images", "access-test-image-2"), ("annotations", "access-test-ann-1"),
                    ("annotations", "access-test-ann-2"), ("annotations", "access-test-ann-3"),
                    ("reports", "access-test-report-1"), ("reports", "access-test-report-2"),
                    ("link-images", "access-test-link-2"),
                    ("projects", "access-test-project-2"), ("assets", "access-test-asset-2"), ("assets-company", "access-test-client-2")]:
        db.delete(kind, i)
    for m in made_models:
        for k in ("models",):
            db.delete(k, m)
        for prefix in (f"models-source/{m}/", f"tilesets/{m}"):
            s3_drop(prefix)
        for i, _ in db.where("asset_tags", "refId", m):
            db.delete("asset_tags", i)
    # what the jobs wrote about the fixtures (history) and the mails to the made-up people, once the jobs have caught up
    time.sleep(8)
    db.db.execute("delete from records where kind = 'audit' and (data->>'projectId' like 'access-test-%' or data->'target'->>'id' like 'access-test-%')")
    db.db.execute("delete from records where kind = 'mail' and data::text ~ 'access-(engineer|reviewer|outsider)@made-up'")
    for email in (ENGINEER, REVIEWER, OUTSIDER):
        uid = ensure_person(email)
        db.delete("users", uid)
        remove_person(email)

    print(f"\n{sum(results)}/{len(results)} checks passed")
    print("RESULT:", "PASS" if all(results) else "FAIL")
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
