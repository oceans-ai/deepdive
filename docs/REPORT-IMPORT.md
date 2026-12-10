# Report import

An old inspection report (PDF or Word) read into an asset's data, in every edition (decided 2026-12-01: adoption first;
the language model is used on Community too). Two kinds now; other kinds are made on request as a paid service.

| Kind | What it becomes | Read by |
|---|---|---|
| `thickness` | the inspection's UT readings (`ut_readings`, through `saveReadings`) | rules on the report's tables; the language model only when no table is recognised |
| `findings` | findings to review (`origin: report-import`), each on its photograph from the report, else on its page | rules on photo logs ("Photo No.N" captions) and condition headings ("Deformation: noted on ..."); the language model for the pages they find nothing on |

Either way the photographs the findings are on become a **Report photos** data set of the inspection
(`projects/<id>/folders/report-<import id>`) and the report's pages a **Report pages** one (`…-pages`), so every item
keeps its picture or page as evidence and Review doesn't mix pages with photos. The inspection gets `importedReport`
({ importId, fileName, reportNumber, reportDate, company }): Activities, Overview, Timeline and Compare say "From a
report"; a finding's `reportImport` says its page and photograph (Review's finding panel).

Across inspections (the 2026-12-02 plan R1–R6): findings are placed at their part (`tagId`, or `newTag` made once as a
component), so Tags & data map, Compare and Assess place them; a part in common with the same class is enough to
suggest the same defect when one side is from a report (defect-tracks.ts: 0.5, else 0.4), and
`GET /v1/report-imports/:id/later` lists later visits' findings to confirm (`POST /v1/defects/same`); Compare's
**From reports** layer shows or hides them; `POST /v1/report-imports/:id/reviewed` marks them reviewed (clients then
see them by the organisation's rules). Before saving, `POST /v1/report-imports/:id/remove-items` deletes found items.

Missed items (2026-12-02): the review shows what nothing was found for (photographs without a finding, pages with
none; Next with nothing found). `POST …/add-item` adds one by hand, on a photograph (its caption: `captionsByPhoto`) or
in a box drawn on the page (`POST …/region`: the words inside, from the reader's `words`, the text layer's positions;
none on an OCR page); a box is kept and saved as the finding's box on the page. `POST …/look-again { pages, hint }`
asks the model again about those pages with the reviewer's hint; new ones (not already listed, nor the same in other
words: `sameFinding`) are added as `added: 'second-look'`, after the same checks, on a free photograph whose caption
says the same (never one that has a finding). A class the finding's words don't name gives way to one they do.
Tried with Apertus 1.5B on a real 17-page report: under 1 s a page; reworded repeats dropped; a finding taken out
came back on a hint, on its photograph, with the right class.

The report's words besides its findings (2026-12-10, 1.0.3): each photograph's caption (`photoTexts`: the photo
log's when it matches, else `textUnder`, the text layer's lines just under the picture, within its column, while the
next line follows on) is in `pages[].captions`; the report's recommendations, conclusions and notes (`remarksByRules`:
under a heading such as "6. Conclusions and recommendations" or "Remarks:", a bullet each, up to the next section, over
a page break; `remarksPrompt` / `remarksFrom` for pages with such a heading the rules found nothing under, checked as on
the page) are in `remarks`, without a finding's own action or words. The reviewer keeps or leaves each (captions of
photographs with a finding always kept); `save { texts }` puts them on the image of their photograph (imported even
without a finding) or page as `importedReport.texts: [{ kind: caption | recommendation | conclusion | note, text }]`,
which Review shows as **From the report**; the import's `saved.remarks` lists the remarks kept. A photo log caption is read with the lines it wraps onto
(`photoCaptions`); under a mixed heading a remark is a recommendation when it asks for something (`ADVISES`: repair,
measure, repeat, add …); a table heading split mid-word in a narrow column is read again without its spaces (`roleOf`). Next (1.1): marks the
inspector drew on photographs found and boxed, a caption linked to its mark, notes as grey boxes, a new defect class
from a caption.

## Flow

1. `POST /v1/assets/:assetId/report-imports { kind }`, then `PUT /v1/report-imports/:id/file` (PDF or .docx, 60 MB).
2. Work `import-report` (pool `documents`): the documents service reads it in **report mode**
   (`services/documents/reader/report.py`): page by page, running headers and footers kept apart (not dropped), each
   page drawn (110 dpi JPEG) and its photographs cut out (200 dpi; logos repeated on most pages left out). A Word report
   is turned into a PDF first (LibreOffice in the documents image) so it has pages; without LibreOffice it is read flat.
3. `functions/src/report-import.ts` (pure, checked by `dev/smoke/report_import_check.js`) finds what it says:
   - dates and the report number by rules (running header first);
   - UT tables by their headings (CML/TML/location, measured/reading/clock positions, nominal, tmin; inches made mm;
     a table continued on the next page without its header);
   - findings by rules: a photo log's captions that record a defect (`isDefect`: a defect word, not "none noted" or
     "good condition"), each on its photograph (the page's photographs in the log's order, when the counts agree;
     "Sketch No." and "Figure" count too), and condition headings with what was noted under them;
   - the language model (`functions/src/llm-client.ts`: the organisation's own engine, else the installation's) for
     the details, the findings on pages the rules found nothing on, and readings outside tables. Questions are sized
     to the model's context (`budget`: vLLM's `max_model_len`; Apertus 1.5B takes 4096 tokens).
   Nothing the model says is kept unless the page says it too: a reading's value must be on its page, most of a
   finding's words must be (and record a defect), a class must be the asset profile's, a level the scale's, a
   photograph one the page has (its place, or the report's own number for it); the asset, company and inspector it
   names must be written in the pages it read, and its summary is not kept.

   Tried on a real 17-page hull GVI report (local only) with Apertus 1.5B: by the model alone, 2 findings (one a
   method description); with the rules, 65, each on its photograph, in 9 seconds.
4. `GET /v1/report-imports/:id`: the result with signed links to the pages and photographs; readings matched to the
   asset's CMLs.
5. The person checks it beside the pages (`frontend workspace/report-import.component.ts`, the asset's
   `import-report` route), picks a class and level for each finding, and chooses a new inspection (the app creates it
   with the asset's profile, as the inspection form does) or one the asset has.
6. `POST /v1/report-imports/:id/save { projectId, readings | findings, texts? }`: checked first (readings as `saveReadings`
   with `dryRun`; classes and levels against the inspection's), then work `save-report-import` writes the data set,
   the readings or the annotations (one box per finding: the whole photograph, or the page inside its margins) and
   marks each finding `reviewStatus: unreviewed`, `origin: report-import`, `reportImport: { importId, page, photo, ... }`.

Files: `report-imports/<orgId>/<id>/` (source, `read.json`, `result.json`, `pages/`). `DELETE` removes them; what was
saved stays (the record of where it went is kept).

## Who

Whoever may add inspections to the asset (`assetToAddTo` in `api/inspections.ts`); the list and an import, whoever may
see the asset. API tokens: the `findings` scope.

## Checks

- `dev/smoke/report_import_check.js`: the rules and the checks on model answers, no stack.
- `dev/smoke/report_import_run.sh [--ui]`: the whole flow on made-up reports (`services/documents/tests/make_report.py`)
  with a stand-in model (`dev/smoke/stub_llm.py`, answering at service-net:5019 while the real one is stopped).

## Next

- Bulk import (several reports at once, one inspection each by date): Professional, in the commercial module.
- More kinds, on request (paid).
