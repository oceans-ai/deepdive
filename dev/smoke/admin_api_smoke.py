"""The platform API's backfills (functions/src/api/admin.ts) on the new stack (Postgres, Keycloak): the platform administrator runs
each (evidence for the demo inspection only; findings from every annotation; tags from every drawing's, model's and
layout's labels; every asset's summary; report groups as saved views), twice, and the second run changes nothing it
shouldn't (they are safe to run again); anyone else (not one of the installation's operators) is refused. The platform administrator's account is
made by dev/seed/publish_profiles.py and migrated to Keycloak with the same id.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim bash -c \
      "pip install -q 'psycopg[binary]==3.2.3' >/dev/null 2>&1 && python /smoke/admin_api_smoke.py"
"""
from stack import as_operator, API, PROJECT, api, sign_in

results = []


def check(what, ok):
    results.append(bool(ok)); print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def http(method, url, body=None, token=None):
    return api(token, method, url[len(API):], body, timeout=600)


admin, owner = sign_in("platform-admin@example.com"), sign_in("reviewer@example.com")   # someone not an operator
import atexit
atexit.register(as_operator())   # the platform administrator is an operator (security review T11)
ROUTES = [("evidence", {"projectId": PROJECT}), ("findings", {}), ("label-tags", {}), ("summaries", {}), ("views", {})]
check("someone not an operator is refused every backfill", all(http("POST", f"{API}/admin/backfill/{r}", b, owner)[0] == 403 for r, b in ROUTES))
first = {}
for route, body in ROUTES:
    s, d = http("POST", f"{API}/admin/backfill/{route}", body, admin)
    first[route] = d
    check(f"{route}: run ({s}, {d})", s == 200 and isinstance(d, dict) and not d.get("message"))
s, d = http("POST", f"{API}/admin/backfill/label-tags", {}, admin)
check(f"label tags again: none made, none cleaned ({d})", s == 200 and d.get("created") == 0 and d.get("cleaned") == 0 and d.get("refs") == first["label-tags"].get("refs"))
s, d = http("POST", f"{API}/admin/backfill/views", {}, admin)
check(f"views again: the same groups ({d})", s == 200 and d.get("groups") == first["views"].get("groups"))
s, d = http("POST", f"{API}/admin/backfill/evidence", {"projectId": PROJECT}, admin)
check(f"evidence again: the same items ({d})", s == 200 and d == first["evidence"])

print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
