FROM python:3.11-slim

ENV PYTHONUNBUFFERED=True APP_HOME=/app
WORKDIR $APP_HOME
# OCR for scanned pages (reader/ocr.py): Tesseract (Apache-2.0) with English, German, French and Dutch. Word reports
# turned into PDFs, so they have pages and page pictures (report import, reader/report.py): LibreOffice Writer without
# its desktop parts (MPL-2.0)
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng tesseract-ocr-deu \
      tesseract-ocr-fra tesseract-ocr-nld \
      libreoffice-writer-nogui fonts-dejavu-core fonts-liberation && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY . ./

# Reading a long document takes a few hundred MB and up to a minute or two (a long scan read by OCR: several minutes)
CMD exec gunicorn --bind :$PORT --workers 1 --threads 2 --timeout 900 main:app
