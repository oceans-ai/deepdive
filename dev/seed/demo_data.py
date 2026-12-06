"""Add made-up demo content to the local dev stack (Postgres + S3) so the app's screens can be reviewed. Run seed.py first.

For the test user it adds: a demo site with a wind turbine (demo-turbine-b07) and an offshore jacket, a general-arrangement
drawing with labels (which become the asset's tags) and a 3D model's labels, two inspections per asset with project tags
from the class standard, generated inspection-style images (their medium copies and thumbnails stored beside them, and
their evidence records), outlines on a few of them (the jobs worker's annotation sync makes the findings from them), and
the turbine's images linked to the drawing's labels. All content is synthetic. Safe to re-run: records are replaced.

    docker run --rm --network host -v "$PWD/dev:/dev-root:ro" python:3.11-slim \\
      bash -c "pip install -q 'psycopg[binary]==3.2.3' boto3 pillow && python /dev-root/seed/demo_data.py"
"""
import io
import json
import os
import pathlib
import random

import boto3
import psycopg
from PIL import Image, ImageDraw, ImageFilter

HERE = pathlib.Path(__file__).parent
PG = os.environ.get("DATABASE_URL", "postgresql://deepdive:local-dev-password@localhost:5434/deepdive")
S3 = boto3.client("s3", endpoint_url=os.environ.get("S3_ENDPOINT", "http://localhost:8333"), aws_access_key_id="deepdive-local",
                  aws_secret_access_key="local-dev-password-s3", region_name="us-east-1")    # made up: the local stack's
BUCKET = os.environ.get("S3_BUCKET", "deepdive")
DOMAIN, CLIENT_ID, SITE_ID = "example.com", "demo-client-1", "demo-site-1"
CLASSES = [("Corrosion", "#e6194b"), ("Crack", "#4363d8"), ("Deformation", "#f58231"),
           ("Leakage", "#911eb4"), ("Loose bolt", "#3cb44b")]
LEVELS = [{"level": 1, "label": "Minor"}, {"level": 2, "label": "Moderate"}, {"level": 3, "label": "Severe"}]
IMAGES_PER_PROJECT = 6
db = psycopg.connect(PG, autocommit=True)


def put(kind, id, data):
    db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
               (kind, id, json.dumps(data)))


def t(iso):
    return {"$time": iso}


def store(path, img, fmt="JPEG", size=None):
    im = img.copy()
    if size:
        im.thumbnail(size)
    b = io.BytesIO()
    im.save(b, fmt, **({"quality": 85} if fmt == "JPEG" else {}))
    S3.put_object(Bucket=BUCKET, Key=path, Body=b.getvalue(), ContentType="image/jpeg" if fmt == "JPEG" else "image/png")
    return im.size


def synthetic_image(seed, thermal=False):
    """A steel-structure-like scene with rust patches and a crack line. Entirely generated."""
    rnd = random.Random(seed)
    w, h = 2400, 1600
    base = (70, 75, 82) if not thermal else (30, 30, 30)
    img = Image.new("RGB", (w, h), base)
    d = ImageDraw.Draw(img)
    for i in range(0, w, 300):  # plates and welds
        d.rectangle([i, 0, i + 290, h], fill=tuple(c + rnd.randint(-8, 8) for c in base))
        d.line([(i + 295, 0), (i + 295, h)], fill=(110, 110, 115), width=10)
    for _ in range(rnd.randint(2, 4)):  # rust patches
        x, y, r = rnd.randint(200, w - 200), rnd.randint(200, h - 200), rnd.randint(60, 180)
        d.ellipse([x - r, y - r, x + r, y + r], fill=(150, 75, 30) if not thermal else (200, 120, 40))
    x = rnd.randint(300, w - 300); y = rnd.randint(300, h - 300)
    pts = [(x + i * 40, y + rnd.randint(-15, 15)) for i in range(10)]
    d.line(pts, fill=(25, 25, 25), width=6)
    if thermal:
        img = img.convert("L").convert("RGB")
    return img.filter(ImageFilter.GaussianBlur(1.2))


def synthetic_drawing():
    """A made-up general-arrangement drawing of a wind turbine, with where its parts are (pixel coordinates)."""
    img = Image.new("RGB", (1600, 1100), "white"); d = ImageDraw.Draw(img)
    d.rectangle([20, 20, 1580, 1080], outline="black", width=3)
    d.polygon([(760, 1000), (840, 1000), (815, 380), (785, 380)], outline="black", width=4)   # tower
    d.rectangle([740, 330, 900, 400], outline="black", width=4)                                 # nacelle
    d.ellipse([715, 335, 765, 385], outline="black", width=4)                                   # hub
    for x, y in [(740, 60), (420, 560), (1060, 560)]:
        d.line([(740, 360), (x, y)], fill="black", width=10)                                     # blades
    d.line([(560, 1000), (1040, 1000)], fill="black", width=4)
    d.text((40, 1040), "TURBINE B07 - GENERAL ARRANGEMENT (DEMO)", fill="black")
    parts = {"Blade A": (740, 120), "Blade B": (470, 520), "Blade C": (1010, 520), "Nacelle": (820, 365),
             "Tower": (800, 700), "Transition piece": (800, 960)}
    return img, parts


def reference_drawing(asset_id, uid):
    """A demo 2D drawing with labels (the labels become the asset's tags), and labels on a demo 3D model."""
    drawing_id = f"demo-drawing-{asset_id[:12]}"
    img, parts = synthetic_drawing()
    path = f"technical-drawing/{drawing_id}.png"
    store(path, img, "PNG")
    put("technical-drawing", drawing_id, {"assetId": asset_id, "fileName": "general-arrangement-demo.png", "fileUrl": path, "isDXFFile": False,
                                          "isKMLFile": False, "isShapeFile": False, "createdBy": uid, "createdTime": t("2026-01-01T00:00:00Z")})
    put("labels", f"technical-drawing/{drawing_id}/annotations/labels",
        {"label": [{"id": f"demo-{name.lower().replace(' ', '-')}", "title": name, "point": {"x": x, "y": y}} for name, (x, y) in parts.items()]})
    model_id = f"demo-model-{asset_id[:12]}"
    put("models", model_id, {"assetId": asset_id, "type": "3D", "ownModel": True, "title": "Demo model (no file locally)", "createdBy": uid})
    put("labels", f"models/{model_id}/annotations/labels", {"label": [
        {"id": "demo-m-blade-a", "title": "Blade A", "camPos": {"x": 1.5, "y": 20.0, "z": 3.0}, "lookAt": {"x": 0.0, "y": 30.0, "z": 0.0}},
        {"id": "demo-m-gearbox", "title": "Gearbox", "camPos": {"x": 4.0, "y": 90.0, "z": 2.0}, "lookAt": {"x": 0.0, "y": 88.0, "z": 0.0}}]})
    return drawing_id


def main():
    realm = json.loads((HERE.parent / "keycloak" / "deepdive-realm.json").read_text())
    uid = next(u["id"] for u in realm["users"] if u.get("email") == "tester@example.com")
    if not db.execute("select 1 from records where kind = 'organisations' and id = %s", (DOMAIN,)).fetchone():
        raise SystemExit("Run dev/seed/seed.py first")

    put("sites", SITE_ID, {"name": "North Sea Wind Farm (demo)", "clientId": CLIENT_ID, "location": "North Sea", "domain": DOMAIN,
                           "users": [uid], "createdBy": uid})
    assets = {
        "demo-turbine-b07": {"assetName": "Turbine B07 (demo)", "assetType": "wind-turbine", "assetClass": "wind-turbine", "industry": "Renewable energy"},
        "demo-jacket-a": {"assetName": "North Sea Jacket A (demo)", "assetType": "offshore-jacket", "industry": "Offshore oil and gas"},
    }
    for aid, a in assets.items():
        put("assets", aid, {**a, "users": [uid], "createdBy": uid, "domain": DOMAIN, "companyId": CLIENT_ID,
                            "companyName": "North Sea Wind Ltd (demo)", "siteId": SITE_ID, "deleted": False, "createdTime": t("2026-01-01T00:00:00Z")})
    drawing_id = reference_drawing("demo-turbine-b07", uid)
    put("assets", "demo-turbine-b07", {**assets["demo-turbine-b07"], "users": [uid], "createdBy": uid, "domain": DOMAIN, "companyId": CLIENT_ID,
                                       "companyName": "North Sea Wind Ltd (demo)", "siteId": SITE_ID, "deleted": False,
                                       "createdTime": t("2026-01-01T00:00:00Z"), "baselineDrawingId": drawing_id})
    print(f"  site 'North Sea Wind Farm (demo)' with {len(assets)} assets; a reference drawing and model labels for the turbine")

    label_ids = ["demo-blade-a", "demo-blade-b", "demo-blade-c", "demo-nacelle", "demo-tower", "demo-transition-piece"]
    annotated = 0
    for aid, a in assets.items():
        for name, date in (("2025 annual inspection (demo)", "2025-06-12"), ("2026 annual inspection (demo)", "2026-06-10")):
            pid = f"demo-{aid[:8]}-{date[:4]}"
            put("projects", pid, {"name": name, "assetId": aid, "inspectionDate": date, "projectType": "visual", "inspectionType": "",
                                  "createdDate": t(date + "T09:00:00Z"), "people": {uid: {"role": "owner", "readonly": False}},
                                  "domain": DOMAIN, "companyId": CLIENT_ID, "deleted": False, "createdBy": uid})
            put("tags", f"demo-tags-{pid}", {"projectId": pid, "tags": [
                {"id": f"demo-{pid}-{tag.lower().replace(' ', '-')}", "tag": tag, "sensitivity": True, "uuid": uid, "status": "active", "aiTag": False,
                 "description": f"{tag} (demo)", "chart": None, "color": c, "levels": LEVELS} for tag, c in CLASSES]})
            folder = f"projects/{pid}/folders/demo-images"
            put("datasets", folder, {"name": "Images", "createdBy": uid, "createdAt": t(date + "T09:00:00Z"), "projectId": pid})
            images = []
            for i in range(IMAGES_PER_PROJECT):
                iid = f"{pid}_img{i + 1:02d}"
                file_name = f"V_{pid[-4:]}_{i + 1:03d}.jpg"
                img = synthetic_image(hash((pid, i)))
                base = f"images/projects/{iid}"
                w, h = store(f"{base}.jpg", img)
                mw, mh = store(f"{base}-medium.jpg", img, size=(1280, 1280))
                store(f"{base}-thumbnail.jpg", img, size=(200, 200))
                put("images", iid, {"projectId": pid, "assetId": aid, "domain": DOMAIN, "fileName": file_name, "folderPath": folder,
                                    "fileUrl": f"{base}.jpg", "mediumFileUrl": f"{base}-medium.jpg", "thumbFileUrl": f"{base}-thumbnail.jpg",
                                    "originalFileSize": {"width": w, "height": h}, "mediumFileSize": {"width": mw, "height": mh},
                                    "deleted": False, "createdTime": t(date + "T10:00:00Z"), "uploadedBy": uid, "metaData": {}})
                put("evidence", f"images_{iid}", {"kind": "image", "title": file_name, "domain": DOMAIN, "origin": "upload",
                                                  "source": {"id": iid, "collection": "images"}, "tagIds": [], "assetId": aid,
                                                  "fileUrl": f"{base}.jpg", "thumbUrl": f"{base}-thumbnail.jpg", "parentId": None,
                                                  "companyId": CLIENT_ID, "projectId": pid, "folderPath": folder, "findingCount": 0,
                                                  "manualTagIds": [], "excludedTagIds": [], "inspectionDate": date, "createdAt": t(date + "T10:00:00Z")})
                images.append(iid)
            for n, iid in enumerate(images[:4]):          # outlines: the jobs worker's annotation sync makes the findings
                rnd = random.Random(iid)
                polys = []
                for k in range(rnd.randint(1, 3)):
                    x, y = rnd.randint(100, 900), rnd.randint(100, 600)
                    w, h = rnd.randint(80, 220), rnd.randint(60, 160)
                    polys.append({"id": f"demo-{iid}-p{k}", "tag": CLASSES[(n + k) % len(CLASSES)][0], "hasContext": False,
                                  "sensitive": rnd.randint(1, 3), "polygon": {"points": [x, y, x + w, y, x + w, y + h, x, y + h]},
                                  "lastModifiedBy": {"displayName": "Test Engineer", "uid": uid}})
                put("annotations", f"demo-ann-{iid}", {"imageId": iid, "projectId": pid, "polygons": polys})
                annotated += 1
            if aid == "demo-turbine-b07":                   # the turbine's images linked to the drawing's labels
                put("link-images", f"demo-links-{pid}", {"assetId": aid, "projectId": pid, "modelId": drawing_id, "modelType": "2d",
                                                         **{label_ids[n % len(label_ids)]: {"images": [img], "videos": []} for n, img in enumerate(images)}})
            print(f"  {a['assetName']} / {name}: {IMAGES_PER_PROJECT} images")
    print(f"outlined {annotated} images (findings follow from the jobs worker). Done.")


if __name__ == "__main__":
    main()
