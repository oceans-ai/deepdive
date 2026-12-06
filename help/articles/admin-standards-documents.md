---
id: admin-standards-documents
title: Standards documents and the standards assistant
summary: Upload your own procedures and clients' specifications; deepdive reads them into clauses and tables, and the standards assistant proposes defect classes, levels, measurements, limits and a report template for your profiles.
area: admin
screens:
  - /dashboard/admin/standard-documents
industries: all
keywords: standards assistant, procedure, specification, upload, PDF, Word, docx, clauses, OCR, scanned, language model, LLM, propose, AI, declaration
order: 64
edition: professional
---
## What this screen is for
Upload your own procedures and your {{clients}}' specifications. deepdive reads each one into its clauses and tables, then proposes from it defect classes, measurements, limits and report contents for your profiles, each with the clause it came from. Nothing changes in your profiles until one of your standards keepers accepts it.

The standards assistant comes with the Professional and Enterprise editions. On Community, documents read before stay listed and can be removed; nothing new is read, proposed or applied.

## What you can do here
- {needs: standards} **Upload a document:** under **Upload a document**, choose the kind (**Our own procedure**, **A client's specification**, or **A published standard** where your installation allows it), fill in **Title**, **Code** and **Revision or edition** (and the **Client**), pick the **PDF or Word file**, tick the **Declaration**, then **Upload and read**. It is read in the background; the task list shows the progress.
- {needs: standards} **Look at what was read:** **Clauses** opens the document as a tree of numbered clauses with their pages, text and tables.
- {needs: standards} **Get proposals for a profile:** **Propose defect classes and measurements for** › one of your profiles › **Propose**. When it is ready, **Review**.
- {needs: standards} **Choose what to apply:** in the review, decide item by item:
  - **Add** the document to the profile's references (always applied for your own procedure);
  - **Use the document's levels** for the classes added from it (the profile's own scale stays as it is);
  - each **defect class**: **Add as a new class** (rename it if you like), **Same as** an existing class, or **Leave out**;
  - each **measurement**, with its unit;
  - **Draft a report template** from what the document asks a report to contain;
  - **Limits**, with their warning and limit values.

  Then **Apply to** the profile. It makes the profile's next version, with a note naming the document.
- {needs: standards} **Open the file**, **read it again** after a failure, or **remove** it (the file and everything read from it are deleted).

## The first time
**Your documents** says **None yet.** Start with your own inspection procedure for one kind of {{asset}}, and propose for the profile you added from the library.

## How it reads and proposes
- **Reading:** numbered clauses (4, 4.2, 4.2.1, Annex A …), tables with or without lines, PDF and Word up to the size shown. Contents pages, headers and footers are left out. Scanned pages are read by OCR (English, German, French, Dutch); values read from a scan carry a scanner mark, and ones OCR was unsure of start unticked: check them against the page named.
- **Proposing, in two passes:** rules that work without AI always run; then, when one answers, the language model (your organisation's own, or the installation's self-hosted one) may add what the rules missed. Its items are marked **AI**, and are kept only when the clause they name exists and says what they claim.
- **Limits** become draft limits on the profile. [Measurement limits](help:admin-measurement-limits) shows them as drafts, and your organisation's own limits there still win.
- **A report template** is made as a draft: change it in the template editor, then publish it and say what it's for.

## Good to know
- Your documents stay in your organisation: read on this platform only, never used to train AI for anyone else, never shared. Only your standards keepers can see or open them.
- **The declaration:** you confirm you may upload the document and have it read by the platform's AI. Your name, the time and the words you ticked are recorded, and kept even after the document is removed.
- **A published standard uploaded as your own procedure or a client's specification is refused:** if the file carries a publisher's copyright line or reproduction notice, a licence watermark, or a standard's number on every page, it is deleted at once and shows **Refused: a published standard** with the signs found. Quoting standards in your own text is fine.
- A proposal is refused if the profile has changed since it was made: propose again.

## Related
- [Published standards and the declaration](help:admin-published-standards)
- [Bringing in your own standards](help:admin-own-standards)
- [Editing a profile](help:admin-profile-editor)
