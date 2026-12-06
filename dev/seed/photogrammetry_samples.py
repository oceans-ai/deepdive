"""A sample asset for looking at photogrammetry on the dev stack (the plan's step C): "Photogrammetry samples (public
data)" in the demo organisation, with one inspection and a data set per public sample, each built into a 3D model
through the API (as Review's Build a 3D model does). Open it in the app: Models & drawings.

  Brighton beach    OpenDroneMap's sample, BSD-2-Clause, 18 photos, a mapping flight           (nadir, Fast)
  Sheffield cross   OpenDroneMap's sample, public domain (Unlicense), 172 photos, mapping flight (nadir, Fast)
  Flatås facade     Mendeley Data r2yz9b8cfs (CC BY 4.0: Drone images of 16 brick facades in Flatås, Gothenburg),
                    one facade's close-range photos                                              (structure, Standard)

The photos are read from ~/bakeoff-data/photogrammetry (downloaded there, never kept in the repository; see
docs/PHOTOGRAMMETRY.md). Running it again builds them again; --remove takes the sample away.

    docker run --rm --network host -v "$PWD/dev:/dev-tools:ro" -v $HOME/bakeoff-data/photogrammetry:/samples:ro \
      python:3.12-slim bash -c "pip install -q boto3 'psycopg[binary]==3.2.3' && python /dev-tools/seed/photogrammetry_samples.py [--remove]"
"""
import json, os, sys
sys.path.insert(0, "/dev-tools/smoke")
import psycopg
from stack import PEOPLE, api, s3_delete_prefix, s3_put, sign_in

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
A = PEOPLE["tester@example.com"]
ASSET, P = "sample-photogrammetry", "sample-photogrammetry-survey"
SETS = [
    ("brighton", "Brighton beach (OpenDroneMap sample, BSD-2-Clause)", "drone_dataset_brighton_beach/drone_dataset_brighton_beach-master/images", None, "nadir", "fast"),
    ("sheffield", "Sheffield cross (OpenDroneMap sample, public domain)", "sheffield_in", None, "nadir", "fast"),
    ("facade", "Flatås facade 002 (Mendeley Data, CC BY 4.0)", "facades_flatas/images", "002_", "structure", "standard"),
]
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))


def remove():
    for (mid,) in db.execute("select id from records where kind = 'models' and data->>'assetId' = %s", (ASSET,)).fetchall():
        s3_delete_prefix(f"models-source/{mid}/"); s3_delete_prefix(f"tilesets/{mid}/")
    db.execute("delete from records where kind = 'models' and data->>'assetId' = %s", (ASSET,))
    db.execute("delete from records where kind in ('images', 'datasets') and data->>'projectId' = %s", (P,))
    db.execute("delete from records where (kind = 'projects' and id = %s) or (kind = 'assets' and id = %s)", (P, ASSET))
    s3_delete_prefix(f"images/projects/{P}/")


remove()
if "--remove" in sys.argv:
    print("Removed the photogrammetry sample")
    sys.exit(0)
put("assets", ASSET, {"assetName": "Photogrammetry samples (public data)", "domain": "example.com", "ownerOrg": "example.com", "siteId": "demo-site-1",
                      "assetClass": "wind-turbine", "users": [A], "createdBy": A, "deleted": False,
                      "description": "Public open-licence sample photos built into 3D models (docs/PHOTOGRAMMETRY.md). Not customer data."})
put("projects", P, {"name": "Photogrammetry samples", "domain": "example.com", "ownerOrg": "example.com", "assetId": ASSET, "inspectionDate": "2026-11-13",
                    "deleted": False, "methods": ["visual"], "projectType": "visual", "people": {A: {"role": "owner", "readonly": False}}})
tok = sign_in("tester@example.com")
for key, name, folder, prefix, capture, preset in SETS:
    src = f"/samples/{folder}"
    if not os.path.isdir(src):
        print(f"skipped {name}: no photos at ~/bakeoff-data/photogrammetry/{folder}")
        continue
    path = f"projects/{P}/folders/{key}"
    put("datasets", path, {"projectId": P, "name": name, "dataType": "rgb"})
    photos = sorted(f for f in os.listdir(src) if f.lower().endswith(".jpg") and (not prefix or f.startswith(prefix)))
    for i, f in enumerate(photos):
        k = f"images/projects/{P}/{key}/{f}"
        s3_put(k, open(f"{src}/{f}", "rb").read(), "image/jpeg")
        put("images", f"{P}-{key}-{i}", {"projectId": P, "assetId": ASSET, "domain": "example.com", "folderPath": path, "fileUrl": k, "fileName": f,
                                         "type": "image/jpeg", "deleted": False})
    s, d = api(tok, "POST", f"/inspections/{P}/reconstructions", {"dataSet": path, "preset": preset, "capture": capture, "title": name.split(" (")[0]})
    print(f"{name}: {len(photos)} photos, build {'queued' if s == 200 else 'refused'} ({d})")
print("Open http://localhost:4200/dashboard/assets/sample-photogrammetry/models (the builds run one at a time)")
