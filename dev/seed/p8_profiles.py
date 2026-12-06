"""How the P8 library profiles were first made (industry packs plan, 2026-11-12): Offshore platform topsides, subsea
pipeline, riser, subsea structure, subsea cable, and a floating offshore wind turbine, written to profiles/library/
and docs/P8-LIBRARY-PROFILES.md. Kept for the record: edit the JSON directly from here on (running this again would
overwrite those files).

    python3 dev/seed/p8_profiles.py .
"""
import json, os, sys

ROOT = sys.argv[1]
NOTE = ("Starting template informed by the standards listed. It does not reproduce them: check components, classes, levels and "
        "intervals against the editions your contracts and regulators require, and adjust.")
INTEGRITY = json.load(open(os.path.join(ROOT, "profiles/library/offshore-jacket.json")))["severityScale"]
WIND = json.load(open(os.path.join(ROOT, "profiles/library/wind-turbine.json")))
REPORT = {"sections": ["Summary", "Scope and method", "Condition by component", "Findings register", "Recommendations and next inspection"]}


def comps(*names, parent=None):
    out = []
    for n in names:
        key, name, kids = (n[0], n[1], n[2] if len(n) > 2 else []) if isinstance(n, tuple) else (n.lower().replace(" ", "-").replace(",", "").replace("/", "-"), n, [])
        out.append({"key": key, "name": name, "parent": parent, "code": "", "streams": [{"type": "findings"}]})
        out += comps(*kids, parent=key)
    return out


def cls(key, name, desc, standards=None, components=None, methods=("visual",)):
    c = {"key": key, "name": name, "description": desc, "methods": list(methods)}
    if standards: c["standards"] = standards
    if components: c["components"] = components
    return c


def itype(key, title, summary, data, methods=("visual",)):
    return {"key": key, "title": title, "summary": summary, "methods": list(methods), "data": data}


def profile(key, title, industry, classes, summary, components, defect_classes, references, types, scale=INTEGRITY, retention=30):
    return {"key": key, "title": title, "industry": industry, "assetClasses": classes, "summary": summary, "components": components,
            "severityScale": scale, "defectClasses": defect_classes, "references": references, "report": REPORT, "retentionYears": retention,
            "version": 1, "note": NOTE, "inspectionTypes": types}


R = lambda code, title, **k: {"code": code, "title": title, **k}

drafts = [
    profile("offshore-platform-topsides", "Offshore platform topsides", "Offshore oil and gas", ["platform"],
            "Topsides of a fixed or floating platform above the splash zone: decks, primary and secondary steel, process piping and vessels, "
            "lifting, helideck and walkways.",
            comps("Primary structure", "Decks and grating", "Secondary steelwork", "Handrails, stairs and walkways",
                  ("process", "Process systems", ["Process piping", "Pressure vessels", "Valves and flanges"]),
                  "Cranes and lifting equipment", "Helideck", "Passive fire protection", "Lighting and fittings at height"),
            [cls("corrosion", "Corrosion", "Metal loss on structure, piping or equipment.", ["ISO 19902", "API 570", "API 510"]),
             cls("cui", "Corrosion under insulation", "Corrosion found or suspected under insulation or cladding.", ["API 570"], ["process"]),
             cls("coating-breakdown", "Coating breakdown", "Coating degradation, by its rust and blistering grades.", ["ISO 12944", "ISO 4628"]),
             cls("crack", "Crack", "A crack in steel, welds or supports."),
             cls("deformation", "Deformation or impact damage", "Dents, bends or impact damage to structure or equipment."),
             cls("loose-missing", "Loose or missing fixing", "Bolts, clamps, grating clips or fixings loose or missing."),
             cls("dropped-object", "Dropped object hazard", "An item at height that could fall: unsecured, corroded or damaged fixing."),
             cls("leak", "Leakage", "Evidence of a leak: staining, weeping, drips or residue.", None, ["process"]),
             cls("grating-defect", "Grating or walkway defect", "Damaged, corroded or missing grating, handrail or stair tread."),
             cls("pfp-damage", "Passive fire protection damage", "Cracked, missing or detached fire protection."),
             cls("hot-spot", "Hot spot", "Unexpected temperature on electrical or process equipment.", None, None, ("thermal",))],
            [R("ISO 19902", "Fixed steel offshore structures"), R("API 570", "Piping inspection code"), R("API 510", "Pressure vessel inspection code"),
             R("ISO 12944", "Corrosion protection of steel structures by protective paint systems"), R("ISO 4628", "Evaluation of degradation of coatings"),
             R("CAP 437", "Standards for offshore helicopter landing areas", byDefault=False)],
            [itype("gvi-topsides", "General visual inspection (topsides)", "A walk-round of the topsides: images of anything found, by area.", ["rgb"]),
             itype("drone-topsides", "Drone topsides survey", "A drone survey of areas hard to reach: structure at height, flare boom, underdeck.", ["rgb", "video"]),
             itype("thermal-topsides", "Thermal survey", "Thermal images of electrical and process equipment.", ["thermal", "rgb"], ("thermal", "visual"))]),
    profile("subsea-pipeline", "Subsea pipeline", "Offshore oil and gas", ["pipeline"],
            "A rigid subsea pipeline from riser base to landfall or tie-in: its route, coatings, spans, crossings and cathodic protection.",
            comps("Pipeline route", "Field joints", "Concrete weight coating", "Free spans", "Crossings", "Anodes",
                  "Tie-ins, flanges and valves", "Landfall", "Protection and mattresses"),
            [cls("free-span", "Free span", "The pipeline unsupported over a length of seabed.", ["DNV-RP-F105"]),
             cls("exposure", "Exposure or loss of burial", "A buried or trenched length found exposed."),
             cls("coating-damage", "Coating damage", "Damage to the anti-corrosion or concrete weight coating.", ["DNV-ST-F101"]),
             cls("anode-depletion", "Anode depletion", "Anodes consumed, missing or detached.", ["DNV-RP-B401"]),
             cls("external-corrosion", "External corrosion", "Metal loss on the pipe wall.", ["DNV-RP-F116"]),
             cls("dent-buckle", "Dent or buckle", "Local deformation of the pipe: dents, ovality or buckling.", ["DNV-ST-F101"]),
             cls("lateral-upheaval", "Lateral or upheaval movement", "The pipeline displaced sideways or lifted from its route."),
             cls("debris", "Debris", "Debris on or near the pipeline (fishing gear, dropped objects)."),
             cls("leak", "Leak", "Bubbles, sheen or other signs of a leak."),
             cls("marine-growth", "Marine growth", "Marine growth on the pipeline or its protection."),
             cls("mattress-damage", "Mattress or protection damage", "Displaced, damaged or missing mattresses or protection.")],
            [R("DNV-ST-F101", "Submarine pipeline systems"), R("DNV-RP-F116", "Integrity management of submarine pipeline systems"),
             R("DNV-RP-F105", "Free spanning pipelines"), R("DNV-RP-B401", "Cathodic protection design")],
            [itype("rov-pipeline", "ROV pipeline survey", "An ROV survey along the route: video with its KP and dive log, stills of anything found.", ["video", "rgb"]),
             itype("cp-survey", "CP survey", "Cathodic protection readings along the route, with the anodes' condition.", ["rgb"])]),
    profile("offshore-riser", "Riser", "Offshore oil and gas", ["riser"],
            "A rigid or flexible riser from the topsides to the seabed: above water, the splash zone, below water and its touchdown.",
            comps("Riser above water", "Splash zone", "Riser below water", "Riser clamps", "Riser guards", "Bend stiffener or restrictor",
                  "End fittings", "Buoyancy modules", "Touchdown point"),
            [cls("corrosion", "Corrosion", "Metal loss on the riser, clamps or guards.", ["DNV-ST-F201", "DNV-RP-F206"]),
             cls("coating-damage", "Coating or sheath damage", "Damage to the coating, or to a flexible riser's outer sheath.", ["DNV-ST-F201", "API RP 17B"]),
             cls("clamp-defect", "Clamp defect", "A riser clamp loose, missing, cracked or with lost liner."),
             cls("bend-stiffener", "Bend stiffener damage", "Cracks, deformation or displacement of a bend stiffener or restrictor.", ["API RP 17B"]),
             cls("buoyancy-damage", "Buoyancy module damage", "Buoyancy modules damaged, shifted or missing.", ["API RP 17B"]),
             cls("dent-damage", "Dent or mechanical damage", "Impact damage, dents or gouges."),
             cls("anode-depletion", "Anode depletion", "Anodes consumed, missing or detached.", ["DNV-RP-B401"]),
             cls("marine-growth", "Marine growth", "Marine growth on the riser or its appurtenances."),
             cls("leak", "Leak", "Bubbles, sheen or other signs of a leak.")],
            [R("DNV-ST-F201", "Riser systems"), R("DNV-RP-F206", "Riser integrity management"),
             R("API RP 17B", "Recommended practice for flexible pipe"), R("DNV-RP-B401", "Cathodic protection design")],
            [itype("riser-topside", "Riser inspection above water", "The riser above water and in the splash zone, by rope access or drone.", ["rgb"]),
             itype("rov-riser", "ROV riser survey", "An ROV survey of the riser below water to its touchdown: video and stills.", ["video", "rgb"])]),
    profile("subsea-structure", "Subsea structure", "Offshore oil and gas", ["subsea-structure"],
            "A subsea manifold, template, PLEM or protection structure: frame, protection, valves, connectors, jumpers, foundations and CP.",
            comps("Structure frame", "Protection cover", "Valves and actuators", "Connectors and hubs", "Jumpers and spools",
                  "ROV panels", "Anodes", "Mudmats and foundations", "Seabed around the structure"),
            [cls("corrosion", "Corrosion", "Metal loss on the frame or equipment."),
             cls("coating-damage", "Coating damage", "Damage to the protective coating.", ["ISO 12944"]),
             cls("anode-depletion", "Anode depletion", "Anodes consumed, missing or detached.", ["DNV-RP-B401"]),
             cls("leak", "Leak", "Bubbles, sheen or other signs of a leak."),
             cls("mechanical-damage", "Mechanical damage", "Impact damage to the frame, cover or equipment."),
             cls("protection-missing", "Protection damaged or missing", "A protection cover or hatch damaged, open or missing."),
             cls("scour", "Scour", "Seabed scoured from around the foundations."),
             cls("debris", "Debris", "Debris on or near the structure."),
             cls("marine-growth", "Marine growth", "Marine growth on the structure or its equipment."),
             cls("valve-position", "Valve position not as expected", "A valve indicator not in the position expected.")],
            [R("ISO 13628-1", "Design and operation of subsea production systems"), R("DNV-RP-B401", "Cathodic protection design"),
             R("ISO 12944", "Corrosion protection of steel structures by protective paint systems")],
            [itype("rov-structure", "ROV structure survey", "An ROV general visual inspection of the structure: video and stills.", ["video", "rgb"]),
             itype("cp-survey", "CP survey", "Cathodic protection readings on the structure, with the anodes' condition.", ["rgb"])]),
]

# floating offshore wind: the wind turbine profile's rotor, nacelle and tower, with a floater and its mooring
wind_top = [c for c in WIND["components"] if c["key"] not in {x["key"] for x in WIND["components"] if False}]
keep = ("Rotor", "Blade A", "Blade B", "Blade C", "Hub and pitch system", "Spinner", "Nacelle", "Nacelle cover", "Drivetrain (main bearing, gearbox)",
        "Generator", "Yaw system", "Tower", "Tower sections", "Flanges and bolts", "Door, ladders and platforms")
top = [c for c in WIND["components"] if c["name"] in keep]
floating = comps(("floater", "Floater", ["Columns", "Pontoons", "Heave plates", "Tower-floater connection", "Ballast compartments"]),
                 ("mooring", "Mooring system", ["Mooring lines (chain)", "Mooring lines (wire or synthetic)", "Fairleads", "Anchors"]),
                 ("dynamic-cable", "Dynamic cable", ["Cable hang-off", "Bend stiffener", "Buoyancy modules", "Touchdown"]),
                 "Boat landing and access", "Splash zone")
import copy
fkeys = {c["key"] for c in top + floating}
wclasses = []
for c in copy.deepcopy([c for c in WIND["defectClasses"] if c["name"] not in ("Scour",)]):
    # the fixed turbine's foundation parts and DNV-ST-0126 are the floater's here
    if c["name"] == "Marine growth":
        c["components"], c["standards"] = ["floater", "mooring", "dynamic-cable"], ["DNV-ST-0119"]
    if c.get("components"):
        c["components"] = [k for k in c["components"] if k in fkeys]
        if not c["components"]: del c["components"]
    if c.get("standards"):
        c["standards"] = [x for x in c["standards"] if x != "DNV-ST-0126"]
        if not c["standards"]: del c["standards"]
    wclasses.append(c)
wclasses += [cls("mooring-wear", "Mooring wear or corrosion", "Wear, corrosion or damage to chain, wire or synthetic rope.", ["DNV-OS-E301"], ["mooring"]),
             cls("fairlead-wear", "Fairlead wear", "Wear or damage at a fairlead.", ["DNV-OS-E301"], ["mooring"]),
             cls("anchor-displacement", "Anchor displacement", "An anchor moved, exposed or dragged.", ["DNV-OS-E301"], ["mooring"]),
             cls("cable-sheath", "Cable sheath damage", "Damage to a dynamic cable's outer sheath.", ["DNV-RP-0360"], ["dynamic-cable"]),
             cls("cable-ancillary", "Cable bend stiffener or buoyancy damage", "A bend stiffener or buoyancy module damaged, shifted or lost.", ["DNV-RP-0360"], ["dynamic-cable"]),
             cls("hull-corrosion", "Hull corrosion", "Metal loss on the floater's hull.", ["DNV-ST-0119", "DNV-RP-0416"], ["floater"]),
             cls("ballast-leak", "Ballast or hull leak", "Water where it shouldn't be in a compartment, or signs of a leak.", ["DNV-ST-0119"], ["floater"])]
# the floater, mooring and cable are rated on the 4-level integrity scale (user, 2026-11-12); the rotor, nacelle and
# tower keep the turbine's 1-5 damage categories
for c in wclasses:
    if set(c.get("components", [])) & {"floater", "mooring", "dynamic-cable"}:
        c["levels"] = INTEGRITY["levels"]
refs = [r for r in WIND["references"] if r["code"] != "DNV-ST-0126"] + [
    R("IEC 61400-3-2", "Design requirements for floating offshore wind turbines"), R("DNV-ST-0119", "Floating wind turbine structures"),
    R("DNV-OS-E301", "Position mooring"), R("DNV-RP-0360", "Subsea power cables in shallow water")]
drafts.append(profile("floating-wind-turbine", "Floating offshore wind turbine", "Renewables", ["wind-turbine"],
                      "Rotor, nacelle and tower of a floating offshore wind turbine, with its floater, mooring system and dynamic cable.",
                      top + floating, wclasses, refs,
                      WIND.get("inspectionTypes", []) + [itype("rov-mooring", "ROV mooring and cable survey", "An ROV survey of the mooring lines, anchors and dynamic cable: video and stills.", ["video", "rgb"]),
                                                          itype("floater-above-water", "Floater inspection above water", "The floater above water and in the splash zone, by boat, rope access or drone.", ["rgb"])],
                      scale=WIND["severityScale"], retention=WIND.get("retentionYears", 25)))

drafts.append(profile("subsea-cable", "Subsea cable", "Offshore wind and oil and gas", ["subsea-cable"],
            "An array, export or power cable from its hang-off or J-tube to its far end or landfall: its route, burial, crossings, "
            "protection and joints.",
            comps("Cable route", "Burial and cover", "Crossings", "Cable protection system", "J-tube and entry", "Hang-off",
                  "Bend stiffener or restrictor", "Joints", "Rock or mattress protection", "Landfall"),
            [cls("exposure", "Exposure or loss of burial", "A buried length found exposed, or with less cover than designed.", ["DNV-ST-0359", "DNV-RP-0360"]),
             cls("free-span", "Free span", "The cable unsupported over a length of seabed.", ["DNV-RP-0360"]),
             cls("cps-damage", "Cable protection system damage", "A cable protection system damaged, displaced or out of its entry.", ["DNV-RP-0360"]),
             cls("sheath-damage", "Sheath or armour damage", "Damage to the outer sheath or armour wires.", ["DNV-ST-0359"]),
             cls("bend-restrictor", "Bend stiffener or restrictor damage", "Cracks, deformation or displacement at the cable's entry.", ["DNV-RP-0360"]),
             cls("crossing-damage", "Crossing damage", "Damage to or displacement of a crossing's protection."),
             cls("protection-displaced", "Rock or mattress protection displaced", "Protection displaced, damaged or missing."),
             cls("scour", "Scour", "Seabed scoured near the cable or its entry."),
             cls("debris", "Debris", "Debris on or near the cable (fishing gear, anchors, dropped objects)."),
             cls("marine-growth", "Marine growth", "Marine growth on the cable, its protection or entry.")],
            [R("DNV-ST-0359", "Subsea power cables for wind power plants"), R("DNV-RP-0360", "Subsea power cables in shallow water")],
            [itype("rov-cable", "ROV cable survey", "An ROV survey along the route: video with its KP and dive log, stills of anything found.", ["video", "rgb"]),
             itype("cable-entry", "Cable entry inspection", "The hang-off, J-tube and cable protection system at the structure.", ["rgb", "video"])]))

for d in drafts:
    open(os.path.join(ROOT, f"profiles/library/{d['key']}.json"), "w").write(json.dumps(d, indent=2, ensure_ascii=False) + "\n")

# the review document
L = ["# P8 library profiles (first versions)", "",
     "The industry packs plan, step P8: library profiles in `profiles/library/`, published with `dev/seed/publish_profiles.py`. "
     "**First versions, to be reviewed by industry experts**; a change publishes a new library version, and organisations "
     "that took one are offered the update. Every profile says it is informed by the standards it lists, never that it "
     "complies with them. Generated from one script (the P8 drafts); edit the JSON directly from here on.", "",
     "**What experts should check:** the components (missing, or named differently?), the defect classes and the standards "
     "each comes from, the severity levels, and the standards themselves (codes, titles, which are ticked by default).", ""]
for d in drafts:
    L += [f"## {d['title']} (`{d['key']}`)", "", d["summary"], "", f"- **Asset kind:** {', '.join(d['assetClasses'])}",
          f"- **Severity scale:** {d['severityScale']['name']}: " + "; ".join(f"{l['level']} {l['label']}" for l in d["severityScale"]["levels"]), ""]
    names = {c["key"]: c["name"] for c in d["components"]}
    top_ = [c for c in d["components"] if not c["parent"]]
    L += ["**Components**", ""] + [f"- {c['name']}" + (": " + ", ".join(x["name"] for x in d["components"] if x["parent"] == c["key"]) if any(x["parent"] == c["key"] for x in d["components"]) else "") for c in top_] + [""]
    L += ["**Defect classes**", "", "| Class | What it is | From standards | Components | Method | Levels |", "|---|---|---|---|---|---|"]
    for c in d["defectClasses"]:
        L.append(f"| {c['name']} | {c.get('description', '')} | {', '.join(c.get('standards', [])) or 'any'} | "
                 f"{', '.join(names.get(k, k) for k in c.get('components', [])) or 'any'} | {', '.join(c.get('methods', []))} | "
                 f"{'4-level integrity' if c.get('levels') else 'the profile scale'} |")
    L += ["", "**Standards (informed by)**", ""] + [f"- {r['code']}: {r['title']}" + (" (optional)" if r.get("byDefault") is False else "") for r in d["references"]]
    L += ["", "**Inspection types**", ""] + [f"- {t['title']}: {t['summary']}" for t in d["inspectionTypes"]] + [""]
L += ["## Decisions (2026-11-12)", "",
      "1. **Cables are assets:** a \"Cable\" kind of asset (`subsea-cable`) in the Offshore and Wind packs, with the Subsea cable "
      "profile; it takes the Offshore pack's measurements (the route ones among them) and has 2D drawings only.",
      "2. **Route measurements** in the Offshore pack: KP, free span length and gap, burial depth; free spans and exposure ask for them.",
      "3. **Floating wind:** the floater, mooring and cable classes use the 4-level integrity scale; the rotor, nacelle and tower keep "
      "the turbine's 1–5 damage categories.", ""]
open(os.path.join(ROOT, "docs/P8-LIBRARY-PROFILES.md"), "w").write("\n".join(L))
print([d["key"] for d in drafts], sum(len(d["defectClasses"]) for d in drafts))
