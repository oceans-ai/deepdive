---
id: sensor-storage
title: How sensor readings are kept, and when TimescaleDB is recommended
summary: Raw readings, hourly summaries and the daily archive, how long each is kept, and when the operator should move the database to TimescaleDB.
area: sensors
industries: all
keywords: retention, archive, TimescaleDB, hypertable, compression, raw readings, hourly summaries, data lake, sensor storage
order: 70
---
## What this is for
How long sensor readings stay, where they go after that, and when the installation's database should change to keep up.

## The three layers
| Layer | Kept |
|---|---|
| **Raw readings** | 90 days on plain Postgres; two years with TimescaleDB |
| **Hourly summaries** (min, max, mean, sum, count) | for good. Charts, conditions, exposure and alarms read these |
| **The archive**: a gzip CSV per organisation and day, in the platform's file store | for good |

- **When a day is archived:** every complete day is written once, every night. Late readings mark the day again and it is written again with them.
- **Raw readings past retention** are removed only from days safely archived.
- **Reading old raw readings:** asking for raw readings past retention reads them back from the archive (up to 31 days at a time). Other systems can read the archive files directly.

## When TimescaleDB is recommended
The Operator page (**Environmental data** › **Sensor readings**) shows how readings are kept, the raw and hourly rows, the archive and the days waiting, and says when TimescaleDB would pay off:
- **Approaching** from 250 million raw readings kept, or 25 GB;
- **TimescaleDB recommended** past 500 million, or 50 GB.

- {needs: operator} **Move to TimescaleDB:** the installation's operators decide. Moving needs no change to deepdive: run the database with the TimescaleDB extension and restart, and the readings move in by themselves. Readings are then compressed after 7 days and kept two years.

## Good to know
- **Licence:** TimescaleDB's compression is in its Community edition under the Timescale License: free to run yourself, but not to offer as a hosted database service. Plain Postgres, with 90 days of raw readings plus the archive, needs none of it.
- {needs: operator} **Archive now** on the Operator page runs the nightly archive at once.

## Related
- [Sensors on an asset or a tag](help:asset-sensors)
