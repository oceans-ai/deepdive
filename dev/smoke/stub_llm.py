"""A stand-in for the installation's language model (an OpenAI-compatible server, as vLLM is), for checks that need a
model's answers without a GPU: it answers report import's questions (report-import.ts prompts) the way a good model
would, from the pages in the question. Run where the real one answers (service-net:5019) while that one is stopped:

    docker run -d --rm --name stub-llm --network container:deepdive-dev-service-net-1 -v "$PWD/dev/smoke:/smoke:ro" \\
      python:3.11-slim python /smoke/stub_llm.py

GET /v1/models; POST /v1/chat/completions. Each question is kept, and listed at GET /asked.
"""
import json
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ASKED = []


def pages_of(q):
    return [(int(m.group(1)), m.group(2)) for m in re.finditer(r'=== Page (\d+)[^\n]*===\n(.*?)(?=\n=== Page |\nList every|\Z)', q, re.S)]


def answer(q):
    if 'running headers and the first pages' in q:
        asset = re.search(r'Asset: ([^(\n]+?) \(tag ([^)]+)\)', q)
        return json.dumps({"date": "", "reportNumber": "", "asset": asset.group(1) if asset else "", "assetTag": asset.group(2) if asset else "",
                           "company": "Northwind Engineering" if 'Northwind' in q else "", "inspector": "", "method": "", "summary": ""})
    if 'List every defect' in q:
        classes = re.findall(r'"([^"]+)"', q.split('from this list (or "" if none fits):', 1)[-1].split('\n')[0])
        out = []
        for page, text in pages_of(q):
            lines = [l.strip() for l in text.split('\n') if l.strip()]
            for i, l in enumerate(lines):
                if l.startswith('Finding ') and i + 1 < len(lines):
                    desc = lines[i + 1]
                    sev = re.search(r'Severity: (\w+)\. Recommended action: ([^\n]+?)\.?$', lines[i + 2] if i + 2 < len(lines) else '')
                    cls = next((c for c in classes if c and c.lower().split()[0] in desc.lower()), "")
                    out.append({"page": page, "title": l, "description": desc, "location": "", "class": cls,
                                "severityText": sev.group(1) if sev else "", "level": None, "action": sev.group(2) if sev else "", "photo": 1})
        # asked again with what to look for: the lines that mention it
        hint = re.search(r'look for this in particular: ([^\n]+)', q)
        if hint:
            words = [w for w in re.findall(r'[a-z]{4,}', hint.group(1).lower())]
            return json.dumps({"findings": [{"page": page, "title": l[:40], "description": l, "class": "", "level": None}
                                            for page, text in pages_of(q) for l in text.split('\n') if l.strip() and any(w in l.lower() for w in words)]})
        # one made up, which the platform must drop
        if out:
            out.append({"page": out[0]["page"], "title": "Leak", "description": "Active leak from the manway gasket with hydrocarbon staining", "class": "", "level": None})
        return json.dumps({"findings": out})
    if 'thickness reading' in q:
        return json.dumps({"readings": []})
    return '{}'


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, body):
        b = json.dumps(body).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        if self.path.rstrip('/').endswith('/models'):
            return self._json(200, {"data": [{"id": "stub-model"}]})
        if self.path == '/asked':
            return self._json(200, ASKED)
        self._json(404, {})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length') or 0)) or b'{}')
        q = (body.get('messages') or [{}])[-1].get('content', '')
        ASKED.append(q[:400])
        self._json(200, {"choices": [{"message": {"role": "assistant", "content": answer(q)}}]})


if __name__ == '__main__':
    ThreadingHTTPServer(('0.0.0.0', 5019), H).serve_forever()
