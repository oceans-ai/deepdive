"""The public API contract (integrations plan I1; functions/src/openapi.ts, public-reads.ts, public-views.ts; docs/API.md,
docs/openapi.json) and the client libraries (sdk/python, sdk/typescript):

  - /v1/openapi.json served without sign-in, a valid OpenAPI 3.1 document, the same as docs/openapi.json;
  - every read in the contract answers 200 in its documented shape (JSON Schema); every write exists (a route, not the
    "no such route" answer) and says it is public; an app-only route says it is internal;
  - each operation's scope (x-scope) lets a service account holding only that scope past the scope check;
  - the lists page (limit 1, cursor) without repeats;
  - the Python client: pages of assets, inspections and findings; a warning on an internal route; webhook signatures.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/docs:/docs:ro" -v "$PWD/sdk:/sdk:ro" \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q requests 'psycopg[binary]==3.2.3' jsonschema openapi-spec-validator && python /smoke/openapi_smoke.py"
"""
import hashlib, hmac, json, os, re, shutil, subprocess, sys, tempfile, time, warnings
sys.path.insert(0, "/smoke")
import jsonschema, psycopg, requests
from openapi_spec_validator import validate
from stack import API, api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
TOKEN_URL = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"
ORG = "example.com"
RUN = f"oa{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def call(tok, method, path, body=None, params=None):
    r = requests.request(method, f"{API.rsplit('/v1', 1)[0]}{path}", json=body, params=params, headers={"Authorization": f"Bearer {tok}"}, timeout=120)
    try:
        b = r.json()
    except ValueError:
        b = {}
    return r, b


owner = sign_in("tester@example.com")
asset, project = DB.execute("""select p.data->>'assetId', p.id from records p where p.kind = 'projects' and p.data->>'domain' = %s
    and coalesce(p.data->>'deleted', 'false') <> 'true' and exists (select 1 from records a where a.kind = 'assets' and a.id = p.data->>'assetId')
    and exists (select 1 from records f where f.kind = 'findings' and f.data->>'projectId' = p.id) limit 1""", (ORG,)).fetchone()
account, sensor, hook = None, None, None
try:
    print("The document")
    r = requests.get(f"{API}/openapi.json", timeout=30)
    doc = r.json()
    try:
        validate(doc); valid = True
    except Exception as e:
        valid = str(e)[:200]
    ops = [(m, p, o) for p, item in doc["paths"].items() for m, o in item.items()]
    check(f"served without sign-in, valid OpenAPI {doc.get('openapi')} ({r.status_code}; {len(ops)} operations; {valid})", r.status_code == 200 and valid is True and len(ops) >= 25)
    on_disk = json.load(open("/docs/openapi.json"))
    on_disk["servers"] = doc["servers"]
    check("docs/openapi.json is the served document (regenerate it when the contract changes)", on_disk == doc)

    # the things the reads are about
    s, made = api(owner, "POST", f"/assets/{asset}/sensors", {"name": f"Contract test {RUN}", "label": "Test", "unit": "x"})
    sensor = made.get("sensor", {}).get("id")
    template = api(owner, "POST", f"/orgs/{ORG}/sensor-templates", {"name": f"Contract test {RUN}", "csv": "name,source,label,unit\nT,{asset}.T,Test,x"})[1].get("template", {}).get("id")
    wrs = api(owner, "GET", f"/orgs/{ORG}/work-requests", None)[1].get("workRequests", [])
    ids = {"alarmId": "none", "gatewayId": "none", "channelId": "none", "templateId": template, "orgId": ORG, "assetId": asset, "inspectionId": project, "sensorId": sensor, "workRequestId": (wrs[0]["id"] if wrs else "none"),
           "tagId": "none", "webhookId": "none",
           "siteId": DB.execute("select data->>'siteId' from records where kind = 'assets' and id = %s", (asset,)).fetchone()[0] or "none",
           "findingId": DB.execute("select id from records where kind = 'findings' and data->>'projectId' = %s limit 1", (project,)).fetchone()[0]}
    registry_schema = json.loads(json.dumps({"$defs": doc["components"]["schemas"]}).replace("#/components/schemas/", "#/$defs/"))
    def shape_ok(schema, value):
        s_ = json.loads(json.dumps(schema).replace("#/components/schemas/", "#/$defs/"))
        jsonschema.Draft202012Validator({**s_, "$defs": registry_schema["$defs"]}).validate(value)

    print("Reads answer in their shape")
    bad = []
    for m, p, o in ops:
        if m != "get":
            continue
        if "{workRequestId}" in p and not wrs:
            continue                                  # none on this installation
        path = re.sub(r"\{(\w+)\}", lambda x: ids[x.group(1)], p)
        params = ({"org": ORG} if p.endswith("/me/permissions") else {"cursor": "now"} if p.endswith(("/events", "/changes"))
                  else {"system": "none", "id": "none"} if p.endswith("/external-refs") else None)
        r, b = call(owner, "GET", path, params=params)
        if p.endswith("/reports/final"):
            ok = r.status_code in (200, 404) and (r.status_code == 404 or True)
            if r.status_code == 200:
                try: shape_ok(o["responses"]["200"]["content"]["application/json"]["schema"], b)
                except Exception as e: ok = False; bad.append(f"{p}: {str(e)[:120]}")
            continue
        if r.status_code == 403 and b.get("code") == "edition" and o.get("x-edition"):
            continue                                  # not on this installation's edition (x-edition)
        if r.status_code != 200:
            bad.append(f"{p}: {r.status_code} {b.get('message', '')[:60]}"); continue
        if r.headers.get("X-DeepDive-API") != "public":
            bad.append(f"{p}: not marked public")
        try:
            shape_ok(o["responses"]["200"]["content"]["application/json"]["schema"], b)
        except jsonschema.ValidationError as e:
            bad.append(f"{p}: {e.message[:120]} at {list(e.absolute_path)[:4]}")
    check(f"every read: 200, public, in its documented shape ({bad[:4]})", not bad)
    fs = call(owner, "GET", f"/v1/inspections/{project}/findings")[1]
    check(f"findings: in the public shape ({len(fs.get('items', []))} on the first page; {sorted(fs['items'][0].keys())[:6] if fs.get('items') else '-'})",
          fs.get("items") and "inspectionId" in fs["items"][0] and "projectId" not in fs["items"][0])

    print("Writes exist")
    missing = []
    for m, p, o in ops:
        if m == "get":
            continue
        path = re.sub(r"\{(\w+)\}", lambda x: "none-" + RUN, p).replace(f"/orgs/none-{RUN}", f"/orgs/{ORG}")
        r, b = call(owner, m.upper(), path, body={})
        if r.headers.get("X-DeepDive-Route") == "none" or r.headers.get("X-DeepDive-API") != "public":
            missing.append(f"{m} {p}: {r.status_code} {r.headers.get('X-DeepDive-API')}")
    check(f"every write is a route and public ({missing[:4]})", not missing)
    r, _ = call(owner, "GET", "/v1/me/work", params={"org": ORG})
    r2, _ = call(owner, "GET", f"/v1/no-such-route-{RUN}")
    check(f"an app-only route: internal ({r.headers.get('X-DeepDive-API')}); no route: marked ({r2.status_code}, {r2.headers.get('X-DeepDive-Route')})",
          r.headers.get("X-DeepDive-API") == "internal" and r2.status_code == 404 and r2.headers.get("X-DeepDive-Route") == "none")

    print("Scopes as documented")
    s, d = api(owner, "POST", f"/orgs/{ORG}/service-accounts", {"name": f"Contract test {RUN}", "roleId": f"{ORG}--inspector", "scopes": ["read:assets"]})
    account = d["account"]["id"]
    creds = {"client_id": d["clientId"], "client_secret": d["secret"]}
    tok = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", **creds}, timeout=30).json()["access_token"]
    refused = []
    for m, p, o in ops:
        sc = o.get("x-scope", "")
        if not sc.startswith(("read:", "write:")):
            continue
        api(owner, "PUT", f"/service-accounts/{account}/scopes", {"scopes": [sc]})
        path = re.sub(r"\{(\w+)\}", lambda x: ids[x.group(1)], p)
        r, b = call(tok, m.upper(), path, body=None if m == "get" else {}, params={"cursor": "now"} if p.endswith("/events") else None)
        if b.get("code") == "insufficient-scope":
            refused.append(f"{m} {p} with {sc}")
    check(f"each operation's own scope is enough ({refused[:3]})", not refused)
    api(owner, "PUT", f"/service-accounts/{account}/scopes", {"scopes": None})

    print("Pages")
    first = call(owner, "GET", f"/v1/orgs/{ORG}/assets", params={"limit": 1})[1]
    seen, cur, n = [x["id"] for x in first["items"]], first["cursor"], 0
    while first.get("more") and n < 200:
        first = call(owner, "GET", f"/v1/orgs/{ORG}/assets", params={"limit": 1, "cursor": cur})[1]
        seen += [x["id"] for x in first["items"]]; cur = first["cursor"]; n += 1
    whole = call(owner, "GET", f"/v1/orgs/{ORG}/assets", params={"limit": 500})[1]["items"]
    check(f"one at a time, no repeats, the same as one page ({len(seen)} vs {len(whole)})", len(seen) == len(set(seen)) == len(whole) and len(seen) >= 1)

    print("The Python client")
    sdk = os.path.join(tempfile.mkdtemp(), "sdk-python")   # a fresh copy: other checks may share this container
    shutil.copytree("/sdk/python", sdk)
    subprocess.run([sys.executable, "-m", "pip", "install", "-q", sdk], check=True)
    from deepdive_api import ApiError, Client, verify_webhook
    dd = Client(API.rsplit("/v1", 1)[0], token_url=TOKEN_URL, client_id=creds["client_id"], client_secret=creds["client_secret"])
    assets = list(dd.assets(ORG))
    insp = list(dd.inspections(asset))
    found = list(dd.findings(project))
    check(f"assets, inspections, findings ({len(assets)}, {len(insp)}, {len(found)}; permissions {dd.permissions(ORG).get('permissions')})",
          any(a["id"] == asset for a in assets) and any(i["id"] == project for i in insp) and len(found) == len(fs["items"]) if not fs.get("more") else len(found) >= len(fs["items"]))
    with warnings.catch_warnings(record=True) as w:
        warnings.simplefilter("always")
        dd.request("GET", "/me/work", params={"org": ORG})
        dd.request("GET", "/me/work", params={"org": ORG})
    check(f"a warning, once, on an internal route ({[str(x.message)[:60] for x in w]})", len(w) == 1 and "not in the public API contract" in str(w[0].message))
    api(owner, "PUT", f"/service-accounts/{account}/scopes", {"scopes": ["read:findings"]})
    time.sleep(0.5)
    try:
        dd.sensors(asset); err = None
    except ApiError as e:
        err = e
    check(f"a refusal as ApiError ({err and (err.status, err.code, err.needed)})", err is not None and err.status == 403 and err.code == "insufficient-scope")
    body, ts = b'{"event":"ping"}', str(int(time.time()))
    sig = "sha256=" + hmac.new(b"s3cret", ts.encode() + b"." + body, hashlib.sha256).hexdigest()
    check("webhook signatures: right, wrong secret, old timestamp",
          verify_webhook("s3cret", {"X-DeepDive-Timestamp": ts, "X-DeepDive-Signature": sig}, body)
          and not verify_webhook("other", {"X-DeepDive-Timestamp": ts, "X-DeepDive-Signature": sig}, body)
          and not verify_webhook("s3cret", {"X-DeepDive-Timestamp": str(int(ts) - 3600), "X-DeepDive-Signature": sig}, body))
finally:
    if account:
        api(owner, "DELETE", f"/service-accounts/{account}")
    if sensor:
        api(owner, "DELETE", f"/sensors/{sensor}")
    if globals().get("template"):
        DB.execute("delete from records where kind = 'sensor_templates' and id = %s", (template,))

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
