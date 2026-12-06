# deepdive-api (Python)

A small client for the deepdive platform's public API: see docs/API.md and the contract at `<api>/v1/openapi.json`.

    pip install ./sdk/python

```python
from deepdive_api import Client, verify_webhook

dd = Client("https://api.example.com",
            token_url="https://sign-in.example.com/realms/deepdive/protocol/openid-connect/token",
            client_id="svc-example-com-1a2b3c4d", client_secret="…")

for asset in dd.assets("example.com"):
    for inspection in dd.inspections(asset["id"]):
        for f in dd.findings(inspection["id"]):
            print(asset["name"], inspection["date"], f["defectClass"], f["severity"], f["reviewStatus"])

# events, from now on (keep e["cursor"] to carry on after a restart)
for e in dd.follow("example.com", types=["finding.checked", "inspection.sealed"]):
    print(e["event"], e["data"])
```

The client:
- gets and renews the service account's token;
- waits and tries again on 429 (`Retry-After`) and on 5xx;
- follows pages and the event feed's cursor;
- raises `ApiError` (`status`, `code`, `needed` scopes) when a call is refused;
- warns once when a route is not in the public contract, or is deprecated.

`verify_webhook(secret, headers, body)` checks a webhook call's signature and timestamp.
