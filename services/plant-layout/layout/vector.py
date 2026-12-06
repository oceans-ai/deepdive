"""Reading a plant layout from map files: KMZ or KML (Google Earth and GIS exports), or a zipped shapefile (.shp with
its .dbf, .shx and .prj). They give the same extract as a DXF drawing (extract.py), so modules, rows, stations and
names are found the same way (build.py, naming.py).

Map files are in a known coordinate system (KML: latitude and longitude; a shapefile: its .prj), so the layout is
projected into the UTM zone at its centre and placed exactly: the extract carries that system (`crs`), which the
analysis uses instead of guessing.

    looks_like(path) -> 'kmz' | 'kml' | 'shapefile' | None
    extract(path)    -> the extract (see extract.py), in metres in `crs`, plus `crs` and `format`

Layers are the KML folders (or the document) a shape is in, or a shapefile's layer field (else its file name). A shape's name (a KML
placemark's, or a shapefile's name/label field) is a text at its centre; named points are texts where they are.
"""
import io
import math
import os
import zipfile
import xml.etree.ElementTree as ET

from pyproj import CRS, Transformer

from layout import extract as dxf

MAX_SHAPES = 400000
NAME_FIELDS = ("name", "label", "title", "id", "module", "text", "nom", "naam", "bezeichnung")
# a field giving each shape's layer (CAD exports keep the DXF layer here): stations are found from layer names
LAYER_FIELDS = ("layer", "layername", "cad_layer", "folder", "group", "station", "calque", "ebene")


class MapFileError(Exception):
    """A map file that can't be read as a layout (the message is for the person who uploaded it)."""


def looks_like(path):
    with open(path, "rb") as f:
        head = f.read(4096)
    if head.startswith(b"PK"):
        try:
            names = [n.lower() for n in zipfile.ZipFile(path).namelist()]
        except zipfile.BadZipFile:
            return None
        if any(n.endswith(".kml") for n in names):
            return "kmz"
        if any(n.endswith(".shp") for n in names):
            return "shapefile"
        return None
    text = head.lstrip(b"\xef\xbb\xbf").lstrip().lower()
    if text.startswith(b"<?xml") or text.startswith(b"<kml"):
        return "kml" if b"<kml" in head.lower() else None
    return None


# ---------------------------------------------------------------------------------------------------------- KML

def _local(tag):
    return tag.rsplit("}", 1)[-1]


def _coords(text):
    pts = []
    for tok in (text or "").split():
        parts = tok.split(",")
        if len(parts) >= 2:
            try:
                pts.append((float(parts[0]), float(parts[1])))
            except ValueError:
                pass
    return pts


def _kml_shapes(root):
    """(rings, points): rings [(layer, name, [(lon, lat)...])], points [(layer, name, lon, lat)]."""
    rings, points = [], []

    def walk(el, layer):
        tag = _local(el.tag)
        if tag in ("Folder", "Document"):
            name = next((c.text for c in el if _local(c.tag) == "name" and c.text), None)
            inner = f"{layer}/{name.strip()}" if (layer and name) else (name.strip() if name else layer)
            for c in el:
                walk(c, inner)
            return
        if tag == "Placemark":
            name = next((c.text.strip() for c in el if _local(c.tag) == "name" and c.text), "")
            for g in el.iter():
                t = _local(g.tag)
                if t == "outerBoundaryIs":
                    for c in g.iter():
                        if _local(c.tag) == "coordinates":
                            rings.append((layer or "layout", name, _coords(c.text)))
                elif t == "LineString":
                    for c in g:
                        if _local(c.tag) == "coordinates":
                            pts = _coords(c.text)
                            if len(pts) >= 4 and math.dist(pts[0], pts[-1]) < 1e-9:
                                rings.append((layer or "layout", name, pts))
                elif t == "Point":
                    for c in g:
                        if _local(c.tag) == "coordinates":
                            pts = _coords(c.text)
                            if pts and name:
                                points.append((layer or "layout", name, *pts[0]))
            return
        for c in el:
            walk(c, layer)

    walk(root, None)
    return rings, points


def _read_kml(data):
    try:
        root = ET.fromstring(data)
    except ET.ParseError as e:
        raise MapFileError(f"The KML could not be read ({e})")
    return _kml_shapes(root)


# ---------------------------------------------------------------------------------------------------- shapefile

def _read_shapefiles(zf):
    """Every shapefile in the ZIP: (rings, points, crs) in the files' own coordinate system."""
    import shapefile                                             # pyshp
    names = zf.namelist()
    shps = [n for n in names if n.lower().endswith(".shp") and not os.path.basename(n).startswith("._")]
    rings, points, crs = [], [], None
    for shp in shps:
        stem = shp[:-4]
        part = {ext: next((n for n in names if n.lower() == (stem + ext).lower()), None) for ext in (".dbf", ".shx", ".prj")}
        if not part[".dbf"]:
            raise MapFileError(f"{os.path.basename(shp)} has no .dbf beside it in the ZIP")
        if part[".prj"]:
            this = CRS.from_wkt(zf.read(part[".prj"]).decode("utf-8", "replace"))
            if crs is not None and this != crs:
                raise MapFileError("The shapefiles in the ZIP are in different coordinate systems: export them in one")
            crs = this
        layer = os.path.basename(stem)
        r = shapefile.Reader(shp=io.BytesIO(zf.read(shp)), dbf=io.BytesIO(zf.read(part[".dbf"])),
                             shx=io.BytesIO(zf.read(part[".shx"])) if part[".shx"] else None)
        fields = [f[0] for f in r.fields[1:]]
        name_at = next((i for i, f in enumerate(fields) if f.lower() in NAME_FIELDS), None)
        layer_at = next((i for i, f in enumerate(fields) if f.lower() in LAYER_FIELDS), None)
        for sr in r.iterShapeRecords():
            s = sr.shape
            name = str(sr.record[name_at]).strip() if name_at is not None and sr.record[name_at] not in (None, "") else ""
            in_layer = str(sr.record[layer_at]).strip() if layer_at is not None and sr.record[layer_at] not in (None, "") else layer
            if s.shapeType in (shapefile.POLYGON, shapefile.POLYGONZ, shapefile.POLYGONM, shapefile.POLYLINE, shapefile.POLYLINEZ, shapefile.POLYLINEM):
                starts = list(s.parts) + [len(s.points)]
                for a, b in zip(starts, starts[1:]):
                    ring = [(p[0], p[1]) for p in s.points[a:b]]
                    if len(ring) >= 4 and math.dist(ring[0], ring[-1]) < 1e-9:
                        rings.append((in_layer, name, ring))
            elif s.shapeType in (shapefile.POINT, shapefile.POINTZ, shapefile.POINTM) and name and s.points:
                points.append((in_layer, name, s.points[0][0], s.points[0][1]))
            if len(rings) > MAX_SHAPES:
                raise MapFileError("The file has too many shapes for a plant layout")
    return rings, points, crs


# ------------------------------------------------------------------------------------------------------- common

def _utm(lon, lat):
    zone = int((lon + 180) // 6) + 1
    return f"EPSG:{32600 + zone if lat >= 0 else 32700 + zone}", f"UTM{zone}{'N' if lat >= 0 else 'S'}"


def extract(path):
    kind = looks_like(path)
    if kind == "kml":
        with open(path, "rb") as f:
            rings, points = _read_kml(f.read())
        source = CRS.from_epsg(4326)
    elif kind in ("kmz", "shapefile"):
        zf = zipfile.ZipFile(path)
        if kind == "kmz":
            doc = next(n for n in zf.namelist() if n.lower().endswith(".kml"))
            rings, points = _read_kml(zf.read(doc))
            source = CRS.from_epsg(4326)
        else:
            rings, points, source = _read_shapefiles(zf)
            if source is None:
                sample = [p for _, _, r in rings[:50] for p in r] or [(p[2], p[3]) for p in points[:50]]
                if sample and all(-180 <= x <= 180 and -90 <= y <= 90 for x, y in sample):
                    source = CRS.from_epsg(4326)
                else:
                    raise MapFileError("The shapefile has no .prj (its coordinate system): add it to the ZIP")
    else:
        raise MapFileError("This is not a KMZ, KML or zipped shapefile")
    if not rings:
        raise MapFileError("No closed shapes (module outlines) were found in the file")

    to_ll = Transformer.from_crs(source, 4326, always_xy=True)
    xs = [p[0] for _, _, r in rings for p in r]
    ys = [p[1] for _, _, r in rings for p in r]
    lon0, lat0 = to_ll.transform((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2)
    crs, hint = _utm(lon0, lat0)
    to_m = Transformer.from_crs(source, crs, always_xy=True)

    rects, texts, layers = [], [], set()
    for layer, name, ring in rings:
        layers.add(layer)
        mx, my = to_m.transform([p[0] for p in ring], [p[1] for p in ring])
        pts = list(zip(mx, my))
        r = dxf._rect(pts)
        if r:
            rects.append([*r, layer, -1])
        if name and len(texts) < dxf.MAX_TEXTS:
            texts.append({"text": name[:120], "x": sum(mx[:-1]) / (len(mx) - 1), "y": sum(my[:-1]) / (len(my) - 1),
                          "kind": "text", "layer": layer, "top": -1})
    for layer, name, x, y in points:
        layers.add(layer)
        if len(texts) < dxf.MAX_TEXTS:
            px, py = to_m.transform(x, y)
            texts.append({"text": name[:120], "x": px, "y": py, "kind": "text", "layer": layer, "top": -1})

    units = {"code": 6, "name": "metres", "scale": 1.0, "inferred": False}
    classes = dxf._size_classes(rects, 1.0)
    rx = [r[0] for r in rects] or [0]
    ry = [r[1] for r in rects] or [0]
    return {
        "units": units,
        "extents": [min(rx), min(ry), max(rx), max(ry)],
        "layers": sorted(layers),
        "rects": [[round(r[0], 4), round(r[1], 4), round(r[2], 4), round(r[3], 4), round(r[4], 3), r[5], r[6]]
                  for r in rects if dxf._class_kept(r, 1.0, classes)],
        "sizes": classes,
        "texts": texts,
        "hints": [hint],
        "crs": crs,
        "format": kind,
    }
