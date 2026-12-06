# The standards assistant

**Edition:** Community and Professional (2026-11-26).

An organisation uploads its own procedures and its clients' specifications. deepdive reads each one into its clauses
and tables, and proposes from them what the organisation's profiles need: defect classes, severity and acceptance
criteria, measurements, report contents and values. Every proposal says which clause, table and page it came from.
Nothing changes in a profile until one of the organisation's standards keepers accepts it.

## Steps

| Step | What | Status |
|---|---|---|
| S1 | Upload under a declaration; read into clauses and tables with their pages | Done (2026-11-26) |
| S2 | Proposed defect classes, levels and measurements, matched to the profile's own (no duplicates); applied item by item | Done (2026-11-26) |
| S3 | A report template draft from what the document says a report must contain | Done (2026-11-26) |
| S4 | Values from its tables (and "shall not exceed" sentences) as draft limits, shown on Standards values | Done (2026-11-26) |
| OCR | Scanned pages read by OCR into the same clauses and ruled tables; values from them marked to check | Done (2026-11-26) |
| Tables without lines | Columns set by spacing (PDF, scans) or with tabs (Word) read as tables | Done (2026-11-26) |

## S2: proposals for a profile

On a read document, choose one of the organisation's profiles and press **Propose**. The work runs in the background
(`propose-standard`), and **Review** then lists what the document proposes:

| Item | From | Applied as |
|---|---|---|
| **The document as a reference** | Its code and title. Always applied when it is the organisation's own procedure | A profile reference (`always` for its own) |
| **Levels** | The first table whose first column is a category, severity, grade or level, and whose rows are numbered. Each level's condition comes from its place in the scale (the lowest is *none* when it says "no defect" or "acceptable") | The own `levels` of the classes added from the document. The profile's own scale stays as it is: changing it would break trends |
| **Defect classes** | The clauses under a heading about defects, damage, findings or indications (not those about severity, criteria, reporting…) | **Add as a new class**, offered when the document applies (`standards: [code]`), with its clause as `reference` and the document's levels; or **Same as** an existing class (matched by name), which adds the clause to its reference. A class that names no standards stays offered always. Or **Leave out** |
| **Measurements** | A "Measurements" clause's own clauses, with units from their words ("in millimetres"), and "record its length and depth" in a class's clause | The organisation's own measurements (Industry packs › own additions), asked for by the classes. Only for administrators. One it has already (a pack's or its own) is never added again |

**Two passes:**
1. **Rules** (no AI): always run, so the assistant works without a language model.
2. **The language model**, when one answers: the organisation's own (an engine of kind *llm* it has switched on),
   otherwise the installation's self-hosted one (`LLM_URL`). It may add classes and measurements the rules missed, and
   descriptions. Its items are marked **AI**. What it says is kept only when the clause it names exists and what it
   names is in that clause, and its measurements only when they are named there (and are a dimension or have a unit).
   Small models write JSON loosely (repeated keys, the clause number in the name); that is read, but nothing else is
   trusted. The proposal records which model wrote it.

**Applying** makes the profile's next version, with a change note naming the document and what changed. It is refused
when the profile has changed since the proposal was made ("propose again"), and a proposal is applied once only.

API: `POST /v1/standard-documents/:id/propose { profileKey }`, `GET …/proposal`,
`POST …/apply { profileVersion, decisions: { itemId: { decision, name?, unit? } } }`.

**Tried with Apertus 1.5B** (2026-11-26, 8 GB GPU, 4k context): it answered in about 2 seconds and found the same
classes as the rules, plus *Orientation* for cracks. Its JSON was loose, and it listed "Severity" as a defect, which
the checks left out. A larger model (Apertus 8B, Mistral Small) should do better on documents whose structure the
rules don't recognise.

Checked by `dev/smoke/standard_documents_smoke.py` (53 checks across S1–S4, with whichever model is running or none)
and `dev/smoke/standards_assistant_check.js` (18 checks, no stack: the rules, a real small-model answer, a made-up one
that invents things, report requirements, limits and units).

## S3: a report template draft

The same proposal holds a **Report template** item when the document has a clause about reports (reporting,
deliverables, documentation) that lists what a report must contain: its list items (a), b), –, •) or its "shall include
/ state / give" sentences.

- **Each requirement is mapped to the ready-made report sections** (`reports/recipes.ts`) by its words:
  - the date and the inspector → *Inspection team*;
  - the turbine or asset → *The asset and site*;
  - each defect → *Summary of findings*, plus the pack's own register (the *Blade damage register* for wind, the
    *Anomaly register* offshore);
  - photographs → *Findings in detail*;
  - recommended action and urgency → *Recommendations*;
  - equipment and calibration → *Equipment used*;
  - standards and criteria → *Defect classes and standards*;
  - previous inspection → *Changes*;
  - sign-off → *Sign-off*.
- **"Category 3 or above"** limits the pictures to findings of that severity and up.
- **Requirements no section covers** (the weather on the day, say) go into a *To complete* section of the draft, each
  with its clause.
- **Applying** makes an organisation template draft (`addDraft` in `api/template-library.ts`, checked like any
  other). It applies to nothing until someone edits it, says what it's for and publishes it. The result links to the
  template editor. Only administrators add templates; the result says so otherwise.

## S4: values

Limits the document gives become **draft limits on the profile** (`profile.limits`: `draft: true`, a `basis` naming
the clause and table, and `fromDocument`). Their sources:

- **A table** with a limit column (limit, maximum, allowable, acceptance, reject) and optionally a warning column
  (warning, alert, monitor, action level). The first column names the measurement, with its unit in brackets
  ("Depth (mm)").
- **A sentence:** "The area of a lightning burn shall not exceed 400 mm²".

How they are handled:

- **Measurements:** only for measurements the organisation has, or is adding in the same proposal.
- **Units:** lengths and areas are converted to the measurement's unit (400 mm² to 4 cm²). Other mismatches are left
  out with a note.
- **Review:** the values can be changed before applying.
- **From a scan:** a value read by OCR carries a scanner mark: check it against the page it names. When OCR was unsure
  of its cell (low confidence), the mark is red and the value starts unticked. It is applied only once someone ticks it.
  The severity levels from a scanned table carry the same mark.
- **Where they show:** Measurement limits shows them marked *draft*, and **Standards values › Limits from your
  documents** lists them, with where each came from. Each is a draft until the organisation sets its own limit on
  Measurement limits, which then wins and is shown as *Your own set*.

All four steps are applied together. The apply works everything out (including checking the template) before writing,
so a failure leaves nothing half done.

## Whose responsibility, and what keeps it safe

The uploader declares, before the file is accepted, that the organisation may upload the document and have it read
by the platform's AI within the organisation. The words depend on the kind of document:

| Kind | The declaration |
|---|---|
| Our own procedure | It is the organisation's own document, and the organisation may upload it and have it read by AI within the organisation |
| A client's specification | The client allows it |
| A published standard | The organisation holds a licensed copy of the edition, and its licence allows the standard to be read by an AI system within the organisation |

What else keeps it safe:

- **The record:** the server records the declaration (its words and their version, who made it, when). What the
  browser sends for who and when is ignored. The record stays when the document is removed.
- **Published standards are off** until the installation's operators switch them on (Operator page, *Published
  standards*). The decision belongs to the organisation running the installation, made with its own legal advisers:
  publishers' licences differ on whether their standards may be read by AI, and only the operator knows its
  organisations' licences and its country's law. The card advises leaving it off unless that review has been done.
  To switch it on, an operator gives their name, their role and the organisation running the installation, and
  accepts four statements (`functions/src/published-standards-terms.ts`):
  1. they are authorised to decide for that organisation;
  2. the organisation has reviewed this with its own legal advisers and decided to allow it;
  3. every organisation on the installation remains responsible for holding a licence that allows each published
     standard it uploads to be read by AI (deepdive doesn't check licences);
  4. oceans.ai Pte Ltd, the maker of deepdive, doesn't decide, review or control what is uploaded, and the
     organisation releases oceans.ai Pte Ltd from liability for standards uploaded and indemnifies it against claims
     arising from them, to the fullest extent the law allows.

  The server records who, when, the words as accepted (with the organisation's name) and their version, and keeps a
  history of every change (on or off, with a reason). Each published standard uploaded keeps, with its declaration,
  the switch that allowed it. Switching off stops new uploads, and files not yet uploaded for documents already
  made; standards already read stay with their organisations until they remove them.

  The wording is a draft for legal review. New words raise `TERMS_VERSION`, and that switches published standards
  off on every installation until an operator accepts the new ones. The matching clause for the terms of use is in
  [TERMS-PUBLISHED-STANDARDS.md](TERMS-PUBLISHED-STANDARDS.md).

  `STANDARDS_ASSISTANT_PUBLISHED=off` on the API server keeps it off whatever the operators choose: oceans.ai's own
  hosted service (where oceans.ai is the operator, and its own counsel decides), or a customer that wants it locked.
- **A published standard uploaded as something else is refused.** When a document uploaded as *our own procedure* or
  *a client's specification* is read, the reader (`published_signs` in `reader/read.py`) looks for the marks published
  standards carry. These lines are in the running headers and footers it otherwise leaves out, and the Word file's own
  header and footer are read for them:
  - **A publisher's copyright line** (© ISO, © IEC, © DNV AS, American Petroleum Institute, ASTM, BSI, CEN and others)
    or **its reproduction notice** ("No part of this publication may be reproduced…", "ISO copyright office"): anywhere
    in the document.
  - **A licence watermark:** "Licensed to … single user", "not for resale", "no further reproduction or networking".
  - **A standard's number in the running header or footer:** a standard carries its number on every page (ISO 12944-9,
    IEC TS 62446-3, DNV-ST-0376, API RP 580, EN 13306…).

  Any one of these is enough. The file and everything read from it are deleted at once. The document's line says
  *Refused: a published standard* and shows the signs found, and the record of who declared what is kept.

  Two things are **not** enough on their own: citing standards in the text (a References clause), or a standard's
  number on the cover ("written to follow DNV-ST-0376"). Own procedures do both. The cover mention is still recorded.

  This check is what keeps the declaration honest. Without it, picking the wrong kind would get round the switch that
  keeps published standards off. A copy with its marks removed would still get through, and for that the declaration,
  the record and take-down remain. When published standards are switched on, documents uploaded as *a published
  standard* keep their signs with what was read, and one uploaded as something else is told to use that kind.
- **Scanned documents** are read by OCR (below), and the same check runs on the text it reads: a scanned copy of a
  published standard is refused like a typed one.
- **Kept apart:** files sit under `standards-docs/<orgId>/<id>/`. Only the organisation's standards keepers
  (administer › standards) can see or open them. They are never used for training and never shared.
- **Read here only:** the documents service reads them and keeps nothing. The language model used in later steps is
  the platform's own, self-hosted one.
- **Removing a document** deletes its file and everything read from it. The record of who declared and who removed it
  is kept.
- **Notice and takedown:** platform administrators can list every organisation's documents by name only (never their
  contents), and take one down. They must give the notice it answers, and the organisation sees "Taken down by the
  platform operator".
- **Terms of service** (to write, with a lawyer): the customer's warranty that it has the rights it declares, and an
  indemnity.

## S1: reading a document

**Admin › Standards documents** (`/dashboard/admin/standard-documents`):

1. Choose the kind, then enter the title, code and revision (and the client, or the publisher and the edition held).
2. Choose a PDF or Word (.docx) file, up to 45 MB.
3. Tick the declaration. Upload is off until it is ticked.

The document is then read in the background, and the task list and its pop-up show the progress. Its line says how
many clauses, tables and pages were found, and *Clauses* opens them as a tree: number, title, pages, text, tables.

Reading (`services/documents`, `reader/read.py`; pdfplumber and python-docx, both MIT):

- **Clauses:** numbered headings (`4`, `4.2`, `4.2.1`, `A.1`) and annexes (`Annex A`). A numbered line counts as a
  clause only when it looks like a title (short, starts with a capital, not a value such as "1 m from the tip") and
  its number could follow the clauses so far. Numbered list items and values stay text. In Word, the heading styles
  are used.
- **Tables:** each kept in the clause it is in, with its page, as rows of cells.
- **Tables drawn without lines** (`reader/aligned.py`), where columns are set by spacing alone, are found from where the
  words sit, on typed and scanned pages alike. A gap wider than about a character's height splits a line into cells.
  Three or more rows whose cells fall in the same columns are a table:
  - a row whose first cell is empty carries on the row above (a wrapped cell);
  - columns are the stretches between blank channels running down the rows, so right-aligned numbers stay under
    their left-aligned headings;
  - a numbered or bulleted list with a hanging indent is not a table (its first column is only list markers);
  - prose is not a table: cells average a few words, no column of sentences running on in lower case, no column of
    lines filling its width (a paragraph beside a picture), at least half the cells filled (not labels on a map).

  Table rows are no longer mistaken for clauses ("4 Serious: laminate damaged" inside a severity table). In Word,
  three or more paragraphs set out in columns with tabs are a table, unless they are a contents list typed with tabs.
  A table repeated on most pages (a ruled box in the footer: document number, version, date) is dropped like a
  footer.
- **Left out:** the table of contents, and headers and footers (the same line near the top or bottom of most pages:
  titles, copyright lines, page numbers).
- **Scanned pages** (no text layer, in a scan or mixed in with typed pages) are read by OCR (`reader/ocr.py`,
  Tesseract, Apache-2.0, installed in the service's image). Each page is drawn at 300 dpi and straightened. Its ruled
  tables are found from their lines, which are then erased, because Tesseract skips most of a gridded table. Each word
  read goes into the cell it sits in. A ruled table ends where its column lines change (a footer box drawn right under
it), and rows where no column lines show (faint ones) are left to the tables-without-lines reading. A ruled box mostly
empty, or with an empty column (a map's grid, a frame round a logo), is not a table. The page is then read like a typed one: clause headings (a clause number whose
  first character OCR misread as a look-alike, such as "9" for "5", is put right when the right one is the next
  clause), headers and footers (matched by their letters, near-matches too), the contents page, tables without lines.
  White text on a coloured fill (a heading row printed in reverse) is not read.
- **Languages:** English, German, French and Dutch. The first two scanned pages (a cover has few words) are read with
  all four, and the rest in the language their common words show, with English too.
- **Said so:** the document's line shows a scanner chip with the pages read (its tooltip gives the language,
  confidence and tables). A warning says to check numbers, units and table values against the file, and Clauses marks
  the table cells OCR was unsure of. A poor scan (confidence under 70 %) says a cleaner copy would read better.
- **Limits:** at most 400 scanned pages per document (`OCR_MAX_PAGES`; the rest are left out, with a warning).
  `OCR_WORKERS` pages are read side by side (default: up to 6 CPU cores). A page takes about half a second to a few
  seconds.
- At most 800 pages.

API (`functions/src/commercial/standard-documents.ts`, commercial module):

| Route | What |
|---|---|
| `GET /v1/orgs/:orgId/standard-documents` | The documents, the declaration words, whether published standards are offered |
| `POST /v1/orgs/:orgId/standard-documents` | `{ title, code?, edition?, kind, publisher?, clientName?, declaration: { version, ticked: [true…] } }` |
| `PUT /v1/standard-documents/:id/file?name=` | The file (raw body); queues `read-standard` |
| `POST /v1/standard-documents/:id/read` | Read again |
| `GET /v1/standard-documents/:id` | The record and its clauses |
| `GET /v1/standard-documents/:id/file-link` | A link to open the file |
| `DELETE /v1/standard-documents/:id` | Remove the file and what was read |
| `GET /v1/admin/standard-documents` | Platform administrators: names only |
| `POST /v1/admin/standard-documents/:id/take-down` | Platform administrators: `{ reason }` |
| `GET /v1/operator/published-standards` | Operators: whether published standards are on, the statements to accept, the record and its history (`api/published-standards.ts`) |
| `POST /v1/operator/published-standards` | Operators: `{ on: true, name, role, organisation, version, ticked: [true…] }` or `{ on: false, reason? }` |

The work kind is `read-standard` (medium, pool `documents`). The service is `DOCUMENTS_URL`: port 5020 locally,
listed in the installation check.

The made-up procedure the tests use is `services/documents/tests/make_document.py`.
