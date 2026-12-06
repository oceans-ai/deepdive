import json
import concurrent.futures
import queue
import threading
import traceback
from flask import Flask, request, make_response, jsonify, Response
import time
import cv2
import numpy as np

from utils import temperature_map
from utils import pv_scan
from utils import layout_place
from utils import module_scan
from utils import visual_scan
from service_auth import signed_by_api
import files

# Called only by the platform API (signed calls, service_auth.py), never by a browser: no CORS, no sessions.
app = Flask(__name__)


# The camera models this service reads, by make
@app.route('/supported_cameras/', methods=['GET'])
def supported_cameras():
    return jsonify(temperature_map.supported_cameras()), 200


# ---------- long jobs: thousands of images ----------

class Prefetch:
    """Reads items ahead of their use, in threads (downloads are slow; the analysis would otherwise wait on each):
    get(key) gives a key's value, the next AHEAD keys in order already being read."""
    AHEAD = 8

    def __init__(self, keys, fetch):
        self.keys, self.fetch = list(keys), fetch
        self.pos = {k: i for i, k in enumerate(self.keys)}
        self.pool = concurrent.futures.ThreadPoolExecutor(self.AHEAD)
        self.futures, self.next = {}, 0

    def get(self, key):
        i = self.pos.get(key)
        if i is None:
            return self.fetch(key)
        self.next = max(self.next, i)
        while self.next < len(self.keys) and self.next <= i + self.AHEAD:
            k = self.keys[self.next]
            if k not in self.futures:
                self.futures[k] = self.pool.submit(self.fetch, k)
            self.next += 1
        f = self.futures.pop(key, None)
        return f.result() if f else self.fetch(key)

    def close(self):                                     # (Python 3.8: no cancel_futures)
        for f in self.futures.values():
            f.cancel()
        self.futures.clear()
        self.pool.shutdown(wait=False)


class LazyMap(dict):
    """An image's entry whose "map" is read only when asked for (so thousands of maps aren't held at once)."""
    def __init__(self, fields, load):
        super().__init__(fields)
        self._load = load

    def __getitem__(self, k):
        return self._load() if k == "map" else super().__getitem__(k)


class Refused(Exception):
    """A request the service can't do as asked (the message is for the person who asked)."""
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def respond(req_data, work, failure):
    """Runs work(progress) -> result for a request. The service reads and writes no records: how far a long job has
    got is told to the caller, which records it (functions/src/api/streamed.ts). With "stream": true the answer is
    lines of JSON: {"progress": text} (at most every 3 s), a blank line while quiet, and last {"status", ...answer};
    otherwise the answer alone."""
    def run(tell):
        try:
            return 200, {"success": True, **work(tell)}
        except Refused as e:
            return e.code, {"success": "False", "data": {"message": str(e)}}
        except Exception as e:
            traceback.print_exc()
            return 500, {"success": "False", "data": {"message": failure}}
    if not req_data.get("stream"):
        code, body = run(lambda text: None)
        return make_response(jsonify(body), code)
    q, last = queue.Queue(), [0.0]

    def tell(text):
        if time.time() - last[0] >= 3:
            last[0] = time.time()
            q.put(("progress", text))
    threading.Thread(target=lambda: q.put(("done", run(tell))), daemon=True).start()

    def lines():
        while True:
            try:
                kind, v = q.get(timeout=15)
            except queue.Empty:
                yield "\n"                                # a sign of life: proxies drop quiet connections
                continue
            if kind == "progress":
                yield app.json.dumps({"progress": v}) + "\n"
                continue
            code, body = v
            yield app.json.dumps({"status": code, **body}) + "\n"
            return
    return Response(lines(), mimetype="application/x-ndjson")


def signed_in():
    """None when the call comes from the platform API (signed: service_auth.py), else the response refusing it. The API
    has checked who asked (a Keycloak sign-in) and calls for its jobs too, which have no sign-in."""
    if not signed_by_api(request):
        return make_response({'success': 'False', 'data': {'message': "Only the platform API may call this"}}, 403)
    return None


def read_map(path, width, height):
    import numpy as np
    raw = files.read(path)
    a = np.frombuffer(raw, dtype="<i2").reshape(int(height), int(width)).astype(np.float32)
    a[a == temperature_map.NO_DATA] = np.nan
    return a / temperature_map.SCALE


# Visual scan of a data set's modules (utils/visual_scan.py): POST { layoutPath, images: [{ id, imageUrl, placement }],
# stream? } (functions/src/api/scans.ts sends it, for visual data sets placed on the plant layout); returns per-image
# findings (modules unlike their neighbours, for a person to classify) and a summary
@app.route('/visual_scan/', methods=['POST'])
def scan_visual():
    refused = signed_in()
    if refused:
        return refused
    req_data = request.get_json(force=True) or {}
    images = req_data.get("images") or []
    if not images or not req_data.get("layoutPath"):
        return make_response({'success': 'False', 'data': {'message': 'layoutPath and images are required'}}, 400)

    def work(tell):
        layout = json.loads(files.read(req_data["layoutPath"]))
        by_id = {im["id"]: im for im in images}
        placements = {im["id"]: im.get("placement") for im in images if im.get("placement")}

        def fetch(i):
            raw = files.fetch(by_id[i]["imageUrl"])      # a path (read from the store) or a link
            return cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
        order = [im["id"] for im in images if module_scan.usable(placements.get(im["id"]))]
        pf = Prefetch(order, fetch)
        try:
            return visual_scan.scan(images, placements, layout, lambda i: pf.get(i), progress=tell)
        finally:
            pf.close()
    return respond(req_data, work, 'The data set could not be scanned')


# PV thermography scan of a data set (utils/pv_scan.py): POST { images: [{ id, mapPath, width, height, takenAt, placement? }],
# settings?, irradiance?, wind?, layoutPath?, stream? } (functions/src/api/scans.ts sends it); returns per-image findings
# and a summary. With the plant layout and images placed on it, those are judged module by module (utils/module_scan.py)
@app.route('/pv_scan/', methods=['POST'])
def run_pv_scan():
    refused = signed_in()
    if refused:
        return refused
    req_data = request.get_json(force=True) or {}
    images = req_data.get("images") or []
    if not images:
        return make_response({'success': 'False', 'data': {'message': 'images are required'}}, 400)

    def work(tell):
        prefetchers = []
        try:
            by_id = {im["id"]: im for im in images}

            def lazy_maps(ids):
                pf = Prefetch(ids, lambda i: read_map(by_id[i]["mapPath"], by_id[i]["width"], by_id[i]["height"]))
                prefetchers.append(pf)
                return [LazyMap({"id": i, "takenAt": by_id[i].get("takenAt")}, (lambda i=i: pf.get(i))) for i in ids]
            ids = [im["id"] for im in sorted(images, key=lambda im: im.get("takenAt") or "")]
            placements = {im["id"]: im["placement"] for im in images if im.get("placement")}
            if req_data.get("layoutPath") and placements:
                layout = json.loads(files.read(req_data["layoutPath"]))
                placed_ids = [i for i in ids if module_scan.usable(placements.get(i))]
                extract = json.loads(files.read(req_data["extractPath"])) if req_data.get("extractPath") else None
                equipment = layout.get("equipment") or module_scan.equipment_from(extract, layout)
                result = module_scan.scan(lazy_maps(ids), placements, layout, req_data.get("settings") or {}, req_data.get("irradiance"),
                                          req_data.get("wind"), progress=tell, placed_maps=lazy_maps(placed_ids), equipment=equipment)
                result["summary"]["equipment"] = len(equipment)
                for im in result["images"].values():           # working values, not for the caller
                    im.pop("_view", None); im.pop("_modules", None)
                return result
            return pv_scan.scan(lazy_maps(ids), req_data.get("settings") or {}, req_data.get("irradiance"), req_data.get("wind"), progress=tell)
        finally:
            for pf in prefetchers:
                pf.close()
    return respond(req_data, work, 'The data set could not be scanned')


# Images of a data set placed on its asset's PV plant layout (utils/layout_place.py): POST { layoutPath, images: [{ id,
# width, height, metaData, takenAt, surface: 'thermal' (mapPath, mapWidth, mapHeight) | 'rgb' (imageUrl) | null }],
# adjust?: { dx, dy, turn } (the data set moved by hand), stream? } (functions/src/api/plantlayouts.ts sends it); returns
# each image's pose on the layout, how it was found and how sure it is, and each flight's GPS correction
@app.route('/place_on_layout/', methods=['POST'])
def place_on_layout():
    refused = signed_in()
    if refused:
        return refused
    req_data = request.get_json(force=True) or {}
    images = req_data.get("images") or []
    if not images or not req_data.get("layoutPath"):
        return make_response({'success': 'False', 'data': {'message': 'layoutPath and images are required'}}, 400)

    def work(tell):
        layout = json.loads(files.read(req_data["layoutPath"]))
        if not layout.get("geo"):
            raise Refused(422, 'The layout has no location')

        def fetch(i):
            im = by_id[i]
            if layout_place.surface_of(im) == "rgb":     # the image itself (its original, as the platform sends it)
                raw = files.fetch(im["imageUrl"])          # a path (read from the store) or a link
                return cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
            return read_map(im["mapPath"], im.get("mapWidth") or im["width"], im.get("mapHeight") or im["height"])
        by_id = {im["id"]: im for im in images}
        order = [im["id"] for fl in layout_place.flights(images) for im in fl if layout_place.surface_of(im)]
        pf = Prefetch(order, fetch)                      # read in the order the engine uses them, several ahead
        try:
            return layout_place.place(layout, images, lambda im: pf.get(im["id"]), adjust=req_data.get("adjust"), progress=tell)
        finally:
            pf.close()
    return respond(req_data, work, 'The images could not be placed on the layout')


# Temperature map of one image (utils/temperature_map.py): POST { imageId, image, cameraModel?, conditions? } (the
# platform API sends the image's record and its inspection's camera, and writes the thermal record returned:
# functions/src/api/temperatures.ts); writes the map file thermal/{imageId}.i16
@app.route('/temperature_map/', methods=['POST'])
def make_temperature_map():
    refused = signed_in()
    if refused:
        return refused
    req_data = request.get_json(force=True) or {}
    image_id = req_data.get("imageId")
    if not image_id or not isinstance(req_data.get("image"), dict):
        return make_response({'success': 'False', 'data': {'message': 'imageId and image are required'}}, 400)
    try:
        record = temperature_map.build(image_id, req_data["image"], req_data.get("cameraModel"), req_data.get("conditions"))
        record["at"] = record["at"].isoformat()
        return jsonify({"success": True, "thermal": record}), 200
    except ValueError as e:
        return make_response({'success': 'False', 'data': {'message': str(e)}}, 422)
    except Exception as e:
        print('Error:', e)
        return make_response({'success': 'False', 'data': {'message': 'The temperatures could not be read'}}, 500)
