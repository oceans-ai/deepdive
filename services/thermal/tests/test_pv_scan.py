"""The PV thermography scan (utils/pv_scan.py) on a made-up flight: rows of separate modules (40 x 24 px, 40 °C) on
cooler ground, one image per case. Run in the service's image:

    docker compose -f dev/docker-compose.yml run --rm --no-deps --entrypoint "" thermal-process python tests/test_pv_scan.py
"""
import os
import sys

import cv2
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from utils.pv_scan import scan  # noqa: E402

W, H, MW, MH = 320, 256, 40, 24
rng = np.random.default_rng(7)
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def flight_image(base=40.0, edit=None):
    """Rows of six touching modules (frames 1 px, 1 K cooler) on speckled ground."""
    t = 30.0 + cv2.GaussianBlur(rng.normal(0, 3.0, (H, W)).astype(np.float32), (0, 0), 0.7)   # speckled ground
    modules = []
    for row in range(4):
        for col in range(6):
            x, y = 20 + col * MW, 30 + row * (MH + 20)
            t[y:y + MH, x:x + MW] = base + rng.normal(0, 0.25, (MH, MW))
            t[y:y + MH, x] -= 1.0                                    # frame line between modules
            modules.append((x, y))
    if edit:
        edit(t, modules)
    return t


def hot_cell(dt):
    def f(t, m):
        x, y = m[7]
        t[y + 10:y + 13, x + 18:x + 21] += dt
    return f


def substring(t, m):
    x, y = m[8]
    t[y:y + 8, x + 2:x + MW - 2] += 5.0                          # a third of the module, along its length


def module(t, m):
    x, y = m[9]
    t[y:y + MH, x:x + MW] += 6.0


def two_modules(t, m):
    for k in (14, 15):
        x, y = m[k]
        t[y:y + MH, x:x + MW] += 6.0


def gradient(t, m):
    x, y = m[10]
    t[y:y + MH, x:x + MW] += np.linspace(0, 5, MW)[None, :]       # smooth, no step


maps = [
    {"id": "cell25", "map": flight_image(edit=hot_cell(25)), "takenAt": "10:00:00"},
    {"id": "cell12", "map": flight_image(edit=hot_cell(12)), "takenAt": "10:00:05"},
    {"id": "substring", "map": flight_image(edit=substring), "takenAt": "10:00:10"},
    {"id": "module", "map": flight_image(edit=module), "takenAt": "10:00:15"},
    {"id": "string", "map": flight_image(edit=two_modules), "takenAt": "10:00:20"},
    {"id": "gradient", "map": flight_image(edit=gradient), "takenAt": "10:00:25"},
    {"id": "cloud", "map": flight_image(base=46.0), "takenAt": "10:00:30"},
    {"id": "clean", "map": flight_image(), "takenAt": "10:00:35"},
    {"id": "clean2", "map": flight_image(), "takenAt": "10:00:40"},
]

print("With irradiance recorded (800 W/m²)")
r = scan(maps, {}, irradiance=800)
im, sm = r["images"], r["summary"]
one = lambda k: im[k]["findings"][0] if len(im[k]["findings"]) == 1 else {}
check(f"module surface found and module size estimated ({sm['modulePx']} px, expected {MW * MH})", sm["modulePx"] and abs(sm["modulePx"] - MW * MH) < 0.2 * MW * MH)
check(f"reference from normal modules ({im['clean']['reference']} °C)", abs(im["clean"]["reference"] - 40) < 0.5)
c = one("cell25")
check(f"hot cell +25 K → projected {c.get('deltaTProjected')} K, replace, level 3", c.get("pattern") == "cell" and c.get("action") == "replace" and c.get("level") == 3
      and abs(c["deltaTProjected"] - c["deltaT"] * 1.25) < 0.05)
c = one("cell12")
check(f"heated cells +12 K → {c.get('deltaTProjected')} K projected, monitor, level 1", c.get("pattern") == "cell" and c.get("action") == "monitor" and c.get("level") == 1)
c = one("substring")
check(f"substring stripe → bypass diode ({c.get('pattern')}, {c.get('action')})", c.get("pattern") == "substring" and c.get("action") == "replace-diode" and c.get("classKey") == "bypass-diode")
c = one("module")
check(f"whole module warmer → check wiring ({c.get('pattern')})", c.get("pattern") == "module" and c.get("action") == "check-wiring")
pats = sorted(f["pattern"] for f in im["string"]["findings"])
check(f"two modules in series → string ({pats})", pats and set(pats) == {"string"})
check(f"smooth gradient of 5 K left out as natural ({len(im['gradient']['findings'])} findings)", not im["gradient"]["findings"])
check(f"cloud pass: reference jump flagged ({im['cloud']['flags']})", any("conditions may have changed" in f for f in im["cloud"]["flags"]) and not im["cloud"]["findings"])
check("clean images: nothing", not im["clean"]["findings"] and not im["clean2"]["findings"] and not im["clean"]["flags"])
# the module each abnormality is on (for a module classifier's crop): module 7 is row 1, column 1
mod = (r["images"]["cell25"]["findings"] or [{}])[0].get("module") or {}
want = [20 + MW, 30 + MH + 20, 20 + 2 * MW, 30 + 2 * MH + 20]
check(f"the hot cell's module outlined ({mod.get('box')}, expected about {want})", mod.get("box") and all(abs(a - b) <= 3 for a, b in zip(mod["box"], want)))
check("and kept with the measured candidates", any(c.get("module") for c in r["images"]["cell25"]["candidates"]))
check(f"summary counts {sm['counts']}", sm["counts"].get("replace") == 1 and sm["counts"].get("monitor") == 1 and sm["counts"].get("check-wiring") in (2, 3))

print("Without irradiance")
r2 = scan(maps, {}, irradiance=None)
c = r2["images"]["cell12"]["findings"][0] if r2["images"]["cell12"]["findings"] else {}
check(f"not projected, said so ({r2['summary']['flags'][:1]})", c.get("deltaTProjected") is None and r2["summary"]["irradianceSource"] == "not recorded"
      and any("not recorded" in f for f in r2["summary"]["flags"]))
print("Low irradiance and profile settings")
r3 = scan(maps, {"rules": {"cell": {"bands": [{"min": 30, "action": "replace", "level": 3}], "class": "hot-spot"}}}, irradiance=500)
check("below 600 W/m² flagged", any("below the recommended minimum" in f for f in r3["summary"]["flags"]))
check("the profile's own band applies (30 K)", [f["action"] for f in r3["images"]["cell25"]["findings"]] == ["replace"] and not r3["images"]["cell12"]["findings"])

print("Modules cooler than the ground (hot gravel)")
def warm_ground(edit=None):
    t = flight_image(edit=edit)
    ground = np.ones_like(t, bool)
    for x, y in [(20 + c * MW, 30 + r * (MH + 20)) for r in range(4) for c in range(6)]:
        ground[y:y + MH, x:x + MW] = False
    t[ground] += 18.0                                             # ground about 48 °C, modules 40 °C
    return t
cold = [{"id": f"g{i}", "map": warm_ground(edit=hot_cell(25) if i == 0 else substring if i == 1 else None), "takenAt": f"11:00:{i:02d}"} for i in range(6)]
r4 = scan(cold, {}, irradiance=900)
check(f"modules found on the cooler side ({r4['summary']['modulePx']} px, reference {r4['images']['g2']['reference']} °C)",
      r4["summary"]["modulePx"] and abs(r4["images"]["g2"]["reference"] - 40) < 0.5)
check("a hot cell inside a module is still found", [f["pattern"] for f in r4["images"]["g0"]["findings"]] == ["cell"])
# an edge stripe nearer the ground's temperature than the modules' can't be told from the ground by temperature alone
check("and the summary says edge defects may be missed without a layout", any("cooler than their surroundings" in f for f in r4["summary"]["flags"]))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
