"""QR codes for location labels (functions/src/api/drawings.ts qrLabels):
a made-up drawing and 3D model of a demo asset, with labels:

  - a ZIP with a QR code (PNG) per label, each code its label's title (decoded back), kept on the drawing or model
    (qrZip, qrStatus success) and downloadable from its link;
  - two labels with the same title: one code; none: refused; someone who can't change the asset: refused.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" mcr.microsoft.com/playwright/python:v1.49.0-noble \\
      bash -c "apt-get -qq update >/dev/null && apt-get -qq install -y libzbar0 >/dev/null && pip install -q requests boto3 'psycopg[binary]==3.2.3' pyzbar pillow && python /smoke/qr_labels_smoke.py"
"""
import io, json, sys, time, zipfile
sys.path.insert(0, "/smoke")
import requests, psycopg
from PIL import Image
from pyzbar.pyzbar import decode
from stack import api, sign_in

DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
ASSET = "demo-turbine-b07"
RUN = f"qr{int(time.time()) % 100000}"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def put(kind, id, data):
    DB.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data", (kind, id, json.dumps(data)))


DRAWING, MODEL, EMPTY = f"{RUN}-drawing", f"{RUN}-model", f"{RUN}-empty"
put("technical-drawing", DRAWING, {"assetId": ASSET, "fileName": "made-up.dxf", "fileUrl": "technical-drawing/made-up.dxf"})
put("models", MODEL, {"assetId": ASSET, "title": "Made-up model"})
put("models", EMPTY, {"assetId": ASSET, "title": "Made-up model, no labels"})
put("labels", f"technical-drawing/{DRAWING}/annotations/labels", {"label": [{"id": "a", "title": "Row 4 / String B"}, {"id": "b", "title": "Inverter 2"},
                                                                       {"id": "c", "title": "Inverter 2"}]})
put("labels", f"models/{MODEL}/annotations/labels", {"label": [{"id": "a", "title": "Blade A root"}, {"id": "b", "title": "Nacelle"}]})
owner, client = sign_in("tester@example.com"), sign_in("client@client.example")
try:
    for holder, id, want in (("drawings", DRAWING, {"Row 4 / String B", "Inverter 2"}), ("models", MODEL, {"Blade A root", "Nacelle"})):
        print(holder)
        s, r = api(owner, "POST", f"/{holder}/{id}/qr-labels")
        check(f"made ({s}: {r.get('count')} codes)", s == 200 and r.get("count") == len(want))
        z = zipfile.ZipFile(io.BytesIO(requests.get(r["link"], timeout=30).content))
        read = {decode(Image.open(io.BytesIO(z.read(n))))[0].data.decode() for n in z.namelist()}
        check(f"downloaded: {sorted(z.namelist())}, the codes read back as the titles", read == want and all(n.startswith("QR_") and n.endswith(".png") for n in z.namelist()))
        rec = DB.execute("select data from records where kind = %s and id = %s", ("technical-drawing" if holder == "drawings" else "models", id)).fetchone()[0]
        check(f"kept on the record ({rec.get('qrStatus')}, {rec.get('qrZip')})", rec.get("qrStatus") == "success" and rec.get("qrZip", "").endswith(".zip"))
    s, r = api(owner, "POST", f"/models/{EMPTY}/qr-labels")
    check(f"no labels: refused ({s}: {r.get('message')})", s == 400)
    s, r = api(client, "POST", f"/models/{MODEL}/qr-labels")
    check(f"someone who can't change the asset: refused ({s})", s in (403, 404))
finally:
    for kind, id in (("technical-drawing", DRAWING), ("models", MODEL), ("models", EMPTY), ("labels", f"technical-drawing/{DRAWING}/annotations/labels"),
                     ("labels", f"models/{MODEL}/annotations/labels")):
        DB.execute("delete from records where kind = %s and id = %s", (kind, id))
print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
