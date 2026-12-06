---
id: data-export
title: Data export
summary: Your sites, assets, tags, inspections and findings written to your own S3-compatible storage every day or hour, for your warehouse or BI tool.
area: integrations
screens:
  - /dashboard/admin/security#data-export
industries: all
edition: enterprise
keywords: data export, S3, bucket, warehouse, Snowflake, Databricks, BigQuery, Power BI, Fabric, CSV, JSON lines, ndjson, MinIO, R2, scheduled export
order: 60
---
## What this screen is for
Admin › **Sign-in and security** › **Data export**. Your {{sites}}, {{assets}}, tags, inspections and findings written to your own storage every day or hour, for Snowflake, Databricks, BigQuery, Power BI or Fabric. Any S3-compatible bucket: Amazon S3, MinIO, SeaweedFS, Ceph, Wasabi, Cloudflare R2, and Azure or Google Cloud Storage through their S3-compatible access.

## What you can do here
- {needs: settings} **Set the target:** **Endpoint** (empty: Amazon S3), **Region**, **Bucket**, **Folder in it**, **Access key** and **Secret** (a key that may only write to that folder). Tick **Path-style addresses** if your storage needs them.
- {needs: settings} **Choose what and how often:** **Every day** or **Every hour**; **CSV (gzip)** or **JSON lines (gzip)**; which of **Sites**, **Assets**, **Tags**, **Inspections**, **Findings**; tick **On** › **Save**.
- {needs: settings} **Test:** writes `deepdive-test.txt` in the folder and says what went wrong if it can't.
- {needs: settings} **Export now:** queues a run at once.
- {needs: settings} **Stop and forget:** stops it and forgets the target and its secret.
- **See the last runs:** when, how many rows in how many files, or why one failed.

## The first time
The form is empty. Fill in the bucket and key, **Save**, then **Test** and **Export now** to see the first run.

## What is written
Each run writes a folder named by its time, with a file per kind (`site`, `asset`, `tag`, `inspection`, `finding`, gzip) and a `manifest.json`; `latest.json` is the latest run's manifest.
- **Each run is a full snapshot:** load `latest.json` and replace the tables. Old runs stay in the bucket: give it a lifecycle rule to remove them.
- **The rows** are the public API's shapes. In CSV, nested fields (location, references, tags, values) are JSON in their cell.
- **What is exported** is what the administrator who set it up may see. If that person no longer administers the organisation, runs stop with a message until someone sets it up again.

## Good to know
- The secret is sealed and never shown again: only its last four characters. Leaving it empty when saving keeps the one stored.
- The endpoint must not be on the installation's own network.
- A run shows in your tasks with its progress, and is tried again twice if it fails.
- Every change is in the audit log.
- On Community and Professional the card says data exports come with Enterprise.

## Related
- [The public API](help:public-api)
- [Webhooks and events](help:webhooks-events)
