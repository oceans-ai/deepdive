"""The standards assistant, step S1 (functions/src/api/standard-documents.ts, services/documents), on a made-up
procedure (services/documents/tests/make_document.py) as a PDF and a Word file:

  - only the organisation's standards keepers; the declaration needed first, recorded as the server's (who, when, its
    words), what the browser says about who ignored; a published standard refused while the operator doesn't offer it;
  - the file read in the background into its clauses (numbers, titles, levels, pages), its tables, the contents page
    and the headers and footers left out, list items and values not taken for clauses;
  - a Word file the same; only PDF and Word accepted;
  - tables drawn without lines (a PDF's columns set by spacing, a Word file's set with tabs, a scan of them) read into
    the same rows and cells, a wrapped cell joined, right-aligned numbers under their headings;
  - a scan (an image-only PDF) read by OCR into the same clauses and ruled tables, said so on its line, values from it
    marked to check against the file in the proposals; a scanned published standard still refused;
  - another organisation can't see it; a link opens the file;
  - removed: the file and what was read gone, the record of who declared and who removed it kept;
  - a platform administrator lists names only and takes one down on a notice; others can't.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/documents/tests:/maker:ro" \\
      -v "$PWD/profiles/library:/profiles:ro" -v $HOME/bakeoff-data/shots/api:/out mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 reportlab==4.2.5 python-docx==1.1.2 pypdfium2==4.30.0 \\
      'psycopg[binary]==3.2.3' && python /smoke/standard_documents_smoke.py"
"""
import os, sys, tempfile, time
sys.path.insert(0, "/smoke"); sys.path.insert(0, "/maker")
import requests
from stack import API, PEOPLE, api, as_operator, s3_keys, sign_in
import make_document

ORG, A = "example.com", PEOPLE["tester@example.com"]
results, made = [], []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def upload(tok, id, path, name):
    r = requests.put(f"{API}/standard-documents/{id}/file?name={name}", data=open(path, "rb").read(), timeout=120,
                     headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/octet-stream"})
    return r.status_code, (r.json() if r.headers.get("content-type", "").startswith("application/json") else {})


def until_read(tok, id, seconds=180):
    end = time.time() + seconds
    while time.time() < end:
        s, d = api(tok, "GET", f"/standard-documents/{id}")
        if d.get("document", {}).get("status") in ("ready", "failed", "refused"):
            return d
        time.sleep(2)
    return d


tmp = tempfile.mkdtemp()
make_document.make_pdf(os.path.join(tmp, "procedure.pdf"))
make_document.make_docx(os.path.join(tmp, "procedure.docx"))
make_document.make_published_pdf(os.path.join(tmp, "published.pdf"))
make_document.make_licensed_docx(os.path.join(tmp, "licensed.docx"))
make_document.make_scanned(os.path.join(tmp, "procedure.pdf"), os.path.join(tmp, "scanned.pdf"))
make_document.make_pdf(os.path.join(tmp, "unruled.pdf"), ruled=False)
make_document.make_scanned(os.path.join(tmp, "unruled.pdf"), os.path.join(tmp, "unruled-scan.pdf"))
make_document.make_docx(os.path.join(tmp, "tabbed.docx"), tabbed=True)
make_document.make_scanned(os.path.join(tmp, "published.pdf"), os.path.join(tmp, "published-scan.pdf"))
open(os.path.join(tmp, "notes.txt"), "w").write("not a document the assistant reads")

import json as _json
import psycopg as _pg
DB = _pg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
RUN = f"sa{int(time.time()) % 100000}"
templates_made = []
PKEY = f"sa-{RUN}"                     # a throwaway copy of the library's wind turbine profile (the demo's own aren't touched)
lib = _json.load(open("/profiles/wind-turbine.json"))
DB.execute("insert into records (kind, id, data) values ('asset_profiles', %s, %s)", (f"{ORG}__{PKEY}__v1", _json.dumps(
    {**lib, "key": PKEY, "title": f"Made-up wind profile {RUN}", "version": 1, "subVersion": 0, "domain": ORG, "status": "active", "changePolicy": "open"})))
had_additions = (DB.execute("select data->'packAdditions' from records where kind = 'organisations' and id = %s", (ORG,)).fetchone() or [None])[0]


def profile_now():
    rows = DB.execute("select data from records where kind = 'asset_profiles' and data->>'key' = %s and data->>'status' = 'active'", (PKEY,)).fetchall()
    return rows[0][0] if rows else {}


owner, engineer, client, admin = (sign_in(e) for e in ("tester@example.com", "engineer@example.com", "client@client.example", "platform-admin@example.com"))
import atexit
atexit.register(as_operator())   # the platform administrator is an operator (security review T11)
try:
    print("Who, and the declaration")
    s, d = api(owner, "GET", f"/orgs/{ORG}/standard-documents")
    words = d.get("declarations", {})
    check(f"the keepers' list, with the words to declare ({s}; published offered: {d.get('publishedOffered')})",
          s == 200 and len(words.get("own", [])) == 1 and len(words.get("published", [])) == 2 and d.get("publishedOffered") is False)
    s, _ = api(engineer, "GET", f"/orgs/{ORG}/standard-documents")
    check(f"not a standards keeper: refused ({s})", s == 403)
    own = {"title": "Blade inspection procedure", "code": "EWS-PR-014", "edition": "rev 2", "kind": "own"}
    s, _ = api(owner, "POST", f"/orgs/{ORG}/standard-documents", own)
    check(f"no declaration: refused ({s})", s == 400)
    s, _ = api(owner, "POST", f"/orgs/{ORG}/standard-documents", {**own, "declaration": {"version": 1, "ticked": [False]}})
    check(f"declaration not ticked: refused ({s})", s == 400)
    s, d = api(owner, "POST", f"/orgs/{ORG}/standard-documents", {"title": "A published standard", "kind": "published", "publisher": "Made-up Standards Body",
                                                                 "edition": "2020", "declaration": {"version": 1, "ticked": [True, True]}})
    check(f"a published standard refused while not offered ({s}: {d.get('message', '')[:70]})", s == 403)
    s, d = api(owner, "POST", f"/orgs/{ORG}/standard-documents",
               {**own, "declaration": {"version": 1, "ticked": [True], "by": "someone-else", "at": "2001-01-01"}})
    doc = d.get("id"); made.append(doc)
    dec = d.get("declaration") or {}
    check(f"made, waiting for its file; the declaration the server's ({dec.get('by') == A}, {str(dec.get('at'))[:4]}, {dec.get('words')})",
          s == 200 and d.get("status") == "waiting-file" and dec.get("by") == A and not str(dec.get("at")).startswith("2001") and dec.get("words") == words["own"])

    print("Read")
    s, _ = upload(owner, doc, os.path.join(tmp, "notes.txt"), "notes.txt")
    check(f"only PDF and Word ({s})", s == 415)
    s, q = upload(engineer, doc, os.path.join(tmp, "procedure.pdf"), "procedure.pdf")
    check(f"not a keeper: can't upload ({s})", s == 403)
    s, q = upload(owner, doc, os.path.join(tmp, "procedure.pdf"), "procedure.pdf")
    check(f"uploaded, queued to be read ({s}: {q.get('document', {}).get('status')})", s == 200 and q.get("taskId"))
    d = until_read(owner, doc)
    r, secs = d.get("document", {}).get("read") or {}, d.get("sections") or []
    by = {x["number"]: x for x in secs if x.get("number")}
    check(f"read: {r.get('pages')} pages, {r.get('counts')} ({d.get('document', {}).get('status')}, {d.get('document', {}).get('error')})",
          d.get("document", {}).get("status") == "ready" and r.get("pages") == 6 and r.get("counts", {}).get("sections") == 15 and r.get("counts", {}).get("tables") == 2)
    check(f"its clauses in order with their levels and pages ({[x['number'] for x in secs if x.get('number')]})",
          list(by) == ["1", "2", "3", "4", "4.1", "4.2", "4.3", "4.4", "4.5", "5", "5.1", "5.2", "6", "6.1", "Annex A"]
          and by["4.1"]["title"] == "Leading edge erosion" and by["4.1"]["level"] == 2 and by["1"]["page"] == 3 and by["5.1"]["page"] == 5)
    t = (by.get("4.4", {}).get("tables") or [{}])[0]
    check(f"the severity table in its clause, page {t.get('page')}: {t.get('rows', [[]])[0]} … {len(t.get('rows', []))} rows",
          t.get("rows", [[]])[0] == ["Category", "Description", "Action"] and len(t.get("rows", [])) == 6 and t.get("page") == 4)
    alltext = "\n".join(x["text"] for x in secs)
    check(f"contents page and headers and footers left out ({r.get('dropped')})",
          r.get("dropped", {}).get("contents") == 1 and "Page 3" not in alltext and "Made up for testing" not in alltext and "...." not in alltext)
    check("list items and values kept as text, not clauses", "2. Transverse cracks" in by["4.2"]["text"] and "1 m from the tip" in by["4.1"]["text"])
    s, link = api(owner, "GET", f"/standard-documents/{doc}/file-link")
    pdf = requests.get(link.get("url", "http://x/"), timeout=30).content if s == 200 else b""
    check(f"a link opens the file ({s}, {pdf[:4]})", pdf[:4] == b"%PDF")
    s, _ = api(client, "GET", f"/standard-documents/{doc}")
    check(f"another organisation can't see it ({s})", s == 403)

    print("A client's specification in Word")
    s, d = api(owner, "POST", f"/orgs/{ORG}/standard-documents", {"title": "Client blade specification", "kind": "client", "clientName": "Made-up Client",
                                                                 "declaration": {"version": 1, "ticked": [True]}})
    doc2 = d.get("id"); made.append(doc2)
    upload(owner, doc2, os.path.join(tmp, "procedure.docx"), "procedure.docx")
    d = until_read(owner, doc2)
    nums = [x["number"] for x in d.get("sections") or [] if x.get("number")]
    check(f"read from Word: {nums[:5]}… {len(nums)} clauses, {d.get('document', {}).get('read', {}).get('counts', {}).get('tables')} table",
          len(nums) == 15 and nums[-1] == "Annex A" and d["document"]["read"]["counts"]["tables"] == 2 and d["document"]["clientName"] == "Made-up Client")

    check(f"its own procedure, citing ISO and IEC and \"written to follow DNV-ST-0376\", isn't taken for a published standard ({r.get('published')})",
          r.get("published", {}).get("likely") is False)

    typed = (by.get("4.4", {}).get("tables") or [{}])[0]

    print("Tables drawn without lines")
    for name in ("unruled.pdf", "tabbed.docx", "unruled-scan.pdf"):
        s, d = api(owner, "POST", f"/orgs/{ORG}/standard-documents", {"title": f"Blade procedure ({name})", "kind": "own", "declaration": {"version": 1, "ticked": [True]}})
        made.append(d.get("id")); upload(owner, d.get("id"), os.path.join(tmp, name), name)
        d = until_read(owner, d.get("id"), 300)
        u = {x["number"]: x for x in d.get("sections") or [] if x.get("number")}
        sev, lim = (u.get("4.4", {}).get("tables") or [{}])[0], (u.get("4.5", {}).get("tables") or [{}])[0]
        check(f"{name}: {len(u)} clauses, severity {len(sev.get('rows', []))} rows, limits {lim.get('rows')}",
              list(u) == list(by) and sev.get("rows", [])[:5] == typed["rows"][:5] and len(sev.get("rows", [])) == 6
              and lim.get("rows", [[]])[0] == ["Measurement", "Warning", "Limit"] and [r[2] for r in lim.get("rows", [])[1:]] == ["2", "300"])
        if name == "unruled.pdf":
            check(f"…its wrapped cell joined: {sev.get('rows', [[]])[-1]}", sev.get("rows", [[]])[-1] == ["5", "Critical: structural damage to the spar cap or the shear web", "Stop the turbine"])
            check("…its table rows not taken for clauses (\"4 Serious: laminate damaged\")", "Serious" not in (u.get("4", {}).get("title") or "") and u.get("5", {}).get("title") == "Measurements")

    print("A scanned procedure (OCR)")
    s, d = api(owner, "POST", f"/orgs/{ORG}/standard-documents", {"title": "Blade inspection procedure (scanned)", "code": "EWS-PR-014-S", "kind": "own",
                                                                 "declaration": {"version": 1, "ticked": [True]}})
    scan = d.get("id"); made.append(scan)
    upload(owner, scan, os.path.join(tmp, "scanned.pdf"), "scanned.pdf")
    d = until_read(owner, scan, 300)
    sr, ssecs = d.get("document", {}).get("read") or {}, d.get("sections") or []
    sby = {x["number"]: x for x in ssecs if x.get("number")}
    o = sr.get("ocr") or {}
    check(f"read by OCR: {o} ({d.get('document', {}).get('status')}, {d.get('document', {}).get('error')})",
          d.get("document", {}).get("status") == "ready" and o.get("read") and o.get("pages") == 6 and o.get("language") == "eng"
          and o.get("confidence", 0) >= 80 and o.get("tables") == 2 and sr.get("scanned") is True)
    check(f"the same clauses as the typed copy ({list(sby)})", list(sby) == list(by) and sby["4.1"]["title"] == "Leading edge erosion" and sby["5.1"]["page"] == 5)
    st = (sby.get("4.4", {}).get("tables") or [{}])[0]
    typed = (by.get("4.4", {}).get("tables") or [{}])[0]
    check(f"its ruled severity table read cell by cell ({len(st.get('rows', []))} rows, ocr {st.get('ocr')}, unsure cells {st.get('doubtful')})",
          st.get("rows") == typed.get("rows") and st.get("ocr") is True and st.get("page") == 4)
    salltext = "\n".join(x["text"] for x in ssecs)
    check(f"contents page and headers and footers left out of the scan too ({sr.get('dropped')})",
          sr.get("dropped", {}).get("contents") == 1 and "Made up for testing" not in salltext and "2. Transverse cracks" in sby["4.2"]["text"])
    check(f"the line says it was read by OCR and to check values ({sr.get('warnings')})", any("OCR" in w and "check" in w for w in sr.get("warnings", [])))
    s, q = api(owner, "POST", f"/standard-documents/{scan}/propose", {"profileKey": PKEY})
    end = time.time() + 300
    while time.time() < end:
        s, d = api(owner, "GET", f"/standard-documents/{scan}")
        if (d.get("document", {}).get("proposal") or {}).get("status") in ("ready", "failed"):
            break
        time.sleep(2)
    s, r = api(owner, "GET", f"/standard-documents/{scan}/proposal")
    sitems = (r.get("proposal") or {}).get("items", [])
    slims = [i for i in sitems if i["kind"] == "limit"]
    slv = next((i for i in sitems if i["kind"] == "levels"), {})
    check(f"proposals from the scan: values marked to check against the file ({[(l['label'], l['limit'], l.get('check'), l['decision']) for l in slims]}; levels {slv.get('check')})",
          len(slims) >= 2 and all(l.get("check") in ("scan", "unsure") for l in slims) and slv.get("check") in ("scan", "unsure")
          and all(l["decision"] == "skip" for l in slims if l.get("check") == "unsure"))

    print("A published standard uploaded as something else")
    refused = []
    for name, kind, extra in (("published.pdf", "own", {}), ("licensed.docx", "client", {"clientName": "Made-up Client"}), ("published-scan.pdf", "own", {})):
        s, d = api(owner, "POST", f"/orgs/{ORG}/standard-documents", {"title": f"Not ours ({name})", "kind": kind, **extra, "declaration": {"version": 1, "ticked": [True]}})
        made.append(d.get("id")); upload(owner, d.get("id"), os.path.join(tmp, name), name)
        refused.append((name, d.get("id"), until_read(owner, d.get("id"), 300)))
    for name, rid, d in refused:
        doc_ = d.get("document", {})
        kinds = sorted({x["kind"] for x in (doc_.get("refused") or {}).get("signs", [])})
        check(f"{name}: refused ({doc_.get('status')}), its signs {kinds}, its file and what was read deleted ({s3_keys(f'standards-docs/{ORG}/{rid}/')}), "
              f"nothing to show ({d.get('sections')})",
              doc_.get("status") == "refused" and kinds and not s3_keys(f"standards-docs/{ORG}/{rid}/") and d.get("sections") is None
              and "published standard" in (doc_.get("error") or "") and doc_.get("declaration", {}).get("by") == A)
    check(f"the PDF's signs: the publisher's copyright line, the licence watermark, its number on every page "
          f"({sorted({x['kind'] for x in refused[0][2]['document']['refused']['signs']})})",
          {"copyright", "licence", "number"} <= {x["kind"] for x in refused[0][2]["document"]["refused"]["signs"]})
    s, _ = api(owner, "POST", f"/standard-documents/{refused[0][1]}/propose", {"profileKey": PKEY})
    s2, _ = api(owner, "POST", f"/standard-documents/{refused[0][1]}/read")
    check(f"a refused one can't be proposed from or read again ({s}, {s2})", s == 422 and s2 == 422)

    print("Proposals for a profile (S2)")
    s, _ = api(engineer, "POST", f"/standard-documents/{doc}/propose", {"profileKey": PKEY})
    check(f"not a keeper: can't ask for proposals ({s})", s == 403)
    s, _ = api(owner, "POST", f"/standard-documents/{doc}/propose", {"profileKey": "no-such-profile"})
    check(f"a profile the organisation hasn't: refused ({s})", s == 404)
    s, q = api(owner, "POST", f"/standard-documents/{doc}/propose", {"profileKey": PKEY})
    check(f"queued ({s}: {q.get('document', {}).get('proposal', {}).get('status')})", s == 200 and q.get("taskId"))
    end = time.time() + 300
    while time.time() < end:
        s, d = api(owner, "GET", f"/standard-documents/{doc}")
        pst = (d.get("document", {}).get("proposal") or {})
        if pst.get("status") in ("ready", "failed"):
            break
        time.sleep(2)
    check(f"proposed: {pst.get('counts')} by {pst.get('method')} {pst.get('model') or ''} ({pst.get('status')}, {pst.get('error')})",
          pst.get("status") == "ready" and pst.get("counts", {}).get("classes") >= 3 and pst.get("counts", {}).get("levels"))
    s, r = api(owner, "GET", f"/standard-documents/{doc}/proposal")
    items = {i["id"]: i for i in (r.get("proposal") or {}).get("items", [])}
    ref, lv = items.get("reference", {}), items.get("levels", {})
    check(f"the document as a reference, always applied (its own procedure): {ref.get('code')} {ref.get('always')}", ref.get("code") == "EWS-PR-014" and ref.get("always") and ref.get("decision") == "add")
    check(f"its severity table as levels: {[(l['level'], l['condition']) for l in lv.get('levels', [])]} from {lv.get('source', {}).get('clause')} p{lv.get('source', {}).get('page')}",
          len(lv.get("levels", [])) == 5 and lv["levels"][0]["condition"] == "minor" and lv["levels"][-1]["condition"] == "severe" and lv["source"]["clause"] == "4.4" and lv["source"]["page"] == 4)
    cls = [i for i in items.values() if i["kind"] == "class"]
    by_clause = {c["source"]["clause"]: c for c in cls}
    check(f"its classes matched to the profile's, not made twice: {[(c['name'], (c.get('match') or {}).get('key'), c['decision']) for c in cls]}",
          (by_clause.get("4.1", {}).get("match") or {}).get("key") == "leading-edge-erosion" and (by_clause.get("4.2", {}).get("match") or {}).get("key") == "crack"
          and (by_clause.get("4.3", {}).get("match") or {}).get("key") == "lightning-damage" and all(c["decision"] == "merge" for c in by_clause.values()))
    check("each says the clause and page it came from", all(c["source"]["page"] == 4 and c["source"]["clause"] in ("4.1", "4.2", "4.3") for c in cls))
    ms = {i["label"]: i for i in items.values() if i["kind"] == "measurement"}
    check(f"measurements with their units: {[(k, v['unit'], v['decision']) for k, v in ms.items()]}",
          ms.get("Distance from the root", {}).get("unit") == "m" and ms.get("Depth", {}).get("unit") == "mm" and "Leading edge erosion" in ms.get("Depth", {}).get("askedFor", []))
    tpl = items.get("template", {})
    reqs = tpl.get("requirements", [])
    check(f"S3: what a report must contain, from 6.1: {[(q['text'][:30], q['sections']) for q in reqs]}",
          len(reqs) == 4 and all(q["source"]["clause"] == "6.1" and q["source"]["page"] == 5 for q in reqs) and "wind-damage" in reqs[1]["sections"]
          and reqs[2]["sections"] == ["details"] and reqs[3]["sections"] == ["recommendations"])
    check(f"…a template of those sections ({tpl.get('sections')}), pictures from category {tpl.get('minSeverity')} up",
          tpl.get("minSeverity") == 3 and tpl.get("decision") == "make" and {"team", "asset", "summary", "details", "recommendations"} <= set(tpl.get("sections", [])))
    lims = {i["label"]: i for i in items.values() if i["kind"] == "limit"}
    check(f"S4: limits from the acceptance table: {[(k, v['warn'], v['limit'], v['unit'], v['source']['clause']) for k, v in lims.items()]}",
          lims.get("Depth", {}).get("limit") == 2 and lims["Depth"]["warn"] == 1 and lims["Depth"]["source"]["table"]
          and lims.get("Length", {}).get("limit") == 300 and lims["Length"]["warn"] == 100 and lims["Length"]["measurement"].get("item"))
    s, _ = api(owner, "POST", f"/standard-documents/{doc}/apply", {"profileVersion": 99, "decisions": {}})
    check(f"applying to a profile that changed since: refused ({s})", s == 409)
    c41, c42, c43 = by_clause["4.1"]["id"], by_clause["4.2"]["id"], by_clause["4.3"]["id"]
    dec = {c41: {"decision": "add", "name": "Leading edge erosion (EWS)"}, c42: {"decision": "merge"}, c43: {"decision": "skip"},
           ms["Depth"]["id"]: {"decision": "add"}, ms["Length"]["id"]: {"decision": "add", "unit": "mm"},
           lims["Depth"]["id"]: {"decision": "add", "limit": 2.5}, lims["Length"]["id"]: {"decision": "add"}, "template": {"decision": "make"}}
    s, a = api(owner, "POST", f"/standard-documents/{doc}/apply", {"profileVersion": 1, "decisions": dec})
    pf = profile_now()
    new = next((c for c in pf.get("defectClasses", []) if c["name"] == "Leading edge erosion (EWS)"), {})
    crack = next((c for c in pf.get("defectClasses", []) if c["key"] == "crack"), {})
    light = next((c for c in pf.get("defectClasses", []) if c["key"] == "lightning-damage"), {})
    check(f"applied as the profile's next version ({s}: v{a.get('version')}): {a.get('changes')}", s == 200 and a.get("version") == 2 and pf.get("version") == 2)
    check(f"the new class: offered when the document applies, its levels, its clause ({new.get('standards')}, {len(new.get('levels') or [])} levels, {new.get('reference')})",
          new.get("standards") == ["EWS-PR-014"] and len(new.get("levels") or []) == 5 and new.get("reference") == "EWS-PR-014 4.1" and new.get("fromDocument", {}).get("clause") == "4.1")
    check(f"the merged class keeps its own and gains the reference ({crack.get('reference')}; standards {crack.get('standards')}); the one left out unchanged",
          "EWS-PR-014 4.2" in (crack.get("reference") or "") and not crack.get("standards") and "EWS-PR-014" not in (light.get("reference") or ""))
    check(f"the reference added, always applied ({[r for r in pf.get('references', []) if r['code'] == 'EWS-PR-014']}); the change note says where from",
          any(r["code"] == "EWS-PR-014" and r.get("always") for r in pf.get("references", [])) and "standards assistant" in (pf.get("changeNote") or ""))
    adds = (DB.execute("select data->'packAdditions' from records where kind = 'organisations' and id = %s", (ORG,)).fetchone() or [{}])[0] or {}
    length = next((m for m in adds.get("measurements", []) if m["label"] == "Length"), {})
    check(f"the new measurement added to the organisation's own: {length}", length.get("unit") == "mm" and length.get("type") == "number"
          and "Leading edge erosion" in (length.get("askedFor") or []))
    check(f"one it has already (Depth, {ms['Depth'].get('match')}) not made twice, even when asked",
          ms["Depth"].get("match") and not any(m["label"] == "Depth" for m in adds.get("measurements", [])))
    lm = {l["key"]: l for l in pf.get("limits", []) if l.get("fromDocument")}
    check(f"S4: the limits as drafts on the profile, with where they came from: {[(k, v['limit'], v.get('warn'), v['basis']) for k, v in lm.items()]}",
          lm.get(lims["Depth"]["measurement"]["key"], {}).get("limit") == 2.5 and lm[lims["Depth"]["measurement"]["key"]].get("draft") is True
          and lm.get("ownLength", {}).get("limit") == 300 and lm["ownLength"].get("warn") == 100 and "EWS-PR-014 4.5 (table, p 4)" == lm["ownLength"].get("basis"))
    s, sv = api(owner, "GET", f"/orgs/{ORG}/standards-values")
    dl = [x for x in sv.get("documentLimits", []) if x["profileKey"] == PKEY]
    check(f"…and on Standards values ({[(x['label'], x['limit'], x['state']) for x in dl]})", len(dl) == 2 and all(x["state"] == "draft" for x in dl))
    t = a.get("template") or {}
    trow = (DB.execute("select data from records where kind = 'html_templates' and id = %s", (t.get("id", ""),)).fetchone() or [{}])[0] or {}
    body = (trow.get("content") or {}).get("body", [])
    ids = [b["id"] for b in body]
    det = next((b for b in body if b.get("type") == "repeat" and str(b["id"]).startswith("details-")), {})
    check(f"S3: the report template, a draft of the organisation's ({trow.get('status')}, {trow.get('title')}): blade register {any(i.startswith('wind-damage-') for i in ids)}, "
          f"pictures {det.get('filter')}, applies to nothing yet",
          trow.get("status") == "draft" and trow.get("orgId") == ORG and any(i.startswith("wind-damage-") for i in ids)
          and [(f["field"], f["op"], str(f["value"])) for f in det.get("filter") or []] == [("severity", "gte", "3")] and not any((trow.get("applies") or {}).values()))
    s, r2 = api(owner, "GET", f"/templates/{t.get('id')}")
    check(f"…it opens in the template editor's API ({s}, {r2.get('draft', {}).get('title')})", s == 200 and r2.get("draft", {}).get("title", "").endswith("(EWS-PR-014)"))
    templates_made.append(t.get("id"))
    s, _ = api(owner, "POST", f"/standard-documents/{doc}/apply", {"profileVersion": 2, "decisions": dec})
    check(f"applied once only ({s})", s == 409)

    print("Removed, and taken down")
    s, _ = api(owner, "DELETE", f"/standard-documents/{doc}")
    s2, d = api(owner, "GET", f"/standard-documents/{doc}")
    rm = d.get("document", {}).get("removed") or {}
    check(f"removed: its files gone ({s3_keys(f'standards-docs/{ORG}/{doc}/')}), what was read gone, who declared and who removed kept",
          s == 200 and not s3_keys(f"standards-docs/{ORG}/{doc}/") and d.get("sections") is None and rm.get("by") == A
          and d["document"]["declaration"]["by"] == A and d["document"]["status"] == "removed")
    s, _ = api(engineer, "GET", f"/admin/standard-documents")
    check(f"only the installation's operators see every organisation's ({s})", s == 403)
    s, d = api(admin, "GET", f"/admin/standard-documents")
    mine = [x for x in d.get("documents", []) if x["id"] == doc2]
    check(f"…names only, not contents ({sorted(mine[0]) if mine else None})", s == 200 and mine and "sections" not in mine[0] and "file" not in mine[0])
    s, _ = api(admin, "POST", f"/admin/standard-documents/{doc2}/take-down", {})
    check(f"taking down needs the notice it answers ({s})", s == 400)
    s, _ = api(admin, "POST", f"/admin/standard-documents/{doc2}/take-down", {"reason": "Made-up notice 42 from a rights holder"})
    s2, d = api(owner, "GET", f"/standard-documents/{doc2}")
    check(f"taken down ({s}): {d.get('document', {}).get('removed', {}).get('why')}",
          s == 200 and "Made-up notice 42" in (d.get("document", {}).get("removed") or {}).get("why", "") and not s3_keys(f"standards-docs/{ORG}/{doc2}/"))

    print("The page")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/dashboard/admin/standard-documents", viewport={"width": 1400, "height": 1000})
        page.wait_for_selector('[data-part="upload"]', timeout=30000)
        check(f"published standards offered off ({page.locator('[data-kind=published] input').is_disabled()})", page.locator("[data-kind=published] input").is_disabled())
        page.fill("[data-field=title]", "Blade procedure (page)"); page.fill("[data-field=code]", "EWS-PR-014")
        page.set_input_files("[data-field=file]", os.path.join(tmp, "procedure.pdf"))
        check(f"upload waits for the declaration ({page.locator('[data-action=upload]').is_disabled()})", page.locator("[data-action=upload]").is_disabled())
        page.check("[data-declare='0']")
        before = set(page.locator("[data-doc]").evaluate_all("els => els.map(e => e.dataset.doc)"))   # a run stopped half way leaves one of the same name
        page.click("[data-action=upload]")
        mine = None
        for _ in range(120):
            ids = [i for i in page.locator("[data-doc]").evaluate_all("els => els.map(e => e.dataset.doc)") if i not in before]
            if ids: mine = ids[0]; break
            page.wait_for_timeout(1000)
        row = page.locator(f'[data-doc="{mine}"]')
        page.locator(f'[data-doc="{mine}"][data-status="ready"]').wait_for(timeout=120000)
        made.append(mine)
        status = row.locator('[data-part=status]').inner_text()
        check(f"read, said on its line: '{status}'", status.startswith("15 clauses · 2 tables · 6 pages"))
        row.locator("[data-action=open]").click()
        page.wait_for_selector('[data-clause="4.4"]', timeout=20000)
        page.locator('[data-clause="4.4"] summary').click(); page.wait_for_timeout(300)
        check(f"its clauses open, the severity table in 4.4 ({page.locator('[data-clause=\"4.4\"] table tr').count()} rows)",
              page.locator('[data-clause="4.4"] table tr').count() == 6 and page.locator("[data-clause]").count() >= 15)
        page.screenshot(path="/out/standard_documents.png", full_page=True)
        row.locator("[data-field=profile]").select_option(label=f"Made-up wind profile {RUN} (v2)")
        row.locator("[data-action=propose]").click()
        try:
            row.locator("[data-action=review]").wait_for(timeout=180000)
        except Exception:
            page.screenshot(path="/out/standard_documents-propose.png", full_page=True)
            print("   page says:", [t for t in page.locator(".err, [data-part=error], [data-part=proposing]").all_inner_texts()][:3]); raise
        row.locator("[data-action=review]").click()
        page.wait_for_selector('[data-part=review] [data-item^="c"]', timeout=30000)
        n = page.locator('[data-part=review] .cls').count()
        names = page.locator('[data-part=review] .cls').evaluate_all("els => els.map(e => e.getAttribute('data-name'))")
        check(f"the review on the page: {n} classes {names}, each with its clause", n >= 3 and page.locator('[data-part=review] .cls .src').count() == n)
        check(f"…the report template's requirements ({page.locator('[data-item=template] [data-requirement]').count()}) and the limits ({page.locator('[data-part=review] [data-item^=l]').count()})",
              page.locator("[data-item=template] [data-requirement]").count() == 4 and page.locator("[data-part=review] [data-item^=l]").count() >= 2)
        page.locator('[data-part=review]').screenshot(path="/out/standard_documents_review.png")
        ocr_chip = page.locator(f'[data-doc="{scan}"] [data-part=ocr]')
        check(f"the scan's line says it was read by OCR ({ocr_chip.count() and ocr_chip.inner_text()!r}: {ocr_chip.count() and ocr_chip.get_attribute('title')})",
              ocr_chip.count() == 1 and ocr_chip.inner_text().strip().endswith("6"))
        check(f"a refused document says why on its line ({page.locator('[data-status=refused] [data-part=refused] li').count()} signs shown)",
              page.locator("[data-status=refused] [data-part=refused] li").count() >= 3)
        check(f"no page errors ({errors})", not errors)
        b.close()
finally:
    DB.execute("delete from records where kind = 'asset_profiles' and data->>'key' = %s", (PKEY,))
    for t in templates_made:
        if t:
            DB.execute("delete from records where kind = 'html_templates' and id = %s", (t,))
    DB.execute("update records set data = jsonb_set(data, '{packAdditions}', %s::jsonb) where kind = 'organisations' and id = %s",
               (_json.dumps(had_additions if had_additions is not None else {}), ORG))
    import psycopg
    db = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
    from stack import s3_delete_prefix
    for i in made:
        if i:
            db.execute("delete from records where kind = 'standard_documents' and id = %s", (i,))
            try:
                s3_delete_prefix(f"standards-docs/{ORG}/{i}/")
            except Exception:
                pass

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
