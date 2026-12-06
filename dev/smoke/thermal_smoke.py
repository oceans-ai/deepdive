"""The temperature map the review workspace reads (functions/src/api/temperatures.ts and the thermal service's
/temperature_map/) on the new stack (Postgres, Keycloak, S3): a made-up thermal inspection holding one radiometric DJI
thermal image (R-JPEG); the API reads its temperatures with the camera's own parameters, then with capture conditions
entered for the data set (they must be applied, and recorded); someone outside the inspection is refused.

The image is stored only in the local S3 store under a made-up record. Pass its path (never commit sample images), or
leave it out to copy a DJI thermal image already in the local store's demo data:

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" -v /path/to/images:/img:ro python:3.12-slim bash -c \
      "pip install -q boto3 'psycopg[binary]==3.2.3' && python /smoke/thermal_smoke.py [/img/DJI_..._T.JPG]"

Everything made is removed.
"""
import sys, time, uuid
from stack import API, PEOPLE, Records, ensure_person, http, off_grants, on_grants, s3_delete_prefix, s3_get, s3_put, sign_in

CAMERA = "DJI Zenmuse H20T"
RUN = f"thermal{int(time.time()) % 100000}"
PROJECT_ID, ORG = f"smoke-{RUN}", f"{RUN}.example"
db = Records()
results = []


def check(what, ok):
    results.append(bool(ok)); print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def jpeg_size(data):
    i = 2
    while i < len(data):
        marker, length = data[i + 1], int.from_bytes(data[i + 2:i + 4], "big")
        if marker in (0xC0, 0xC2):
            return int.from_bytes(data[i + 7:i + 9], "big"), int.from_bytes(data[i + 5:i + 7], "big")
        i += 2 + length
    raise ValueError("not a JPEG")


def sample():
    if len(sys.argv) > 1:
        return open(sys.argv[1], "rb").read()
    rows = db.db.execute("select data from records where kind = 'images' and data->>'fileName' ilike %s limit 20", ("DJI\\_%\\_T.JPG",)).fetchall()
    for (d,) in rows:
        for k in (d.get("rawFileUrl"), d.get("fileUrl")):
            try:
                b = s3_get(k) if k and not k.startswith("http") else None
            except Exception:
                b = None
            if b and b[:2] == b"\xff\xd8":
                return b
    raise SystemExit("no thermal sample: pass the path of a radiometric DJI image (R-JPEG)")


image = sample()
width, height = jpeg_size(image)
OUTSIDER = "api-outsider@made-up.example"
ensure_person(OUTSIDER)
owner, uid = sign_in("tester@example.com"), PEOPLE["tester@example.com"]
outsider = sign_in(OUTSIDER, "made-up-pass-1")
image_id = f"{RUN}-{uuid.uuid4().hex[:8]}"
key = f"images/projects/{image_id}.jpg"
try:
    db.put("organisations", ORG, {"name": f"Thermal smoke {RUN} (made-up)", "roles": {uid: "owner"}, "memberIds": [uid]})
    db.put("projects", PROJECT_ID, {"name": "Thermal smoke test (made-up)", "projectType": "thermal", "cameraType": "DJI", "cameraModel": CAMERA,
                                    "domain": ORG, "ownerOrg": ORG, "createdBy": uid, "people": {uid: {"role": "owner", "readonly": False}}, "deleted": False})
    s3_put(key, image, "image/jpeg")
    db.put("images", image_id, {"projectId": PROJECT_ID, "fileName": "thermal-sample_T.JPG", "folderPath": "/", "deleted": False, "type": "image",
                                "fileUrl": key, "rawFileUrl": key, "mediumFileUrl": key, "thumbFileUrl": key,
                                "originalFileSize": {"width": width, "height": height}, "mediumFileSize": {"width": width, "height": height}})
    print(f"test image: {width}x{height}, record {image_id}")
    on_grants(ORG)                                   # every organisation is on roles and grants (migration 0006)

    print("The temperature map")
    s, d = http("POST", f"{API}/images/{image_id}/temperatures", {}, owner, timeout=300)
    own = d.get("thermal", d) if s == 200 else {}
    check(f"with the camera's own parameters ({s}; {own.get('min')} .. {own.get('max')} °C, mean {own.get('mean')}; {own.get('readerVersion') or d})",
          s == 200 and bool(own.get("applied")) and "DJI Thermal SDK" in (own.get("readerVersion") or ""))
    rec = (db.get("images", image_id) or {}).get("thermal") or {}
    check(f"recorded on the image, its map stored ({rec.get('mapPath')})", bool(own.get("mapPath")) and rec.get("mapPath") == own.get("mapPath")
          and len(s3_get(own["mapPath"])) > 0)
    entered = {"emissivity": 0.9, "distance": 12, "humidity": 45, "reflectedTemp": 31, "ambientTemp": 18}
    s, d = http("POST", f"{API}/images/{image_id}/temperatures", {"conditions": entered}, owner, timeout=300)
    cond = d.get("thermal", d) if s == 200 else {}
    applied = cond.get("applied") or {}
    check(f"with entered conditions: applied and recorded ({s}; mean {cond.get('mean')}; applied {applied})",
          s == 200 and applied.get("emissivity") == 0.9 and applied.get("distance") == 12 and applied.get("ambientTemp") == 18
          and own.get("mean") is not None and cond.get("mean") is not None and abs(cond["mean"] - own["mean"]) > 0.05)
    check("someone outside the inspection is refused", http("POST", f"{API}/images/{image_id}/temperatures", {}, outsider)[0] == 403)
    check("not without signing in", http("POST", f"{API}/images/{image_id}/temperatures", {})[0] == 401)
finally:
    time.sleep(3)   # the thermal scan the record starts (jobs/thermal.ts) settles before its records go
    db.delete("images", image_id)
    db.delete("projects", PROJECT_ID)
    off_grants(ORG)
    db.delete("organisations", ORG)
    for kind in ("findings", "annotations", "evidence", "thermal_scans", "counted"):
        for x in db.ids(kind, "projectId", PROJECT_ID):
            db.delete(kind, x)
    db.delete_like(f"%{RUN}%")
    s3_delete_prefix(f"images/projects/{image_id}")
    s3_delete_prefix(f"thermal/{image_id}")

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
raise SystemExit(0 if all(results) else 1)
