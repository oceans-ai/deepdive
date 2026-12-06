"""Keycloak sign-ins taken by the platform API (functions/src/sign-in.ts) on the new stack: the tester signs in at the
local Keycloak (dev/keycloak) with the same id as their old Firebase account, and the API on Postgres (:5014) knows
them by it, also on the live connection; a tampered token, one from another issuer and none at all are refused.
Direct grants are on for checks only.

    docker run --rm --network host -v "$PWD/dev/smoke:/smoke:ro" python:3.12-slim \
      bash -c "pip install -q requests websocket-client==1.8.0 >/dev/null 2>&1 && python /smoke/keycloak_signin_smoke.py"
"""
import base64, json, sys
import requests
import websocket

KC = "http://localhost:8180/realms/deepdive/protocol/openid-connect/token"
TESTER = "6xe9MyB81TGS9tHNhrka8941qKy2"
results = []


def check(what, ok):
    results.append(bool(ok))
    print(f"  {'PASS' if ok else 'FAIL'}  {what}")


def kc_token(email):
    r = requests.post(KC, data={"grant_type": "password", "client_id": "deepdive-app", "username": email, "password": "local-dev-password", "scope": "openid email"})
    return r.json().get("access_token")


def claims(t):
    p = t.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)))


def live_uid(base, token):
    ws = websocket.create_connection(base.replace("http", "ws") + "/v1/live", timeout=15)
    ws.send(json.dumps({"op": "auth", "token": token}))
    try:
        m = json.loads(ws.recv())
        return m.get("uid") if m.get("op") == "ready" else None
    except Exception:
        return None
    finally:
        ws.close()


kc = kc_token("tester@example.com")
c = claims(kc) if kc else {}
check(f"Keycloak signs the tester in with their old Firebase id ({c.get('sub')})", c.get("sub") == TESTER and c.get("email") == "tester@example.com")
check("a wrong password is refused by Keycloak", not requests.post(KC, data={"grant_type": "password", "client_id": "deepdive-app", "username": "tester@example.com", "password": "wrong-one"}).json().get("access_token"))
for name, base in (("on Postgres", "http://localhost:5014"),):
    ask = lambda t: requests.post(f"{base}/v1/files/link", json={"path": "templates/standard/x.docx"}, headers={"Authorization": f"Bearer {t}"} if t else {})
    check(f"the API {name} takes the Keycloak sign-in ({ask(kc).status_code})", ask(kc).status_code == 200)
    h, p, s = kc.split(".")
    forged = json.loads(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4))); forged["sub"] = "someone-else"
    fp = base64.urlsafe_b64encode(json.dumps(forged).encode()).decode().rstrip("=")
    check(f"a tampered token is refused ({ask(f'{h}.{fp}.{s}').status_code})", ask(f"{h}.{fp}.{s}").status_code == 401)
    other = dict(forged); other["iss"] = "http://evil.example/realms/deepdive"; other["sub"] = TESTER
    op = base64.urlsafe_b64encode(json.dumps(other).encode()).decode().rstrip("=")
    check(f"a token from another issuer is refused ({ask(f'{h}.{op}.{s}').status_code})", ask(f"{h}.{op}.{s}").status_code == 401)
    check(f"no token is refused ({ask(None).status_code})", ask(None).status_code == 401)
    check(f"the live connection knows them by the same id ({live_uid(base, kc)})", live_uid(base, kc) == TESTER)
print(f"\n{sum(results)}/{len(results)} checks passed")
print("RESULT:", "PASS" if all(results) else "FAIL")
sys.exit(0 if all(results) else 1)
