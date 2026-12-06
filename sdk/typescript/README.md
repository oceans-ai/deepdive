# @deepdive/api (TypeScript)

A small client for the deepdive platform's public API, for Node 18+ and browsers: see docs/API.md and the contract at `<api>/v1/openapi.json`.

    cd sdk/typescript && npm install && npm run build

```ts
import { Client } from '@deepdive/api';
import { verifyWebhook } from '@deepdive/api/webhooks';   // Node

const dd = new Client({ apiUrl: 'https://api.example.com',
  tokenUrl: 'https://sign-in.example.com/realms/deepdive/protocol/openid-connect/token', clientId: 'svc-…', clientSecret: '…' });

for await (const asset of dd.assets('example.com')) {
  for await (const inspection of dd.inspections(asset.id)) {
    for await (const f of dd.findings(inspection.id)) { console.log(asset.name, inspection.date, f.defectClass, f.severity); }
  }
}
for await (const e of dd.follow('example.com', { types: ['finding.checked'] })) { console.log(e.event, e.data); }
```

The client behaves as the Python one:
- it gets and renews the token;
- it waits and tries again on 429 and 5xx;
- it follows pages and the feed's cursor;
- it throws `ApiError` (`status`, `code`, `needed`) when a call is refused;
- it warns once about routes outside the public contract.
