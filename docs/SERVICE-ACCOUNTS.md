# Service accounts: calling the API from a script (step C4d)

An organisation's scripts and systems call the platform API without a person signing in: sending a model built in
Pix4D, Metashape or RealityCapture with its cameras, sending ground control, reading findings into another system.

## Setting one up

Admin › Sign-in and security › **Service accounts**. Those who manage the organisation's access can:
- **add** one with a name ("Pix4D upload script"), a role, and where it applies (the whole organisation, a site or an
  asset). It is given under the same rules as a person's role: nobody gives a role they couldn't give a person, and
  an Accountable Owner role can't go to a script.
- **copy its client id and secret**. The secret is shown once.
- **give it a new secret**: the old one stops working at once.
- **revoke** it: its requests are refused from that moment (also the token it holds), it can get no new token, and
  its role ends. It stays listed, revoked, for the record.

What it does is recorded under its name ("Pix4D upload script (service account)"), as a person's actions are.

## Signing in

A token from the platform's sign-in (Keycloak) by client credentials, valid for a few minutes; ask again when it runs
out:

```
POST {token address}
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&client_id=svc-…&client_secret=…
→ { "access_token": "…", "expires_in": 300, … }
```

Then every API call carries it: `Authorization: Bearer <access_token>`. The token address and the API's address are
shown when the account is made.

The organisation's rules for people's sign-ins (the second step, idle and session limits) don't apply: the secret is
the account's credential. Keep it as safe as an administrator's password, in the script's secret store, not in its
code.

## A model built elsewhere, with its cameras

The same calls the app makes (docs/PHOTOGRAMMETRY.md, C4b):

```python
import requests

TOKEN_URL, API = "https://id.example.com/realms/deepdive/protocol/openid-connect/token", "https://api.example.com/v1"
tok = requests.post(TOKEN_URL, data={"grant_type": "client_credentials", "client_id": CLIENT_ID, "client_secret": SECRET}).json()["access_token"]
H = {"Authorization": f"Bearer {tok}"}

def upload(target, data):
    # a file under 64 MB comes with an uploadUrl; a larger one in parts (multipart: see functions/src/api/multipart.ts)
    requests.put(target["uploadUrl"], data=data, headers={"Content-Type": "application/octet-stream"}).raise_for_status()

mesh = open("mesh.zip", "rb").read()                              # the OBJ with its .mtl, textures and offset.xyz
m = requests.post(f"{API}/assets/{ASSET}/models", headers=H, json={"title": "2026 survey (Pix4D)", "fileName": "mesh.zip",
                                                                   "size": len(mesh), "projectId": INSPECTION}).json()
upload(m, mesh)
requests.post(f"{API}/models/{m['modelId']}/source", headers=H, json={"engine": "auto"}).raise_for_status()   # tiled

cams = open("opf.zip", "rb").read()                                # the opf folder, zipped (no photos or point clouds)
c = requests.post(f"{API}/models/{m['modelId']}/cameras", headers=H, json={"fileName": "opf.zip", "size": len(cams), "software": "Pix4D",
                                                                           "dataSet": f"projects/{INSPECTION}/folders/{DATA_SET}"}).json()
upload(c, cams)
requests.post(f"{API}/models/{m['modelId']}/cameras/stored", headers=H, json={}).raise_for_status()           # read on the server
```

The model's record (`models/{id}`) then says how the tiling and the cameras went (`tiling.status`, `cameras.status`,
`cameras.summary`).

A model built here from photos, with ground control: `POST /v1/inspections/:id/reconstructions` with `groundControl:
{fileName, text, crs?}` (docs/PHOTOGRAMMETRY.md, C4c).

## How it works

- Each account is a Keycloak client of its own (`svc-<organisation>-<random>`), client credentials only, its tokens
  for the app (audience `deepdive-app`). The API's admin client (`deepdive-api`) has Keycloak's manage-clients right
  for this, and only ever creates, reads or removes clients named `svc-…` (`identity/keycloak-admin.ts`).
- In the platform it is a member of the organisation of type `service` with a profile, and holds its role as a
  grant (`role_grants`), so every check is the same as for a person.
- `service_accounts/{id}`: name, client id, the user its tokens stand for (`uid`), role and scope, who made it, when
  its secret was set, last used (at most every ten minutes), revoked when and by whom.
- Each request of a service account's token is checked against that record (read again every minute, at once after
  a revocation on the same API instance), so a revoked account is refused before its token runs out.

Checked by `dev/smoke/service_accounts_smoke.py` (28 checks): refusals; made, with its secret once and its role on one
asset; a script's token by client credentials; a model, its file and its camera file sent as the account, recorded
under it; nothing on another asset; MFA for the organisation's people doesn't stop it; a new secret (the old one
gives no token); revoked (its current token refused at once, no new token, its role ended); the admin card.
