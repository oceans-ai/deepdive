"""PV plant layouts from DXF drawings or map files: KMZ, KML, zipped shapefiles (layout/: extract, vector, build, georef).

    POST /analyse/ { layoutId, layout, settings?, images, asset }     signed by the platform API (service_auth.py)
    POST /lonlat/  { geo, points: [[x, y]] } → { points: [[lon, lat]] }   signed: tags' places from the layout
        Reads layout.source.path (the uploaded DXF or map file; read once, its extract kept beside it), finds the modules, rows
        and stations, names them, works out where the drawing is (or uses settings.geo) and draws the asset's nadir
        images on it. Writes the draft (plant-layouts/{id}/draft.json) and returns the analysis; the platform API
        (functions/src/api/plantlayouts.ts) checks access, sends the records needed (the layout, the asset's images
        with GPS: {id, projectId, file, meta, w, h}, the asset's position) and writes the result. The service reads
        and writes no records of its own.

settings: layout/build.py's (numbering, strings and edits: layout/naming.py), plus
          geo: {kind: 'crs', crs} | {kind: 'points', points: [{x, y, lat, lon}]}.
A confirmed layout read again (other names, say) gets a new draft to review; confirming it makes the next version.
"""
import json
import math
import os
import tempfile
import traceback

from flask import Flask, jsonify, make_response, request

import files
from service_auth import signed_by_api
from layout import build, extract, georef, vector


app = Flask(__name__)
# called only by the platform API (signed calls), never by a browser: no CORS

MAX_IMAGES = 1500
MAX_FOOTPRINTS = 400


class UserError(Exception):
    pass


def _fail(code, message):
    return make_response({"success": False, "data": {"message": message}}, code)


@app.route("/health", methods=["GET"])
def health():
    return jsonify({"ok": True})


@app.route("/lonlat/", methods=["POST"])
def lonlat():
    """Drawing coordinates (metres, in the layout's system) to longitude and latitude: { geo, points: [[x, y]] } →
    { points: [[lon, lat]] }. For tags placed on a georeferenced plant layout (functions/src/environment/tag-places.ts)."""
    if not signed_by_api(request):
        return _fail(403, "Only the platform API may call this")
    body = request.get_json(force=True) or {}
    geo, pts = body.get("geo"), body.get("points") or []
    if not isinstance(geo, dict) or geo.get("kind") not in ("crs", "points") or not isinstance(pts, list) or len(pts) > 200000:
        return _fail(400, "geo (the layout's) and up to 200,000 points [x, y]")
    try:
        f = georef.transformer(geo)
        out = []
        for p in pts:
            lon, lat = f(float(p[0]), float(p[1]))
            out.append([round(lon, 7), round(lat, 7)] if math.isfinite(lon) and math.isfinite(lat) else None)
        return jsonify({"points": out}), 200
    except Exception as e:
        print(f"Coordinates: {e}")
        return _fail(422, f"Those coordinates can't be turned into places ({e.__class__.__name__})")


@app.route("/analyse/", methods=["POST"])
def analyse():
    if not signed_by_api(request):                   # it trusts the call's records and paths: the API's only
        return _fail(403, "Only the platform API may call this")
    body = request.get_json(force=True) or {}
    layout_id, rec = body.get("layoutId"), body.get("layout")
    if not layout_id or not isinstance(rec, dict):
        return _fail(400, "A layout is required")
    settings = body.get("settings") or rec.get("settings") or {}
    try:
        result, extract_path = _analyse(layout_id, rec, settings, body.get("images") or [], body.get("asset") or {})
        return jsonify({"success": True, "analysis": result, "settings": settings, "extractPath": extract_path}), 200
    except UserError as e:
        return _fail(422, str(e))
    except Exception as e:
        traceback.print_exc()
        return _fail(500, f"The drawing could not be read ({e.__class__.__name__})")


def _extract_of(layout_id, rec):
    """The drawing's extract, read from the DXF the first time and kept."""
    path = f"plant-layouts/{layout_id}/extract.json"
    if rec.get("extractPath") == path and files.exists(path):
        return json.loads(files.read(path))
    src = (rec.get("source") or {}).get("path")
    if not src:
        raise UserError("The drawing has not been uploaded")
    with tempfile.TemporaryDirectory() as d:
        local = os.path.join(d, "layout.dxf")
        files.download(src, local)
        with open(local, "rb") as f:
            head = f.read(2048)
        if head.startswith(b"AC10"):
            raise UserError("This is a DWG file: export it from your CAD tool as DXF and upload that")
        if vector.looks_like(local):
            # a map file (KMZ, KML, zipped shapefile): the same extract, in metres in the UTM zone it is in
            try:
                ex = vector.extract(local)
            except vector.MapFileError as e:
                raise UserError(str(e))
            except Exception as e:
                raise UserError(f"This map file could not be read ({e.__class__.__name__})")
        else:
            try:
                ex = extract.extract(local)
            except Exception as e:
                raise UserError(f"This file could not be read as a DXF drawing ({e.__class__.__name__})")
    files.write(path, json.dumps(ex), "application/json")
    return ex


def _analyse(layout_id, rec, settings, sent_images, asset):
    ex = _extract_of(layout_id, rec)
    if georef.looks_geographic(ex["extents"]):
        raise UserError("The drawing is in latitude and longitude: export it in a projected coordinate system (metres)")
    b = build.build(ex, settings)
    if not b["modules"]:
        raise UserError(b["warnings"][0] if b["warnings"] else "No modules were found in the drawing")
    xs = [m["x"] for m in b["modules"]]
    ys = [m["y"] for m in b["modules"]]
    centre = ((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2)
    size_m = math.hypot(max(xs) - min(xs), max(ys) - min(ys))

    images, reference = _reference(sent_images, asset)
    cands = georef.candidates(centre, size_m, reference["lonlat"] if reference else None, ex["hints"])
    geo, geo_auto = None, False
    g = settings.get("geo")
    if g and g.get("kind") == "crs" and g.get("crs"):
        geo = {"kind": "crs", "crs": g["crs"]}
    elif g and g.get("kind") == "points":
        try:
            geo = georef.from_points(g.get("points") or [])
        except ValueError as e:
            raise UserError(str(e))
    elif ex.get("crs"):
        geo, geo_auto = {"kind": "crs", "crs": ex["crs"]}, True       # a map file: its own coordinate system, exactly
    elif cands and (cands[0]["distanceM"] is None or cands[0]["distanceM"] <= max(2000, size_m)):
        geo, geo_auto = {"kind": "crs", "crs": cands[0]["crs"]}, True

    footprints, placed = [], None
    if geo:
        to_ll = georef.transformer(geo)
        inv = georef.inverse(geo)
        lon, lat = to_ll(*centre)
        placed = {"lonlat": [round(lon, 6), round(lat, 6)], "images": len(images), "imagesOver": 0}
        if reference:
            placed["distanceM"] = round(georef.GEOD.inv(reference["lonlat"][0], reference["lonlat"][1], lon, lat)[2])
        pad = 30.0
        for im in images:
            x, y = inv(im["pose"]["lon"], im["pose"]["lat"])
            if not (min(xs) - pad <= x <= max(xs) + pad and min(ys) - pad <= y <= max(ys) + pad):
                continue                  # images elsewhere (another site, or the flight to it) are not drawn
            placed["imagesOver"] += 1
            if len(footprints) < MAX_FOOTPRINTS:
                fp = georef.footprint(im["pose"], im["w"], im["h"], inv)
                if fp:
                    footprints.append({"imageId": im["id"], "projectId": im["projectId"], "file": im["file"], "pts": fp})

    ox, oy = math.floor(min(xs)), math.floor(min(ys))
    station_index = {s["key"]: i for i, s in enumerate(b["stations"])}
    draft = {
        "origin": [ox, oy], "angle": b["angle"], "moduleSize": b["moduleSize"],
        "stations": [{"key": s["key"], "name": s["name"]} for s in b["stations"]],
        "rows": [[r["id"], station_index.get(r["station"], 0), r["number"], r["u0"], r["u1"], r["v0"], r["v1"]] for r in b["rows"]],
        "modules": [[m["id"], m["row"], m["index"], round(m["x"] - ox, 3), round(m["y"] - oy, 3), m["string"]] for m in b["modules"]],
        "strings": b["strings"],
        "footprints": [{**f, "pts": [[round(p[0] - ox, 2), round(p[1] - oy, 2)] for p in f["pts"]]} for f in footprints],
        "geo": geo,
    }
    draft_path = f"plant-layouts/{layout_id}/draft.json"
    files.write(draft_path, json.dumps(draft, separators=(",", ":")), "application/json")

    s = b["summary"]
    s["modulesPerRow"] = {str(k): v for k, v in s["modulesPerRow"].items()}
    return {
        "units": ex["units"], "hints": ex["hints"], "layerCount": len(ex["layers"]),
        "sizes": [{**z, "layers": [{"name": n, "count": c} for n, c in list(z["layers"].items())[:8]]} for z in ex["sizes"][:8]],
        "summary": s, "stations": b["stations"], "labels": b["labels"], "warnings": b["warnings"],
        "moduleSize": b["moduleSize"], "angle": b["angle"],
        "crs": {"candidates": cands, "reference": reference, "geo": _geo_record(geo), "auto": geo_auto, "placed": placed},
        "draftPath": draft_path, "footprints": len(footprints),
    }, f"plant-layouts/{layout_id}/extract.json"


def _geo_record(geo):
    """The location as stored on the record (no nested arrays: Firestore doesn't take them)."""
    if not geo:
        return None
    if geo["kind"] == "crs":
        return {"kind": "crs", "crs": geo["crs"]}
    out = {k: v for k, v in geo.items() if k != "points"}
    out["points"] = [{k: p[k] for k in ("x", "y", "lat", "lon")} for p in geo["points"]]
    return out


def _reference(sent, asset):
    """The asset's inspection images with GPS (nadir ones first) and where they are; else the asset's own position."""
    images = []
    for im in sent[:MAX_IMAGES]:
        w, h = int(im.get("w") or 0), int(im.get("h") or 0)
        pose = georef.image_pose(im.get("meta") or {}, w, h)
        if pose:
            images.append({"id": im.get("id"), "projectId": im.get("projectId"), "file": im.get("file") or "", "pose": pose, "w": w, "h": h})
    images.sort(key=lambda i: not i["pose"].get("nadir"))
    if images:
        lon = sorted(i["pose"]["lon"] for i in images)[len(images) // 2]
        lat = sorted(i["pose"]["lat"] for i in images)[len(images) // 2]
        return images, {"source": "images", "lonlat": [lon, lat], "images": len(images)}
    lat, lon = georef._num(asset.get("latitude")), georef._num(asset.get("longitude"))
    if lat is not None and lon is not None and (lat or lon):
        return [], {"source": "asset", "lonlat": [lon, lat]}
    return [], None


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5006)))
