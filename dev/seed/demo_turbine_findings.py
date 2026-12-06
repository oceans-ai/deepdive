"""The demo turbine inspection's made-up images and findings put back (local dev stack only, Postgres + S3): the six
made-up pictures of data set "Images" in demo-demo-tur-2026 (V_2026_001…006) drawn again and stored at their old
paths, their image records undeleted, their evidence (images_<id>) made, and a few made-up findings on them with the
Wind pack's measurements, and one picture in the made-up flight's data set (dev/smoke/measurements_smoke.py and packs_equipment_smoke.py use a Crack among them).

The findings are made as the platform makes them: outlines on each image (annotations demo-tur-ann-<n>-<run>), from which the
annotation sync makes each finding <annotation>_<polygon> (annotationId, polygonId; needs the jobs worker running).
compare_smoke.py needs a Corrosion 1 and a Crack 3 among them; activity_smoke.py a finding with its annotation.

All made up. Safe to re-run: findings and annotations with ids demo-tur-* are replaced.

    docker run --rm --network host -v "$PWD/dev:/dev-src:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c \\
      "pip install -q requests boto3 pillow 'psycopg[binary]==3.2.3' && python /dev-src/seed/demo_turbine_findings.py"
"""
import io, json, random, sys, time
sys.path.insert(0, "/dev-src/smoke")
import psycopg
from PIL import Image, ImageDraw, ImageFilter
from stack import s3_put

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
P, SET = "demo-demo-tur-2026", "projects/demo-demo-tur-2026/folders/demo-images"
FINDINGS = [  # (image n, class, severity, box (x, y, w, h) in the medium picture, blade, distance from root, side): the
    # inspection's own classes (Corrosion, Crack, Deformation, Leakage, Loose bolt; Minor, Moderate, Severe), so each has
    # its levels; compare_smoke.py: a minor Corrosion and a moderate Deformation on one image, a severe Crack on another
    (1, "Crack", 3, (520, 300, 140, 60), "A", 18.5, "Pressure side"),
    (1, "Loose bolt", 2, (300, 700, 80, 60), "A", 0.5, "Pressure side"),
    (2, "Corrosion", 1, (180, 640, 90, 60), "B", 1.5, "Pressure side"),
    (2, "Deformation", 2, (700, 380, 90, 70), "B", 12.0, "Suction side"),
    (3, "Crack", 2, (610, 210, 80, 80), "B", 49.5, "Trailing edge"),
    (4, "Leakage", 1, (400, 600, 260, 40), "C", 2.0, "Leading edge"),
    (5, "Deformation", 3, (820, 260, 120, 90), "C", 30.0, "Pressure side"),
]

db = psycopg.connect(PG, autocommit=True)
rows = db.execute("select id, data from records where kind = 'images' and data->>'folderPath' = %s", (SET,)).fetchall()
project = db.execute("select data from records where kind = 'projects' and id = %s", (P,)).fetchone()
if not rows or not project:
    sys.exit("The demo turbine inspection or its made-up images are not on this stack")
project = project[0]
by_name = {d["fileName"]: (i, d) for i, d in rows}


def blade_picture(seed, w, h):
    """A made-up picture of a white blade against the sky (no real photo)."""
    rnd = random.Random(seed)
    im = Image.new("RGB", (w, h), (120 + rnd.randint(0, 30), 160 + rnd.randint(0, 30), 205 + rnd.randint(0, 30)))
    d = ImageDraw.Draw(im)
    tilt = rnd.uniform(-0.25, 0.25)
    top, bot = h * 0.05, h * 0.95
    for k in range(int(top), int(bot)):
        cx = w * 0.5 + (k - h / 2) * tilt
        half = w * (0.09 - 0.05 * (k - top) / (bot - top))
        d.line([(cx - half, k), (cx + half, k)], fill=(236, 238, 240))
    return im.filter(ImageFilter.GaussianBlur(1.2))


def jpeg(im, size=None):
    if size:
        im = im.copy(); im.thumbnail(size)
    b = io.BytesIO(); im.save(b, "JPEG", quality=80)
    return b.getvalue()


restored = {}
for n in range(1, 7):
    name = f"V_2026_{n:03d}.jpg"
    if name not in by_name:
        continue
    iid, d = by_name[name]
    W, H = d.get("originalFileSize", {}).get("width", 2400), d.get("originalFileSize", {}).get("height", 1600)
    mw, mh = d.get("mediumFileSize", {}).get("width", 1280), d.get("mediumFileSize", {}).get("height", 853)
    im = blade_picture(n, W, H)
    s3_put(d["fileUrl"], jpeg(im), "image/jpeg")
    s3_put(d["mediumFileUrl"], jpeg(im.resize((mw, mh))), "image/jpeg")
    s3_put(d["thumbFileUrl"], jpeg(im, (200, 200)), "image/jpeg")
    for k in ("deleted", "deletedBy", "deletedDate"):
        d.pop(k, None)
    d.update({"deleted": False, "assetId": project.get("assetId"), "domain": project.get("domain")})
    db.execute("update records set data = %s where kind = 'images' and id = %s", (json.dumps(d), iid))
    ev = {"kind": "image", "title": name, "domain": project.get("domain"), "origin": "upload", "source": {"id": iid, "collection": "images"},
          "tagIds": [], "assetId": project.get("assetId"), "fileUrl": d["fileUrl"], "thumbUrl": d["thumbFileUrl"], "parentId": None,
          "companyId": project.get("companyId"), "projectId": P, "folderPath": SET, "findingCount": 0, "manualTagIds": [], "excludedTagIds": [],
          "inspectionDate": project.get("inspectionDate"), "createdAt": {"$time": "2026-10-26T16:46:50.496Z"}}
    db.execute("insert into records (kind, id, data) values ('evidence', %s, %s) on conflict (kind, id) do update set data = excluded.data",
               (f"images_{iid}", json.dumps(ev)))
    restored[n] = (iid, mw, mh)

# a made-up picture in the made-up flight's data set too (Review lists data sets with something in them)
FLIGHT = f"projects/{P}/folders/DEFioweYoQm5ZNIKRqh0"
flight = db.execute("select data from records where kind = 'datasets' and id = %s", (FLIGHT,)).fetchone()
if flight:                                   # undeleted, its source cleared (packs_equipment_smoke sets one)
    fd = {k: v for k, v in flight[0].items() if k not in ("deleted", "deletedBy", "deletedDate", "dataSource")}
    db.execute("update records set data = %s where kind = 'datasets' and id = %s", (json.dumps(fd), FLIGHT))
if 6 in restored and flight:
    iid6 = restored[6][0]
    d6 = db.execute("select data from records where kind = 'images' and id = %s", (iid6,)).fetchone()[0]
    db.execute("insert into records (kind, id, data) values ('images', 'demo-tur-flight-1', %s) on conflict (kind, id) do update set data = excluded.data",
               (json.dumps({**d6, "folderPath": FLIGHT, "fileName": "V_2026_flight_001.jpg"}),))
    ev6 = db.execute("select data from records where kind = 'evidence' and id = %s", (f"images_{iid6}",)).fetchone()[0]
    db.execute("insert into records (kind, id, data) values ('evidence', 'images_demo-tur-flight-1', %s) on conflict (kind, id) do update set data = excluded.data",
               (json.dumps({**ev6, "folderPath": FLIGHT, "title": "V_2026_flight_001.jpg", "source": {"id": "demo-tur-flight-1", "collection": "images"}}),))

db.execute("delete from records where kind = 'findings' and (id like 'demo-tur-f%' or id like 'demo-tur-ann-%')")
db.execute("delete from records where kind = 'annotations' and id like 'demo-tur-ann-%'")
# the outlines first, as the image screens save them: the annotation sync makes each finding <annotation>_<polygon>
# from its outline (jobs/findings.ts); its blade position, note and date added after
# ids of this run's own: clearing the earlier findings queues jobs that take their polygons out of their annotations,
# which must not meet new ones of the same ids
run = time.strftime("%m%d%H%M%S")
outlines, extra = {}, {}
for k, (n, cls, sev, (x, y, w, h), blade, dist, side) in enumerate(FINDINGS):
    if n not in restored:
        continue
    iid, mw, mh = restored[n]
    poly = f"demo-tur-p{k + 1}-{run}"
    pts = [x, y, x + w, y, x + w, y + h, x, y + h]
    outlines.setdefault(n, (iid, []))[1].append({"id": poly, "tag": cls, "sensitive": str(sev), "note": "Made-up demo finding", "rev": 1,
        "hasContext": False, "polygon": {"points": [str(v) for v in pts], "closedType": "rectangle"}})
    extra[f"demo-tur-ann-{n}-{run}_{poly}"] = {"values": {"blade": blade, "distanceFromRoot": dist, "bladeSide": side}, "note": "Made-up demo finding",
                                         "createdAt": {"$time": f"2026-10-26T17:{k:02d}:00.000Z"}}
for n, (iid, polys) in outlines.items():
    db.execute("insert into records (kind, id, data) values ('annotations', %s, %s)",
               (f"demo-tur-ann-{n}-{run}", json.dumps({"imageId": iid, "projectId": P, "polygons": polys})))
end = time.time() + 120
while time.time() < end and db.execute("select count(*) from records where kind = 'findings' and id = any(%s)", (list(extra),)).fetchone()[0] < len(extra):
    time.sleep(2)
made = 0
for fid, patch in extra.items():
    made += db.execute("update records set data = data || %s::jsonb where kind = 'findings' and id = %s", (json.dumps(patch), fid)).rowcount
if made < len(extra):
    sys.exit(f"Only {made} of {len(extra)} findings were made from the outlines: is the jobs worker running?")
print(f"{len(restored)} made-up images restored with their evidence, {made} made-up findings")
