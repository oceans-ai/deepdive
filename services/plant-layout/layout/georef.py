"""Where a layout is on the ground.

A DXF rarely says which coordinate system it is in (no geolocation object; its latitude/longitude header fields
are usually AutoCAD's defaults), and the same numbers can be valid in several systems. So: the systems whose area
of use contains a reference point (the asset's location, or the GPS of its inspection images) are tried, and those
that put the drawing at the reference are offered, best first, with hints from layer names (L93, UTM31, ...).
A drawing in local coordinates is placed by two or more control points (drawing x, y ↔ latitude, longitude).

    geo = {kind: 'crs', crs: 'EPSG:2154'}
        | {kind: 'points', lat0, lon0, a, b, tx, ty, residual}   similarity from drawing metres to a local
                                                                  azimuthal equidistant frame at (lat0, lon0)
"""
import math
import re

from pyproj import CRS, Geod, Transformer
from pyproj.aoi import AreaOfInterest
from pyproj.database import query_crs_info
from pyproj.enums import PJType

GEOD = Geod(ellps="WGS84")
HINT_CODES = {"L93": "EPSG:2154", "LAMB93": "EPSG:2154", "LAMBERT93": "EPSG:2154", "RGF93": "EPSG:2154", "OSGB": "EPSG:27700",
              "BNG": "EPSG:27700", "RDNEW": "EPSG:28992"}


def _to_lonlat(crs):
    return Transformer.from_crs(crs, 4326, always_xy=True)


def transformer(geo):
    """A function (x, y) metres in the drawing → (lon, lat)."""
    if geo["kind"] == "crs":
        t = _to_lonlat(geo["crs"])
        return lambda x, y: t.transform(x, y)
    aeqd = Transformer.from_crs(CRS.from_proj4(f"+proj=aeqd +lat_0={geo['lat0']} +lon_0={geo['lon0']} +datum=WGS84 +units=m"), 4326, always_xy=True)
    a, b, tx, ty = geo["a"], geo["b"], geo["tx"], geo["ty"]
    return lambda x, y: aeqd.transform(a * x - b * y + tx, b * x + a * y + ty)


def inverse(geo):
    """A function (lon, lat) → (x, y) metres in the drawing."""
    if geo["kind"] == "crs":
        t = Transformer.from_crs(4326, geo["crs"], always_xy=True)
        return lambda lon, lat: t.transform(lon, lat)
    aeqd = Transformer.from_crs(4326, CRS.from_proj4(f"+proj=aeqd +lat_0={geo['lat0']} +lon_0={geo['lon0']} +datum=WGS84 +units=m"), always_xy=True)
    a, b, tx, ty = geo["a"], geo["b"], geo["tx"], geo["ty"]
    k = a * a + b * b

    def f(lon, lat):
        u, v = aeqd.transform(lon, lat)
        u, v = u - tx, v - ty
        return (a * u + b * v) / k, (-b * u + a * v) / k
    return f


def looks_geographic(extents):
    x0, y0, x1, y1 = extents
    return -180 <= x0 <= 180 and -180 <= x1 <= 180 and -90 <= y0 <= 90 and -90 <= y1 <= 90 and (x1 - x0) < 1 and (y1 - y0) < 1


def candidates(centre, size_m, reference, hints, limit=6):
    """Coordinate systems that put the drawing's centre (metres) at the reference (lon, lat), best first:
    [{crs, name, distanceM, hint, deprecated}]. Without a reference, only those named by hints."""
    cx, cy = centre
    tried = {}
    codes = [HINT_CODES[h] for h in hints if h in HINT_CODES]
    for h in hints:
        m = re.fullmatch(r"UTM(\d{1,2})([NS]?)", h)
        if m:
            codes.append(f"EPSG:{(32700 if m.group(2) == 'S' else 32600) + int(m.group(1))}")
    hinted_codes = set(codes)
    if reference:
        lon, lat = reference
        infos = query_crs_info(pj_types=PJType.PROJECTED_CRS, area_of_interest=AreaOfInterest(lon, lat, lon, lat))
        codes += [f"{i.auth_name}:{i.code}" for i in infos if i.auth_name == "EPSG"]
    out = []
    for code in dict.fromkeys(codes):
        try:
            crs = CRS.from_user_input(code)
            if crs.axis_info and crs.axis_info[0].unit_name not in ("metre", "meter"):
                continue
            lon2, lat2 = _to_lonlat(crs).transform(cx, cy)
        except Exception:
            continue
        if not (math.isfinite(lon2) and math.isfinite(lat2)):
            continue
        d = GEOD.inv(reference[0], reference[1], lon2, lat2)[2] if reference else None
        tried[code] = (crs, lon2, lat2, d)
    near = max(2000.0, size_m)
    for code, (crs, lon2, lat2, d) in tried.items():
        hinted = code in hinted_codes
        if reference and d > near and not hinted:
            continue
        out.append({"crs": code, "name": crs.name, "distanceM": round(d) if d is not None else None, "hint": hinted,
                    "deprecated": bool(getattr(crs, "is_deprecated", False)), "lonlat": [round(lon2, 6), round(lat2, 6)]})
    # one per place: systems that put the drawing within a metre of each other are the same answer
    out.sort(key=lambda c: (c["deprecated"], not c["hint"], c["distanceM"] if c["distanceM"] is not None else 1e12, int(c["crs"].split(":")[1])))
    kept = []
    for c in out:
        if any(GEOD.inv(c["lonlat"][0], c["lonlat"][1], k["lonlat"][0], k["lonlat"][1])[2] < 1.0 for k in kept):
            continue
        kept.append(c)
    return kept[:limit]


def from_points(points):
    """Place a local drawing by control points [{x, y, lat, lon}] (x, y in metres): the best rotation, scale and
    shift (two points fix it; more are fitted by least squares, the residual says how well they agree)."""
    if len(points) < 2:
        raise ValueError("At least two control points are needed")
    lat0, lon0 = points[0]["lat"], points[0]["lon"]
    fwd = Transformer.from_crs(4326, CRS.from_proj4(f"+proj=aeqd +lat_0={lat0} +lon_0={lon0} +datum=WGS84 +units=m"), always_xy=True)
    src = [(p["x"], p["y"]) for p in points]
    dst = [fwd.transform(p["lon"], p["lat"]) for p in points]
    n = len(src)
    mx, my = sum(p[0] for p in src) / n, sum(p[1] for p in src) / n
    mu, mv = sum(p[0] for p in dst) / n, sum(p[1] for p in dst) / n
    sxx = sum((x - mx) ** 2 + (y - my) ** 2 for x, y in src)
    if sxx <= 0:
        raise ValueError("The control points are at the same place in the drawing")
    a = sum((x - mx) * (u - mu) + (y - my) * (v - mv) for (x, y), (u, v) in zip(src, dst)) / sxx
    b = sum((x - mx) * (v - mv) - (y - my) * (u - mu) for (x, y), (u, v) in zip(src, dst)) / sxx
    tx, ty = mu - (a * mx - b * my), mv - (b * mx + a * my)
    res = [math.hypot(a * x - b * y + tx - u, b * x + a * y + ty - v) for (x, y), (u, v) in zip(src, dst)]
    return {"kind": "points", "lat0": lat0, "lon0": lon0, "a": a, "b": b, "tx": tx, "ty": ty,
            "scale": round(math.hypot(a, b), 5), "rotation": round(math.degrees(math.atan2(b, a)), 3),
            "residual": round(max(res), 3) if n > 2 else None, "points": points}


# ---------- images on the layout ----------

def _num(v):
    if v is None:
        return None
    s = str(v)[:100]                                 # an EXIF value: short; bounded so the patterns stay fast
    m = re.match(r"\s*([\d.]+) deg ([\d.]+)' ([\d.]+)\"\s*([NSEW])?", s)
    if m:
        x = float(m.group(1)) + float(m.group(2)) / 60 + float(m.group(3)) / 3600
        return -x if m.group(4) in ("S", "W") else x
    m = re.search(r"[-+]?\d+(?:\.\d+)?", s)
    return float(m.group(0)) if m else None


def image_pose(meta, width, height):
    """GPS, height above ground, heading and ground size of a nadir image from its metadata, or None."""
    lat, lon = _num(meta.get("GPSLatitude")), _num(meta.get("GPSLongitude"))
    if lat is None or lon is None:
        return None
    if str(meta.get("GPSLatitudeRef", "")).upper().startswith("S") and lat > 0:
        lat = -lat
    if str(meta.get("GPSLongitudeRef", "")).upper().startswith("W") and lon > 0:
        lon = -lon
    pitch = _num(meta.get("GimbalPitchDegree"))
    alt = _num(meta.get("RelativeAltitude"))
    yaw = _num(meta.get("GimbalYawDegree"))
    if yaw is None:
        yaw = _num(meta.get("FlightYawDegree"))
    pose = {"lat": lat, "lon": lon, "nadir": pitch is not None and pitch <= -80, "alt": alt, "yaw": yaw}
    f = _num(meta.get("FocalLength"))
    f35 = _num(meta.get("FocalLengthIn35mmFormat"))
    if alt and f and f35 and width and height:
        # pixel pitch from the 35 mm equivalent: the sensor diagonal is 43.27 mm / crop factor
        diag_mm = 43.27 * f / f35
        pose["gsd"] = alt * (diag_mm / math.hypot(width, height)) / f
    elif alt and meta.get("FOV") and width:
        pose["gsd"] = 2 * alt * math.tan(math.radians(_num(meta["FOV"]) / 2)) / width
    return pose


def footprint(pose, width, height, inv):
    """The four ground corners of a nadir image in drawing metres (top left, clockwise), from GPS and heading."""
    if not (pose.get("nadir") and pose.get("gsd") and pose.get("yaw") is not None):
        return None
    x, y = inv(pose["lon"], pose["lat"])
    # the grid's north differs from true north away from a projection's central meridian
    x2, y2 = inv(pose["lon"], pose["lat"] + 0.001)
    th = math.radians(pose["yaw"]) + math.atan2(x2 - x, y2 - y)
    g = pose["gsd"]
    out = []
    for u, v in ((0, 0), (width, 0), (width, height), (0, height)):
        right, up = (u - width / 2) * g, (height / 2 - v) * g
        out.append([round(x + right * math.cos(th) + up * math.sin(th), 3), round(y - right * math.sin(th) + up * math.cos(th), 3)])
    return out
