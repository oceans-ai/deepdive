"""Seed the local dev stack with made-up base data: the test people's records (their sign-ins are the Keycloak realm's,
dev/keycloak/deepdive-realm.json, whose ids these use), the test organisation and another one, a client, plan limits,
configuration and a class standard, written straight into the Postgres store (records(kind, id, data), as
functions/src/api/pg-store.ts reads them). Safe to run again: records are replaced.

    docker run --rm --network host -v "$PWD/dev:/dev-root:ro" python:3.11-slim \\
      bash -c "pip install -q 'psycopg[binary]==3.2.3' && python /dev-root/seed/seed.py"

Then: the roles as grants (docs/IDENTITY.md: node lib/identity/migrate-main.js --all), and the profile library
(dev/seed/publish_profiles.py). The API creates the tables when it starts: start api-pg first.
"""
import json
import os
import pathlib

import psycopg

HERE = pathlib.Path(__file__).parent
PG = os.environ.get("DATABASE_URL", "postgresql://deepdive:local-dev-password@localhost:5434/deepdive")

DOMAIN = "example.com"               # the test organisation's id
CLIENT_ID = "demo-client-1"          # a client of the test organisation
OTHER_DOMAIN = "other-org"
# Organisation structure settings. Override for testing, e.g.:
#   SEED_MODE=service-provider SEED_PRESET=offshore-wind python3 dev/seed/seed.py
MODE = os.environ.get("SEED_MODE", "asset-owner")          # asset-owner | service-provider
PRESET = os.environ.get("SEED_PRESET", "offshore-wind")     # see frontend/src/app/models/hierarchy.ts


def realm_ids():
    realm = json.loads((HERE.parent / "keycloak" / "deepdive-realm.json").read_text())
    return {u["email"]: u["id"] for u in realm.get("users", []) if u.get("email")}


def main():
    ids = realm_ids()
    uid, client_uid, outsider_uid = ids["tester@example.com"], ids["client@client.example"], ids["outsider@other.example"]
    db = psycopg.connect(PG, autocommit=True)

    def put(kind, id, data):
        db.execute("insert into records (kind, id, data) values (%s, %s, %s) on conflict (kind, id) do update set data = excluded.data",
                   (kind, id, json.dumps(data)))

    print("Records (Postgres):")
    put("users", uid, {
        "email": "tester@example.com", "displayName": "Test Engineer", "phoneNumber": None, "photoURL": None,
        "dashPanel": "panel", "defaultView": "assets", "domain": DOMAIN, "isExternalUser": None,
        "industries": ["Renewable energy"], "firstName": "Test", "lastName": "Engineer", "isDomainOwner": True,
    })
    put("organisations", DOMAIN, {
        "name": "Example Energy (demo)", "domains": [DOMAIN], "deploymentMode": MODE, "industryPreset": PRESET, "industryPresets": [PRESET],
        "roles": {uid: "owner", client_uid: "client"}, "clientAccess": {client_uid: [CLIENT_ID]},
        "people": {uid: {"email": "tester@example.com", "name": "Test Engineer"},
                   client_uid: {"email": "client@client.example", "name": "Client Viewer"}},
        "memberIds": [uid, client_uid], "createdBy": uid,
    })
    put("assets-company", CLIENT_ID, {"companyName": "North Sea Wind Ltd (demo)", "domain": DOMAIN, "users": [uid], "createdBy": uid})
    # the client user has no home organisation; the outsider belongs to another one
    put("users", client_uid, {"email": "client@client.example", "displayName": "Client Viewer", "domain": None,
                              "isExternalUser": True, "industries": ["Renewable energy"]})
    put("users", outsider_uid, {"email": "outsider@other.example", "displayName": "Other Organisation", "domain": OTHER_DOMAIN,
                                "isDomainOwner": True, "industries": ["Renewable energy"]})
    put("organisations", OTHER_DOMAIN, {
        "name": "Other Organisation (demo)", "domains": [], "deploymentMode": "asset-owner", "industryPreset": "generic",
        "roles": {outsider_uid: "owner"}, "clientAccess": {}, "memberIds": [outsider_uid],
        "people": {outsider_uid: {"email": "outsider@other.example", "name": "Other Organisation"}}, "createdBy": outsider_uid,
    })
    put("domain_control", DOMAIN, {
        "projects": 100, "assets": 100, "storage": 50, "invitedUsers": 25, "unlimited": True,
        "features": {"aiEngine": True, "qrCodeGeneration": True, "sideBySide": True, "threeDImageLinking": True, "threeDModel": True},
    })
    put("domain-users", DOMAIN, {"usedStorage": 0, "projects": 0, "assets": 0, "invitedUsers": 0})
    put("domain_control", OTHER_DOMAIN, {"projects": 5, "assets": 5, "storage": 5, "invitedUsers": 5})
    put("domain-users", OTHER_DOMAIN, {"usedStorage": 0, "projects": 0, "assets": 0, "invitedUsers": 0})
    put("configuration", "constants", {
        "TAGS_MAX_COUNT": 50,
        "tags_colors": ["#e6194b", "#3cb44b", "#ffe119", "#4363d8", "#f58231", "#911eb4", "#46f0f0", "#f032e6", "#bcf60c", "#008080"],
    })
    put("configuration", "company", {"industries": ["Offshore oil and gas", "Renewable energy", "Infrastructure", "Maritime"]})
    put("configuration", "terms-conditions", {"text": "Local development placeholder terms."})

    standard = "Integrity inspection"
    put("configuration", "standard", {"types": [standard]})
    levels = [{"level": 1, "label": "Minor"}, {"level": 2, "label": "Moderate"}, {"level": 3, "label": "Severe"}]
    classes = {
        "corrosion": ("Corrosion", "Coating breakdown, rust or metal loss."),
        "crack": ("Crack", "Linear surface or through-thickness crack."),
        "deformation": ("Deformation", "Dent, bend or buckling of a member."),
        "leakage": ("Leakage", "Fluid stains, drips or wet patches."),
        "loose-bolt": ("Loose bolt", "Missing, loose or rotated bolt or nut."),
    }
    for doc_id, (title, description) in classes.items():
        put("standard_classes", f"{standard}-{doc_id}", {"title": title, "description": description, "levels": levels, "chart": None,
                                                         "definition": standard})
    print(f"  people, organisations {DOMAIN} and {OTHER_DOMAIN}, client {CLIENT_ID}, limits, configuration, standard '{standard}'")

    print("\nDone. Sign in at http://localhost:4200 with tester@example.com / local-dev-password")
    print("Access-test people (same password): client@client.example (client), outsider@other.example (another organisation)")


if __name__ == "__main__":
    main()
