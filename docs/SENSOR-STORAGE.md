# How sensors' readings are kept over the years (integrations plan I3)

| Layer | Where | Kept |
|---|---|---|
| **Raw readings** | `sensor_raw`, one row per sensor and moment | 90 days on plain Postgres; **two years with TimescaleDB** (below). `SENSOR_RAW_DAYS` sets it |
| **Hourly summaries** | `sensor_hours` (min, max, mean, sum, count) | For good. Charts, conditions, exposure and alarms' context read these |
| **The archive** | the platform's file store: `sensor-archive/<org>/<yyyy>/<mm>/<yyyy-mm-dd>.csv.gz` (`sensor,t,v`) | For good (give the bucket a lifecycle rule if wanted) |

| Code | What it does |
|---|---|
| `functions/src/environment/sensor-store.ts` | everything here |

Checked by:
- `dev/smoke/sensor_storage_smoke.py`: a condition monitor sends readings as a service account, and a data-lake job reads the archive files straight from the file store;
- a TimescaleDB run against a scratch database (below).

## The archive

**When a day is archived:**
- Every complete day of an organisation's raw readings is written once as a gzip CSV, every night at 01:50 UTC (jobs worker `sensor-archive`), or at once with **Archive now** on the Operator page.
- **Late readings** for an archived day mark it again, and the next run writes the day again with them.
- **A removed sensor's** days are written again without it.

**Pruning:** raw rows past retention are removed from the database **only from days safely archived**. A day waiting to be archived keeps its rows.

**Reading archived days:** asking for raw readings past retention (`GET /v1/sensors/:id/readings?resolution=raw`, up to 31 days) reads them back from the archive. The answer says how many came from there (`archived`). Hourly readings are always in the database.

Other systems can read the files directly: they are plain gzip CSV, one per organisation and day.

## TimescaleDB

When the database has the TimescaleDB extension (the `timescale/timescaledb` images, or installed in your own Postgres), the platform uses it on start:
- `sensor_raw` becomes a hypertable in 7-day chunks, existing rows moved in;
- chunks older than 7 days are compressed, by sensor and in time order;
- raw readings are then kept two years by default.

Late readings and readings sent again land in compressed chunks as usual.

**Measured against a scratch TimescaleDB 2.17.2 (pg16)** with 60 days of a reading a minute: 8 chunks compressed, 7.9 MB down to 1.0 MB (7.9×). A late reading was written into a compressed chunk, replaced there, and read back.

**Licence.** TimescaleDB's compression is in its Community edition, under the Timescale License (TSL). It is free to run yourself, but may not be offered as a hosted database service. Plain Postgres needs none of this, with 90 days of raw readings plus the archive. The operator chooses the database. `TIMESERIES=off` keeps plain tables even where TimescaleDB is installed.

## When to switch: the advice

The Operator page says when TimescaleDB would pay off. It compares the last week's rate of readings, over the retention, and the size of `sensor_raw` against levels where plain Postgres stops being comfortable:
- 500 million raw readings kept, or 50 GB (`SENSOR_ADVICE_ROWS`, `SENSOR_ADVICE_GB`);
- **approaching** from half of either;
- **recommended** past either.

The operator then decides, and licenses it if they want it. Moving needs no change to deepdive: run the database with the extension and restart, and the readings move in by themselves.

## Seeing it

Operator › Environmental data › **Sensor readings** shows:
- how they are kept, and for how long;
- the raw and hourly rows;
- the archive's days and size, and the days waiting;
- with TimescaleDB, the compressed chunks and the space saved.

**Archive now** runs it at once.

    GET  /v1/operator/sensor-storage            { engine, version, rawDays, raw, hours, compression, archive }
    POST /v1/operator/sensor-storage/archive    { archived, rows, pruned }
