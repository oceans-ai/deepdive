"""The report service: HTML to PDF (WeasyPrint) for the platform API's HTML reports and daily reports
(functions/src/api/templates.ts renderPdf). It reads no records and keeps nothing: the API sends the report's HTML,
signed (service_auth.py), with every image and font inside it as data: URIs, and stores the PDF it gets back.

    POST /v2/render-pdf   { html, pdfVariant? }   →  application/pdf, X-Pages: <pages>
    GET  /health

(It once also made Word reports with LibreOffice; that path was retired before the first release, 2026-12-03.)
"""
from flask import Flask, make_response, request
import weasyprint
from weasyprint import HTML

from service_auth import signed_by_api

app = Flask(__name__)
VARIANTS = (None, "", "pdf/a-3b", "pdf/a-2b", "pdf/ua-1")


@app.route("/health", methods=["GET"])
def health():
    return {"ok": True}


@app.route("/v2/render-pdf", methods=["POST"])
def v2_render_pdf():
    """HTML to PDF: the platform API stores and sends it."""
    if not signed_by_api(request):
        return make_response({"message": "Only signed calls from the platform API"}, 403)
    body = request.get_json(force=True, silent=True) or {}
    html = body.get("html")
    if not isinstance(html, str) or not html.strip():
        return make_response({"message": "html"}, 400)
    variant = body.get("pdfVariant")
    if variant not in VARIANTS:
        return make_response({"message": "pdfVariant: pdf/a-3b, pdf/a-2b or pdf/ua-1"}, 400)

    # Everything a report shows comes inside it (images and fonts as data: URIs; the platform API inlines them):
    # nothing is ever fetched, whatever the call says, so report HTML can't reach the network or the service's own
    # files (file:///proc/self/environ: the security review of 2026-11-30, A1).
    # (WeasyPrint 70: a URLFetcher limited to data:, in place of a function wrapping default_url_fetcher)
    data_only = weasyprint.urls.URLFetcher(allowed_protocols={"data"})
    document = HTML(string=html, base_url=None, url_fetcher=data_only).render()
    pdf = document.write_pdf(**({"pdf_variant": variant} if variant else {}))
    return make_response(pdf, 200, {"Content-Type": "application/pdf", "X-Pages": str(len(document.pages))})
