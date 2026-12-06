"""The installation's licence (the edition plan, 2026-12-01; functions/src/licence.ts; docs/EDITIONS.md), on the dev stack:
licences signed with the development key (made inside the API's container: the checks never hold Oceans.ai's key).

  - an operator adds one: the installation runs its edition, the version says so; who it is for and until when
  - refused: a changed licence, one for another installation, one long expired, an unknown key, text that isn't one;
    only operators add or remove one
  - just expired: still honoured, with how many days are left
  - removed: back to what the development switch says (Community on an installation)

Puts the installation's licence and edition back as they were.

    (on the host: it signs test licences with docker exec in the API's container)
    python3 -m venv /tmp/ls && /tmp/ls/bin/pip install -q requests 'psycopg[binary]==3.2.3' && /tmp/ls/bin/python dev/smoke/licence_smoke.py
"""
import datetime, json, subprocess, sys
sys.path.insert(0, "/smoke"); sys.path.insert(0, __import__("os").path.dirname(__file__))
import psycopg, requests
from stack import sign_in

API = "http://localhost:5014"
db = psycopg.connect("postgresql://deepdive:local-dev-password@localhost:5434/deepdive", autocommit=True)
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}", flush=True)


tok = {"op": sign_in("tester@example.com"), "member": sign_in("reviewer@example.com")}
api = lambda who, m, p, b=None: requests.request(m, f"{API}{p}", json=b, headers={"Authorization": f"Bearer {tok[who]}"}, timeout=30)
day = lambda n: (datetime.datetime.now(datetime.timezone.utc).date() + datetime.timedelta(days=n)).isoformat()  # UTC, as the API counts (licence.ts daysUntil)
saved = {k: db.execute("select data from records where kind = 'installation' and id = %s", (k,)).fetchone() for k in ("licence", "edition")}


def licence(**p):
    """A development licence, signed inside the API's container (functions/lib/licence.js devLicence)."""
    return LIC(f"console.log(require('./lib/licence').devLicence({json.dumps(p)}))")


def LIC(js):
    out = subprocess.run(["docker", "exec", "-w", "/functions", "-e", "DEEPDIVE_DEV_EDITIONS=1", "deepdive-dev-api-pg-1", "node", "-e", js], capture_output=True, text=True)
    return out.stdout.strip()


try:
    # none, and the development switch at Community (through the API: its reading is cached)
    api("op", "DELETE", "/v1/operator/licence"); api("op", "PUT", "/v1/operator/edition", {"level": "community"})
    inst = api("op", "GET", "/v1/operator/licence").json()
    check(f"no licence: Community ({inst.get('tier')}, {inst.get('state')}); the installation's id shown ({inst.get('installation', '')[:12]}…)",
          inst.get("tier") == "community" and inst.get("state") == "none" and str(inst.get("installation", "")).startswith("inst-"))

    good = licence(edition="enterprise", kind="subscription", customer={"name": "Made-up Plant Owner"}, expires=day(200), installation=inst["installation"])
    r0 = api("op", "PUT", "/v1/operator/licence", {"licence": good})
    check(f"not added without accepting the licence terms ({r0.status_code} {(r0.json() if r0.content else {}).get('code')})",
          r0.status_code == 400 and (r0.json() if r0.content else {}).get("code") == "oceans-terms-required")
    r = api("op", "PUT", "/v1/operator/licence", {"licence": good, "acceptTerms": 1})
    l = r.json()
    v = requests.get(f"{API}/v1/version", timeout=10).json()
    check(f"added: Enterprise, for whom and until when ({r.status_code}: {l.get('tier')}, {l.get('licence', {}).get('customer')}, {l.get('licence', {}).get('daysLeft')} days); the version says so ({v.get('edition')})",
          r.status_code == 200 and l["tier"] == "enterprise" and l["state"] == "valid" and l["licence"]["customer"]["name"] == "Made-up Plant Owner"
          and l["licence"]["daysLeft"] >= 199 and str(v.get("edition", "")).lower().startswith("enterprise"))
    check(f"the audit log (Enterprise) open now ({api('op', 'GET', '/v1/orgs/example.com/audit?latest=1').status_code})", api("op", "GET", "/v1/orgs/example.com/audit?latest=1").status_code == 200)

    parts = good.split(".")
    import base64
    body = json.loads(base64.urlsafe_b64decode(parts[1] + "=="))
    body["edition"] = "enterprise"; body["expires"] = day(3000)
    forged = f"{parts[0]}.{base64.urlsafe_b64encode(json.dumps(body).encode()).decode().rstrip('=')}.{parts[2]}"
    refused = {
        "changed": api("op", "PUT", "/v1/operator/licence", {"licence": forged, "acceptTerms": 1}),
        "another installation": api("op", "PUT", "/v1/operator/licence", {"licence": licence(installation="inst-someone-else", expires=day(100)), "acceptTerms": 1}),
        "long expired": api("op", "PUT", "/v1/operator/licence", {"licence": licence(expires=day(-60)), "acceptTerms": 1}),
        "unknown key": api("op", "PUT", "/v1/operator/licence", {"licence": licence(kid="oceans-1999", expires=day(100)), "acceptTerms": 1}),
        "not a licence": api("op", "PUT", "/v1/operator/licence", {"licence": "hello", "acceptTerms": 1}),
    }
    said = ", ".join(f"{k} ({x.status_code}: {str(x.json().get('message', ''))[:40]})" for k, x in refused.items())
    check(f"refused: {said}",
          all(x.status_code == 400 for x in refused.values()) and api("op", "GET", "/v1/operator/licence").json()["tier"] == "enterprise")
    check(f"only operators ({api('member', 'PUT', '/v1/operator/licence', {'licence': good, 'acceptTerms': 1}).status_code}, {api('member', 'DELETE', '/v1/operator/licence').status_code})",
          api("member", "PUT", "/v1/operator/licence", {"licence": good, "acceptTerms": 1}).status_code == 403 and api("member", "DELETE", "/v1/operator/licence").status_code == 403)

    r = api("op", "PUT", "/v1/operator/licence", {"licence": licence(edition="professional", expires=day(-5)), "acceptTerms": 1})
    l = r.json()
    check(f"just expired: still Professional, with days left ({r.status_code}: {l.get('tier')}, {l.get('state')}: {l.get('why')})",
          r.status_code == 200 and l["tier"] == "professional" and l["state"] == "grace" and "9 days" in (l.get("why") or ""))

    ot = db.execute("select data from records where kind = 'installation' and id = 'oceans-terms'").fetchone() if 'db' in globals() else None
    check(f"the licence terms' acceptance kept for the installation ({(ot[0] if ot else {}).get('licence')})", bool(ot) and (ot[0].get("licence") or {}).get("version") == 1)
    r = api("op", "DELETE", "/v1/operator/licence")
    check(f"removed: Community again ({r.json().get('tier')}, {r.json().get('state')})", r.status_code == 200 and r.json()["tier"] == "community" and r.json()["state"] == "none")
    s = api("op", "PUT", "/v1/operator/edition", {"level": "professional"})
    check(f"development: the switch still works without a licence ({s.status_code}, {api('op', 'GET', '/v1/operator/licence').json().get('tier')})",
          s.status_code == 200 and api("op", "GET", "/v1/operator/licence").json()["tier"] == "professional")
finally:
    db.execute("delete from records where kind = 'installation' and id in ('licence', 'edition')")
    for k, v in saved.items():
        if v:
            db.execute("insert into records (kind, id, data) values ('installation', %s, %s)", (k, json.dumps(v[0])))
    subprocess.run(["docker", "restart", "deepdive-dev-api-pg-1"], capture_output=True)   # (its licence read again: cached for a minute)

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
