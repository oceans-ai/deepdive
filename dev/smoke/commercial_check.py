"""The checks of dev/smoke/commercial_check.sh, with the module (MODE=with) or without it (MODE=without)."""
import os, sys; sys.path.insert(0, '/smoke')
from stack import sign_in, api
mode = os.environ['MODE']; t = sign_in('tester@example.com'); bad = []
if mode == 'lifted':
    import psycopg
    db = psycopg.connect('postgresql://deepdive:local-dev-password@localhost:5434/deepdive')
    a = db.execute("select id from records where kind = 'assets' and data->>'domain' = 'example.com' limit 1").fetchone()[0]
    f = api(t, 'GET', '/features?org=example.com')[1]
    st, b = api(t, 'POST', f'/assets/{a}/recommendations', {})
    ok = f['features']['recommendations']['allowed'] is True and st == 403 and b.get('code') == 'edition'
    print(('PASS' if ok else 'FAIL') + f"  a module lifted out of an official image: the platform says yes ({f['features']['recommendations']['allowed']}), the module refuses ({st} {b.get('message')})")
    sys.exit(0 if ok else 1)
if mode == 'official':
    st, b = api(t, 'PUT', '/operator/edition', {'level': 'enterprise'})
    s2, l = api(t, 'GET', '/operator/licence')
    ok = st == 403 and b.get('code') == 'licence' and l.get('devSwitch') is False
    print(('PASS' if ok else 'FAIL') + f'  an official image: the development switch refused ({st}), not offered ({l.get("devSwitch")})')
    sys.exit(0 if ok else 1)
s, f = api(t, 'GET', '/features?org=example.com')
import psycopg, requests
db = psycopg.connect('postgresql://deepdive:local-dev-password@localhost:5434/deepdive')
asset = db.execute("select id from records where kind = 'assets' and data->>'domain' = 'example.com' and coalesce(data->>'deleted', 'false') <> 'true' limit 1").fetchone()[0]
for path, key in (('/orgs/example.com/data-export', 'data-export'), ('/orgs/example.com/changes', 'what-changed'),
                  ('/orgs/example.com/gateways', 'edge-gateways'), ('/orgs/example.com/mqtt', 'mqtt'), (f'/assets/{asset}/channels', 'operations'),
                  ('/orgs/example.com/standard-documents', 'standards-assistant'), ('/orgs/example.com/audit', 'audit-log')):
    st, b = api(t, 'GET', path)
    info = f['features'][key]
    if mode == 'without' and not (st == 403 and b.get('code') == 'edition' and b.get('notInBuild') and info.get('notInBuild') and info['allowed'] is False):
        bad.append((key, st, b.get('message'), info))
    if mode == 'with' and not (st == 200 and info['allowed'] is True and not info.get('notInBuild')):
        bad.append((key, st, b.get('message'), info))
# writes: refused for the edition only without the module (with it, they fail for their own reasons: not sealed…)
proj = db.execute("select id from records where kind = 'projects' and data->>'domain' = 'example.com' and coalesce(data->>'deleted', 'false') <> 'true' limit 1").fetchone()[0]
for m, path, key in (('POST', f'/inspections/{proj}/change-requests', 'change-requests'),
                     ('PUT', '/orgs/example.com/brand-kits/company-commercial-check', 'brand-kits'),
                     ('POST', f'/assets/{asset}/recommendations', 'recommendations'),
                     ('POST', '/orgs/example.com/ai/training-sets', 'ai-training'), ('POST', '/orgs/example.com/ai/test-sets', 'ai-relearning'),
                     ('GET', '/orgs/example.com/events', 'event-feed'), ('POST', '/orgs/example.com/readings', 'sensor-feeds'),
                     ('PUT', '/orgs/example.com/ai/progression', 'progression-alerts'), ('POST', '/orgs/example.com/sso/domains', 'sso'),
                     ('POST', '/orgs/example.com/engagements', 'engagements'), ('POST', '/orgs/example.com/handovers', 'handovers'),
                     ('PUT', '/orgs/example.com/ip-allow', 'allowed-networks')):
    st, b = api(t, m, path, None if m == 'GET' else {})
    edition = st == 403 and b.get('code') == 'edition'
    if mode == 'without' and not (edition and b.get('notInBuild')): bad.append((key, st, b.get('message')))
    if mode == 'with' and edition: bad.append((key, st, b.get('message')))
# what stays open on a module feature's own paths (removing a brand kit): never refused for the edition
st, b = api(t, 'GET', f'/assets/{asset}/recommendations')   # listing stays open: those made before stay readable
if st != 200: bad.append(('recommendations list (open)', st, b.get('message') if isinstance(b, dict) else b))
st, b = api(t, 'DELETE', '/orgs/example.com/brand-kits/company-commercial-check')
if st == 403 and b.get('code') == 'edition': bad.append(('brand kit removal (open)', st, b.get('message')))
# a gateway's enrolment needs no sign-in: without the module its stand-in answers before the sign-in check
r = requests.post('http://localhost:5014/v1/gateways/enrol', json={'code': 'not-a-code'}, timeout=20)
if mode == 'without' and not (r.status_code == 403 and r.json().get('notInBuild')): bad.append(('gateway enrolment (open)', r.status_code, r.text[:120]))
if mode == 'with' and r.status_code in (403, 404) and r.json().get('code') == 'edition': bad.append(('gateway enrolment (open)', r.status_code, r.text[:120]))
# SCIM's provisioning API (no sign-in: the identity system's token): without the module refused for the edition; with
# it, its own token check answers (401)
r = requests.get('http://localhost:5014/scim/v2/example.com/Users', headers={'Authorization': 'Bearer not-a-token'}, timeout=20)
if mode == 'without' and not (r.status_code == 403 and 'notInBuild' in r.text): bad.append(('SCIM API (open)', r.status_code, r.text[:120]))
if mode == 'with' and r.status_code != 401: bad.append(('SCIM API (open)', r.status_code, r.text[:120]))
st, _ = api(t, 'GET', '/orgs/example.com/ip-allow')   # reading allowed networks stays open
if st != 200: bad.append(('allowed networks read (open code)', st))
s, l = api(t, 'GET', '/operator/licence')
if l.get('commercial') is not (mode == 'with'): bad.append(('licence card: commercial', l.get('commercial')))
print(('PASS' if not bad else 'FAIL') + f'  {mode} the module: ' + (str(bad) if bad else 'module features as expected, open features work, the licence card says so'))
sys.exit(1 if bad else 0)
