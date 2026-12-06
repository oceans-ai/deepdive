# Scheduled data export (integrations plan I2)

The scheduled export writes an organisation's sites, assets, tags, inspections and findings to **its own storage**, every day or every hour. A data warehouse or BI tool then loads them: Snowflake, Databricks, BigQuery, Power BI, Fabric. It is available on Enterprise.

| Code | What it does |
|---|---|
| `functions/src/commercial/data-export.ts` (commercial module) | the run and the hourly check |
| `functions/src/commercial/data-export-routes.ts` (commercial module) | setting it up |

In the app it is the **Data export** card in Admin › Sign-in and security. Checked by `dev/smoke/data_export_smoke.py`.

## Where to

**Any S3-compatible bucket:** Amazon S3, MinIO, SeaweedFS, Ceph, Wasabi, Cloudflare R2. Azure Blob Storage and Google Cloud Storage work through their S3-compatible access (a gateway, or interoperability keys).

**The card asks for:**
- the endpoint (leave it empty for Amazon S3), the region, the bucket and a folder in it;
- an access key and its secret, for a key that may only write to that folder.

**The secret is sealed** (AES-256-GCM, functions/src/secret-box.ts) and never shown again; the card shows its last four characters. Leaving it empty when saving keeps the one stored.

**Test** writes `<folder>/deepdive-test.txt` and says what went wrong if it can't.

**The endpoint must not be on the installation's own network**, as with webhooks. Only for local development: `WEBHOOKS_ALLOW_PRIVATE=1`. The address checked is the one connected to (`functions/src/net-guard.ts`).

## What is written

Each run writes:

    <folder>/<run time>/site.csv.gz  asset.csv.gz  tag.csv.gz  inspection.csv.gz  finding.csv.gz
    <folder>/<run time>/manifest.json      { organisation, run, at, format, compression, shapes, files: [{ kind, key, rows, bytes }] }
    <folder>/latest.json                   the latest run's manifest

**Format:**
- The rows are the **public API's shapes** (docs/API.md), the same as the reads and events.
- **CSV:** one column per field; nested fields (location, references, tags, values) are JSON in their cell.
- **JSON lines:** one record per line, as the API gives it.
- Each choice of what to export (sites, assets, tags, inspections, findings) writes only those files.

**What is exported** is what the administrator who set it up may see. A client sees findings once they are checked. If that person no longer administers the organisation, the runs stop with a message, until someone sets it up again.

**Each run is a full snapshot.** Load `latest.json` and replace the tables. For changes in between, use what changed (docs/CHANGES.md). Old runs stay in the bucket: give the bucket a lifecycle rule to remove them.

## When

**Scheduled:**
- **Every day** or **every hour**, from the time it was set up.
- The jobs worker checks every hour (at :25) and queues the organisations that are due.
- A run is work: it shows in the tasks, with its progress, and is tried again twice if it fails.

**Export now** queues a run at once.

**The card lists the last runs:** when, how many rows in how many files, or why one failed.

## Routes

    GET    /v1/orgs/:orgId/data-export        { dataExport, runs, tier, kinds }       the secret never: secretSet, secretLast4
    PUT    /v1/orgs/:orgId/data-export        { enabled, every: daily | hourly, format: csv | ndjson, kinds,
                                                target: { endpoint?, region?, bucket, prefix?, accessKeyId, secretAccessKey?, forcePathStyle? } }
    POST   /v1/orgs/:orgId/data-export/test
    POST   /v1/orgs/:orgId/data-export/run
    DELETE /v1/orgs/:orgId/data-export        stopped, the target and its secret forgotten

These are for administrators. Every change is in the audit log (`integration.data-export`, docs/AUDIT-LOG.md).

**Parquet** is the next format to add, once a Parquet writer is in the platform. Warehouses load gzip CSV and JSON lines as they are.
