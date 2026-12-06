# The report service: HTML to PDF with WeasyPrint (main.py). Pango for text, and the fonts the report templates name
# (functions/src/reports/template.ts: Liberation, Carlito, Caladea, Noto, DejaVu).
FROM python:3.12-slim-bookworm
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends \
      libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 \
      fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea fonts-noto-core fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt
COPY main.py service_auth.py wsgi.py config.py ./
# not as root (the security review of 2026-11-30, A1/A9)
RUN useradd -m -u 10001 app && chown -R app:app /app
USER app
ENV PORT=5001 HOME=/home/app
EXPOSE 5001
ENTRYPOINT ["gunicorn", "--config", "config.py", "wsgi:app"]
