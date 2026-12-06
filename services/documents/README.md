# Documents service

Reads a standard, procedure or specification an organisation uploaded into its clauses and tables, for the standards
assistant (`docs/STANDARDS-ASSISTANT.md`). Called only by the platform API (signed calls). Reads and writes files in
the organisation's `standards-docs/<orgId>/` folder; keeps nothing and sends nothing anywhere else.

- `reader/read.py`: PDF (pdfplumber, MIT) and Word (python-docx, MIT).
- `reader/aligned.py`: tables drawn without lines (columns by spacing), from where the words sit, typed or scanned.
- `reader/ocr.py`: scanned pages read by OCR (Tesseract, Apache-2.0, with English, German, French and Dutch, in the
  image), ruled tables read cell by cell. `OCR_MAX_PAGES` (400), `OCR_WORKERS`, `OCR_DPI` (300), `OCR_LANGUAGES`.
- `tests/make_document.py`: a made-up procedure as a PDF and a Word file, for the tests, and `make_scanned` (a
  scan of a PDF: tilted, speckled, image only).

Port 5020 locally (`dev/docker-compose.yml`, `documents`).
