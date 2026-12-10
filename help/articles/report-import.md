---
id: report-import
title: Importing an old report
summary: An old inspection report (PDF or Word) read into an asset's UT readings or its findings, checked beside the report's pages before anything is saved.
area: inspections
screens:
  - /dashboard/assets/:assetId/import-report
industries: all
keywords: old report, legacy report, import report, PDF report, Word report, history, UT report, thickness report, findings, migrate, backlog, captions, recommendations, conclusions, remarks, notes
order: 45
---
## What this screen is for
Bring an {{asset}}'s history into deepdive from the reports you already have. deepdive reads the report page by page and finds what it records; you check each item beside its page, choose the inspection it goes into, and only then is it saved.

Two kinds of report can be imported:
- **UT thickness survey:** its readings per CML, with the nominal and tmin when the report gives them, become the inspection's thickness readings.
- **Inspection findings:** its defects and findings, each on its photograph from the report (or on its page when it has none), become findings to review.

Other kinds of report (radiography, drone surveys, ROV and others) can be imported on request: contact your support. Operators ask Oceans.ai for it on Operator › Installation (**Importing old reports** on Community, **A custom import** on Professional).

## What you can do here
- {needs: edit} **Start:** on the {{asset}}'s **Activities**, **Import a report** (or **Import an old report** when it has no inspections yet; for UT, **Import a UT report** on its **Thickness** tab) › choose **UT thickness survey** or **Inspection findings** › **Choose the report** (PDF or Word, up to 60 MB). It is read in the background: the task list shows its progress, and you can leave the page.
- **Check what was found:** each reading or finding has its page. Click one to see that page on the right, with the photograph it is on outlined. Change anything that was read wrongly.
- **See what nothing was found for:** above the page, how many findings it has and how many of its photographs have none; those photographs are outlined in orange. **Next with nothing found** goes to the next page with a photograph without a finding, or with nothing found at all.
- {needs: edit} **Add one the reading missed:** **+** on a photograph adds a finding on it, with the report's caption for that photograph as its words. **Add a finding here**, then drag a box on the page, adds one in that box, with the report's text inside the box as its words (a scanned page has no text to take: describe it yourself).
- {needs: edit} **Ask the model to look again:** type what to look for (optional, e.g. "coating damage on the handrails") › **Look again**. The language model reads this page again; what it finds that isn't in the list yet is added, marked **second look**, after the same checks (its words on the page, recording a defect). Nothing it says is kept otherwise.
- {needs: edit} **Keep the report's captions:** the words under each photograph are read (a numbered photo log's, or the line just under the picture). A photograph with a finding keeps its caption. **Photo captions without a finding** lists the rest: ticked ones are kept as the photograph's caption, with the photograph, in the inspection; untick the ones you don't want, or **Make a finding** when a caption records a defect.
- {needs: edit} **Keep its recommendations and notes:** **Recommendations and notes** lists what the report recommends, concludes or notes besides its findings or readings (a section headed Recommendations, Conclusions, Remarks or Notes), each with its page. Choose whether each is a **Recommendation**, **Conclusion** or **Note**, change its words, and untick the ones you don't want. Ticked ones are kept on the report's page in the inspection.
- {needs: edit} **Delete what you don't want:** the bin on a finding or reading deletes it from what was found; **Delete the … unticked** deletes every one you untick. Unticked ones you keep are simply not saved.
- {needs: edit} **Say where on the {{asset}} each finding is:** **Part** picks one of its tags (a part the report names is suggested), or type **a new part** and it is added to the {{asset}}'s tags when you save. Placed findings show on **Tags & data map**, in **Compare** and **Assess** at their part, and can be followed to later visits.
- {needs: edit} **Choose classes and levels (findings):** a class is suggested where one of your profile's classes fits, with the report's own severity words beside it. **Save** waits until every finding you keep has a class and a level.
- {needs: edit} **Set many at once:** when the report gives no severities, **For the ticked ones without one** › a class, a level and a part › **Set** fills every ticked finding that has none. **Untick all** / **Tick all** help when you want only a few.
- {needs: edit} **Choose where it goes:** **A new inspection** (named and dated from the report; choose its type) or **An inspection the {{asset}} has**. Then **Save**.
- **Open the inspection:** after saving, **Open the inspection** goes to its **Review** (findings) or **Thickness** tab (readings).
- {needs: edit} **Mark them as reviewed:** once you have gone through the saved findings in Review, **Mark them as reviewed** marks those still to review. Clients then see them as your organisation's rules say.
- {needs: edit} **Follow a defect to later visits:** after saving, **The same defects at later visits?** lists findings of later inspections with the same class at the same part as one from the report. **Same defect** links them: Timeline and Assess then follow the defect from the report on.
- {needs: edit} **Remove an import:** **Remove** deletes the import and what was read. What you saved stays in the inspection.

## What happens when you save
- The photographs your findings are on go into a **Report photos** data set of the inspection, and the report's pages into **Report pages**, so each finding has its picture and each reading its page to go back to, without full pages among the photos in Review.
- The inspection is marked **From a report** (with the report's number) on Activities, Overview, Timeline and Compare; each finding says which page and photograph of which report it came from.
- The captions and the recommendations and notes you kept stay with their photograph or page: in **Review**, **From the report** shows them beside that photograph or page, and the saved import lists the recommendations and notes under **Kept from the report**.
- Findings are saved as **to review**, marked as coming from the report, with the report's words, its severity and its recommended action in their note.
- Readings are checked as an import from a gauge is (a reading that isn't a thickness is refused before anything is saved); each says which page of which report it came from. CMLs the {{asset}} doesn't have yet are added as its tags.

## How the report is read
- **Tables of readings** are read by rules: a table with a CML (or TML, or location) column and one or more reading columns (for example Reading 1, Pos 1, 12 o'clock or Measured), with Nominal and tmin when it has them, continued over pages without its header. A heading split over two lines in a narrow column ("Readin g 1") is still read. Readings in inches are turned into millimetres. A CML whose name is one of the {{asset}}'s matches it (a link mark beside it); one it doesn't have yet is added when you save.
- **The report's date and number** come from its running header or first page; the asset named in it, the company and a summary come from the language model.
- **Photo logs** are read by rules: each caption ("Photo No.12 … corrosion noted"), with the lines it wraps onto, that records a defect becomes a finding on that photograph. Captions that record none ("appears to be in good condition") don't become findings: they are listed under **Photo captions without a finding**, for you to keep or leave out.
- **Captions without a photo log** are read from where they are: the text just under a photograph, across its column (beside photographs keep their captions apart), up to a gap or the next paragraph.
- **Recommendations, conclusions and remarks** are read by rules under their heading (for example "6. Conclusions and recommendations" or "Remarks:"), one per bullet or numbered line, up to the next section; with a language model, pages that have such a heading the rules couldn't read are asked about too. A finding's own recommended action is not listed again. Each is marked **Recommendation**, **Conclusion** or **Note** by its heading; under a mixed heading ("Conclusions and recommendations") an item that asks for something (repair, replace, measure, repeat, add …) is a recommendation, the others conclusions. Change the kind when it's wrong.
- **Condition summaries** are read by rules too: a heading such as **Deformation:** followed by what was noted becomes a finding on its page; "None noted" is none.
- **Other findings** are found by the language model, a few pages at a time, on the pages the rules found nothing on. A finding is kept only when its words are on its page and record a defect, and a reading only when its value is on its page.
- The asset, company and inspector the model names are kept only when they are written in the report.
- **Scanned reports** are read by OCR first: check numbers and units against the page.
- Word reports are turned into pages so you can see them; a PDF reads best.

## The first time
UT tables, photo logs and condition summaries are read without a language model. The rest of a report's findings need one: your installation's own (chosen by its operators under **Operator › Language model**) or your organisation's (**Admin › AI**). A small model reads less well: check its findings closely.

## Good to know
- The report is read on your installation, by its documents service and its language model or your organisation's own. It is never sent anywhere else.
- Check the {{asset}} named in the report against the one you are importing into: the screen shows it under **The report**.
- Import reports one at a time, oldest first, so Thickness and Timeline build up in order.
