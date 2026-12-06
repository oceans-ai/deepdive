"""Image upload processing on the new stack (Postgres, Keycloak, S3): a made-up 2400 x 1600 photo is uploaded the way
the app's uploader does now (claimed with POST /v1/inspections/:id/uploads, stored with the signed link, marked
stored), the jobs worker prepares it (functions/src/media/prepare.ts, what the generateThumbnail trigger did), and the
image record keeps its file name and data set with the original, medium and thumbnail versions stored. Made-up
inspection and files; removes what it made. (uploads_s3_smoke.js checks the same flow in more detail.)

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q boto3 pillow 'psycopg[binary]==3.2.3' >/dev/null 2>&1 && python /smoke/upload_smoke.py"
"""
import io, sys, time, urllib.request, uuid

from PIL import Image, ImageDraw
from stack import PEOPLE, Records, api, off_grants, on_grants, s3_delete_prefix, s3_get, sign_in

PROJECT_ID, ASSET_ID, ORG = "smoke-upload-project", "smoke-upload-asset", "smoke-upload.example"
SET = f"projects/{PROJECT_ID}/folders/smoke-upload-set"
db = Records()


def main():
    token, uid = sign_in("tester@example.com"), PEOPLE["tester@example.com"]
    db.put("organisations", ORG, {"name": "Upload smoke (made-up)", "roles": {uid: "owner"}, "memberIds": [uid]})
    db.put("assets", ASSET_ID, {"assetName": "Upload smoke asset", "domain": ORG, "ownerOrg": ORG})
    db.put("projects", PROJECT_ID, {"name": "Upload smoke test", "assetId": ASSET_ID, "domain": ORG, "ownerOrg": ORG, "deleted": False,
                                    "people": {uid: {"role": "owner", "readonly": False}}})
    db.put("domain-users", ORG, {"usedStorage": 0})
    db.put("datasets", SET, {"name": "Upload smoke", "kind": "dataset", "dataType": "rgb", "projectId": PROJECT_ID})
    ok, image_id = True, None
    try:
        on_grants(ORG)                               # every organisation is on roles and grants (migration 0006)
        img = Image.new("RGB", (2400, 1600), (30, 90, 60))
        d = ImageDraw.Draw(img)
        for i in range(0, 2400, 150):
            d.line([(i, 0), (i, 1600)], fill=(240, 240, 240), width=4)
        buf = io.BytesIO(); img.save(buf, "JPEG", quality=90); data = buf.getvalue()

        file_name = f"smoke-upload-{uuid.uuid4().hex[:8]}.jpg"   # unique, so the check waits for this upload
        s, c = api(token, "POST", f"/inspections/{PROJECT_ID}/uploads",
                   {"dataSetPath": SET, "files": [{"name": file_name, "type": "image/jpeg", "size": len(data), "fingerprint": uuid.uuid4().hex}]})
        f = (c.get("files") or [{}])[0] if s == 200 else {}
        assert f.get("uploadUrl"), (s, c)
        image_id = f["id"]
        r = urllib.request.Request(f["uploadUrl"], method="PUT", data=data, headers={"Content-Type": "image/jpeg"})
        with urllib.request.urlopen(r, timeout=60) as resp:
            assert resp.status == 200, resp.status
        s, m = api(token, "POST", f"/inspections/{PROJECT_ID}/uploads/stored", {"ids": [image_id]})
        assert s == 200 and (m.get("files") or {}).get(image_id) == "stored", (s, m)
        print("uploaded", f.get("path"), "(2400x1600)")

        doc = None
        for _ in range(60):
            doc = db.get("images", image_id)
            if doc and (doc.get("upload") or {}).get("state") != "stored":
                break
            time.sleep(2)
        if not doc or not doc.get("thumbFileUrl"):
            print(f"no image record with thumbnails after 120 s ({(doc or {}).get('upload')})"); ok = False
        else:
            print("image record:", image_id, "| fileName:", doc.get("fileName"), "| folderPath:", doc.get("folderPath"))
            ok = doc.get("fileName") == file_name and doc.get("folderPath") == SET
            for key in ("fileUrl", "mediumFileUrl", "thumbFileUrl"):
                path = doc.get(key) or ""
                try:
                    size = Image.open(io.BytesIO(s3_get(path))).size
                except Exception as e:
                    size = None; print(f"  {key}: {path}: {e}")
                print(f"  {key}: {path}, size {size}")
                ok = ok and size is not None
    finally:
        for kind in ("images", "evidence"):
            for i in db.ids(kind, "projectId", PROJECT_ID):
                db.delete(kind, i)
        if image_id:
            s3_delete_prefix(f"images/projects/{image_id}")
        for kind, i in (("datasets", SET), ("projects", PROJECT_ID), ("assets", ASSET_ID), ("domain-users", ORG)):
            db.delete(kind, i)
        off_grants(ORG)
        db.delete("organisations", ORG)
    print("RESULT:", "PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
