"""The library profiles' measurement limits (the timeline plan, step B3, 2026-11-13): screening values only where the
standards a profile references give a common one, every item a draft for industry experts to review. `basis` says what
a limit is informed by; never a claim of compliance. Most limits belong to the asset itself (a tag's minimum required
thickness, a site's design scour depth): organisations and tags set those (functions/src/limits.ts).

    python3 dev/seed/b3_limits.py      # then dev/seed/publish_profiles.py
"""
import json, os

LIB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "profiles", "library")


def lim(key, limit, warn, basis, relative=False):
    out = {"key": key, "limit": limit, "warn": warn, "basis": basis, "draft": True}
    if relative:
        out["relativeTo"] = "nominal"
    return out


CP = lim("cpPotential", -800, -850, "Informed by DNV-RP-B401 and ISO 15589-2: steel in seawater is protected at −800 mV vs Ag/AgCl or more negative; "
         "warn at −850 mV.")
WALL = lim("wallThickness", 80, 90, "Screening only: 80 % of nominal (warn at 90 %). Set each tag's minimum required thickness "
           "(informed by fitness-for-service assessment, API 579-1 / DNV-RP-F101).", relative=True)
LOSS = lim("metalLoss", 20, 10, "Screening only: 20 % metal loss (warn at 10 %); corroded pipe and members are assessed case by case "
           "(informed by DNV-RP-F101 and API 579-1).")
GROWTH = lim("marineGrowth", 100, 75, "Set to the structure's design marine growth allowance (informed by ISO 19901-9 and DNV-RP-C205); "
             "100 mm is a placeholder.")
BURIAL = lim("burialDepth", 0.6, 1.0, "Set to the route's target burial from its burial assessment (informed by DNV-RP-0360 and DNV-RP-F116); "
             "0.6 m (warn at 1.0 m) is a placeholder.")

LIMITS = {
    "offshore-jacket": [CP, WALL, LOSS, GROWTH],
    "offshore-substation": [CP, WALL, LOSS, GROWTH],
    "offshore-riser": [CP, WALL, LOSS, GROWTH],
    "subsea-structure": [CP, WALL, LOSS, GROWTH],
    "subsea-pipeline": [CP, WALL, LOSS, BURIAL],
    "subsea-cable": [BURIAL],
    "wind-turbine": [CP, WALL, LOSS, GROWTH],
    "floating-wind-turbine": [CP, WALL, LOSS, GROWTH],
}

for name in sorted(os.listdir(LIB)):
    if not name.endswith(".json"):
        continue
    path = os.path.join(LIB, name)
    p = json.load(open(path))
    if p["key"] in LIMITS:
        p["limits"] = LIMITS[p["key"]]
        with open(path, "w") as f:
            json.dump(p, f, indent=2, ensure_ascii=False)
            f.write("\n")
        print(p["key"], len(p["limits"]), "limits")
