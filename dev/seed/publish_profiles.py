"""Publish the profile library (profiles/library/*.json) and the thermal rule sets (profiles/thermal-rules/*.json) to the
dev stack's platform API, signed in through Keycloak as the platform administrator.

A profile gets a new version only when its content changed (functions/src/api/library.ts). Each library profile
belongs to an industry pack through its asset classes (functions/src/packs.ts).

    python3 dev/seed/publish_profiles.py            # or: API=... KEYCLOAK=... python3 dev/seed/publish_profiles.py
"""
import glob
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

API = os.environ.get("API", "http://localhost:5014")
REALM = os.environ.get("KEYCLOAK", "http://localhost:8180/realms/deepdive")
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "platform-admin@example.com")   # one of the installation's operators (Operator page)
PASSWORD = os.environ.get("ADMIN_PASSWORD", "local-dev-password")   # the local stack's made-up password
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")


def call(url, body=None, token=None, form=None):
    data = urllib.parse.urlencode(form).encode() if form else json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/x-www-form-urlencoded" if form else "application/json", **({"Authorization": f"Bearer {token}"} if token else {})}
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=headers, method="POST"), timeout=60) as r:
            return r.status, json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:300]


def main():
    st, b = call(f"{REALM}/protocol/openid-connect/token", form={"grant_type": "password", "client_id": "deepdive-app",
                                                                  "username": ADMIN_EMAIL, "password": PASSWORD})
    if st != 200:
        sys.exit(f"Could not sign in as the platform administrator: {b}")
    token = b["access_token"]
    for path in sorted(glob.glob(os.path.join(ROOT, "profiles", "library", "*.json"))):
        profile = json.load(open(path))
        st, b = call(f"{API}/v1/library/profiles", {"profile": profile}, token)
        print(f"{profile['key']}: {st} {b}")
    for path in sorted(glob.glob(os.path.join(ROOT, "profiles", "thermal-rules", "*.json"))):
        rule_set = json.load(open(path))
        st, b = call(f"{API}/v1/library/rule-sets", {"ruleSet": rule_set}, token)
        print(f"rule set {rule_set['key']}: {st} {b}")


if __name__ == "__main__":
    main()
