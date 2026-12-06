"""A photogrammetry model levelled from the turbine fitted through its cameras (functions/src/api/turbine-models.ts
levelFromFit; viewer3d dd-model-viewer `level`), on made-up records and files:

  - a made-up photogrammetry model tipped by a known turn (no GPS: its own frame), a made-up turbine visit placing its
    photos through it (T2), the service's report of the fit (frame.fromModel: that turn back, scaled and shifted);
  - the report levels the photogrammetry model: its `level` the true up in its tiles' frame (obj2tiles: x, -z, y), from
    that turbine;
  - a report for another job changes nothing; a model whose tiles' frame isn't known (not tiled by obj2tiles) isn't
    levelled.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "pip install -q requests boto3 numpy 'psycopg[binary]==3.2.3' && python /smoke/model_level_smoke.py"
"""
import hashlib, json, math, sys, time
sys.path.insert(0, "/smoke")
import numpy as np
import psycopg
import requests
from stack import API, PEOPLE, s3_delete_prefix, s3_put

PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
RUN = f"lv{int(time.time()) % 100000}"
ORG, A = "example.com", PEOPLE["tester@example.com"]
ASSET, PHOTO, PLAIN, VISIT = f"{RUN}-wtg", f"{RUN}-photo", f"{RUN}-plain", f"{RUN}-visit"
results = []
db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def turn(axis, deg):
    a = math.radians(deg); c, s = math.cos(a), math.sin(a)
    return {"x": np.array([[1, 0, 0], [0, c, -s], [0, s, c]]), "y": np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]), "z": np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])}[axis]


def report(model, token, job, fit_path):
    return requests.post(f"{API}/models/{model}/turbine/photos/report", json={
        "jobId": job, "token": token, "status": "ready", "path": f"models-source/{model}/cameras/cameras.json", "fitPath": fit_path, "count": 3,
        "spec": {"yaw": 10, "azimuth": 0}, "site": {"east": 0, "north": 0, "up": 0, "yawBias": 0}, "quality": {"photos": 3, "onModel": 3}}, timeout=30)


try:
    put("assets", ASSET, {"assetName": f"Made-up turbine {RUN}", "domain": ORG, "ownerOrg": ORG, "assetClass": "wind-turbine", "users": [A], "deleted": False})
    tiled = {"status": "ready", "engine": "obj2tiles", "format": "3dtiles", "entry": "tileset.json"}
    put("models", PHOTO, {"assetId": ASSET, "domain": ORG, "title": "Made-up flight (photogrammetry)", "deleted": False, "tiling": tiled,
                          "reconstruction": {"status": "ready"}})
    put("models", PLAIN, {"assetId": ASSET, "domain": ORG, "title": "Made-up upload", "deleted": False, "tiling": {**tiled, "engine": "mago"}})
    # the model's frame: the world tipped 35° about x and 20° about y; the fit maps it back (turbine z up), scaled and shifted
    R = turn("y", 20) @ turn("x", 35)                    # world to the model's frame
    true_up_model = R @ np.array([0, 0, 1.0])
    fromModel = np.eye(4); fromModel[:3, :3] = 42.0 * R.T; fromModel[:3, 3] = [3, -7, 1.5]
    fit_path = f"models-source/{VISIT}/cameras/turbine-fit.json"
    s3_put(fit_path, json.dumps({"frame": {"fromModel": fromModel.tolist()}}).encode(), "application/json")
    token = "made-up-token-" + RUN
    for mid, frm in ((VISIT, PHOTO), (f"{VISIT}2", PLAIN)):
        put("models", mid, {"assetId": ASSET, "domain": ORG, "kind": "turbine", "title": "Made-up turbine model", "deleted": False, "visitProject": f"{RUN}-p",
                            "turbine": {"spec": {"rotorDiameter": 110}}, "cameras": {"status": "queued", "jobId": f"{RUN}-job", "reportHash": hashlib.sha256(token.encode()).hexdigest(),
                                                                                    "align": {"modelId": frm, "title": "made up"}, "dataSet": f"projects/{RUN}-p/folders/f"}})

    r = report(VISIT, "not-the-token", f"{RUN}-job", fit_path)
    check(f"another job's report refused, nothing levelled ({r.status_code}, {(get('models', PHOTO) or {}).get('level')})", r.status_code == 403 and not (get("models", PHOTO) or {}).get("level"))
    r = report(VISIT, token, f"{RUN}-job", fit_path)
    lv = (get("models", PHOTO) or {}).get("level") or {}
    want = [true_up_model[0], -true_up_model[2], true_up_model[1]]        # the tiles' frame (obj2tiles)
    got = lv.get("up") or [0, 0, 0]
    check(f"the fit levels the photogrammetry model ({r.status_code}): up {[round(v, 3) for v in got]}, the true up {[round(v, 3) for v in want]}, from {lv.get('from')}",
          r.status_code == 200 and max(abs(a - b) for a, b in zip(got, want)) < 1e-4 and lv.get("from") == VISIT)
    s3_put(f"models-source/{VISIT}2/cameras/turbine-fit.json", json.dumps({"frame": {"fromModel": fromModel.tolist()}}).encode(), "application/json")
    r = report(f"{VISIT}2", token, f"{RUN}-job", f"models-source/{VISIT}2/cameras/turbine-fit.json")
    check(f"a model whose tiles' frame isn't known isn't levelled ({r.status_code}, {(get('models', PLAIN) or {}).get('level')})",
          r.status_code == 200 and not (get("models", PLAIN) or {}).get("level"))
finally:
    db.execute("delete from records where kind in ('models', 'assets') and id like %s", (f"{RUN}%",))
    for m in (VISIT, f"{VISIT}2"):
        try:
            s3_delete_prefix(f"models-source/{m}/")
        except Exception:
            pass

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
