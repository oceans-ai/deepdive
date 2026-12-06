"""Live updates from the platform API (functions/src/api/live.ts) over its WebSocket on the new stack (the API on
Postgres, ws://localhost:5014/v1/live; Keycloak sign-ins), and the read routes Review uses once (a data set, its images,
the inspection's images). One connection carries many subscriptions: an inspection's kinds, single records and an
asset's queries; sign-in comes first; what the caller may not see is empty or denied; access withdrawn ends a
subscription within a minute. Uses the demo data and made-up people; puts back what it changes. About two minutes.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \\
      "pip install -q websocket-client==1.8.0 'psycopg[binary]==3.2.3' && python /smoke/live_api_smoke.py"
"""
import json, threading, time, urllib.parse
from websocket import WebSocketConnectionClosedException, WebSocketTimeoutException, create_connection
from stack import API as SERVER, PEOPLE, WS, Records, ensure_person, http, sign_in

PROJECT, OTHER, ASSET = "demo-demo-tur-2026", "demo-demo-tur-2025", "demo-turbine-b07"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok)); print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def query(kind, field, value):
    return [dict(d, id=i) for i, d in db.where(kind, field, value)]


class Live:
    """A connection read in the background: its messages, and how it closed."""
    def __init__(self, token=None):
        self.ws = create_connection(WS, timeout=10)
        self.msgs, self.closed = [], None
        threading.Thread(target=self.read, daemon=True).start()
        if token:
            self.send(op="auth", token=token)
            assert self.wait(lambda m: m["op"] == "ready"), "not signed in"

    def read(self):
        try:
            while True:
                try:
                    op, data = self.ws.recv_data()
                except WebSocketTimeoutException:
                    continue   # quiet for a while (the server pings every 25 s): still open
                if op == 8:   # close
                    self.closed = int.from_bytes(data[:2], "big") if len(data) >= 2 else 1000; return
                self.msgs.append(json.loads(data))
        except (WebSocketConnectionClosedException, OSError):
            self.closed = self.closed or -1
        except Exception:
            self.closed = self.closed or -2

    def send(self, **m): self.ws.send(json.dumps(m))

    def wait(self, fn, seconds=20):
        end = time.time() + seconds
        while time.time() < end:
            hit = [m for m in self.msgs if fn(m)]
            if hit: return hit[-1]
            if self.closed: return None
            time.sleep(0.2)
        return None


reset = lambda sid, kind: (lambda m: m["op"] == "change" and m["id"] == sid and m["kind"] == kind and m["reset"])
MEMBER = "watch-member@made-up.example"
ensure_person("api-outsider@made-up.example")
member_uid = ensure_person(MEMBER)
owner = sign_in("tester@example.com")
outsider = sign_in("api-outsider@made-up.example", "made-up-pass-1")
member = sign_in(MEMBER, "made-up-pass-1")
asset_users = (db.get("assets", ASSET) or {}).get("users")
ev_all = [d for d in query("evidence", "projectId", PROJECT) if d.get("assetId") == ASSET]
image_ev = [d["id"] for d in ev_all if d.get("kind") == "image"][0]
IMAGE = image_ev.split("_", 1)[1]
other_image = query("images", "projectId", OTHER)[0]["id"]
made = []
try:
    print("Signing in")
    c = Live(); c.send(op="sub", id="x", topic={"type": "inspection", "projectId": PROJECT, "kinds": ["findings"]}); c.wait(lambda m: False, 3)
    check(f"a subscription before signing in closes it ({c.closed})", c.closed == 4001)
    c = Live(); c.send(op="auth", token="not-a-token"); c.wait(lambda m: False, 3)
    check(f"a bad sign-in closes it ({c.closed})", c.closed == 4001)
    c = Live(); c.wait(lambda m: False, 12)
    check(f"no sign-in within 10 s closes it ({c.closed})", c.closed == 4001)

    print("One connection, many subscriptions (the owner)")
    L = Live(owner)
    ALL = ["inspection", "evidence", "findings", "assetTags", "datasets", "classes", "comments", "views", "orgViews"]
    L.send(op="sub", id="insp", topic={"type": "inspection", "projectId": PROJECT, "kinds": ALL})
    L.send(op="sub", id="rec", topic={"type": "record", "kind": "images", "id": IMAGE})
    L.send(op="sub", id="ev", topic={"type": "record", "kind": "evidence", "id": image_ev})
    L.send(op="sub", id="kids", topic={"type": "asset", "assetId": ASSET, "kind": "children", "parentId": image_ev})
    L.send(op="sub", id="onimg", topic={"type": "asset", "assetId": ASSET, "kind": "imageFindings", "imageId": IMAGE})
    L.send(op="sub", id="layouts", topic={"type": "asset", "assetId": ASSET, "kind": "plantLayouts"})
    L.send(op="sub", id="bad", topic={"type": "inspection", "projectId": PROJECT, "kinds": ["nonsense"]})
    got = {k: L.wait(reset("insp", k)) for k in ALL}
    check(f"each of the inspection's kinds ({sorted(k for k, v in got.items() if not v)} missing)", all(got.values()))
    check(f"the evidence matches the database ({len(got['evidence']['upsert']) if got['evidence'] else None} of {len(ev_all)})",
          got["evidence"] and len(got["evidence"]["upsert"]) == len(ev_all))
    rec = L.wait(reset("rec", "images"))
    check("an image's own record", rec and [r["id"] for r in rec["upsert"]] == [IMAGE])
    check("its evidence record", (L.wait(reset("ev", "evidence")) or {}).get("upsert", [{}])[0].get("id") == image_ev)
    check("an asset's queries: snapshots, the image's findings, plant layouts", L.wait(reset("kids", "children")) and L.wait(reset("onimg", "imageFindings"))
          and L.wait(reset("layouts", "plantLayouts")))
    check("an unknown kind: an error for that subscription only", L.wait(lambda m: m["op"] == "error" and m.get("id") == "bad"))
    s, d = http("POST", f"{SERVER}/findings", {"evidenceId": image_ev, "geometry": {"shape": "rectangle", "points": [5, 5, 50, 5, 50, 40, 5, 40]}, "defectClass": "Made-up class"}, owner)
    fid = d.get("id"); made.append(fid)
    check("a finding marked arrives in the inspection's findings", L.wait(lambda m: m["op"] == "change" and m["id"] == "insp" and m["kind"] == "findings" and any(u["id"] == fid for u in m["upsert"])))
    check("and in the image's findings", L.wait(lambda m: m["op"] == "change" and m["id"] == "onimg" and any(u["id"] == fid for u in m["upsert"])))
    http("PATCH", f"{SERVER}/evidence/{image_ev}", {"reviewStatus": "checked"}, owner)
    check("a change to the evidence record arrives", L.wait(lambda m: m["op"] == "change" and m["id"] == "ev" and m["upsert"] and m["upsert"][0].get("reviewStatus") == "checked"))
    http("PATCH", f"{SERVER}/evidence/{image_ev}", {"reviewStatus": "unreviewed"}, owner)
    L.send(op="unsub", id="onimg"); time.sleep(1); n = len(L.msgs)
    http("PATCH", f"{SERVER}/findings/{fid}", {"severity": 2}, owner)
    L.wait(lambda m: m["op"] == "change" and m["id"] == "insp" and any(u["id"] == fid and u.get("severity") == 2 for u in m.get("upsert", [])))
    check("after unsub, that subscription sends nothing more", not [m for m in L.msgs[n:] if m.get("id") == "onimg"])

    print("The asset's lists and the inspection's images")
    some_tag = (got["evidence"]["upsert"] if got["evidence"] else [{}])
    tag_id = next((t for e in some_tag for t in (e.get("tagIds") or [])), None)
    defect = next((f for f in query("findings", "assetId", ASSET) if f.get("defectId")), None)
    defect_id = defect["defectId"] if defect else None
    for sid, kind, extra in (("at", "assetTags", {}), ("af", "findings", {}), ("am", "models", {}),
                             ("te", "tagEvidence", {"tagId": tag_id or "none"}), ("df", "defectFindings", {"defectId": defect_id or "none"})):
        L.send(op="sub", id=sid, topic={"type": "asset", "assetId": ASSET, "kind": kind, **extra})
    L.send(op="sub", id="ii", topic={"type": "inspection", "projectId": PROJECT, "kinds": ["images"]})
    n_find = len(query("findings", "assetId", ASSET)); n_tags = len(query("asset_tags", "assetId", ASSET)); n_models = len(query("models", "assetId", ASSET))
    af, at, am = L.wait(reset("af", "findings")), L.wait(reset("at", "assetTags")), L.wait(reset("am", "models"))
    check(f"all of the asset's findings, tags and models ({len(af['upsert']) if af else None}/{n_find}, {len(at['upsert']) if at else None}/{n_tags}, "
          f"{len(am['upsert']) if am else None}/{n_models})", af and at and am and len(af["upsert"]) == n_find and len(at["upsert"]) == n_tags and len(am["upsert"]) == n_models)
    te = L.wait(reset("te", "tagEvidence"))
    check(f"evidence at a tag ({len(te['upsert']) if te else None}, tag {tag_id})", te and (not tag_id or (te["upsert"] and all(tag_id in (e.get("tagIds") or []) for e in te["upsert"]))))
    df = L.wait(reset("df", "defectFindings"))
    check(f"a defect's findings ({len(df['upsert']) if df else None})", df and (not defect_id or all(f.get("defectId") == defect_id for f in df["upsert"])))
    ii = L.wait(reset("ii", "images"))
    check(f"the inspection's images ({len(ii['upsert']) if ii else None} of {len(query('images', 'projectId', PROJECT))})", ii and len(ii["upsert"]) == len(query("images", "projectId", PROJECT)))

    print("The organisation's records, the caller's own, and reference data")
    ORGID = "example.com"
    L.send(op="sub", id="op", topic={"type": "org", "orgId": ORGID, "kind": "profiles"})
    L.send(op="sub", id="mm", topic={"type": "mine", "kind": "memberships"})
    L.send(op="sub", id="mi", topic={"type": "mine", "kind": "myInvites"})
    L.send(op="sub", id="gl", topic={"type": "global", "kind": "profileLibrary"})
    L.send(op="sub", id="gc", topic={"type": "global", "kind": "configuration", "id": "standard"})
    n_prof = len(query("asset_profiles", "domain", ORGID))
    op_ = L.wait(reset("op", "profiles"))
    check(f"its profiles ({len(op_['upsert']) if op_ else None} of {n_prof})", op_ and len(op_["upsert"]) == n_prof)
    mm = L.wait(reset("mm", "memberships"))
    check(f"the organisations they're in ({[o['id'] for o in mm['upsert']] if mm else None})", mm and ORGID in [o["id"] for o in mm["upsert"]])
    mi = L.wait(reset("mi", "myInvites"))
    check("invitations to their own email only", mi is not None and all(i.get("email") == "tester@example.com" for i in mi["upsert"]))
    gl = L.wait(reset("gl", "profileLibrary"))
    check(f"Oceans AI's profile library ({len(gl['upsert']) if gl else None})", gl is not None)
    check("a configuration record", (L.wait(reset("gc", "configuration")) or {}).get("upsert", [{}])[0].get("id") == "standard")

    print("The dashboard's lists (scoped)")
    for sid, kind in (("sp", "projects"), ("sa", "assets"), ("sc", "companies")):
        L.send(op="sub", id=sid, topic={"type": "scoped", "kind": kind})
    owner_uid = PEOPLE["tester@example.com"]
    ids_sql = lambda sql, *a: {r[0] for r in db.db.execute(sql, a).fetchall()}
    # (a record of no organisation, or of one since removed, is nobody's: work is always in an organisation since 0006)
    has_org = ("exists (select 1 from records o where o.kind = 'organisations' and o.id = coalesce(nullif(records.data->>'ownerOrg', ''), records.data->>'domain')"
               " and coalesce(o.data->>'deleted', 'false') <> 'true')")
    want_p = ids_sql(f"select id from records where kind = 'projects' and {has_org} and (data->>'domain' = %s or data->'people'->%s->>'role' = any(%s))",
                     ORGID, owner_uid, ["editor", "owner", "reviewer", "approver", "viewer"])
    want_a = ids_sql(f"select id from records where kind = 'assets' and {has_org} and (data->>'domain' = %s or data->'users' ? %s)", ORGID, owner_uid)
    sp, sa = L.wait(reset("sp", "projects")), L.wait(reset("sa", "assets"))
    got_p = {d["id"] for d in sp["upsert"]} if sp else set()
    got_a = {d["id"] for d in sa["upsert"]} if sa else set()
    check(f"inspections: their own and their organisation's ({len(got_p)} of {len(want_p)})", sp and got_p == want_p)
    check(f"assets: likewise ({len(got_a)} of {len(want_a)})", sa and got_a == want_a)
    check("companies", L.wait(reset("sc", "companies")))
    O2 = Live(outsider)
    O2.send(op="sub", id="sp", topic={"type": "scoped", "kind": "projects"})
    osp = O2.wait(reset("sp", "projects"))
    check(f"someone outside: none of the organisation's ({len(osp['upsert']) if osp else None} of their own)", osp is not None and not ({d["id"] for d in osp["upsert"]} & want_p))

    print("What the caller may not see")
    O = Live(outsider)
    O.send(op="sub", id="r", topic={"type": "record", "kind": "images", "id": other_image})
    check("another inspection's image: an empty set", (O.wait(reset("r", "images")) or {}).get("upsert") == [])
    O.send(op="sub", id="i", topic={"type": "inspection", "projectId": PROJECT, "kinds": ["findings"]})
    O.send(op="sub", id="a", topic={"type": "asset", "assetId": ASSET, "kind": "plantLayouts"})
    check("an inspection they're not on: denied", O.wait(lambda m: m["op"] == "denied" and m["id"] == "i"))
    check("an asset they're not on: an empty set", (O.wait(reset("a", "plantLayouts")) or {}).get("upsert") == [])
    O.send(op="sub", id="op", topic={"type": "org", "orgId": "example.com", "kind": "profiles"})
    check("an organisation they're not in: its profiles denied", O.wait(lambda m: m["op"] == "denied" and m["id"] == "op"))
    O.send(op="sub", id="mm", topic={"type": "mine", "kind": "memberships"})
    check("their own memberships don't include it", "example.com" not in [o["id"] for o in (O.wait(reset("mm", "memberships")) or {"upsert": []})["upsert"]])

    print("Access withdrawn")
    # an organisation on grants (accessModel 'grants') gives access by stored grants alone: the member gets one at the
    # asset (as a guest of the organisation), else they're put on the asset's users as before
    asset_org = (db.get("assets", ASSET) or {}).get("domain")
    on_grants = (db.get("organisations", asset_org) or {}).get("accessModel") == "grants"
    GRANT, MSHIP = f"{asset_org}--{member_uid}--watch", f"{asset_org}--{member_uid}"
    if on_grants:
        db.put("memberships", MSHIP, {"uid": member_uid, "orgId": asset_org, "type": "guest", "status": "active", "start": None, "end": None})
        db.put("role_grants", GRANT, {"uid": member_uid, "orgId": asset_org, "scope": {"kind": "asset", "id": ASSET}, "roleId": f"{asset_org}--technician",
                                      "membershipId": MSHIP, "engagementId": None, "start": None, "end": None, "grantedBy": "smoke"})
    else:
        db.merge("assets", ASSET, {"users": list(asset_users or []) + [member_uid]})
    M = Live(member)
    M.send(op="sub", id="f", topic={"type": "inspection", "projectId": PROJECT, "kinds": ["findings"]})
    check("a made-up member of the asset gets its findings", (M.wait(reset("f", "findings")) or {}).get("upsert"))
    db.delete("role_grants", GRANT) if on_grants else db.merge("assets", ASSET, {"users": asset_users})
    check("taken off the asset: told within a minute", M.wait(lambda m: m["op"] == "denied" and m["id"] == "f", 75))
    check("the owner's connection carries on", not L.closed)

    print("Read once (routes Review uses)")
    sets = got["datasets"]["upsert"] if got["datasets"] else []
    path = sets[0]["path"] if sets else ""
    s, d = http("GET", f"{SERVER}/datasets?path={urllib.parse.quote(path)}", token=owner)
    check(f"a data set by its path ({s})", s == 200 and d.get("name") == sets[0].get("name"))
    s, d = http("GET", f"{SERVER}/datasets/images?path={urllib.parse.quote(path)}", token=owner)
    check(f"its images ({s}, {len(d.get('images', []))})", s == 200 and isinstance(d.get("images"), list))
    s, d = http("GET", f"{SERVER}/inspections/{PROJECT}/images", token=owner)
    check(f"the inspection's images, with whether their temperatures were read ({s})", s == 200 and d.get("images") and all("temperatures" in i for i in d["images"]))
    check("someone outside: refused", http("GET", f"{SERVER}/datasets?path={urllib.parse.quote(path)}", token=outsider)[0] == 403
          and http("GET", f"{SERVER}/inspections/{PROJECT}/images", token=outsider)[0] == 403)
finally:
    db.merge("assets", ASSET, {"users": asset_users})
    db.delete_like(f"%--{member_uid}--watch"); db.delete("memberships", f"{(db.get('assets', ASSET) or {}).get('domain')}--{member_uid}")
    for f in made:
        http("DELETE", f"{SERVER}/findings/{f}", token=owner)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
raise SystemExit(0 if all(results) else 1)
