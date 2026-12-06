"""Scheduled exports to an organisation's own storage (integrations plan I2; functions/src/data-export.ts,
api/data-export.ts; docs/DATA-EXPORT.md), to a made-up "customer bucket" on the local S3 (SeaweedFS):

  - Enterprise only; a bucket name and a secret needed; the secret never shown again (only its last 4);
  - Test writes a small file; a wrong secret is said;
  - Export now: the run's files (gzip CSV) and manifest in the bucket, latest.json, the rows in the public shapes (a
    made-up asset and its checked finding there), the run listed;
  - JSON lines when asked; runs are work (the tasks); those who don't administer are refused;
  - in the app: Admin › Sign-in and security › Data export.

Signs in as tester@example.com; puts the edition back and removes the bucket's files and its set-up.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q playwright==1.49.0 requests boto3 'psycopg[binary]==3.2.3' && python /smoke/data_export_smoke.py"
"""
import csv, gzip, io, json, sys, time
sys.path.insert(0, "/smoke")
import boto3, psycopg
from playwright.sync_api import sync_playwright
from stack import PEOPLE, S3, api, open_signed_in, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ORG, A = "example.com", PEOPLE["tester@example.com"]
RUN = f"dx{int(time.time()) % 100000}"
BUCKET, PREFIX = f"customer-{RUN}", "deepdive/exports"
KEY, SECRET = "deepdive-local", "local-dev-password-s3"
ASSET, PROJECT, FINDING = f"{RUN}-asset", f"{RUN}-insp", f"{RUN}-f1"
s3 = boto3.client("s3", endpoint_url=S3, aws_access_key_id=KEY, aws_secret_access_key=SECRET, region_name="us-east-1")
results = []
put = lambda kind, id, data: DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def wait_run(after_count, seconds=120):
    end = time.time() + seconds
    while time.time() < end:
        v = api(owner, "GET", f"/orgs/{ORG}/data-export")[1]
        if len(v.get("runs", [])) > after_count and v["runs"][0]["status"] in ("done", "failed"):
            return v["runs"][0]
        time.sleep(2)
    return None


def gz(key):
    return gzip.decompress(s3.get_object(Bucket=BUCKET, Key=key)["Body"].read()).decode()


owner = sign_in("tester@example.com")
STARTED = time.strftime("%Y-%m-%dT%H-%M-%S", time.gmtime())
tier_before = api(owner, "GET", "/operator/rate-limits")[1].get("tier", "professional")
api(owner, "PUT", "/operator/edition", {"level": "professional"})   # the dev stack runs Enterprise: start below it (put back at the end)
saved = DB.execute("select data->'dataExport' from records where kind = 'organisations' and id = %s", (ORG,)).fetchone()[0]
TARGET = {"endpoint": "http://files:8333", "region": "us-east-1", "bucket": BUCKET, "prefix": PREFIX, "accessKeyId": KEY, "secretAccessKey": SECRET, "forcePathStyle": True}
try:
    s3.create_bucket(Bucket=BUCKET)
    put("assets", ASSET, {"assetName": f"Export test asset {RUN}", "domain": ORG, "siteId": "demo-site-1", "assetClass": "wind-turbine", "users": [A], "createdBy": A,
                          "externalRefs": [{"system": "SAP", "kind": "floc", "id": f"FL-{RUN}"}], "deleted": False})
    put("projects", PROJECT, {"name": f"Export visit {RUN}", "assetId": ASSET, "domain": ORG, "inspectionDate": "2026-11-21", "people": {A: {"role": "owner"}}, "deleted": False})
    put("findings", FINDING, {"projectId": PROJECT, "assetId": ASSET, "domain": ORG, "defectClass": "Leading edge erosion", "severity": 3, "reviewStatus": "checked",
                              "status": "open", "deleted": False})

    print("Set up")
    s, b = api(owner, "PUT", f"/orgs/{ORG}/data-export", {"target": TARGET})
    check(f"Enterprise only ({s}, {b.get('code')})", s == 403 and b.get("code") == "edition")
    api(owner, "PUT", "/operator/edition", {"level": "enterprise"})
    s, b = api(owner, "PUT", f"/orgs/{ORG}/data-export", {"target": {**TARGET, "secretAccessKey": None}})
    check(f"a secret needed ({s}: {b.get('message', '')[:60]})", s == 400 and "secretAccessKey" in b.get("message", ""))
    s, b = api(owner, "PUT", f"/orgs/{ORG}/data-export", {"every": "daily", "format": "csv", "target": TARGET})
    s2, v = api(owner, "GET", f"/orgs/{ORG}/data-export")
    t = v.get("dataExport", {}).get("target", {})
    check(f"saved; the secret never shown again ({s}, {s2}; secretSet {t.get('secretSet')}, last 4 {t.get('secretLast4')})",
          s == 200 and t.get("secretSet") and t.get("secretLast4") == SECRET[-4:] and SECRET not in json.dumps(v))

    print("Test")
    s, tested = api(owner, "POST", f"/orgs/{ORG}/data-export/test")
    obj = s3.get_object(Bucket=BUCKET, Key=f"{PREFIX}/deepdive-test.txt")["Body"].read().decode() if tested.get("ok") else ""
    check(f"a small file written ({tested}; {obj.strip()[:40]!r})", tested.get("ok") and "deepdive can write here" in obj)
    api(owner, "PUT", f"/orgs/{ORG}/data-export", {"target": {**TARGET, "secretAccessKey": "not-the-secret"}})
    s, tested_bad = api(owner, "POST", f"/orgs/{ORG}/data-export/test")
    check(f"a wrong secret said ({tested_bad.get('error', '')[:70]})", tested_bad.get("ok") is False and tested_bad.get("error"))
    api(owner, "PUT", f"/orgs/{ORG}/data-export", {"every": "daily", "format": "csv", "target": TARGET})

    print("Export now")
    s, q = api(owner, "POST", f"/orgs/{ORG}/data-export/run")
    run = wait_run(0)
    check(f"run ({s}; {run and run['status']}; {run and [(f['kind'], f['rows']) for f in run['files']]})", s == 202 and run and run["status"] == "done" and len(run["files"]) == 5)
    latest = json.loads(s3.get_object(Bucket=BUCKET, Key=f"{PREFIX}/latest.json")["Body"].read())
    check(f"the manifest and latest.json ({latest.get('format')}, {latest.get('shapes')}, {len(latest.get('files', []))} files)",
          latest.get("format") == "csv" and latest.get("compression") == "gzip" and len(latest["files"]) == 5 and latest["run"] in run["id"])
    rows = list(csv.DictReader(io.StringIO(gz(next(f["key"] for f in latest["files"] if f["kind"] == "asset")))))
    mine = next((r for r in rows if r["id"] == ASSET), {})
    check(f"assets in the public shape ({mine.get('name')}, refs {mine.get('externalRefs', '')[:60]})",
          mine.get("name") == f"Export test asset {RUN}" and f"FL-{RUN}" in mine.get("externalRefs", "") and "assetName" not in mine)
    frows = list(csv.DictReader(io.StringIO(gz(next(f["key"] for f in latest["files"] if f["kind"] == "finding")))))
    fm = next((r for r in frows if r["id"] == FINDING), {})
    check(f"findings too ({fm.get('defectClass')}, {fm.get('reviewStatus')}, inspection {fm.get('inspectionId')})", fm.get("defectClass") == "Leading edge erosion" and fm.get("inspectionId") == PROJECT)

    print("JSON lines, the schedule, who")
    api(owner, "PUT", f"/orgs/{ORG}/data-export", {"every": "hourly", "format": "ndjson", "kinds": ["asset"], "target": TARGET})
    api(owner, "POST", f"/orgs/{ORG}/data-export/run")
    run2 = wait_run(1)
    lines = [json.loads(x) for x in gz(run2["files"][0]["key"]).strip().split("\n")] if run2 and run2["status"] == "done" else []
    check(f"JSON lines, assets only ({run2 and [(f['kind'], f['key'].split('/')[-1]) for f in run2['files']]})",
          run2 and len(run2["files"]) == 1 and run2["files"][0]["key"].endswith("asset.ndjson.gz") and any(x["id"] == ASSET for x in lines))
    queued = DB.execute("select count(*) from records where kind = 'work' and data->>'type' = 'data-export' and data->>'orgId' = %s", (ORG,)).fetchone()[0]
    check(f"runs are work, listed with the tasks ({queued})", queued >= 2)
    r = api(sign_in("engineer@example.com"), "GET", f"/orgs/{ORG}/data-export")[0]
    check(f"not for those who don't administer ({r})", r == 403)

    print("In the app")
    with sync_playwright() as pw:
        br = pw.chromium.launch()
        ctx, page, errors = open_signed_in(br, "tester@example.com", "/dashboard/admin/security#data-export", wait_ms=2000, viewport={"width": 1400, "height": 1100})
        card = page.locator("#data-export")
        card.locator("[data-part=x-runs]").wait_for(timeout=60000)
        check(f"Data export: set up and runs shown (bucket {card.locator('[data-field=x-bucket]').input_value()}; {card.locator('[data-part=x-runs] li').count()} runs)",
              card.locator("[data-field=x-bucket]").input_value() == BUCKET and card.locator("[data-part=x-runs] li[data-status=done]").count() >= 2)
        card.locator("[data-act=x-test]").click()
        card.locator("[data-part=x-tested]").wait_for(timeout=30000)
        check(f"Test from the page ({card.locator('[data-part=x-tested]').inner_text()[:60]!r})", "Written" in card.locator("[data-part=x-tested]").inner_text())
        card.scroll_into_view_if_needed(); page.screenshot(path="/out/data-export-admin.png", full_page=True)
        check(f"no page errors ({errors[:2]})", not errors)
        br.close()
finally:
    DB.execute("update records set data = jsonb_set(data, '{dataExport}', %s::jsonb) where kind = 'organisations' and id = %s", (json.dumps(saved), ORG))
    DB.execute("delete from records where kind = 'data_exports' and id >= %s and id like %s", (f"{ORG}~{STARTED}", f"{ORG}~%"))
    api(owner, "PUT", "/operator/edition", {"level": tier_before})
    for i in (ASSET, PROJECT, FINDING):
        DB.execute("delete from records where id = %s", (i,)); DB.execute("delete from record_changes where id = %s", (i,))
    try:
        for o in s3.list_objects_v2(Bucket=BUCKET).get("Contents", []):
            s3.delete_object(Bucket=BUCKET, Key=o["Key"])
        s3.delete_bucket(Bucket=BUCKET)
    except Exception as e:
        print("bucket cleanup:", e)

print(f"{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if results and all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
