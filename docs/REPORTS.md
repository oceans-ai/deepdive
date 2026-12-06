# Reports from HTML templates

Reports are made from HTML templates; the report service (services/reports) turns them into PDFs. They were built
in steps R1–R8, and the Word (.docx) reports they replaced were retired before the first release. Decisions (2026-11-11):

- Generated reports: only the wording can be edited, never numbers or data. Data is changed at its source and the report refreshed.
- No Word export for now.
- Importing an existing report: Word (.docx) only.
- Site-level templates are inherited by inspections, which can still make their own changes.
- No certificate-based PDF signatures for now, but the design leaves room for them.

## How a report is made

1. The API builds the HTML (functions/src/reports):
   - `render.ts` takes a template and a report's data, and returns one HTML document for print.
   - `api/templates.ts` (`inspectionContext`) reads an inspection's data and names it as the catalogue does.
   - `sample.ts` provides made-up data for previews.
2. The report service turns the HTML into a PDF: `/v2/render-pdf`, using WeasyPrint.
   - The API sends `dataOnly`, so the service fetches nothing.
   - Images and logos go in as `data:` URIs.
   - `pdfVariant` (`pdf/a-3b`) is available for archive copies.

## Templates (`reports/template.ts`)

A template has two layers:

| Layer | Holds | Who changes it |
|---|---|---|
| `brand` | Colours, fonts (from the service's fonts), logo, page size and margins, `cover`, `coverFoot`, the running `header` and `footer`, the confidentiality line, page numbers, locale | An organisation's administrators |
| `body` | The report's structure: an ordered list of blocks | Team members, from the site level down |

**Blocks:**

| Block | What it does |
|---|---|
| `heading` | Levels 1–3, optionally numbered (1, 1.1, 1.1.1); headings feed the contents |
| `text` | Rich text, cleaned by `sanitise.ts`: no scripts, styles or images |
| `fields` | Label/value table, in one or two columns |
| `table` | One row per item of a collection |
| `repeat` | Blocks repeated per item, optionally with filters, sort, a limit, or a page each |
| `image` | From a field, or a stored file |
| `columns` | Side-by-side blocks; `boxed` draws cell borders (header grids) |
| `box` | A bordered group of blocks |
| `toc` | Contents, with page numbers |
| `spacer` | Empty space |
| `page-break` | Starts a new page |

Any block can have `when: field` to appear only when that field has a value.

**Placeholders** (`reports/fields.ts`):

- Written like `{{asset.name}}`.
- Grouped by level: `org`, `client`, `site`, `asset`, `inspection`, `report`, `summary`.
- Inside a repeating block, the current item is named by its collection's item name: `{{finding.severity}}`, `{{member.role}}`, `{{revision.rev}}`.
- `LEGACY_FIELDS` maps the Word placeholders (`{{assetName}}`) onto these, for importing Word templates.
- When a report is made, the API reports placeholders it doesn't know and fields with no value.

**Starters** (`reports/starters.ts`) are the Word templates converted:

| Starter | From |
|---|---|
| Standard inspection report | `New-Default-template.docx` |
| Short inspection report | `Default-template.docx` |

## API

| Route | Does |
|---|---|
| `GET /v1/templates/catalogue` | The placeholders, collections, kinds of block and fonts |
| `GET /v1/templates/starters` | The starting templates |
| `POST /v1/templates/render` `{ template \| starter, inspectionId?, format: html \| pdf \| check }` | With an inspection: those who can see it, its data, marked DRAFT. Without: made-up data, marked SAMPLE |

The app's page is Administration → Report templates (`workspace/report-templates-page.component.ts`).
The check is `dev/smoke/report_templates_smoke.py`.

## Keeping and applying templates (R2: `api/template-library.ts`)

There are three levels of template:

| Level | Holds | Who changes it | How it's saved |
|---|---|---|---|
| Organisation | Brand and structure; several per kind (inspection, daily) | Administrators (`administer`) | Draft, then publish. Each publish is a new version (`html_template_versions`) that never changes. Retire instead of delete; only never-published drafts can be removed |
| Site version | Its own structure | Those who `contribute` at the site and are staff of the organisation | Draft, then publish, as above |
| Inspection | Its choice of template, and optionally its own structure | Those who may change the inspection | In use as saved |

- A site version always takes the brand of its organisation template's **latest published** version, so brand changes reach every site. Saving a brand on a site version is refused (403).
- Retiring an organisation template also stops its site versions from being picked.
- Organisation templates say where they apply (`PUT /v1/templates/:id/applies`): organisation default (one per kind), industries (the configured list), asset types, standards (asset class profile keys), sites, assets.

**The template an inspection uses** (`resolveFor`) is the most specific match, in this order:

1. The inspection's own choice
2. A template assigned to the asset
3. The site's version, or a template assigned to the site
4. A template linked to the inspection's standard (its profile)
5. A template for the asset type
6. A template for the industry
7. The organisation default
8. The built-in starter

Ties go to the latest published. The organisation is the one reporting (the inspection's domain).

**Screens:**

- Administration → Report templates: your templates (add from a starter or copy, rename, publish, where it applies, retire, delete drafts).
- An inspection's Reports tab: which template it uses and why, "Use another", and Preview PDF.

The check is `dev/smoke/template_library_smoke.py`.

## The editor (R3: `frontend/src/app/template-editor/`)

The editor is at `/dashboard/templates/:id/edit`. It opens from Report templates → Edit, from "Make a site version", or from an inspection's Reports tab → "Adjust for this inspection". It has three columns:

- **Left, three tabs:**
  - **Sections:**
    - a palette of blocks: drag into the outline, or click to add after the chosen block;
    - the outline: drag to reorder or nest (inside repeat, box and column blocks), with up / down / copy / remove buttons;
    - Cover, Foot of the cover, Header and Footer are folded at first, and appear for organisation templates only.
  - **Brand:**
    - seven colours, with a warning when text would be hard to read;
    - fonts and size;
    - logo upload;
    - cover layouts (classic, colour band, photo), cover background colour or photo, full bleed, frame;
    - header and footer background, text colour and line;
    - confidentiality line, page numbers, page size, orientation and margins, date format.
    - It is read-only, with a lock notice, on site and inspection versions.
  - **Placeholders:** drag into text, or click into a text box and then click one. The fields of the collection being repeated come first.
- **Middle:** the chosen block's settings, which depend on its kind. Tables and repeats have columns, conditions, order, a limit and a "when there are none" text. Every block has "Show only when this has a value".
- **Right:** a live PDF preview, refreshed 1.2 s after a change, with made-up data or an inspection's.

Undo and redo work with Ctrl+Z / Ctrl+Shift+Z. You save as a draft, then publish; an inspection's version is in use as soon as it's saved.

**New brand looks** (`reports/template.ts`, `render.ts`):

- `coverStyle` `{ background, image, bleed, frame }`
- `headerStyle` and `footerStyle` `{ background, ink, rule }`
- text and heading `tone`: ink, primary, accent, muted or light — the brand's colours only
- box `fill` (primary, accent, tableHead, ink) and `border`
- `COVER_LAYOUTS` in `starters.ts`, served with the catalogue

**Template images:**

- Uploaded with `POST /v1/templates/:id/images?name=` by whoever may change the template.
- Only PNG, JPEG or SVG, up to 5 MB. The file's contents are checked; SVGs with scripts or links are refused.
- Kept at `templates/<orgId>/<templateId>/…`; `GET /v1/templates/:id/image-link` gives a link for the editor's thumbnails.
- A saved template may name only its own organisation's template images.
- When a report is made, only those go in — or, for a template sent as-is, those of an organisation the caller works in. Any other stored file named in a template is left out.

The check is `dev/smoke/template_editor_smoke.py`.

## Formal reports (R4: `api/html-reports.ts`)

HTML reports are `reports` records with `engine: 'html'`, so the existing machinery applies to them: signatures (qualifications, the T3 second signer), sealing when locked and approved, change requests and amendments, and the next revision superseding the last. The classic report routes (edit) refuse them.

| State | What happens |
|---|---|
| Draft | "New report from template" on the Reports tab copies the template the inspection uses (later template changes don't alter it; "Use template vN" takes the newest, keeping wording edits). Shows live data, marked DRAFT. Only the team sees the draft PDF |
| Locked for review | The data is taken as it is (a snapshot) and its fingerprint recorded. Reviewers mark it reviewed; an approver (not its author) approves and signs. If the data changes after locking, approval is refused and the page says to unlock and lock again. Unlocking clears the signatures |
| Sealed and issued | Locked and approved: the inspection is sealed (`seals.ts`) and `issue()` makes the final PDF: PDF/A-3b, no watermark, the revision, issue date, verification link and QR code. Its SHA-256 is recorded on the report and the seal. If issuing fails it can be retried ("Issue the final PDF"); the seal stands |
| Superseded | When the next revision is issued, the old report gets a copy marked SUPERSEDED. Its issued file is kept, unchanged |

**Wording:** the headings and text blocks of the report's sections can be edited; the cover, header and footer are the brand's. Placeholders must stay, because data changes only at its source (400 otherwise). The page shows them as locked chips.

**Document control** (in the catalogue and the Standard starter):

- `report.status`, `report.issued`, `report.verifyUrl`, `report.verifyCode`, `report.qr`
- the collections `approvals` (role, name, organisation, qualification, date), `distribution` (edited on the report) and `revisions` (from the inspection's seals, with a description)

**Verification:**

- `/verify/:code` needs no sign-in (`GET /v1/verify/:code`).
- It shows the report, document number, revision, issue date and issuer, whether it is current or superseded (and by what), and the SHA-256 of the issued PDF.
- A PDF can be checked against that fingerprint in the browser; the file isn't uploaded.

**Certificate signatures (PAdES)** are not built. When a customer asks, they would sign the issued file at `issue()` (`final.signature` is reserved for this).

The check is `dev/smoke/html_reports_smoke.py`.

## Findings' pictures and history (R5: `api/report-media.ts`, `render.ts`)

**Blocks:**

| Block | Shows |
|---|---|
| `finding-image` | Inside "repeat for each finding": the finding's image with its outline, cropped around it or whole. `with: twin` puts the other camera's image of the same capture beside it (thermal and visual, from paired data sets). `with: previous` shows the same spot at the previous sealed inspection, with the change |
| `gallery` | Findings' images in a grid of 1–4 columns, filtered, sorted and limited like tables, with captions |
| `timeline` | Inside the repeat: the same spot at each earlier sealed inspection, then now |
| `chart` | Findings by severity (severe / moderate / minor = levels 3+ / 2 / 1) at each of the asset's sealed inspections and this one |

Figures are numbered ("Figure 3 · F-002 Crack (Moderate) · location").

**Comparison data:**

- The previous inspection is the asset's latest sealed one before this one.
- Findings are matched on asset tags, preferring the same class, then on module.
- Each finding gets `change` (new, worse, same, better), `previousSeverity` and `previousDate`, which can be shown and used in filters.
- Collections: `resolved` (the previous inspection's findings not found again) and `history` (the asset's inspections).
- `summary.*`: the previous inspection, its date, and the counts of new, worse, same, better and resolved.

**Images:**

- Drawn from each image's 1280 px medium copy, the frame finding outlines are stored in.
- The data holds only references (also in a locked report's snapshot). The renderer leaves markers, and `putImagesIn` reads each image and makes an SVG: cropped by `viewBox`, outline in red with a white halo.
- A missing file shows "Image not available". Sample previews draw made-up images (`sample:` paths).
- Large reports: the call to the report service allows bodies up to 400 MB.

**Not yet:** the twin is shown whole (mapping the outline onto it needs the camera alignment), and these images aren't checked against an amendment's sealed versions.

The Standard starter gained:

- a gallery of findings of moderate severity and above;
- "Changes since the previous inspection" (summary, chart, inspections table, not found again), shown only when there is a previous sealed inspection;
- "Findings in detail" (moderate and above, up to 200): details, thermal and visual side by side, then and now.

The check is `dev/smoke/report_media_smoke.py`.

## Findings to Excel or CSV (`api/findings-export.ts`, `reports/findings-export-dialog.component.ts`)

**Export findings**, on the inspection's Reports page, opens a dialog:

- Choose the columns, by group. Put them in order by dragging. Start from **Basic** or **Everything**.
- Narrow the findings by severity, method and review.
- Download an Excel file or a CSV.

The browser remembers the choice.

The findings and references (F-001…) are the same as in the inspection's reports. `templates.ts` `liveFindings` is shared by both.

Columns:

| Group | Columns |
|---|---|
| Finding | reference, class, severity, condition, method, status, review, AI confidence, found by, note, dates, link to the finding in Review |
| Where | asset tags (names and codes), the module on the plant drawing, its names A–G, the image, when it was taken, its GPS position in decimal degrees |
| Defect class | its description, its standard class, the standards the profile is informed by |
| Compared with the previous inspection | the change, the severity then, the date. Not offered during a blind first pass |
| Inspection | site, asset, inspection |
| Results | anything a finding holds as a group of values (`measurements`, `thermal`, `visual` scan, …), found in the findings themselves |

The results columns are why the export needs no code change for a new kind of test data or data-stream result kept on findings later.

Known keys have labels (for example ΔT (K) and Length (mm)). Other keys are named from their key.

**The files:**

- **Excel:** numbers as numbers, dates as dates, links as links, a filter on the header row, and an "About this export" sheet listing the filters and the columns.
- **CSV:** UTF-8 with a byte-order mark (so Excel opens it correctly) and CRLF line endings.
- **Both:** a text cell that starts with `= + - @` is written with a leading `'`, so a spreadsheet won't run it as a formula.

The check is `dev/smoke/findings_export_smoke.py`.

## Standard blocks (`api/content-blocks.ts`, Admin › Standard blocks)

Standard blocks are sections written once and put into templates and reports. Examples: the scope and method, safety rules, the defect classes and standards, a site's access rules, an asset's history.

A block is made of the same blocks as a template:

- headings, text and placeholders such as `{{site.name}}`;
- details tables, tables and "Repeat for each";
- images, columns and boxes;
- finding images.

A block can't hold a contents list or another standard block.

**How they're stored.** Blocks are templates of kind `block` (`template-library.ts`). They use the same editor, drafts, published versions, retiring and images. The editor shows them without the Brand tab. They are listed on their own page, not with templates.

| Level | Kept by |
|---|---|
| Organisation | its administrators |
| Site | the site's team (`contribute` at the site) |
| Asset | the asset's team (those who may edit it) |

**Keys.** A block has a key, such as `safety-rules`. Blocks with the same key are versions of one another. "A version for a site or asset" makes one.

**In a template.** The **Standard block** block names one of two things:

- **A key:** the nearest published block for the inspection is used: the asset's, else its site's, else the organisation's. A "Safety rules" section in one template therefore becomes each site's own.
- **One block, by id:** that block is always used.

Drafts and retired blocks aren't used. A block that isn't found leaves a note in the preview's warnings.

**Rendering.** Blocks are put in place before rendering (`expandContent`). Their block ids are prefixed with the standard block's id, so the same block used twice stays apart.

**In a report.** The **Sections** tab on the report page lets you:

- drag the report's sections, and the parts inside them (a finding's details, images, then and now), into order;
- remove sections;
- add standard blocks.

`PUT /v1/html-reports/:id/arrangement` accepts only these changes:

- Blocks may move, but only within the lists they repeat in. A finding's parts stay inside "for each finding".
- Blocks may be removed.
- Standard blocks the inspection's reports can use may be added.
- A block's own settings may not change. They are the template's, or the inspection's version of it.

Wording edits are kept for the blocks that remain.

**Versions in a report.**

- While a report is a draft, it shows the latest published version of each block.
- When it is locked, the versions it used are kept with its snapshot (`contentUsed`). A newer version appears only after it is unlocked.
- A block's wording isn't edited in the report: it is the organisation's standard text.

"Use template vN" replaces the arrangement with the template's sections.

**Defect classes and standards** are collections templates and blocks can use:

- `classes` has each class's name, description, severity levels, standard class, reference, findings and highest severity.
- `standards` has the codes and titles the profile is informed by.

Profiles hold standards for the profile as a whole. Per-class references (`reference` on a profile's defect class, or on the inspection's class) show when they are set.

**Rearranging inside a block.** In the editor, a table's columns and a details table's rows can be dragged into order.

The check is `dev/smoke/content_blocks_smoke.py`.

## A finding's pictures and layout (`cameras.ts` PICTURE_KINDS, `render.ts`, editor `findingLayout`)

**Pictures by kind.** A capture can have several cameras' images: thermal, visual (wide), zoom, and later others such as UV, electroluminescence or data-stream stills.

- `report-media.ts` collects every other camera's image of the finding's capture as `others`. Each image carries a `kind`, taken from its camera, else its data set's kind (`dataType` or `camera`), else the inspection's type. `twin` stays, as the first of `others` that isn't a zoom, so older locked reports still render.
- A kind is any slug (`cameras.ts` `PICTURE_KIND`). The catalogue's `pictureKinds` is only what the editor offers, so a new camera's pictures can be asked for without code changes.

| `finding-image` setting | Shows |
|---|---|
| `with: none` | One picture. `picture`: the finding's own (default), `other` (the other camera, not a zoom), or a kind (`thermal`, `visual`, `zoom`, `uv`, …). A kind the capture hasn't got shows an empty frame ("No thermal image"), so layouts stay in line |
| `with: twin` | Every camera of the capture side by side, without the zoom. `first`: the kind shown first; otherwise the finding's own picture comes first |
| `with: previous` | Then and now, as before |

Outlines are drawn only on the image the finding was marked on (the others are in another camera's frame).

**Ready-made layouts.** In the editor, choosing a "for each finding" block shows a Layout row. Each layout puts the heading first, lays out the details and pictures, then keeps the rest (then and now, notes, …) in order. Columns directly inside the section are taken apart first, so one layout can follow another; Undo goes back.

| Layout | Gives |
|---|---|
| Stacked | Details (2 columns), then every camera side by side |
| Pictures left / right | Columns 58 / 42: the pictures beside the details |
| Three across | Thermal only, visual only, details |
| Visual above | Visual large, then thermal beside the details |
| Compact | A small picture (as found) beside the details |

**Editor.** The Add panel stays at the top of the left side (it can be folded away); only the outline scrolls under it, so blocks can be dragged straight into a finding's section.

**A report's Sections tab.** "Add layout" adds Columns, Box, Space or a Page break after the chosen block (inside a finding's section when a part of it is chosen). A layout block's own layout (column widths, a box's frame and padding, a space's height) can be changed there; every other block's settings still can't. The server's check compares a table's or details table's columns as settings too; before, they weren't compared.

The check is `dev/smoke/finding_layouts_smoke.py`.

## Daily reports (R6: `api/daily-html.ts`, `api/daily-context.ts`, Daily starter)

Daily reports use the same engine, library and editor as inspection reports. Their templates are of the `daily` kind: in Admin › Report templates, switch to **Daily reports**. Decisions (2026-11-12):
- the review flow stays, with send-back added, and the report is fixed on approval;
- the old HTML daily templates keep working until R8;
- extra fields are defined on the template;
- findings are referenced, not repeated.

**Template content.**

| Placeholders | What |
|---|---|
| `day.*` | The form: number, day, revision, project, location, client, description, work permit, work site, location, person in charge (name, company, position), weather, progress, next 24 hours, comments, safety incidents, near misses, safety notes, crew hours, findings recorded that day, the link and QR code to them, author, reviewer and approver with dates, status, logo |
| `day.extra.<key>` | The template's own fields (Fields tab): short text, paragraphs, number, date, choice, yes/no. Site and inspection versions may have their own |
| `timeLog`, `crew` | The day's time log and crew (with hours) |
| `dayFindings` | The findings recorded that day (by their creation day, UTC), counted by class and severity |
| `attention` | Findings the author marked as needing immediate attention: ref, class, severity, location, note, and a link to each (`link` type: "Open") |

Everything else in the catalogue (inspection, asset, site, client, organisation) works as in inspection reports. Findings' pictures and history aren't looked up for daily reports. The **Daily report** starter follows the daily HTML template used so far: the header repeated on each page, the work, personnel, the day, time log, crew, safety, the day's findings counted with a link and QR code to them in Review, those needing attention, review and approval, and the verification block.

**Flow.** draft → sent for review → reviewed → approved.
- Only the team writes, and only while it's a draft.
- Only the named reviewer marks it reviewed; only the named approver approves it.
- Either can **send it back** with a comment while it's with them. It becomes a draft again, and the author is emailed.
- Emails go to the reviewer on submit, the approver once reviewed, and the author when it's sent back.
- **On approval:** the daily context, the template, its version and the standard blocks used are kept in `snapshot`, so later changes don't show. A PDF/A is made with a verification code and QR (`/verify/<code>` finds daily reports too). The PDF is stored at `reports/daily-reports/<id>.pdf` and emailed to the author, reviewer and approver. "Send to…" sends it to others.
- An approved report can't change, be sent back or be deleted. Only a draft never sent for review can be deleted.

**The only way.** Every inspection makes its daily reports with the engine. The general daily-report routes (`api/dailyreports.ts`) change only who the Send dialog sends a report to, and remove a draft.

**Review link.** `review?day=YYYY-MM-DD` opens Review filtered to the findings recorded that day (filter `madeOn`, chip "Findings of …").

**Screens.**
- The inspection's Daily reports tab: the template in use (choose another, adjust it for this inspection, preview), the list, and "New daily report", which numbers the report and carries over the last report's details and crew.
- The report's page (`/dashboard/daily-reports/:projectId/:id`):
  - the form in tabs (Day, Work, Crew, Safety, Findings, More, Review), saved as typed;
  - the PDF beside it;
  - the flow buttons;
  - why it was sent back;
  - its history.

The checks are `dev/smoke/daily_templates_smoke.py` (R6a) and `dev/smoke/daily_reports_smoke.py` (R6b).

## Guided template building (R7a: `reports/recipes.ts`, template wizard, editor checks and tour)

The aim is a short learning curve: people build templates from questions and ready-made parts, see real values, and are told what to fix.

- **Template wizard.** Admin › Report templates › New template › *Step by step*:
  1. Inspection or daily report, and who reads it (a client or the team).
  2. The sections, pre-chosen for that audience.
  3. The cover (Classic, Colour band, Photo, None), the main colour and the name.

  `POST /v1/orgs/:orgId/templates { wizard }` builds the template (`templateFromAnswers`): the starter's brand, the chosen cover and colour, then the sections in their usual order, each with ids of its own. It opens in the editor, previewed with one of the organisation's inspections (`?preview=inspection`).
- **Ready-made sections** (`RECIPES`, in the catalogue as `recipes`). The editor's Add panel has *Blocks | Ready-made sections*. A click adds a whole section after the chosen block.
  - Inspection reports: Contents, Introduction and scope, The asset and site, Client and contacts, Summary of findings, Findings in detail, Picture gallery, Changes since the previous inspection, Defect classes and standards, Inspection team, Sign-off.
  - Daily reports: the work and the people, weather/progress/plan, time log, crew and hours, safety, the day's findings, needing immediate attention, review and approval.
- **Placeholders with their values.** Previews are asked `withValues` and return each detail's value as short text (images as "(image)"). The Placeholders tab shows it beside each name, for the made-up data or the chosen inspection, and searches it too.
- **Checks while editing.** Previews also return `unknown`, `missing` and `counts` (items per list). The panel above the preview lists what to look at, each with a button:
  - an unknown detail ("Show me", "Remove it");
  - a finding image or timeline outside "For each finding" ("Move it into …");
  - example wording, or a heading still called "New section";
  - no sections yet ("Add ready-made sections");
  - the logo used but not set ("Add a logo").

  It also has notes: lists that are empty here, and details with no value for this inspection.
- **Tour.** "Show me around" in the editor's header gives six steps: Add, the outline, the chosen block, Brand and details, the preview and checks, Save and publish. It starts by itself the first time (`localStorage dd.editorTour.v1`), but not under automated browsers.
- **Fixed with it:** copying a details table in the editor failed, because its `columns` is a number.

The check is `dev/smoke/guided_building_smoke.py`.

## Client brand kits (R7b: `api/brand-kits.ts`, Admin › Brand kits)

A brand kit is a client's logo, colours (main, accent, table headings and their text) and fonts. Decisions (2026-11-12):
- **Who keeps a kit.** A client organisation keeps its own (Admin › Brand kits › *Our own kit*: how reports others make for it look). A vendor keeps one for each of its clients. The client's own kit wins; the vendor's is used when the client has none.
- **When a kit is used.** Each template decides: in the editor's Brand tab, *Whose brand* is "Ours", or "The client's, when they have a kit" (`brand.use = 'client'`).
- **Who runs the installation.** Operators choose under *Who runs this copy* (`installation/hosting`).
  - **A service provider:** reports are co-branded. The kit's colours, fonts and logo (as the client logo) apply, and the provider's logo stays where the template places it.
  - **The client itself:** reports are entirely the client's. The kit applies whatever the template says, and the provider's logo is left out.

**Details.**
- The client of an inspection is the asset's owner organisation. When the vendor holds the asset itself, it is the vendor's client company.
- Kits are `brand_kits` records `<orgId>--own` or `<vendorId>--org-<clientOrg>` / `--company-<id>`. Logos are stored under `brand-kits/<orgId>/<key>/` and checked like template images.
- Kits apply in previews, formal reports and daily reports (`applyBrandKit`).
- A formal report keeps the kit as it was when locked (`reportData.brandKit`). A daily report keeps it when approved (`snapshot.brandKit`).

The check is `dev/smoke/brand_kits_smoke.py`.

## Word files as templates (R7c: `reports/docx-import.ts`, `api/template-library.ts` importWord)

Admin › Report templates › New template › *From a Word file*: either a Word template with `{{placeholders}}`, or a finished old report (decision 2026-11-12). It is read without an XML library, by a small WordprocessingML reader. `POST /v1/orgs/:orgId/templates/import-word?name=` (administrators) makes a draft in the organisation's brand and opens it in the editor, previewed with an inspection.

| In Word | In the template |
|---|---|
| Title, Heading 1–3 (by style name, from `styles.xml`) | Headings at levels 1–3 (not numbered when the text already is) |
| Paragraphs (bold, italic, underline, line breaks) | Texts (consecutive paragraphs together). A paragraph with a placeholder goes in as plain text, so a placeholder split across differently formatted runs stays whole |
| Bulleted or numbered paragraphs | A list |
| Tables of labels beside placeholders (2 or 4 cells a row) | A details table |
| Other tables | A fixed table inside a text (noted: use a ready-made section or a Table block for data) |
| PNG and JPEG pictures | Images, stored as the template's own (`templates/<orgId>/import-…/`), up to 40, 5 MB each |
| Page breaks, a table of contents | Page breaks, the Contents block |
| `{{assetName}}` and the other Word placeholders | Mapped onto the catalogue (`LEGACY_FIELDS`). Unknown ones are noted and shown by the checks |

The Word header, footer and cover aren't brought in, because the template uses the organisation's brand. What didn't come in is kept as `importNotes` and shown in the editor's checks until the template is first saved.

**A finished old report** has fixed wording. The editor's checks find texts and headings that contain one of the previewed data's details, such as the asset name, site or client (values of 4–79 characters, not numbers, not report or summary fields). They offer "Use {{asset.name}}", which replaces the wording with the placeholder so it fills in for each report.

The check is `dev/smoke/word_import_smoke.py`, which uses made-up Word files built with python-docx.

## The Word path retired (R8)

Reports are made from report templates only.

- **An inspection's Reports page** shows the template panel: the template in use, Use another, Adjust for this inspection, Export findings, Preview PDF and New report from template, plus the reports made from templates. Gone: *Make report*, *Upload template*, and the Templates, Standard Report Blocks and Daily Report Template tabs. Their replacements are Admin › Report templates (inspection and daily), Admin › Standard blocks and Word import.
- **The Standards page** no longer has the daily template library (Admin › Report templates › Daily reports instead).
- **Daily reports:** every inspection makes them with the engine.
- **The old report editor's data sections are now in the engine:**
  - *Equipment used* is the `equipment` collection (`reports/equipment.ts`: the inspection's and its data sets' equipment, specifications, calibration on the inspection's date, cameras not in the register) and a ready-made section;
  - *By condition* is the ready-made section *Findings by severity* (three filtered tables).
- **Sections per asset tag and per saved view** (`reports/groups.ts`):
  - **`tags` collection:** each asset tag with findings, with name, counts and highest severity.
  - **`views` collection:** the inspection's and the organisation's saved views of Review, each with the findings its filter keeps. The finding parts of the filter are matched on the finding; the item parts (chosen items, data sets, review, capture days, tags, panels) on its image.
  - **Narrowing:** inside "for each tag" or "for each view", a "for each finding", a findings table or a gallery shows that group's findings only (`_findings`).
  - **Ready-made sections:** *A section per tag* and *A section per saved view*. To keep one view, filter the views by name.
- **Create CSV** (the solar CSV) is retired: Export findings gives the same columns (plant names, image, class, severity, note, link, temperatures) as Excel or CSV.
- **Removed before 1.0 (2026-12-03):** the Word report API (reports made, edited, generated, final uploads, report jobs, Word templates, report covers, the organisation's saved report sections, the classic daily reports and their templates) and the report service's Word engine (LibreOffice, python-docx). Locking, signing and sealing a report are in `api/report-signing.ts`; new inspections no longer get a Word template record. No old Word reports come to the new platform.

The checks are `dev/smoke/word_retired_smoke.py` and `dev/smoke/report_groups_smoke.py`. Retired with what they tested: `templates_smoke.py` (the old daily template library), `reports_ui_smoke.py` (the Word report editor), and with the Word API `reports_api_smoke.py`, `report_service_smoke.py`, `dpr_smoke.py` and `dailyreports_api_smoke.py`. `equipment_smoke.py` checks the equipment through a report template, and `convergence_smoke.py` no longer has the editor's sections.

## Further report work

- ~~**The outline on the other picture**~~: done 2026-11-12 (`functions/src/outline-map.ts`). In reports, side-by-side pictures and a picture of the other camera carry the finding's outline mapped into their own pixels, drawn dashed because it is approximate. The mapping goes through the plant layout when both images are placed on it. Otherwise it goes about the image centre for a dual camera's images of one capture, which share the gimbal: each image's field of view comes from its 35 mm focal length (EXIF), else from its camera's field of view in the equipment register. With neither, there's no outline, as before. Review does the same on the twin pane without a plant layout (`review/coverage.ts` `centreMap`): dashed, with "≈" in the label; a click selects the finding. Not covered: images of different captures with no layout (two data sets of one spot taken at different times); those would need an alignment the user sets. Lens distortion and the lenses' few centimetres apart are left out. The check is `dev/smoke/outline_map_smoke.py`.
- ~~Measurements made with Review's measuring tool in reports~~: done with industry packs P2 (docs/PACKS.md).

## Steps

| Step | Scope | Status |
|---|---|---|
| R1 | Engine, catalogue, starters, preview | **done** |
| R2 | Template library and rules: saved templates, versions, retiring, applying by industry/site/asset type/asset, site templates inherited, inspection changes, brand lock, links to standards | **done** |
| R3 | Drag-and-drop editor | **done** |
| R4 | Formal output: generate → edit text → approve → seal, document control, DRAFT/SUPERSEDED, PDF/A, verification QR and fingerprint (signatures later) | **done** |
| R5 | Content blocks: findings with images, galleries, measurements, thermal, plant map, team with roles and qualifications, equipment, past findings compared | **done** (images, twin, previous, timeline, gallery, chart, changes; plant map, equipment and qualifications in tables still to come) |
| — | Findings export to Excel / CSV, columns chosen | **done** |
| — | Standard blocks (organisation, site, asset), report sections arranged | **done** |
| — | Finding pictures by kind, pair order, ready-made finding layouts, layout blocks in a report's sections | **done** |
| R6 | Daily reports on the same engine | **done** (templates, extra fields, flow with send-back, fixed on approval, findings referenced with a link) |
| R7 | Guided building (wizard, ready-made sections, placeholder values, checks, tour); Word import; client brand kits | **done** |
| R8 | Word templates retired | **done** (the Word path removed from the app, the API and the report service before 1.0; sections per tag and per saved view; Create CSV retired) |
