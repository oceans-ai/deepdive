"""Checks of map-file layouts (layout/vector.py): a made-up plant (make_plant.py) written as a DXF in Lambert-93, then
as a KMZ and a KML (latitude and longitude, folders per layer, named points) and as a zipped shapefile (in Lambert-93,
with its .prj): each read gives the DXF's modules, rows and stations, placed where the DXF is. Run in the service image:

    docker compose run --rm --no-deps --entrypoint "" -v "$PWD/../services/plant-layout:/app" plant-layout python tests/test_vector.py
"""
import io
import math
import os
import sys
import tempfile
import zipfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.dirname(__file__))
import ezdxf  # noqa: E402
import shapefile  # noqa: E402
from pyproj import CRS, Transformer  # noqa: E402
from layout import build, extract, georef, vector  # noqa: E402
from make_plant import make  # noqa: E402

results = []


def check(what, ok):
    results.append(bool(ok))
    print(("  PASS  " if ok else "  FAIL  ") + what)


d = tempfile.mkdtemp()
dxf_path = os.path.join(d, "plant.dxf")
truth = make(dxf_path, plain=True, labels="text")
doc = ezdxf.readfile(dxf_path)
walked = []
extract._walk(list(doc.modelspace()), None, -1, 0, walked)
outlines = [(layer, extract._corners(e)) for e, layer, _ in walked if extract._corners(e)]
labels = [(layer, *extract._text_of(e)) for e, layer, _ in walked if e.dxftype() in ("TEXT", "MTEXT") and extract._text_of(e)]
to_ll = Transformer.from_crs(2154, 4326, always_xy=True)


def kml_text():
    folders = {}
    for layer, pts in outlines:
        ring = " ".join(f"{lon:.8f},{lat:.8f},0" for lon, lat in (to_ll.transform(x, y) for x, y in pts + [pts[0]]))
        folders.setdefault(layer, []).append(f"<Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>{ring}</coordinates>"
                                             f"</LinearRing></outerBoundaryIs></Polygon></Placemark>")
    for layer, text, x, y in labels:
        lon, lat = to_ll.transform(x, y)
        folders.setdefault(layer, []).append(f"<Placemark><name>{text}</name><Point><coordinates>{lon:.8f},{lat:.8f},0</coordinates></Point></Placemark>")
    body = "".join(f"<Folder><name>{name}</name>{''.join(items)}</Folder>" for name, items in folders.items())
    return f'<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Made-up plant</name>{body}</Document></kml>'


kml = os.path.join(d, "plant.kml")
open(kml, "w").write(kml_text())
kmz = os.path.join(d, "plant.kmz")
with zipfile.ZipFile(kmz, "w") as z:
    z.writestr("doc.kml", kml_text())

shp_zip = os.path.join(d, "plant-shp.zip")
shp, shx, dbf = io.BytesIO(), io.BytesIO(), io.BytesIO()
w = shapefile.Writer(shp=shp, shx=shx, dbf=dbf, shapeType=shapefile.POLYGON)
w.field("LAYER", "C", 40)
for layer, pts in outlines:
    w.poly([[*pts, pts[0]]])
    w.record(layer)
w.close()
with zipfile.ZipFile(shp_zip, "w") as z:
    z.writestr("plant/modules.shp", shp.getvalue())
    z.writestr("plant/modules.shx", shx.getvalue())
    z.writestr("plant/modules.dbf", dbf.getvalue())
    z.writestr("plant/modules.prj", CRS.from_epsg(2154).to_wkt("WKT1_ESRI"))

base = build.build(extract.extract(dxf_path), {})
bx = [m["x"] for m in base["modules"]]
by = [m["y"] for m in base["modules"]]
centre_ll = to_ll.transform((min(bx) + max(bx)) / 2, (min(by) + max(by)) / 2)
print(f"DXF: {len(base['modules'])} modules, {len(base['rows'])} rows, {len(base['stations'])} stations (truth {truth['modules']} / {truth['rows']})")

for name, path, kind in (("KMZ", kmz, "kmz"), ("KML", kml, "kml"), ("Shapefile (Lambert-93, .prj)", shp_zip, "shapefile")):
    print(name)
    check(f"recognised as {kind} ({vector.looks_like(path)})", vector.looks_like(path) == kind)
    ex = vector.extract(path)
    b = build.build(ex, {})
    check(f"in metres in its UTM zone ({ex['crs']}, hint {ex['hints']})", ex["crs"] == "EPSG:32631" and ex["units"]["scale"] == 1.0)
    check(f"modules as the DXF's ({len(b['modules'])} of {len(base['modules'])}), module-sized ({ex['sizes'][0]['long']} x {ex['sizes'][0]['short']} m)",
          len(b["modules"]) == len(base["modules"]) == truth["modules"] and ex["sizes"][0]["moduleLike"])
    check(f"rows and stations as the DXF's ({len(b['rows'])} rows, {len(b['stations'])} stations)",
          len(b["rows"]) == len(base["rows"]) and len(b["stations"]) == len(base["stations"]))
    xs = [m["x"] for m in b["modules"]]
    ys = [m["y"] for m in b["modules"]]
    lon, lat = georef.transformer({"kind": "crs", "crs": ex["crs"]})((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2)
    off = georef.GEOD.inv(lon, lat, *centre_ll)[2]
    check(f"placed where the DXF is ({off:.2f} m apart)", off < 0.5)
    if kind != "shapefile":
        check(f"its named points kept as texts ({len(ex['texts'])} of {len(labels)})", len(ex["texts"]) == len(labels) and len(labels) > 0)

print("Refused")
bad = os.path.join(d, "nothing.zip")
with zipfile.ZipFile(bad, "w") as z:
    z.writestr("readme.txt", "no map here")
check(f"a ZIP with no map file isn't taken for one ({vector.looks_like(bad)})", vector.looks_like(bad) is None)
noprj = os.path.join(d, "noprj.zip")
with zipfile.ZipFile(shp_zip) as src, zipfile.ZipFile(noprj, "w") as z:
    for n in src.namelist():
        if not n.endswith(".prj"):
            z.writestr(n, src.read(n))
try:
    vector.extract(noprj)
    check("a projected shapefile without its .prj: refused", False)
except vector.MapFileError as e:
    check(f"a projected shapefile without its .prj: refused ({e})", ".prj" in str(e))

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
