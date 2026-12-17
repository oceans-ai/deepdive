# Changes

deepdive has one version for every edition (Community, Professional, Enterprise): `MAJOR.MINOR.PATCH`, with the edition
named beside it ("deepdive 1.0.0 Professional"). The version is in `VERSION`; the About page, `/v1/version` and
`./deepdive status` show it. Each change below says which editions have it.

- MAJOR: a change an installation must prepare for (data moved, a setting renamed, something removed).
- MINOR: new features, in any edition.
- PATCH: fixes only.

Which versions get fixes, what a patch may contain and the release gate: docs/RELEASES.md.

## 1.0.3 (2026-12-17)

A patch: fixes to thickness readings, inspection methods (UT, PAUT, PEC) and adding sites and assets from Home. No data conversion: readings saved
before stay UT readings, as they were; going back to 1.0.2 loses nothing (PAUT and PEC readings made in 1.0.3 then
show as UT readings, and PEC ones join the rates; UT, PAUT and PEC findings show as visual, PAUT / UT scans data sets
as other data, and classes' UT, PAUT and PEC are dropped from what they apply to).

### All editions

- **Thickness readings say what measured them** (#4, #5). Until now every reading was saved as UT, so PAUT corrosion
  maps and PEC screening couldn't be told apart, and PEC averages could have entered corrosion rates. Each reading now
  has its method: **UT**, **PAUT** (a corrosion map's least wall) or **PEC** (pulsed eddy current). UT and PAUT make the
  CML's wall history and rates; PAUT is labelled beside its value. PEC readings are kept apart, under **PEC screening**
  (wall %, wall, footprint, insulation), never in a rate, with **UT follow-up** under 90 % of the nominal or at tmin.
  PEC shows wherever UT does, always apart: a line of its own in **UT at this place**, its own series in Timeline ›
  Trends, a **PEC screening** table in reports' **Thickness at each CML** (whose table also says each reading's method),
  a case **Wall loss indicated (PEC)** in Assess until UT or PAUT measures the wall, and the CML markers' words.
  Once UT or PAUT has measured a screened wall, the PEC table, report, markers and Assess all say so (one rule, on the
  server); a CML only PEC has screened is not listed as "not measured"; the Timeline lane is **Thickness (UT, PAUT,
  PEC)**, by the methods used, and its Show chip **Thickness**.
  The import detects the method (a Method or Technique column row by row, the workbook's words, a cover sheet
  included, or PEC's own columns) and says why; it can be changed. **Add a reading** asks for it. A PEC wall can be given
  as a % of the nominal.
- **UT, PAUT and PEC are inspection methods** (part of #4, #5). An inspection could only be visual, thermal or X-ray,
  so a PAUT weld inspection was saved as visual, its findings were visual ones and its defect classes offered Visual,
  Thermal and X-ray. Now **UT**, **PAUT** and **PEC** are methods like the others: an inspection type or a custom
  inspection uses them; a defect class applies to them; the **Defect classes** tab lists the classes for the
  inspection's methods (the others on asking) and a new class applies to its methods; a data set can be **PAUT / UT
  scans**, whose findings are PAUT findings (an inspection using only UT, PAUT or PEC uploads into one). Changing a
  data set's type now moves the findings marked on it to the new method. The library profiles' thickness surveys
  (pressure vessel, process piping, storage tank) use UT, PAUT and PEC, their corrosion, cracking and weld classes
  apply to them, and the general asset gets a **UT / PAUT inspection** type: organisations see these as library
  updates. Existing inspections keep their methods; change them under **Setup**, and a data set's type in Review.
- **Report findings name each tag once.** A finding whose tag was set by hand as well as matched listed its location
  twice in reports (for example "W-03 · Welds · W-03 · Welds"); tags taken off a finding are no longer listed.
- **The Defect classes tab counts the findings there are now.** Its **Findings** column was counted when the
  inspection was summarised, so findings added since were missing: a class could show none while findings used it,
  and deleting it then didn't ask first. The counts now follow the inspection's findings as they change, so a class of
  another method with findings here (a visual class on a thermal visit's photos) is always listed, and deleting a
  class that findings use always asks.
- **Reports show what sized a finding, and the thickness readings.** A finding's measurements (a PAUT indication's
  length, through-wall height, depth and amplitude …) never reached reports: the placeholder **Its measurements**
  (`finding.measurements`) lists them with their units, and the Standard inspection report's **Findings in detail**
  shows them. Details rows for measurements a finding doesn't have (ΔT on a PAUT finding) are left out instead of
  shown empty; the section's wording no longer speaks of thermal and visual images only. The Standard report shows
  the inspection's **Wall thickness** and **PEC screening** when it has readings, and a report or template preview
  whose template has no thickness section says so, with where to add it. **Thickness at each CML** is a ready-made
  section in every industry, not only process. Reports name the asset's class ("General asset", not
  "generic-asset"), and a template's preview shows the revision the report would have instead of "—".
- **Imported reports keep their captions, recommendations and notes.** Reading an old report kept only its
  findings or readings: the words under photographs without a finding, and the report's recommendations,
  conclusions and remarks, were lost. Captions are now read from under each photograph (a numbered photo log is no
  longer needed), and the report's **Recommendations**, **Conclusions**, **Remarks** and **Notes** sections item by
  item, each with its page. The import's review lists them to keep or leave out (a recommendation, conclusion or note,
  its words editable; a caption can become a finding), and those kept stay with their photograph or page in the
  inspection, shown in Review under **From the report**. A photo log caption that wraps onto a second line is read whole (its finding's words
  were cut at the line's end). A readings table whose column heading wraps mid-word in a narrow column ("Readin g 1")
  is still recognised.
- **Weld indications' measurements are built in** (#5): indication length, through-wall height, depth below surface and
  amplitude (% FSH), in every pack, asked for by weld indication classes (lack of fusion, porosity, slag …).
- **Add a reading picks the CML from the tag tree** (#1). It listed only CMLs, and typing the name of another tag (a
  weld, say) made a second tag of the same name. Any tag can now be picked and becomes the CML; a typed name that is
  already a tag goes to that tag, on import too; a tag with parts under it can't be chosen.
- **New site and New asset on Home use where you are** (#2). Opened at a client, **New site** is for that client;
  opened at a site, **New asset** goes in it. The forms show it with **Change** instead of asking again.

### Known issues

- **A client page can look empty while it loads** (#8). On a large organisation, a client's page (and a site's) may
  show "No sites or assets yet" and hide **Edit** and **Invite client user** for a few seconds before its sites and
  assets appear. Nothing is missing: wait for the page to finish loading. Affects owners and admins inviting client
  users. Expected: fixed in 1.0.4.

## 1.0.2 (2026-12-06)

A patch: security hardening from the first code scan of the public repository. No data conversion; going back to
1.0.1 loses nothing.

### All editions

- **Thermal service** reads images only from deepdive's own file store, never from a web address.
- **Error messages** from the AI trainer and plant layout services give only the kind of error; the details stay in
  the service's log.
- **Email address checks** (invitations, the Operator page, mail settings) check the length first, so a very long
  value can't slow the server down.
- **Map attribution** (Operator › Maps, your own tile server) is kept as plain text: no `<` or `>`.
- **Sign-in page:** a page left open starts afresh only through a web address.
- Smaller fixes: schematic region names with `&amp;` read correctly; report template field names with special
  characters are found and removed correctly; sensor CSV uploads and readings accept the address in any letter case;
  the photogrammetry service's temporary file is private; GPS values from pictures are read with a length limit.

## 1.0.1 (2026-12-06)

A patch: no data conversion; going back to 1.0.0 loses nothing.

### All editions

- **Support requests** go to support@oceansai.tech (was sales@oceansai.tech). `DEEPDIVE_SUPPORT_EMAIL` sets the
  address shown when a request can't be sent from the server (`DEEPDIVE_SALES_EMAIL`, its old name, is still read).
- **Oceans.ai's privacy notice for deepdive, version 3:** the company's address and its privacy contact and data
  protection officer (privacy@oceansai.tech); how downloads of the official images are recorded (by day, no network
  address stored); contributor agreement records; Microsoft 365 as the email service; shared training (the
  switch only records willingness to share; nothing is collected without a formal contract).
- **Shared training terms, version 2,** and the Admin › AI › Sharing page say the same: the switch collects nothing;
  any collection only under a formal contract between the organisation and Oceans.ai.

## 1.0.0 (2026-12-06)

The first release. Every edition installs with `./deepdive install` (Linux, or Windows through WSL2) and runs on the
customer's own machines; docs/INSTALL.md has each edition's minimum infrastructure.

### Community (free, AGPL-3.0)

- **Inspection work:** assets, sites, clients, tags and CMLs; inspections, uploads and data sets; Review with
  findings, comments and history; industry packs for solar, wind, offshore, oil & gas and process, and a generic one.
- **Methods:** thermal and PV scans, the visual module scan, thickness / UT, 3D models and the viewer, photogrammetry
  on your own hardware, the equipment register.
- **AI:** the built-in first look, calibrated from your reviews; the checker for one kind of data; training
  readiness; AI maturity levels; your own AI engines and language model.
- **Reports:** HTML reports from templates, Word import of old reports, daily reports; sign, seal and verify.
- **Assess:** condition, timeline and compare.
- **People and sign-in:** roles by organisation, site, asset or inspection; guests; client sign-in; multi-factor
  sign-in, sessions, service accounts.
- **Weather** (daily), up to 5 sensors, the public API and SDKs, work-request webhooks.
- One organisation per installation, with any number of clients.

### Professional adds

- Training your own detector (GPU), checkers for every kind of data, test sets, learning by itself, progression alerts.
- Recommendations, approvals, maintenance, what was done, outcome learning.
- Change requests and amendments; brand kits and co-branded reports; the standards assistant.
- Company sign-in (SSO).
- Hourly and licensed weather, after-event alerts, forecasts, exposure ranking.
- 500 sensors, MQTT, operating states and alarm logs; the full event feed; higher API limits.
- Extra organisations when the licence includes them.

### Enterprise adds

- SCIM, engagements, qualifications enforcement, handovers.
- Audit log, allowed networks, data export, the "what changed" API, the highest limits.
- Edge gateways (OPC UA, Sparkplug B, historians), no sensor limit; weather and wear.
- Several organisations per installation.

### Data conversions

A new installation runs conversions 0001–0006 on its empty database in seconds. There is no earlier release to
update from.

### Known issues

- **Industry profiles are starting points.** The packs' asset class profiles have not yet been reviewed by outside
  experts: check classes and severity levels against your own procedures before relying on them (Admin › Standards
  and profiles). Expected: updated profiles in a later minor release.
- **Standards values are yours to enter.** deepdive ships no copies of standards (e.g. IEC TS 62446-3 thresholds):
  values come from your organisation's licensed copy (Admin › Standards values). Not a fault; listed so nobody
  expects them filled in.
- **English only.** The app and help are in English.
- **Thermal images:** radiometric JPEGs from DJI cameras (and those flyr reads) are read for temperatures; other
  makers' formats may not be. Ask on GitHub if yours isn't.
