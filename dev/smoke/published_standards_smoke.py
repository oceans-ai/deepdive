"""Published standards switched on and off by the installation's operators (functions/src/api/published-standards.ts,
functions/src/published-standards-terms.ts), with the standards assistant (api/standard-documents.ts):

  - off by default; only operators see and change it;
  - switching on needs a name, role and organisation and every statement accepted (the current version); recorded
    with who and when and the words as accepted (the organisation's name filled in);
  - on: an organisation uploads a published standard; its declaration keeps the switch that allowed it; read and kept,
    its publisher's marks with it; a published standard uploaded as an own procedure is still refused, told to use
    the right kind;
  - switched off (with a reason): uploads refused again, the file of one already made refused too; the history keeps both;
  - an older version of the statements accepted counts as off;
  - the operator page's card: off, the statements, accepting switches it on; no page errors.

The switch is put back as it was at the end.

    docker run --rm --network host --ipc=host -v "$PWD/dev/smoke:/smoke:ro" -v "$PWD/services/documents/tests:/maker:ro" \\
      mcr.microsoft.com/playwright/python:v1.49.0-noble bash -c "pip install -q playwright==1.49.0 requests boto3 reportlab==4.2.5 \\
      python-docx==1.1.2 pypdfium2==4.30.0 'psycopg[binary]==3.2.3' && python /smoke/published_standards_smoke.py"
"""
import json, os, sys, tempfile, time
sys.path.insert(0, "/smoke"); sys.path.insert(0, "/maker")
import requests
import psycopg
from stack import API, api, sign_in
import make_document

ORG = "example.com"
DB = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
results, made = [], []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


def upload(tok, id, path, name):
    r = requests.put(f"{API}/standard-documents/{id}/file?name={name}", data=open(path, "rb").read(), timeout=120,
                     headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/octet-stream"})
    return r.status_code, (r.json() if r.headers.get("content-type", "").startswith("application/json") else {})


def until_read(tok, id, seconds=180):
    end, d = time.time() + seconds, {}
    while time.time() < end:
        s, d = api(tok, "GET", f"/standard-documents/{id}")
        if d.get("document", {}).get("status") in ("ready", "failed", "refused"):
            return d
        time.sleep(2)
    return d


def new_published(tok, title="A made-up published standard"):
    return api(tok, "POST", f"/orgs/{ORG}/standard-documents", {"title": title, "kind": "published", "publisher": "Made-up Standards Body",
                                                                "edition": "2020", "declaration": {"version": 1, "ticked": [True, True]}})


tmp = tempfile.mkdtemp()
make_document.make_published_pdf(os.path.join(tmp, "published.pdf"))
had = (DB.execute("select data from records where kind = 'installation' and id = 'published-standards'").fetchone() or [None])[0]
DB.execute("delete from records where kind = 'installation' and id = 'published-standards'")
op, eng = sign_in("tester@example.com"), sign_in("engineer@example.com")
ME = {"name": "Made-up Operator", "role": "Head of IT", "organisation": "Made-up Installer Ltd"}
try:
    print("Off, and who")
    s, v = api(op, "GET", "/operator/published-standards")
    check(f"off by default ({s}: on {v.get('on')}), four statements naming oceans.ai Pte Ltd",
          s == 200 and v.get("on") is False and len(v["terms"]["words"]) == 4 and "oceans.ai Pte Ltd" in " ".join(v["terms"]["words"]))
    s, d = api(op, "GET", f"/orgs/{ORG}/standard-documents")
    check(f"the keepers' page says it isn't offered ({d.get('publishedOffered')})", d.get("publishedOffered") is False)
    s, _ = api(eng, "GET", "/operator/published-standards")
    check(f"not an operator: refused ({s})", s == 403)
    s, _ = api(eng, "POST", "/operator/published-standards", {"on": True, **ME, "version": 1, "ticked": [True] * 4})
    check(f"…nor can switch it on ({s})", s == 403)
    s, d = new_published(op)
    check(f"a published standard refused while off ({s}: {d.get('message', '')[:80]})", s == 403 and "operators" in d.get("message", ""))

    print("Switching on")
    s, d = api(op, "POST", "/operator/published-standards", {"on": True, **ME, "version": 1, "ticked": [True, True, True]})
    check(f"not every statement accepted: refused ({s})", s == 400)
    s, d = api(op, "POST", "/operator/published-standards", {"on": True, "name": "X", "version": 1, "ticked": [True] * 4})
    check(f"no role or organisation: refused ({s})", s == 400)
    s, d = api(op, "POST", "/operator/published-standards", {"on": True, **ME, "version": 0, "ticked": [True] * 4})
    check(f"older words: refused ({s})", s == 400)
    s, v = api(op, "POST", "/operator/published-standards", {"on": True, **ME, "version": 1, "ticked": [True] * 4, "by": "someone-else"})
    rec = v.get("record") or {}
    check(f"accepted: on, recorded as the server's ({rec.get('by', {}).get('name')}, {rec.get('by', {}).get('organisation')}, {rec.get('at')})",
          s == 200 and v.get("on") and rec["by"]["name"] == ME["name"] and rec["by"]["uid"] != "someone-else" and rec.get("at"))
    check("the words kept as accepted, the organisation named in them",
          all("{organisation}" not in w for w in rec.get("words") or ["{organisation}"]) and "Made-up Installer Ltd releases oceans.ai Pte Ltd" in " ".join(rec["words"]))

    print("An organisation uploads one")
    s, d = api(op, "GET", f"/orgs/{ORG}/standard-documents")
    check(f"offered on the keepers' page ({d.get('publishedOffered')})", d.get("publishedOffered") is True)
    s, d = new_published(op)
    doc = d.get("id"); made.append(doc)
    rec_doc = (DB.execute("select data from records where kind = 'standard_documents' and id = %s", (doc,)).fetchone() or [{}])[0]
    allowed = (rec_doc.get("declaration") or {}).get("allowedBy") or {}
    check(f"made ({s}); its declaration keeps the switch that allowed it ({allowed.get('name')}, {allowed.get('organisation')}, v{allowed.get('version')})",
          s == 200 and allowed.get("organisation") == ME["organisation"] and allowed.get("version") == 1)
    upload(op, doc, os.path.join(tmp, "published.pdf"), "published.pdf")
    r = until_read(op, doc).get("document", {})
    check(f"read and kept ({r.get('status')}), its publisher's marks kept with it ({len((r.get('read') or {}).get('published', {}).get('signs', []))} signs)",
          r.get("status") == "ready" and r["read"]["published"]["likely"] is True)
    s, d = api(op, "POST", f"/orgs/{ORG}/standard-documents", {"title": "Not really ours", "kind": "own", "declaration": {"version": 1, "ticked": [True]}})
    own = d.get("id"); made.append(own)
    upload(op, own, os.path.join(tmp, "published.pdf"), "published.pdf")
    r = until_read(op, own).get("document", {})
    check(f"one uploaded as an own procedure still refused, told the right kind ({r.get('status')}: {(r.get('error') or '')[-80:]})",
          r.get("status") == "refused" and "Upload it as a published standard" in (r.get("error") or ""))

    print("Switching off")
    s, d = new_published(op, "Made before it was switched off")
    pending = d.get("id"); made.append(pending)
    s, v = api(op, "POST", "/operator/published-standards", {"on": False, "reason": "Counsel asked us to wait"})
    check(f"off ({s}: on {v.get('on')}), the reason kept", s == 200 and v.get("on") is False and v["record"]["reason"] == "Counsel asked us to wait")
    s, d = new_published(op)
    check(f"uploads refused again ({s})", s == 403)
    s, d = upload(op, pending, os.path.join(tmp, "published.pdf"), "published.pdf")
    check(f"the file of one made before refused too ({s}: {d.get('message', '')[:70]})", s == 403)
    check(f"the history keeps both ({[h['on'] for h in v.get('history', [])]})", [h["on"] for h in v.get("history", [])] == [False, True]
          and v["history"][1]["by"]["organisation"] == ME["organisation"])

    print("Older words")
    api(op, "POST", "/operator/published-standards", {"on": True, **ME, "version": 1, "ticked": [True] * 4})
    DB.execute("update records set data = jsonb_set(data, '{version}', '0') where kind = 'installation' and id = 'published-standards'")
    s, v = api(op, "GET", "/operator/published-standards")
    s2, d = api(op, "GET", f"/orgs/{ORG}/standard-documents")
    check(f"switched on under older words: off until the new ones are accepted (on {v.get('on')}, stale {v.get('stale')}, offered {d.get('publishedOffered')})",
          v.get("on") is False and v.get("stale") is True and d.get("publishedOffered") is False)
    DB.execute("delete from records where kind = 'installation' and id = 'published-standards'")

    print("The page")
    from playwright.sync_api import sync_playwright
    from stack import open_signed_in
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        ctx, page, errors = open_signed_in(b, "tester@example.com", "/operator#published-standards", viewport={"width": 1300, "height": 1400})
        card = page.locator("[data-card=published-standards]")
        card.locator("[data-part=state]").wait_for(timeout=60000)
        check(f"the card: off, advised to leave it off ({card.locator('[data-part=state]').inner_text()})",
              card.locator("[data-part=state]").inner_text().strip() == "Off" and "Leave this off" in card.locator("[data-part=advice]").inner_text())
        card.locator("[data-action=on]").click()
        card.locator("[data-field=name]").fill(ME["name"]); card.locator("[data-field=role]").fill(ME["role"])
        card.locator("[data-field=organisation]").fill(ME["organisation"])
        disabled_before = card.locator("[data-action=confirm-on]").is_disabled()
        for i in range(4):
            card.locator(f"[data-tick='{i}']").check()
        text = card.locator("[data-part=accept]").inner_text()
        check(f"accepting: the button waits for every statement ({disabled_before}), the organisation named in them",
              disabled_before and "Made-up Installer Ltd releases oceans.ai Pte Ltd" in text)
        card.locator("[data-action=confirm-on]").click()
        card.locator("[data-part=record]").wait_for(timeout=20000)
        check(f"switched on from the page: {card.locator('[data-part=record]').inner_text()[:90]!r}",
              card.locator("[data-part=state]").inner_text().strip() == "On" and ME["name"] in card.locator("[data-part=record]").inner_text())
        card.screenshot(path="/tmp/published_standards_card.png")
        check(f"no page errors ({errors})", not errors)
        b.close()
finally:
    for d in made:
        if d:
            api(op, "DELETE", f"/standard-documents/{d}")
    if had:
        DB.execute("insert into records (kind, id, data) values ('installation', 'published-standards', %s) "
                   "on conflict (kind, id) do update set data = excluded.data", (json.dumps(had),))
    else:
        DB.execute("delete from records where kind = 'installation' and id = 'published-standards'")

print(f"{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
