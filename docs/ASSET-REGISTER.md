# References and the asset register (integrations plan I2)

This covers two things: references to records in other systems (SAP, Maximo, a spreadsheet), and keeping deepdive's asset register in step with that system's.

| Code | What it does |
|---|---|
| `functions/src/api/asset-register.ts` | references on sites, inspections and findings; lookup; the register sync |
| `api/maintenance.ts` | references on assets and tags |

Checked by `dev/smoke/asset_register_smoke.py`.

## References on every record

A reference is `{ system, kind: floc | equipment | other, id }`: the record's id in another system, such as a functional location, an equipment number, or an order or notification number. A record holds up to 20.

    PUT /v1/assets/:id/external-refs        PUT /v1/tags/:id/external-refs
    PUT /v1/sites/:id/external-refs         PUT /v1/inspections/:id/external-refs     PUT /v1/findings/:id/external-refs
        { refs: [...] }   replaces them; the record's editors
    GET /v1/orgs/:orgId/external-refs?system=SAP&id=WTG-07     → { matches: [{ kind, id, name, assetId }] }

References appear as `externalRefs`:
- in every public shape (docs/API.md);
- in events (docs/EVENTS.md);
- in work requests (docs/MAINTENANCE.md);
- in what changed (docs/CHANGES.md).

## The asset register in step

    POST /v1/orgs/:orgId/asset-register
    { "system": "SAP", "dryRun": false,
      "sites":  [{ "ref": "PLANT-1", "name": "North Sea 1", "clientId": "…", "lat": 55.5, "lon": 8.1 }],
      "assets": [{ "ref": "PLANT-1-WTG01", "name": "WTG01", "site": "PLANT-1", "assetClass": "wind-turbine" }],
      "tags":   [{ "ref": "WTG01-BLD-A", "asset": "PLANT-1-WTG01", "name": "Blade A", "parent": "WTG01-ROTOR" },
                 { "ref": "WTG01-ROTOR", "asset": "PLANT-1-WTG01", "name": "Rotor" }] }

**Matching:** each item is matched by this system's reference (`ref`) among the organisation's records.

| Item | What happens |
|---|---|
| Not found | **made** in the organisation (as the app makes it), carrying the reference |
| Found, and the file differs | **changed**, in the fields the file gives; fields left out are left alone |
| Found, the same | **left alone** |

**Links between items:**
- An asset names its site by the site's `ref` (in the file or already held) or by `siteId`.
- A tag names its asset by `asset` (a ref) or `assetId`, and its parent by the parent tag's `ref`. Parents may come later in the file. A parent must be on the same asset, and loops are refused. A tag can't move to another asset.
- `refKind`: `floc` by default for sites and assets, `equipment` for tags.

**Nothing is removed.** Records with this system's references that aren't in the file are listed in `notInFile`, for a person to decide. The app's removal keeps what the platform must keep.

**All or nothing:**
- Everything is checked first. With any problem, nothing changes, and the answer is 400 with `errors: [{ kind, i, ref, why }]`.
- `dryRun: true` gives the same answer, `summary: { sites|assets|tags: { create, update, same } }`, without changing anything.

**Applied:**
- The answer gives `ids`: `"asset:PLANT-1-WTG01" → its id`.
- A new asset takes the profile its place gives it (docs/PACKS.md), as one made in the app does.
- At most 5,000 of each kind per call; send larger registers in parts, sites first.

**Who:** the organisation's editors, or a service account holding `write:assets` (docs/API-SCOPES.md).

## SAP's functional locations

| SAP | deepdive |
|---|---|
| The plant's functional location | the site |
| The asset's (turbine, platform, string) | the asset |
| The locations and equipment below it | the asset's tags, under their parents |

A nightly script reads the tree from SAP and calls this route with `"system": "SAP"`, using the Python client's `sync_asset_register`. Work requests then carry the same references back (docs/MAINTENANCE.md).

## Fixed along the way

A service account making a site or an asset through `POST /v1/sites` or `POST /v1/assets` made it outside any organisation: its user record has no home organisation. It is now made in the account's organisation.
