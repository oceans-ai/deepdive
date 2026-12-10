"""Report import (functions/src/api/report-imports.ts, report-import.ts, services/documents reader/report.py), on made-up
reports (services/documents/tests/make_report.py) and a made-up vessel:

  - only someone who may add inspections to the asset starts one; a kind it knows; PDF or Word only;
  - a UT survey (PDF): read page by page in the background; its readings from the table across two pages by rules,
    each with its page; the date and number from the running header; the asset from the language model; each page's
    picture there to look at;
  - the same survey as a Word file: turned into pages too (LibreOffice), the same readings;
  - saved into an inspection of the asset (not another asset's): the readings checked first, then saved, each saying
    which page of which report; the pages in an "Imported report" data set;
  - a visual report: its findings found by the language model, the one it made up dropped, each on its own photograph;
    saved only with one of the inspection's classes and levels; saved as findings to review (origin report-import),
    each on its photograph, its words and the report's severity and action in its note;
  - the report's words besides its findings: each photograph's caption (read from under it), its conclusions,
    recommendations and remarks (not a finding's own action); kept ones saved on their photograph or page;
  - found items deleted before saving; each finding at its part (an existing one, or a new one made once); the
    inspection marked as from a report; the photographs and the pages in their own data sets;
  - the saved findings marked reviewed; a later visit's finding at the same part suggested as the same defect, linked;
  - removed: the import's files gone, what was saved kept;
  - (REPORT_UI) in the browser: the asset's Import a report, the review beside the pages.

    dev/smoke/report_import_run.sh            (a stand-in language model when the real one isn't running)
"""
import json, os, sys, tempfile, time
sys.path.insert(0, "/smoke"); sys.path.insert(0, "/maker")
import psycopg, requests
from stack import PEOPLE, s3_keys, sign_in
import make_report

API, APP = "http://localhost:5014", "http://localhost:4200"
PG = "postgresql://deepdive:local-dev-password@localhost:5434/deepdive"
AO = ("tester@example.com", PEOPLE["tester@example.com"])
RUN = f"ri{int(time.time()) % 100000}"
VES, OTHER = f"{RUN}-ves", f"{RUN}-other"
PU, PF, PX, PL = f"{RUN}-pu", f"{RUN}-pf", f"{RUN}-px", f"{RUN}-pl"
HEAD = f"{RUN}-tag-head"
results, made = [], []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def wait(fn, seconds=60, step=1):
    end = time.time() + seconds
    while time.time() < end:
        v = fn()
        if v:
            return v
        time.sleep(step)
    return fn()


TOK = sign_in(AO[0])
CLIENT_TOK = sign_in("client@client.example")


def api(method, path, body=None, tok=None, raw=None, ctype=None):
    h = {"Authorization": f"Bearer {tok or TOK}"}
    if raw is not None:
        h["Content-Type"] = ctype or "application/octet-stream"
    r = requests.request(method, f"{API}/v1{path}", json=body if raw is None else None, data=raw, headers=h, timeout=300)
    try:
        return r.status_code, r.json()
    except Exception:
        return r.status_code, {"text": r.text[:200]}


db = psycopg.connect(PG, autocommit=True)
put = lambda kind, id, data: db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                                        (kind, id, json.dumps(data)))
get = lambda kind, id: (db.execute("select data from records where kind = %s and id = %s", (kind, id)).fetchone() or [None])[0]
org = get("organisations", "example.com")
had_packs = org.get("packs")
profile = db.execute("select data from records where kind = 'asset_profiles' and data->>'domain' = 'example.com' and data->>'key' = 'pressure-vessel' "
                     "and data->>'status' = 'active'").fetchone()[0]
LEVELS = [{"level": l["level"], "label": l["label"], "title": l["label"], "condition": l.get("condition")} for l in profile["severityScale"]["levels"]]
CLASSES = ["Coating breakdown", "Pitting", "Support degradation"]

out = tempfile.mkdtemp()
make_report.make_ut_pdf(os.path.join(out, "ut.pdf"))
make_report.make_ut_docx(os.path.join(out, "ut.docx"))
make_report.make_findings_pdf(os.path.join(out, "findings.pdf"))
file = lambda n: open(os.path.join(out, n), "rb").read()


def until_status(id, statuses, seconds=240):
    return wait(lambda: (lambda s, d: d.get("import") if s == 200 and d.get("import", {}).get("status") in statuses else None)(*api("GET", f"/report-imports/{id}")), seconds, 2)


def start(kind, name, data):
    s, rec = api("POST", f"/assets/{VES}/report-imports", {"kind": kind})
    made.append(rec.get("id"))
    s2, q = api("PUT", f"/report-imports/{rec.get('id')}/file?name={name}", raw=data)
    return rec.get("id"), s, s2


try:
    if "process" not in (org.get("packs") or []):
        db.execute("update records set data = jsonb_set(data, '{packs}', data->'packs' || '[\"process\"]') where kind = 'organisations' and id = 'example.com'")
    base = {"domain": "example.com", "siteId": "demo-site-1", "users": [AO[1]], "createdBy": AO[1], "deleted": False}
    put("assets", VES, {**base, "assetName": f"Made-up separator {RUN}", "assetClass": "pressure-vessel"})
    put("assets", OTHER, {**base, "assetName": f"Made-up other vessel {RUN}", "assetClass": "pressure-vessel"})
    people = {AO[1]: {"role": "owner"}}
    put("projects", PU, {"name": f"UT survey 2019 {RUN}", "domain": "example.com", "assetId": VES, "inspectionDate": "2019-03-14", "people": people})
    put("projects", PF, {"name": f"Visual 2019 {RUN}", "domain": "example.com", "assetId": VES, "inspectionDate": "2019-03-14", "people": people, "projectType": "visual"})
    put("projects", PX, {"name": f"Other asset's {RUN}", "domain": "example.com", "assetId": OTHER, "inspectionDate": "2019-03-14", "people": people})
    put("asset_tags", HEAD, {"assetId": VES, "name": "Bottom head", "kind": "component", "domain": "example.com", "deleted": False})
    put("projects", PL, {"name": f"Drone survey 2024 {RUN}", "domain": "example.com", "assetId": VES, "inspectionDate": "2024-05-02", "people": people, "projectType": "visual"})
    put("tags", f"{RUN}-pf-classes", {"projectId": PF, "tags": [{"id": f"{RUN}-c{i}", "tag": c, "status": "active", "sensitivity": True, "levels": LEVELS}
                                                                for i, c in enumerate(CLASSES)]})
    time.sleep(2)

    print("Starting one")
    s, e = api("POST", f"/assets/{VES}/report-imports", {"kind": "radiography"})
    check(f"a kind it doesn't know refused ({s})", s == 400)
    s, e = api("POST", f"/assets/{VES}/report-imports", {"kind": "thickness"}, tok=CLIENT_TOK)
    check(f"someone outside the organisation can't ({s})", s in (403, 404))
    s, e = api("GET", f"/assets/{VES}/report-imports", tok=CLIENT_TOK)
    check(f"nor see the list ({s})", s in (403, 404))
    s, rec = api("POST", f"/assets/{VES}/report-imports", {"kind": "thickness"})
    made.append(rec.get("id"))
    check(f"started ({s}): waiting for its file", s == 200 and rec.get("status") == "waiting-file" and rec.get("kind") == "thickness")
    s, e = api("PUT", f"/report-imports/{rec.get('id')}/file?name=x.txt", raw=b"just some text")
    check(f"not PDF or Word refused ({s})", s == 415)

    print("A UT survey (PDF)")
    UT, s1, s2 = start("thickness", "ut-survey.pdf", file("ut.pdf"))
    d = until_status(UT, ("ready", "failed"))
    check(f"read ({s1}, {s2}): {d and d.get('status')} {d and d.get('error')}", d and d.get("status") == "ready")
    sm = (d or {}).get("summary") or {}
    check(f"40 readings from its table across two pages, by rules ({sm})", sm.get("readings") == 40 and sm.get("pages") == 3 and sm.get("method") == "rules")
    det = (d or {}).get("details") or {}
    check(f"its date and number from the running header, the asset from the model: {det}",
          det.get("date") == "2019-03-14" and det.get("reportNumber") == "NWE-UT-2019-031" and det.get("asset") == "Separator V-101" and det.get("assetTag") == "V-101")
    s, full = api("GET", f"/report-imports/{UT}")
    res = full.get("result") or {}
    rd = res.get("readings") or []
    c8 = next((r for r in rd if r["cml"] == "CML-08"), {})
    check(f"each reading with its page: CML-08 {c8}", c8.get("readings") == [6.2] and c8.get("nominal") == 7.1 and c8.get("page") == 2 and c8.get("component") == "Nozzle N1, 6 in"
          and next(r for r in rd if r["cml"] == "CML-40")["page"] == 3)
    pg = (res.get("pages") or [{}])[1]
    img = requests.get(pg.get("imageUrl") or "http://none", timeout=30) if pg.get("imageUrl") else None
    check(f"each page's picture to look at ({len(res.get('pages') or [])} pages; page 2 {img and img.status_code} {img and img.headers.get('content-type')})",
          len(res.get("pages") or []) == 3 and img is not None and img.status_code == 200 and img.content[:2] == b"\xff\xd8")
    check("a link to the report itself", bool(full.get("fileUrl")))
    s, e = api("GET", f"/report-imports/{UT}", tok=CLIENT_TOK)
    check(f"someone outside the organisation can't open it ({s})", s in (403, 404))

    print("The same survey as a Word file")
    UW, _, _ = start("thickness", "ut-survey.docx", file("ut.docx"))
    d = until_status(UW, ("ready", "failed"))
    sm = (d or {}).get("summary") or {}
    check(f"turned into pages too, the same readings ({d and d.get('status')}: {sm})", sm.get("readings") == 40 and sm.get("pages") == 3 and sm.get("photos") == 1)
    s, e = api("POST", f"/report-imports/{UW}/remove-items", {"readings": [0, 39]})
    s2, full2 = api("GET", f"/report-imports/{UW}")
    left = [r["cml"] for r in (full2.get("result") or {}).get("readings") or []]
    check(f"found readings deleted before saving ({s}: {e}): the first and last gone", s == 200 and e.get("readings") == 38 and "CML-01" not in left and "CML-40" not in left
          and (full2.get("import") or {}).get("summary", {}).get("readings") == 38)

    print("Saving the readings")
    s, e = api("POST", f"/report-imports/{UT}/save", {"projectId": PX, "readings": rd})
    check(f"not into another asset's inspection ({s}: {e.get('message')})", s == 400)
    bad = [dict(rd[0], readings=[900])] + rd[1:]
    s, e = api("POST", f"/report-imports/{UT}/save", {"projectId": PU, "readings": bad})
    check(f"checked before anything is written: a reading that isn't a thickness ({s}: {e.get('message')})", s == 400)
    s, e = api("POST", f"/report-imports/{UT}/save", {"projectId": PU, "readings": rd})
    d = until_status(UT, ("saved",), 180)
    check(f"saved ({s}): {d and d.get('saved')}", d and d.get("saved", {}).get("readings") == 40 and d["saved"].get("projectId") == PU)
    ut = db.execute("select data from records where kind = 'ut_readings' and data->>'projectId' = %s", (PU,)).fetchall()
    notes = [r[0].get("note") or "" for r in ut]
    check(f"the inspection's readings ({len(ut)}), each saying which page of which report", len(ut) >= 40 and any("ut-survey.pdf, page 2" in n for n in notes))
    imgs = db.execute("select data from records where kind = 'images' and data->>'projectId' = %s", (PU,)).fetchall()
    ds = (d or {}).get("saved", {}).get("pagesDataSet")
    check(f"the pages in a Report pages data set ({len(imgs)} images in {ds})", len(imgs) == 3 and all(i[0].get("folderPath") == ds for i in imgs)
          and "Report pages" in ((db.execute("select data->>'name' from records where kind = 'datasets' and id = %s", (ds,)).fetchone() or [""])[0] or ""))
    ir = (get("projects", PU) or {}).get("importedReport") or {}
    check(f"the inspection says it came from a report: {ir}", ir.get("fileName") == "ut-survey.pdf" and ir.get("reportNumber") == "NWE-UT-2019-031" and ir.get("reportDate") == "2019-03-14")
    s, e = api("POST", f"/report-imports/{UT}/save", {"projectId": PU, "readings": rd})
    check(f"not saved twice ({s})", s == 409)

    print("A visual report's findings")
    FI, _, _ = start("findings", "visual-2019.pdf", file("findings.pdf"))
    d = until_status(FI, ("ready", "failed"))
    sm = (d or {}).get("summary") or {}
    check(f"read by the model ({d and d.get('status')} {d and d.get('error')}): {sm}", sm.get("findings") == 3 and sm.get("photos") == 4 and sm.get("method") == "model")
    print("Missed items: the text in a box, one added by hand, the model asked again")
    s, full = api("GET", f"/report-imports/{FI}")
    pages = (full.get("result") or {}).get("pages") or []
    check(f"each page says whether it has text to box ({[p.get('hasText') for p in pages]})", len(pages) == 4 and all(p.get("hasText") for p in pages) and all("captions" in p for p in pages))
    s, e = api("POST", f"/report-imports/{FI}/region", {"page": 1, "box": [0, 0.05, 1, 0.3]})
    check(f"the text inside a box drawn on page 1 ({s}): {e.get('text', '')[:60]!r}", s == 200 and "Visual inspection report" in e.get("text", ""))
    s, e = api("POST", f"/report-imports/{FI}/add-item", {"page": 1, "box": [0.1, 0.1, 0.5, 0.2], "title": "By hand", "description": "Added by the reviewer"})
    check(f"one added by hand in a box ({s}): {e.get('finding', {}).get('box')}, now {e.get('index', 0) + 1}", s == 200 and e.get("index") == 3 and e["finding"]["added"] == "hand")
    s, e = api("POST", f"/report-imports/{FI}/look-again", {"pages": [4], "hint": "paint flaking"})
    found = e.get("found") or []
    check(f"asked again about page 4 for paint flaking ({s}): {[f['description'] for f in found]}", s == 200 and len(found) == 1 and "stair stringer" in found[0]["description"]
          and found[0]["added"] == "second-look")
    s, e = api("POST", f"/report-imports/{FI}/look-again", {"pages": [4], "hint": "paint flaking"})
    check(f"asked again the same: nothing new ({len(e.get('found') or [])})", s == 200 and not e.get("found"))
    s, e = api("POST", f"/report-imports/{FI}/look-again", {"pages": [], "hint": "x"})
    check(f"no pages refused ({s})", s == 400)
    s, e = api("POST", f"/report-imports/{FI}/remove-items", {"findings": [3, 4]})
    check(f"the two added taken out again ({s}): {e}", s == 200 and e.get("findings") == 3)
    s, full = api("GET", f"/report-imports/{FI}")
    fs = (full.get("result") or {}).get("findings") or []
    check(f"the one the model made up dropped: {[f['title'] for f in fs]}", not any("leak" in f["description"].lower() for f in fs))
    check(f"classes suggested from the asset's profile where one fits: {[f['className'] for f in fs]}",
          [f["className"] for f in fs] == ["Coating breakdown", "Pitting", ""])
    check(f"each on its own photograph, with its page: {[(f['page'], f['photo']) for f in fs]}", [(f["page"], f["photo"]) for f in fs] == [(2, 1), (3, 1), (4, 1)])
    print("The report's words besides its findings: captions, recommendations, notes")
    res = full.get("result") or {}
    caps = [p.get("captions") for p in res.get("pages") or []]
    check(f"each photograph's caption, read from under it: {caps}",
          caps == [[f"General view of {make_report.ASSET} from the east"], ["Bottom head, south side"], ["Nozzle N1 from below"], ["Platform handrail at the ladder"]])
    rm = [(x.get("kind"), x.get("text"), x.get("page")) for x in res.get("remarks") or []]
    check(f"its conclusions, recommendations and remarks, each with its kind and page: {rm}",
          rm == [("conclusion", "The vessel is in fair condition for its age.", 4), ("recommendation", "Re-inspect the bottom head coating at the next outage.", 4),
                 ("note", "access to the top platform was restricted by scaffolding.", 4)] and sm.get("remarks") == 3)
    check(f"no finding's own recommended action among them", not any("Repaint" in (t or "") or "UT the nozzle" in (t or "") for _, t, _ in rm))
    texts = [{"page": p["page"], "photo": 1, "kind": "caption", "text": p["captions"][0]} for p in res.get("pages") or []] \
          + [{"page": x["page"], "kind": x["kind"], "text": x["text"]} for x in res.get("remarks") or []] + [{"page": 2, "kind": "caption", "text": "no photo: dropped"}]
    s, e = api("POST", f"/report-imports/{FI}/save", {"projectId": PF, "findings": fs})
    check(f"not saved without a class and level the inspection has ({s}: {e.get('message')})", s == 400)
    fs[0]["level"], fs[1]["level"] = 2, 3
    fs[2]["className"], fs[2]["level"] = "Support degradation", 1
    s, e = api("POST", f"/report-imports/{FI}/save", {"projectId": PF, "findings": [dict(fs[0], tagId="no-such-tag")] + fs[1:]})
    check(f"not saved at a part the asset doesn't have ({s}: {e.get('message')})", s == 400)
    fs[0]["tagId"] = HEAD
    fs[1]["newTag"] = "Nozzle N1"
    fs[2]["newTag"] = "nozzle n1"
    s, e = api("POST", f"/report-imports/{FI}/save", {"projectId": PF, "findings": fs, "texts": texts})
    d = until_status(FI, ("saved",), 300)
    check(f"saved ({s} {e.get('message')}): {d and d.get('saved')}", d and d.get("saved", {}).get("findings") == 3)
    got = [{**r[1], "id": r[0]} for r in db.execute("select id, data from records where kind = 'findings' and data->>'projectId' = %s order by data->>'defectClass'", (PF,)).fetchall()]
    check(f"findings to review ({len(got)}), from the report: {[(g.get('defectClass'), g.get('severity'), g.get('origin'), g.get('reviewStatus')) for g in got]}",
          len(got) == 3 and all(g.get("origin") == "report-import" and g.get("reviewStatus") == "unreviewed" for g in got)
          and sorted((g.get("defectClass"), g.get("severity")) for g in got) == [("Coating breakdown", 2), ("Pitting", 3), ("Support degradation", 1)])
    pit = next((g for g in got if g.get("defectClass") == "Pitting"), {})
    check(f"on its photograph ({pit.get('imageId')}), the report's words, severity and action in its note",
          str(pit.get("imageId", "")).endswith("_3_1") and "deepest pit 1.2 mm" in (pit.get("note") or "") and "Severity in the report: High" in (pit.get("note") or "")
          and "Recommended: UT the nozzle" in (pit.get("note") or "") and (pit.get("reportImport") or {}).get("page") == 3)
    sv = (d or {}).get("saved") or {}
    n_ph = db.execute("select count(*) from records where kind = 'images' and data->>'folderPath' = %s", (sv.get("dataSet"),)).fetchone()[0]
    n_pg = db.execute("select count(*) from records where kind = 'images' and data->>'folderPath' = %s", (sv.get("pagesDataSet"),)).fetchone()[0]
    check(f"the photographs in Report photos ({n_ph}: the general view too, its caption kept), the pages in Report pages ({n_pg})", n_ph == 4 and n_pg == 4)
    img_t = lambda key: ((get("images", f"{PF}_ri{FI[:8]}_{key}") or {}).get("importedReport") or {}).get("texts")
    check(f"captions on their photographs: {img_t('1_1')}, {img_t('3_1')}",
          img_t("1_1") == [{"kind": "caption", "text": f"General view of {make_report.ASSET} from the east"}] and img_t("3_1") == [{"kind": "caption", "text": "Nozzle N1 from below"}])
    check(f"the recommendations and notes on their page: {[t['kind'] for t in img_t('4') or []]}",
          [t["kind"] for t in img_t("4") or []] == ["conclusion", "recommendation", "note"] and not img_t("2"))
    check(f"the import says what was kept ({sv.get('texts')}, {len(sv.get('remarks') or [])} remarks)", sv.get("texts") == 7 and len(sv.get("remarks") or []) == 3)
    nozzle = [r[0] for r in db.execute("select id from records where kind = 'asset_tags' and data->>'assetId' = %s and lower(data->>'name') = 'nozzle n1'", (VES,)).fetchall()]
    by_cls = {g.get("defectClass"): g for g in got}
    check(f"each at its part: an existing one, a new one made once for two ({nozzle})",
          HEAD in (by_cls["Coating breakdown"].get("assetTagIds") or []) and len(nozzle) == 1 and nozzle[0] in (by_cls["Pitting"].get("manualTagIds") or [])
          and nozzle[0] in (by_cls["Support degradation"].get("assetTagIds") or []) and sv.get("partsAdded") == 1)

    print("Reviewed, and the same defects later")
    s, e = api("POST", f"/report-imports/{FI}/reviewed")
    s2, e2 = api("POST", f"/report-imports/{FI}/reviewed")
    check(f"marked as reviewed ({s}: {e}); again, none left ({e2})", s == 200 and e.get("reviewed") == 3 and e2.get("reviewed") == 0
          and all((get("findings", g["id"]) or {}).get("reviewStatus") == "reviewed" for g in got))
    LF = f"{RUN}-later-f"
    put("findings", LF, {"projectId": PL, "assetId": VES, "domain": "example.com", "defectClass": "Pitting", "severity": 3, "severityLabel": "Assess or repair",
                         "assetTagIds": nozzle, "manualTagIds": nozzle, "origin": "upload", "reviewStatus": "reviewed", "status": "open", "deleted": False})
    s, lt = api("GET", f"/report-imports/{FI}/later")
    sug = [x for x in lt.get("suggestions") or [] if x["findingId"] == LF]
    check(f"the 2024 pitting at the same part suggested as the same defect as the report's ({s}: {[(x['inspectionDate'], x['imported'][0]['why']) for x in sug]})",
          len(sug) == 1 and sug[0]["imported"][0]["findingId"] == by_cls["Pitting"]["id"])
    if sug:
        s, e = api("POST", "/defects/same", {"findingId": LF, "sameAsId": sug[0]["imported"][0]["findingId"]})
        a, b = get("findings", LF) or {}, get("findings", by_cls["Pitting"]["id"]) or {}
        check(f"confirmed ({s}): one defect over the two visits", s == 200 and a.get("defectId") and a.get("defectId") in (b.get("defectId"), by_cls["Pitting"]["id"]))
        s, lt = api("GET", f"/report-imports/{FI}/later")
        check(f"not suggested again once linked ({len(lt.get('suggestions') or [])})", not any(x["findingId"] == LF for x in lt.get("suggestions") or []))

    print("Removing")
    prefix = f"report-imports/example.com/{FI}/"
    had = len(s3_keys(prefix))
    s, e = api("DELETE", f"/report-imports/{FI}")
    check(f"removed ({s}): its files gone ({had} → {len(s3_keys(prefix))}), the findings kept",
          s == 200 and had > 0 and len(s3_keys(prefix)) == 0 and db.execute("select count(*) from records where kind = 'findings' and data->>'projectId' = %s", (PF,)).fetchone()[0] == 3)
    s, lst = api("GET", f"/assets/{VES}/report-imports")
    check(f"no longer listed ({s}): {[i['id'] for i in lst.get('imports') or []]}", s == 200 and FI not in [i["id"] for i in lst.get("imports") or []])

    if os.environ.get("REPORT_UI") == "--ui":
        import report_import_ui
        report_import_ui.run(check, VES, os.path.join(out, "findings.pdf"))
finally:
    for i in made:
        if i:
            api("DELETE", f"/report-imports/{i}")
            db.execute("delete from records where kind = 'report_imports' and id = %s", (i,))
    from stack import s3_client
    c = s3_client()
    pids = {PU, PF, PX, PL} | {r[0] for r in db.execute("select id from records where kind = 'projects' and data->>'assetId' in (%s, %s)", (VES, OTHER)).fetchall()}
    for pid in pids:
        for k in s3_keys(f"images/projects/{pid}_"):
            c.delete_object(Bucket="deepdive", Key=k)
        db.execute("delete from records where data->>'projectId' = %s or id like %s", (pid, f"projects/{pid}/%"))
        db.execute("delete from records where kind = 'projects' and id = %s", (pid,))
    db.execute("delete from records where kind = 'work' and data->>'assetId' in (%s, %s)", (VES, OTHER))
    db.execute("delete from records where kind = 'report_imports' and data->>'assetId' in (%s, %s)", (VES, OTHER))
    db.execute("delete from records where kind in ('assets', 'asset_tags') and (id like %s or data->>'assetId' like %s)", (f"{RUN}-%", f"{RUN}-%"))
    if had_packs is not None:
        db.execute("update records set data = jsonb_set(data, '{packs}', %s::jsonb) where kind = 'organisations' and id = 'example.com'", (json.dumps(had_packs),))

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT: PASS" if all(results) else "RESULT: FAIL")
sys.exit(0 if all(results) else 1)
