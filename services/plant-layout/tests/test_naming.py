"""Checks of numbering and naming (layout/naming.py) on a made-up plant (make_plant.py: 3 stations, each 6 columns of
two trackers, north and south, of 24 modules). Run in the service image:

    docker compose run --rm --no-deps --entrypoint "" -v "$PWD/../services/plant-layout:/app" plant-layout python tests/test_naming.py
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.dirname(__file__))
from layout import build, extract  # noqa: E402
from make_plant import make  # noqa: E402

results = []


def check(what, ok):
    results.append(bool(ok))
    print(("  PASS  " if ok else "  FAIL  ") + what)


d = tempfile.mkdtemp()
make(os.path.join(d, "plant.dxf"))
ex = extract.extract(os.path.join(d, "plant.dxf"))
base = build.build(ex)
by_id = {m["id"]: m for m in base["modules"]}
pos = lambda i: [by_id[i]["x"], by_id[i]["y"]]                       # noqa: E731
st1 = [m for m in base["modules"] if m["station"] == "ST1"]
west, east = min(m["x"] for m in st1), max(m["x"] for m in st1)
north, south = max(m["y"] for m in st1), min(m["y"] for m in st1)


def mod(b, id_):
    return next((m for m in b["modules"] if m["id"] == id_), None)


print("Numbering")
b = build.build(ex, {"numbering": {"ew": "e-w"}})
m = mod(b, "ST1-T001-M01")
check("east to west: row 1 is the north-east tracker", abs(m["x"] - east) < 0.01 and abs(m["y"] - north) < 0.01)
b = build.build(ex, {"numbering": {"ns": "s-n"}})
m = mod(b, "ST1-T001-M01")
check("south to north: row 1 is the south-west tracker (module 1 still at its north end)", abs(m["x"] - west) < 0.01 and m["y"] < north - 40)
b = build.build(ex, {"numbering": {"snake": True}})
t3, t4 = mod(b, "ST1-T003-M01"), mod(b, "ST1-T004-M01")
check("snaking: the second column runs south to north (row 3 south, row 4 north)", t3["y"] < t4["y"] and abs(t3["x"] - t4["x"]) < 0.01)
b = build.build(ex, {"numbering": {"scope": "plant"}})
check(f"through the plant: station 2 carries on from 13 ({mod(b, 'ST2-T013-M01') is not None})", mod(b, "ST2-T013-M01") is not None and mod(b, "ST2-T001-M01") is None)
b = build.build(ex, {"numbering": {"rowStart": 101, "moduleStart": 0}})
check("starting numbers (rows from 101, modules from 0)", mod(b, "ST1-T101-M00") is not None and mod(b, "ST1-T101-M23") is not None)
b = build.build(ex, {"numbering": {"moduleFrom": "end"}})
m1, m24 = mod(b, "ST1-T001-M01"), mod(b, "ST1-T001-M24")
check("modules from the south end", m1["y"] < m24["y"])
check("the numbering used is reported", b["summary"]["numbering"]["moduleFrom"] == "end")

print("Strings")
pat = "{station}-T{row:03}-S{string}-M{smodule:02}"
b = build.build(ex, {"strings": {"size": 12}, "pattern": pat})
check(f"strings of 12: two per row ({b['summary']['strings']})", b["summary"]["strings"] == 2 * 36)
check("named by string", mod(b, "ST1-T001-S1-M01") is not None and mod(b, "ST1-T001-S2-M12") is not None and mod(b, "ST1-T001-S2-M13") is None)
check("rows keep their IDs", b["rows"][0]["id"].startswith("ST1-T"))
s1 = mod(b, "ST1-T001-S1-M01")["string"]
check("each module knows its string", b["strings"][s1] == "ST1-T001-S1")
b = build.build(ex, {"pattern": pat})
check("a string pattern without strings is warned about", any("strings, but none are set" in w for w in b["warnings"]))
b = build.build(ex, {"strings": {"size": 12}, "pattern": pat,
                     "edits": [{"op": "string", "at": [pos(f"ST1-T004-M{i:02d}") for i in range(1, 6)]}]})
check(f"a drawn string of 5, then strings of 12 ({len([s for s in b['strings'] if s.startswith('ST1-T004-')])} in that row)",
      [s for s in b["strings"] if s.startswith("ST1-T004-")] == ["ST1-T004-S1", "ST1-T004-S2", "ST1-T004-S3"]
      and mod(b, "ST1-T004-S1-M05") is not None and mod(b, "ST1-T004-S1-M06") is None and mod(b, "ST1-T004-S3-M07") is not None)

print("Edits")
b = build.build(ex, {"edits": [{"op": "renumber-rows", "at": [pos("ST1-T001-M01"), pos("ST1-T003-M05")], "start": 50}]})
check("two rows renumbered from 50, in the order given", abs(mod(b, "ST1-T050-M01")["x"] - by_id["ST1-T001-M01"]["x"]) < 0.01 and mod(b, "ST1-T051-M01") is not None)
check("the edit is listed", b["summary"]["edits"][0]["text"] == "2 rows renumbered from 50")
b = build.build(ex, {"edits": [{"op": "row-id", "at": pos("ST1-T002-M10"), "id": "X9"}]})
check("a row renamed: its modules follow", mod(b, "X9-M01") is not None and mod(b, "X9-M24") is not None and mod(b, "ST1-T002-M01") is None)
b = build.build(ex, {"edits": [{"op": "module-id", "at": pos("ST1-T001-M05"), "id": "ST1-T001-M105", "continue": True}]})
check("a module named and its row carried on from it", mod(b, "ST1-T001-M105") is not None and mod(b, "ST1-T001-M124") is not None
      and mod(b, "ST1-T001-M04") is not None and mod(b, "ST1-T001-M05") is None)
check("its summary", "and the next 19 in its row" in b["summary"]["edits"][0]["text"])
b = build.build(ex, {"edits": [{"op": "module-id", "at": pos("ST1-T001-M05"), "id": "SPECIAL", "continue": True}]})
check("carrying on needs a number at the end", any("doesn't end in a number" in w for w in b["warnings"]) and mod(b, "SPECIAL") is not None)
b = build.build(ex, {"edits": [{"op": "ids", "map": [[*pos("ST2-T005-M01"), "INV2-A-001"], [*pos("ST2-T005-M02"), "INV2-A-002"], [9e9, 9e9, "NOWHERE"]]}]})
check("IDs from a list", mod(b, "INV2-A-001") is not None and mod(b, "INV2-A-002") is not None)
check("one not found, and said so", b["summary"]["edits"][0]["missing"] == 1 and any("no longer in the layout" in w for w in b["warnings"]))
b = build.build(ex, {"edits": [{"op": "renumber-rows", "at": [pos("ST1-T003-M01")], "start": 1}]})
check("renumbering into an existing number is warned about", any("repeated" in w for w in b["warnings"]))
moved = [x + 0.05 for x in pos("ST1-T002-M10")]
b = build.build(ex, {"edits": [{"op": "row-id", "at": moved, "id": "Y1"}]})
check("edits find modules a few centimetres away", mod(b, "Y1-M01") is not None)
xy = lambda i: {"x": by_id[i]["x"], "y": by_id[i]["y"]}                # noqa: E731  (as stored in Firestore)
b = build.build(ex, {"edits": [{"op": "row-id", "at": xy("ST1-T002-M10"), "id": "Z7"},
                               {"op": "ids", "map": [{**xy("ST3-T001-M01"), "id": "FROM-LIST"}]}]})
check("positions as {x, y} (how Firestore keeps them)", mod(b, "Z7-M01") is not None and mod(b, "FROM-LIST") is not None)
b = build.build(ex, {"pattern": "{station}-{module}"})
check("a pattern without a row token falls back to the default", any("needs a row" in w for w in b["warnings"]) and mod(b, "ST1-T001-M01") is not None)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
