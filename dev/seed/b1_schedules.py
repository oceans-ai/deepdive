"""The library profiles' inspection and maintenance schedules (the timeline plan, step B1, 2026-11-13): how often each kind
of data is due, drafted from the standards each profile references and from common practice, every item marked a draft
for industry experts to review (`draft: true`). Never a claim of compliance: `basis` says what the interval is informed
by. Profiles without inspection types get the ones their schedule needs (the new inspection form offers them too).

Writes profiles/library/*.json in place; then publish them (dev/seed/publish_profiles.py).

    python3 dev/seed/b1_schedules.py
"""
import json, os

LIB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "profiles", "library")


def t(key, title, summary, methods=("visual",), data=("rgb",)):
    return {"key": key, "title": title, "summary": summary, "methods": list(methods), "data": list(data)}


def insp(key, title, months, basis, types=None, methods=None):
    out = {"key": key, "title": title, "source": "inspection", "everyMonths": months, "basis": basis, "draft": True}
    if types: out["inspectionTypes"] = list(types)
    if methods: out["methods"] = list(methods)
    return out


def maint(key, title, months, basis):
    return {"key": key, "title": title, "source": "maintenance", "everyMonths": months, "basis": basis, "draft": True}


# inspection types for the profiles that had none
NEW_TYPES = {
    "atmospheric-storage-tank": [
        t("routine-visual", "Routine in-service visual", "The tank's outside walked round while it is in service: leaks, settlement, coating, appurtenances."),
        t("formal-external", "Formal external inspection", "A planned external inspection by a qualified inspector, with thickness readings where needed."),
        t("internal-inspection", "Internal inspection", "Out of service and cleaned: floor, shell and roof from inside, floor scanning, weld checks."),
    ],
    "pressure-vessel": [
        t("external-inspection", "External inspection", "The vessel's outside, supports, nozzles, insulation and coating, with thickness readings."),
        t("internal-inspection", "Internal inspection", "Opened and cleaned: walls, welds, internals and linings from inside."),
    ],
    "process-piping": [
        t("external-visual", "External visual inspection", "Piping walked: corrosion, insulation, supports, leaks, vibration, small-bore connections."),
        t("thickness-survey", "Thickness survey", "Ultrasonic thickness readings at the circuit's condition monitoring locations."),
    ],
    "offshore-substation": [
        t("topside-visual", "Topside visual inspection", "Decks, structure, coating, equipment and safety items above water."),
        t("thermal-electrical", "Thermal survey of electrical equipment", "Switchgear, transformers and cable terminations under load, with a thermal camera.",
          methods=("thermal", "visual"), data=("thermal", "rgb")),
        t("rov-foundation", "ROV foundation inspection", "Jacket or monopile below water, cathodic protection, scour and cable entries.", data=("rgb", "video")),
    ],
    "general-asset": [
        t("general-visual", "General visual inspection", "The asset looked over for damage, corrosion, wear and defects."),
    ],
}

# inspection types added to profiles that have some already (the schedule's items need them)
MORE_TYPES = {
    "wind-turbine": [t("tower-foundation-visual", "Tower and foundation visual", "Tower, flanges, bolts, door and foundation looked over, outside and in.")],
    "offshore-jacket": [t("above-water-visual", "Above-water visual", "Splash zone, topside legs and members above water: corrosion, coating, damage.")],
}

SCHEDULES = {
    "solar-pv-block": [
        insp("aerial-thermography", "Aerial thermography", 12, "Informed by IEC TS 62446-3 (periodic thermography of PV plants); yearly is common practice.",
             types=["aerial-thermography"]),
        insp("visual-inspection", "Visual inspection", 12, "Informed by IEC 62446-1 and IEC 62446-2 (maintenance of PV systems); yearly is common practice.",
             types=["visual-inspection"]),
        maint("preventive-maintenance", "Preventive maintenance", 12, "Informed by IEC 62446-2: scheduled maintenance of modules, mounting and electrical parts."),
        maint("vegetation", "Vegetation management", 6, "Common practice: shading by vegetation checked and cut each season."),
    ],
    "wind-turbine": [
        insp("drone-blade-inspection", "Blade inspection", 12, "Informed by DNV-ST-0376 (rotor blades) and IEC 61400-1; yearly blade inspection is common practice.",
             types=["drone-blade-inspection"]),
        insp("tower-foundation", "Tower and foundation visual", 12, "Informed by IEC 61400-1 and DNV-ST-0126 (support structures): periodic inspection of tower, flanges and foundation.",
             types=["tower-foundation-visual"]),
        maint("scheduled-service", "Scheduled service", 12, "The manufacturer's service schedule; yearly is common."),
    ],
    "floating-wind-turbine": [
        insp("drone-blade-inspection", "Blade inspection", 12, "Informed by DNV-ST-0376 (rotor blades); yearly blade inspection is common practice.", types=["drone-blade-inspection"]),
        insp("floater-above-water", "Floater above water", 12, "Informed by DNV-ST-0119 (floating wind structures): periodic inspection of hull and topside.", types=["floater-above-water"]),
        insp("rov-mooring", "Mooring and below water (ROV)", 12, "Informed by DNV-ST-0119 and DNV-OS-E301 (position mooring): periodic mooring inspection; intervals are set by the in-service plan.",
             types=["rov-mooring"]),
        maint("scheduled-service", "Scheduled service", 12, "The manufacturer's service schedule; yearly is common."),
    ],
    "offshore-jacket": [
        insp("rov-visual", "Underwater inspection (ROV)", 36, "Informed by ISO 19901-9 and API RP 2SIM (structural integrity management): risk-based, commonly 3 to 5 years.",
             types=["rov-visual"]),
        insp("above-water", "Above-water visual", 12, "Informed by ISO 19901-9: splash zone and above-water members inspected more often than below water.",
             types=["above-water-visual"]),
    ],
    "offshore-platform-topsides": [
        insp("gvi-topsides", "General visual inspection", 12, "Informed by ISO 19902 and ISO 19901-9: periodic topsides inspection; yearly is common.", types=["gvi-topsides"]),
        insp("drone-topsides", "Drone survey", 12, "Common practice for hard-to-reach structure (flare, legs, cranes).", types=["drone-topsides"]),
        insp("thermal-topsides", "Thermal survey", 12, "Common practice for electrical and process equipment; informed by the operator's inspection plan.", types=["thermal-topsides"]),
    ],
    "offshore-riser": [
        insp("riser-topside", "Topside and splash zone", 12, "Informed by DNV-RP-F206 (riser integrity management).", types=["riser-topside"]),
        insp("rov-riser", "Riser below water (ROV)", 24, "Informed by DNV-RP-F206 and API RP 17B: risk-based, commonly 1 to 3 years.", types=["rov-riser"]),
    ],
    "offshore-substation": [
        insp("topside-visual", "Topside visual inspection", 12, "Informed by DNV-ST-0145 (offshore substations); yearly is common.", types=["topside-visual"]),
        insp("thermal-electrical", "Thermal survey of electrical equipment", 12, "Common practice for HV equipment under load; yearly.", types=["thermal-electrical"]),
        insp("rov-foundation", "Foundation below water (ROV)", 24, "Informed by DNV-RP-0416 (corrosion protection) and DNV-ST-0145: risk-based, commonly 1 to 5 years.",
             types=["rov-foundation"]),
    ],
    "subsea-pipeline": [
        insp("rov-pipeline", "Pipeline survey (ROV)", 24, "Informed by DNV-RP-F116 (pipeline integrity management): risk-based, commonly 1 to 5 years.", types=["rov-pipeline"]),
        insp("cp-survey", "Cathodic protection survey", 24, "Informed by DNV-RP-B401 and DNV-RP-F116.", types=["cp-survey"]),
    ],
    "subsea-structure": [
        insp("rov-structure", "Structure survey (ROV)", 24, "Informed by ISO 13628-1 (subsea production systems): risk-based.", types=["rov-structure"]),
        insp("cp-survey", "Cathodic protection survey", 24, "Informed by DNV-RP-B401.", types=["cp-survey"]),
    ],
    "subsea-cable": [
        insp("rov-cable", "Cable route survey (ROV)", 24, "Informed by DNV-RP-0360 (subsea power cables): burial and exposure surveyed on a risk basis, often after storms.",
             types=["rov-cable"]),
        insp("cable-entry", "Cable entry and protection", 12, "Informed by DNV-ST-0359 and DNV-RP-0360: J-tubes, bend restrictors and protection systems.", types=["cable-entry"]),
    ],
    "atmospheric-storage-tank": [
        insp("routine-visual", "Routine in-service visual", 1, "Informed by API 653 (routine in-service inspection by the owner, at least monthly).", types=["routine-visual"]),
        insp("formal-external", "Formal external inspection", 60, "Informed by API 653 and EEMUA 159: at least every 5 years, or a quarter of the remaining corrosion life.",
             types=["formal-external"]),
        insp("internal-inspection", "Internal inspection", 120, "Informed by API 653 and EEMUA 159: set by the floor's corrosion rate; at most about 10 years without risk-based inspection.",
             types=["internal-inspection"]),
    ],
    "pressure-vessel": [
        insp("external-inspection", "External inspection", 60, "Informed by API 510: the lesser of 5 years and the internal interval; national rules may ask for more.",
             types=["external-inspection"]),
        insp("internal-inspection", "Internal inspection", 120, "Informed by API 510: the lesser of 10 years and half the remaining life; or risk-based (API 580/581).",
             types=["internal-inspection"]),
    ],
    "process-piping": [
        insp("external-visual", "External visual inspection", 60, "Informed by API 570: class 2 piping every 5 years (class 1 more often).", types=["external-visual"]),
        insp("thickness-survey", "Thickness survey", 120, "Informed by API 570: class 2 piping every 10 years or half the remaining life, whichever is less.",
             types=["thickness-survey"]),
    ],
    "general-asset": [
        insp("general-visual", "General visual inspection", 12, "Common practice; set it to the asset's own regulations.", types=["general-visual"]),
    ],
}

for name in sorted(os.listdir(LIB)):
    if not name.endswith(".json"):
        continue
    path = os.path.join(LIB, name)
    p = json.load(open(path))
    key = p["key"]
    if key in NEW_TYPES and not p.get("inspectionTypes"):
        p["inspectionTypes"] = NEW_TYPES[key]
    for extra in MORE_TYPES.get(key, []):
        if not any(x["key"] == extra["key"] for x in p.get("inspectionTypes") or []):
            p.setdefault("inspectionTypes", []).append(extra)
    if key in SCHEDULES:
        p["schedule"] = SCHEDULES[key]
    with open(path, "w") as f:
        json.dump(p, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(key, len(p.get("inspectionTypes") or []), "types,", len(p.get("schedule") or []), "schedule items")
