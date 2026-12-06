"""Checks of the layout engine on made-up plants (make_plant.py). Run in the service image:

    docker compose run --rm --no-deps --entrypoint "" -v "$PWD/../services/plant-layout:/app" plant-layout python tests/test_layout.py
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.dirname(__file__))
from layout import build, extract, georef  # noqa: E402
from make_plant import ORIGIN_L93, make  # noqa: E402

results = []


def check(what, ok):
    results.append(bool(ok))
    print(("  PASS  " if ok else "  FAIL  ") + what)


def plant(**kw):
    d = tempfile.mkdtemp()
    p = os.path.join(d, "plant.dxf")
    truth = make(p, **kw)
    return extract.extract(p), truth


print("Blocks, metres")
ex, truth = plant()
check(f"units from the header ({ex['units']['name']})", ex["units"]["name"] == "metres" and not ex["units"]["inferred"])
top = ex["sizes"][0]
check(f"the module size comes first ({top['long']} × {top['short']}, {top['count']})", top["moduleLike"] and abs(top["long"] - 2.0) < 0.01 and top["count"] == truth["modules"])
check(f"the fence is not a module ({len(ex['sizes'])} sizes)", all(s["moduleLike"] for s in ex["sizes"][:1]) and not any(s["long"] > 100 for s in ex["sizes"] if s["moduleLike"]))
check(f"layer hint L93 ({ex['hints']})", "L93" in ex["hints"])
b = build.build(ex)
s = b["summary"]
check(f"modules, rows, stations ({s['modules']}, {s['rows']}, {s['stations']} by {s['stationsFrom']})",
      s["modules"] == truth["modules"] and s["rows"] == truth["rows"] and s["stations"] == truth["stations"] and s["stationsFrom"] == "layer")
check(f"each row has both tables ({s['modulesPerRow']})", s["modulesPerRow"] == {truth["perRow"]: truth["rows"]})
check(f"tables split at the drive gap ({s['tables']})", s["tables"] == 2 * truth["rows"])
ids = [m["id"] for m in b["modules"]]
check(f"IDs unique and by the default pattern ({s['sample']})", len(set(ids)) == len(ids) and s["sample"][0] == "ST1-T001-M01")
# row 1 of station 1 is the westernmost column's northern tracker, module 1 its north end
st1 = [m for m in b["modules"] if m["station"] == "ST1"]
first = next(m for m in st1 if m["id"] == "ST1-T001-M01")
check("row 1 is the north-west tracker, module 1 its north end",
      abs(first["x"] - min(m["x"] for m in st1)) < 0.01 and abs(first["y"] - max(m["y"] for m in st1)) < 0.01)
r2 = next(m for m in st1 if m["id"] == "ST1-T002-M01")
check("row 2 is south of row 1 in the same column", abs(r2["x"] - first["x"]) < 0.01 and r2["y"] < first["y"] - 20)
r3 = next(m for m in st1 if m["id"] == "ST1-T003-M01")
check("row 3 is the next column east", abs(r3["x"] - first["x"] - 5.5) < 0.01)
last = next(m for m in st1 if m["id"] == f"ST1-T001-M{truth['perRow']:02d}")
check("the last module of a row is its south end, past the drive gap", last["y"] < first["y"] - 24)
custom = build.build(ex, {"pattern": "{station}/{row}/{module}"})
check(f"a custom pattern ({custom['summary']['sample'][0]})", custom["summary"]["sample"][0] == "ST1/1/1")
nost = build.build(ex, {"stations": "none"})
check(f"no stations: named without them ({nost['summary']['sample'][0]})", nost["summary"]["sample"][0] == "T001-M01" and nost["summary"]["stations"] == 0)

print("Plain outlines, millimetres without units in the header")
ex2, truth2 = plant(plain=True, units="mm")
import ezdxf  # noqa: E402
d = tempfile.mkdtemp()
p = os.path.join(d, "nounits.dxf")
make(p, plain=True, units="mm")
doc = ezdxf.readfile(p)
doc.header["$INSUNITS"] = 0
doc.saveas(p)
ex3 = extract.extract(p)
check(f"millimetres from the header ({ex2['units']['name']})", ex2["units"]["name"] == "millimetres")
check(f"millimetres inferred from the module size ({ex3['units']['name']}, inferred {ex3['units']['inferred']})",
      ex3["units"]["name"] == "millimetres" and ex3["units"]["inferred"])
b3 = build.build(ex3)
check(f"same plant ({b3['summary']['modules']} modules, {b3['summary']['rows']} rows)", b3["summary"]["modules"] == truth2["modules"] and b3["summary"]["rows"] == truth2["rows"])
check("positions in metres", abs(min(m["x"] for m in b3["modules"]) - ORIGIN_L93[0]) < 0.01)

print("Labels")
ex4, _ = plant(labels="text")
b4 = build.build(ex4)
lab = b4["labels"]
check(f"row labels found beside the rows ({lab['rowsLabelled']} of {b4['summary']['rows']}, samples {lab['samples'][:3]})",
      lab["rowsLabelled"] == b4["summary"]["rows"] and lab["rowsUnique"])
check(f"station labels noticed ({lab['stationLabels']})", lab["stationLabels"] == ["ST 1", "ST 2", "ST 3"])
b4b = build.build(ex4, {"labels": {"rows": True}})
check(f"rows named from the labels ({b4b['summary']['sample'][0]})", b4b["summary"]["sample"][0] == "ST1.R01N-M01")
ex5, truth5 = plant(labels="attrib")
b5 = build.build(ex5, {"labels": {"rows": True}})
check(f"row labels from block attributes ({b5['labels']['rowsLabelled']} rows, {b5['labels']['rowsFrom']}, {b5['summary']['sample'][0]})",
      b5["labels"]["rowsLabelled"] == len(truth5["rowLabels"]) and b5["labels"]["rowsFrom"] == "attribute ROW" and b5["summary"]["sample"][0] == "S1-R01N-M01")
check(f"no warnings when labels are complete ({b5['warnings']})", not b5["warnings"])

print("Where it is")
cx = (ex["extents"][0] + ex["extents"][2]) / 2
cy = (ex["extents"][1] + ex["extents"][3]) / 2
ref = georef.transformer({"kind": "crs", "crs": "EPSG:2154"})(cx + 30, cy - 20)    # images a little off centre
c = georef.candidates((cx, cy), 200, ref, ex["hints"])
check(f"Lambert-93 first, from the reference and the hint ({[(x['crs'], x['distanceM']) for x in c[:3]]})", c and c[0]["crs"] == "EPSG:2154" and c[0]["hint"] and c[0]["distanceM"] < 100)
c2 = georef.candidates((cx, cy), 200, ref, [])
check(f"Lambert-93 found from the reference alone ({[x['crs'] for x in c2[:3]]})", any(x["crs"] == "EPSG:2154" for x in c2))
far = georef.candidates((cx, cy), 200, (100.0, 1.3), [])
check(f"nothing offered when the reference is elsewhere ({len(far)})", not far)
check("a geographic drawing is recognised", georef.looks_geographic([4.49, 48.43, 4.50, 48.44]) and not georef.looks_geographic(ex["extents"]))

ex6, _ = plant(local=True, hint="")
b6 = build.build(ex6)
m0 = b6["modules"][0]
mfar = max(b6["modules"], key=lambda m: m["x"] + m["y"])
truth_geo = {"kind": "crs", "crs": "EPSG:2154"}
to_ll = georef.transformer(truth_geo)
pts = [{"x": m["x"], "y": m["y"], "lon": to_ll(m["x"] + ORIGIN_L93[0], m["y"] + ORIGIN_L93[1])[0], "lat": to_ll(m["x"] + ORIGIN_L93[0], m["y"] + ORIGIN_L93[1])[1]} for m in (m0, mfar)]
g = georef.from_points(pts)
check(f"a local drawing placed by two points (scale {g['scale']}, rotation {g['rotation']}°)", abs(g["scale"] - 1) < 0.002 and abs(g["rotation"]) < 1.5)
mid = b6["modules"][len(b6["modules"]) // 2]
lon, lat = georef.transformer(g)(mid["x"], mid["y"])
tx, ty = georef.inverse(truth_geo)(lon, lat)
check(f"another module lands where it should ({abs(tx - mid['x'] - ORIGIN_L93[0]):.2f}, {abs(ty - mid['y'] - ORIGIN_L93[1]):.2f} m)",
      abs(tx - mid["x"] - ORIGIN_L93[0]) < 0.2 and abs(ty - mid["y"] - ORIGIN_L93[1]) < 0.2)
back = georef.inverse(g)(lon, lat)
check("and back again", abs(back[0] - mid["x"]) < 0.01 and abs(back[1] - mid["y"]) < 0.01)

print("Image footprints")
meta = {"GPSLatitude": f"{ref[1]}", "GPSLongitude": f"{ref[0]}", "GimbalPitchDegree": "-90", "RelativeAltitude": "+40.0",
        "GimbalYawDegree": "+0.0", "FocalLength": "13.5 mm", "FocalLengthIn35mmFormat": "58 mm"}
pose = georef.image_pose(meta, 640, 512)
check(f"ground size per pixel from the 35 mm equivalent ({pose['gsd'] * 100:.2f} cm)", abs(pose["gsd"] - 0.0364) < 0.002)
fp = georef.footprint(pose, 640, 512, georef.inverse(truth_geo))
w = abs(fp[1][0] - fp[0][0])
check(f"footprint 640 px wide, north up ({w:.1f} m)", abs(w - 640 * pose["gsd"]) < 0.5 and fp[0][1] > fp[3][1])
dms = georef.image_pose({"GPSLatitude": "48 deg 25' 55.05\" N", "GPSLongitude": "4 deg 30' 9.26\" E"}, 640, 512)
check(f"DMS GPS read ({dms['lat']:.5f}, {dms['lon']:.5f})", abs(dms["lat"] - 48.43196) < 1e-4 and abs(dms["lon"] - 4.50257) < 1e-4)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
