# Oil & gas and process profiles: defect classes for review

The library profiles of the Oil & gas and process pack (2026-11-22). Each type of asset has its own profile, and each
defect class names the damage mechanism and the standard it is drawn from (its **From** column: the class's
`reference`, shown in the profile and in reports as the class's standard reference).

These are **drafts written without licensed copies** of the standards. They name mechanisms and standards only: no
clause numbers, text, acceptance criteria or values. Before they are relied on, an engineer with the current editions
should check, per class:

- whether the mechanism and standard named are the right ones, and add the clause;
- whether classes are missing for the services your plants have (e.g. HF or sulfuric acid alkylation, creep, hydrogen embrittlement);
- the severity levels and the draft inspection intervals (`schedule`).

Earlier class keys were kept, so findings recorded against them keep their class. Organisations edit the **From** of
their own copies in the profile editor.

## Pressure vessel (`pressure-vessel`)

For: pressure-vessel. Informed by: EN 13445, API 510, PED 2014/68/EU, API 580 / API 581, API 579-1 / ASME FFS-1, ISO 4628, EN 13306, API 571, API 572, API 576, API 583.

| Defect class | From | On | Methods |
|---|---|---|---|
| General corrosion / wall loss | API 571: general (uniform) corrosion; API 510 | any | visual, xray |
| External (atmospheric) corrosion | API 571: atmospheric corrosion; API 572 | Shell, Heads, Nozzles and manways, Supports, saddles or skirt | visual |
| Pitting | API 571: pitting corrosion; API 579-1 (pitting) | any | visual, xray |
| Corrosion under insulation (CUI) | API 571: corrosion under insulation; API 583 | Shell, Heads, Nozzles and manways, Supports, saddles or skirt, Insulation and cladding | visual |
| Wet H₂S damage (blistering, HIC, SOHIC, SSC) | API 571: wet H₂S damage; NACE MR0175 / ISO 15156 (materials) | Shell, Heads, Welds, Nozzles and manways | visual |
| Chloride stress corrosion cracking | API 571: chloride stress corrosion cracking | Shell, Heads, Nozzles and manways, Welds | visual |
| Amine or caustic stress corrosion cracking | API 571: amine and caustic stress corrosion cracking | Welds, Nozzles and manways | visual |
| High temperature hydrogen attack (HTHA) | API 571: high temperature hydrogen attack; API RP 941 | Shell, Heads, Welds | visual |
| Microbiologically influenced corrosion (MIC) | API 571: microbiologically influenced corrosion | Shell, Heads, Internals | visual |
| Cracking (mechanism not yet identified) | API 579-1 / ASME FFS-1: crack-like flaws | Shell, Heads, Nozzles and manways, Welds | visual |
| Mechanical or thermal fatigue | API 571: mechanical fatigue, thermal fatigue | Nozzles and manways, Welds, Supports, saddles or skirt | visual |
| Weld defect | API 577 (welding inspection); API 510 | Welds, Nozzles and manways | visual |
| Erosion / erosion-corrosion | API 571: erosion / erosion-corrosion | Nozzles and manways, Internals, Shell | visual |
| Deformation or bulging | API 579-1 / ASME FFS-1: dents, gouges and shell distortion | Shell, Heads, Supports, saddles or skirt | visual |
| Lining or refractory damage | API 572: linings and refractory | Internals, Shell | visual |
| Coating breakdown | ISO 4628; ISO 12944 | any | visual |
| Insulation or cladding damage | API 583 | Insulation and cladding | visual |
| Support degradation | API 572: supports, skirts and saddles | Supports, saddles or skirt | visual |
| Pressure relief device defect | API 576 | Pressure relief devices | visual |
| Leak | API 510 | any | visual |

## Process piping (`process-piping`)

For: piping-system. Informed by: EN 13480, API 570, API 574, Energy Institute AVIFF, PED 2014/68/EU, API 580 / API 581, API 579-1 / ASME FFS-1, ISO 4628, EN 13306, API 571, API 583.

| Defect class | From | On | Methods |
|---|---|---|---|
| General corrosion / wall loss | API 571: general (uniform) corrosion; API 570 | any | visual, xray |
| External (atmospheric) corrosion | API 571: atmospheric corrosion; API 574 | Pipe lines and spools, Bends and elbows, Tees and reducers, Flanges and bolting, Valves | visual |
| Pitting | API 571: pitting corrosion | any | visual, xray |
| Corrosion under insulation (CUI) | API 571: corrosion under insulation; API 583 | Pipe lines and spools, Bends and elbows, Tees and reducers, Insulation and cladding, Dead legs | visual |
| Corrosion at supports | API 570; API 574: corrosion at pipe supports | Supports and hangers, Pipe lines and spools | visual |
| Soil-to-air interface corrosion | API 570; API 574: soil-to-air interfaces | Soil-to-air interfaces | visual |
| Injection point corrosion | API 570: injection points | Injection and mix points | visual, xray |
| Dead-leg corrosion | API 570: dead legs | Dead legs | visual, xray |
| Mixing point corrosion | API 570: mixing points; API 571: thermal fatigue | Mixing points, Tees and reducers | visual |
| Erosion / erosion-corrosion | API 571: erosion / erosion-corrosion | Bends and elbows, Tees and reducers, Injection and mix points | visual |
| Wet H₂S damage (blistering, HIC, SOHIC, SSC) | API 571: wet H₂S damage; NACE MR0175 / ISO 15156 | Pipe lines and spools, Bends and elbows, Tees and reducers | visual |
| Chloride stress corrosion cracking | API 571: chloride stress corrosion cracking | Pipe lines and spools, Bends and elbows, Small-bore connections | visual |
| Sulfidation (high-temperature sulfur corrosion) | API 571: sulfidation; API RP 939-C | Pipe lines and spools, Bends and elbows | visual, xray |
| Microbiologically influenced corrosion (MIC) | API 571: microbiologically influenced corrosion | Pipe lines and spools, Dead legs | visual |
| Vibration or fatigue | Energy Institute AVIFF; API 571: vibration-induced fatigue | Small-bore connections, Supports and hangers, Pipe lines and spools | visual |
| Flange leak or bolting defect | API 574; ASME PCC-1 (bolted flange joints) | Flanges and bolting, Valves | visual |
| Support or hanger defect | API 574: supports | Supports and hangers | visual |
| Coating breakdown | ISO 4628; ISO 12944 | any | visual |
| Insulation or cladding damage | API 583 | Insulation and cladding | visual |
| Leak | API 570 | any | visual |

## Atmospheric storage tank (`atmospheric-storage-tank`)

For: storage-tank. Informed by: EEMUA 159, EN 14015, API 653, API 510, ISO 12944, ISO 4628, EN 13306, API 571, API 652.

| Defect class | From | On | Methods |
|---|---|---|---|
| Bottom corrosion | API 653; EEMUA 159: tank bottoms | Bottom and annular plate | visual, xray |
| Shell corrosion | API 653; EEMUA 159: shell evaluation | Shell courses | visual, xray |
| Roof corrosion | API 653; EEMUA 159: roofs | Roof (fixed or floating) | visual |
| Microbiologically influenced corrosion (MIC) | API 571: microbiologically influenced corrosion | Bottom and annular plate | visual |
| Floating roof defect | API 653; EEMUA 159: floating roofs | Floating roof (deck, pontoons, legs, drains) | visual |
| Seal damage | API 653; EEMUA 159: floating roof seals | Roof seals | visual |
| Settlement | API 653: settlement evaluation | Foundation and chime, Bottom and annular plate, Shell courses | visual |
| Shell distortion | API 653: shell distortions | Shell courses, Wind girders and stiffeners | visual |
| Foundation or chime defect | API 653; EEMUA 159: foundations | Foundation and chime | visual |
| Weld defect | API 653; API 650 (welding) | Shell courses, Bottom and annular plate, Nozzles and manways | visual |
| Nozzle or appurtenance defect | API 653: nozzles and appurtenances | Nozzles and manways, Stairs, platforms and handrails | visual |
| Lining breakdown | API 652 (tank bottom linings) | Coating and internal lining, Bottom and annular plate, Shell courses | visual |
| Coating breakdown | ISO 4628; ISO 12944 | any | visual |
| Bund defect | EEMUA 159: secondary containment | Bund and secondary containment | visual |
| Leak | API 653 | any | visual |

## Process unit (`process-unit`)

For: process-unit. Informed by: API 571, API 2218, ISO 12944, ISO 4628, IEC 60079-17, EN 13306.

| Defect class | From | On | Methods |
|---|---|---|---|
| Structural corrosion | API 571: atmospheric corrosion; ISO 12944 | Structural steel, Pipe racks | visual |
| Corrosion under fireproofing (CUF) | API 571: corrosion under fireproofing; API 2218 | Fireproofing, Structural steel | visual |
| Fireproofing damage | API 2218 | Fireproofing | visual |
| Foundation defect | EN 13306 | Foundations and plinths | visual |
| Pipe rack or support defect | API 574: supports | Pipe racks | visual |
| Platform, ladder or handrail defect | ISO 12944; EN 13306 | Platforms, ladders, stairs and handrails | visual |
| Abnormal heat (thermal) | Thermography practice; IEC 60079-17 (electrical in hazardous areas) | Electrical and instrument equipment, Rotating and other equipment | thermal, visual |
| Ex equipment defect | IEC 60079-17 | Electrical and instrument equipment | visual |
| Drain or bund defect | EN 13306 | Drains and bunds | visual |
| Coating breakdown | ISO 4628; ISO 12944 | any | visual |
| Leak | API 571 | any | visual |
| Housekeeping or obstruction | EN 13306 | any | visual |

## Flare (`flare`)

For: flare. Informed by: API 537, API 521, API 571, ISO 12944, EN 13306.

| Defect class | From | On | Methods |
|---|---|---|---|
| Flare tip burn-back or thermal damage | API 537: flare tips; API 571: oxidation | Flare tip | visual, thermal |
| Flare tip cracking | API 537: flare tips; API 571: thermal fatigue | Flare tip | visual |
| Refractory or windshield damage | API 537 | Flare tip | visual |
| Pilot or ignition defect | API 537: pilots and ignition | Pilots and ignition | visual, thermal |
| Flame impingement or smoking | API 537; API 521: flare performance | Flare tip, Stack (riser), Derrick or guy wires and anchors | visual, thermal |
| Stack corrosion | API 571: atmospheric corrosion; API 537 | Stack (riser) | visual, xray |
| Structural corrosion | API 571: atmospheric corrosion; ISO 12944 | Derrick or guy wires and anchors, Platforms, ladders and handrails | visual |
| Guy wire or anchor defect | API 537: guyed structures | Derrick or guy wires and anchors | visual |
| Loose or corroded bolting | API 537 | Stack (riser), Derrick or guy wires and anchors, Foundation and anchor bolts | visual |
| Fatigue cracking | API 571: mechanical fatigue, vibration-induced fatigue | Stack (riser), Derrick or guy wires and anchors | visual |
| Seal defect | API 537: seals | Molecular or velocity seal | visual |
| Platform, ladder or handrail defect | ISO 12944; EN 13306 | Platforms, ladders and handrails | visual |
| Aviation light defect | National aviation rules (e.g. ICAO Annex 14) | Aviation obstruction lights | visual |
| Foundation defect | EN 13306 | Foundation and anchor bolts | visual |
| Coating breakdown | ISO 4628; ISO 12944 | any | visual |
| Coating discolouration (add-on: no standard names it) | none | any | visual |

## Onshore pipeline (`onshore-pipeline`)

For: pipeline. Informed by: ASME B31.4, ASME B31.8, ASME B31.8S, API 1160, EN 1594, AMPP SP0502, ISO 15589-1, API 1163, API 571.

| Defect class | From | On | Methods |
|---|---|---|---|
| External corrosion | ASME B31.8S / API 1160: external corrosion threat | any | visual, xray |
| Internal corrosion | ASME B31.8S / API 1160: internal corrosion threat; API 571 | any | visual, xray |
| Coating damage | AMPP SP0502 (ECDA); ISO 21809 | any | visual |
| Cathodic protection deficiency | ISO 15589-1; AMPP SP0169 | Cathodic protection (test posts, rectifiers) | visual |
| Stress corrosion cracking | ASME B31.8S: stress corrosion cracking threat | any | visual |
| Dent | ASME B31.8S: third-party and mechanical damage; API 579-1 | any | visual |
| Gouge or mechanical damage | ASME B31.8S / API 1160: third-party damage | any | visual |
| Ground movement or exposure | ASME B31.8S: weather and outside force threat | Route and right of way, Road, rail and river crossings | visual |
| Right-of-way encroachment | API 1160; ASME B31.8S: third-party damage | Route and right of way | visual |
| Crossing defect | ASME B31.4 / B31.8: crossings | Road, rail and river crossings, Casings | visual |
| Valve station defect | ASME B31.4 / B31.8: valves | Valve stations, Pig launchers and receivers | visual |
| Support defect | API 570 / API 574: supports | Supports, Above-ground sections | visual |
| Leak | API 1160; ASME B31.8S | any | visual |

