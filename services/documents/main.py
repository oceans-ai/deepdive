"""Documents read for the standards assistant (step S1): a standard, procedure or specification an organisation
uploaded, read into its clauses and tables (reader/read.py).

    POST /read/ { path, out, fileName }      signed by the platform API (service_auth.py)
        Reads the stored file at `path` (PDF or Word), writes what it found as JSON at `out` and answers with its
        summary: { pages, title, counts, scanned, ocr, warnings, dropped, published: { likely, signs } } (does it look like a
        published standard: a publisher's copyright line or notice, a licence watermark, a standard's number in its
        running header or footer; reader/read.py published_signs). The platform API
        (functions/src/api/standard-documents.ts) checks who may, decides the paths (the organisation's own folder) and
        writes the records. The service reads and writes no records, keeps nothing of its own, and sends nothing
        anywhere else.

    POST /read/ { path, out, fileName, mode: 'report' }      an old inspection report (report import, 2026-12-02), read
        page by page with its headers and footers kept (reader/report.py). Each page's picture and its photographs are
        stored next to `out` (pages/p001.jpg, pages/p001-1.jpg). Answers { pages, title, counts, scanned, ocr, warnings,
        format }. Paths under report-imports/ only.

Files on the S3 store (files.py).
"""
import json
import os
import tempfile
import traceback

from flask import Flask, jsonify, make_response, request

import files
from reader.read import read
from reader.report import read_report
from service_auth import signed_by_api

app = Flask(__name__)
PREFIX = 'standards-docs/'
REPORT_PREFIX = 'report-imports/'


def _fail(code, message):
    return make_response({"success": False, "data": {"message": message}}, code)


@app.route("/health", methods=["GET"])
def health():
    return jsonify({"ok": True})


@app.route("/read/", methods=["POST"])
def read_route():
    if not signed_by_api(request):
        return _fail(403, "Only the platform API may call this")
    body = request.get_json(force=True) or {}
    path, out = str(body.get("path") or ""), str(body.get("out") or "")
    report = body.get("mode") == "report"
    prefix = REPORT_PREFIX if report else PREFIX
    if not path.startswith(prefix) or not out.startswith(prefix) or '..' in path or '..' in out:
        return _fail(400, "A document's path and where to write what was read are needed")
    try:
        with tempfile.TemporaryDirectory() as d:
            local = os.path.join(d, "document")
            files.download(path, local)
            if report:
                result = read_report(local, str(body.get("fileName") or ""), d)
                folder = out.rsplit('/', 1)[0] + '/'
                for p in result['pageItems']:
                    for f in ([p['image']] if p.get('image') else []) + [x['file'] for x in p['photos']]:
                        files.upload(folder + f, os.path.join(d, f), "image/jpeg")
            else:
                result = read(local, str(body.get("fileName") or ""))
        files.write(out, json.dumps(result), "application/json")
        keys = ("pages", "title", "counts", "scanned", "ocr", "warnings", "format") + (() if report else ("dropped", "published"))
        return jsonify({"success": True, **{k: result[k] for k in keys}})
    except ValueError as e:
        return _fail(422, str(e))
    except Exception as e:
        traceback.print_exc()
        return _fail(422, f"The document could not be read ({e.__class__.__name__})")
