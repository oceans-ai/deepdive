# The work queue (step A)

Long processes are queued on the server and run under limits, so the platform isn't overloaded and one person's
queue doesn't hold up everyone else's. Agreed 2026-11-13. The code is in `functions/src/work`.

## How it works

- **Queuing.** An endpoint that starts long work queues it (`work/queue.ts` `enqueue`) and answers straight away with
  `{ taskId, queued: true, position }`. The work becomes a `work` record holding:
  - its type, cost class and pool;
  - who queued it, and their organisation;
  - its status: `queued` → `running` → `done` / `failed` / `cancelled`;
  - its progress, its result or error, and its attempts.
- **De-duplication.** Work with a `key` (e.g. a data set's preparation) runs once. Queuing it again while it waits
  updates its input; while it runs, the caller gets the running task.
- **The runner** (`work/runner.ts`) runs inside the jobs worker. Every 2 s, under one advisory lock, it takes the next
  piece of work that fits:
  - **Class limit.** Work of that class running on the platform: `running`.
  - **Pool limit.** Work running in that pool: `pools`.
  - **Person and organisation limits.** For that class: `perUser` and `perOrg`.
  - **Turn-taking.** People with work waiting take turns: whoever started work least recently goes first, then
    whoever has waited longest. A person's own work runs in their order (`rank`).
- **Leases.** The runner renews a lease on each piece of running work every 30 s. Work whose lease is 2 minutes old
  (its runner has stopped) goes back in the queue, or fails with "the platform restarted" once it has been tried enough.
- **Stopping and retrying.**
  - Running work checks between its steps whether it has been cancelled or has run past its time limit.
  - Failures that pass (502/503/504, a dropped connection) are retried after a delay (`notBeforeMs`).
- **Queue size.** A person with 20 waiting (not light) gets 429 "Your queue is full".
- **Several runners.** `WORK_POOLS=a,b` limits a runner to some pools. `WORK_RUNNER=off` starts none in a process.

## Kinds of work

| Kind | Class | Pool | Time limit | Tries again |
|---|---|---|---|---|
| `prepare-data-set` (a data set's preparation after an upload) | medium | processing | 2 h | 2 |
| `place-all` (an asset's data sets placed on a new plant layout) | heavy | processing | 6 h | 1 |
| `read-temperatures` (a data set's temperatures read again, or only its missing ones) | medium | thermal | 2 h | 2 |
| `scan-data-set` (a data set's thermal or PV scan) | medium | thermal | 2 h | 2 |
| `place-data-set` (a data set placed on the plant layout) | medium | processing | 2 h | 2 |
| `analyse-layout` (a plant layout drawing read) | medium | plant-layout | 2 h | 1 |
| `tile-model` (a 3D model tiled: holds its slot until the tiler reports ready or failed) | heavy | 3d | 12 h | 1 |
| `queue-check`, `queue-check-heavy` (the queue's own test; no endpoint queues them) | medium / heavy | check | 5 min | 1 |

## Default limits

| | light | medium | heavy |
|---|---|---|---|
| Running on the platform at once | 8 | 4 | 1 |
| Running for one person at once | 8 | 2 | 1 |
| Running for one organisation at once | 8 | 4 | 2 |

- Waiting per person: 20.
- `WORK_LIMITS` (JSON, e.g. `{"running":{"heavy":2},"pools":{"processing":3}}`) overrides these until the operator page
  (slice 5) holds them.

## Endpoints

| Endpoint | What it does |
|---|---|
| `POST /v1/inspections/:id/process` `{dataSetPath, expected}` | Queues the preparation. The data set's `pipeline` says `queued` / "Waiting to start" until it runs. |
| `POST /v1/layouts/:id/place-all` | Queues the placing; the app follows the task. |
| `POST /v1/inspections/:id/temperatures` `{dataSetPath, conditions?, onlyMissing?}` | Queues a data set's temperature reading. |
| `POST /v1/inspections/:id/scan` `{dataSetPath}` | Queues the scan. |
| `POST /v1/inspections/:id/placement` `{dataSetPath}` | Queues the placing. |
| `POST /v1/layouts/:id/analyse` `{settings}` | Queues the reading. The layout says `queued` until it starts. |
| `POST /v1/models/:id/tiling` `{engine?, options?}` | Queues the tiling (also after a model's upload). The model's tiling says `queued` until it is sent to the tiler. |
| `GET /v1/tasks` | The caller's work: waiting, running, and finished in the last day, each with its place in the queue. |
| `POST /v1/tasks/:id/cancel` | Waiting work leaves the queue; running work stops at its next beat. Only the caller's own work. |
| `POST /v1/tasks/:id/retry` | Failed or cancelled work is queued again as a new task, and the record it is about says it's waiting again. |
| `POST /v1/tasks/:id/move` `{to: up/down/first/last}` | One's own waiting work in another order. |
| Live: `{type: 'record', kind: 'path', id: 'work/{id}'}` | A task, for its owner. |
| Live: `{type: 'mine', kind: 'tasks'}` | All of one's work (the task list). |

The task list gives each task its place in line and `estimateMs`:
- **Waiting:** the kind's usual time (the middle of its last 20 runs) times the turns ahead.
- **Running:** from its own progress when it reports a percentage, otherwise the usual time less the time so far.

Finished work is kept a week (the list shows the last day of it).

## Slices

1. **Done.** The work model, runner, limits, leases and cancelling. Data set preparation and place-all are moved off
   API requests.
2. **Done.** Temperatures, scans, placing a data set, reading plant layouts and tiling are queued. Kept immediate, since
   the person waits on screen: one image's temperatures or rescan, moving a data set by hand on the plant map, report
   downloads and the report service's documents.
3. **Done.** The top-bar task list shows one's server work first, live (place in line, about how long, cancel, try
   again, move up or down), then this tab's work. A task of the page following the same work is shown once, and each
   finish gives one message. Test: `dev/smoke/work_tasks_smoke.py`.
4. **Done.** Uploads:
   - **One upload at a time.** A person's uploads take turns across their tabs in a browser (the browser's Web Locks;
     `tasks.service.ts` `uploadTurn`). The waiting one says "Waiting: one upload at a time".
   - **Big files in parts.** A file of 64 MB or more (a data set's video, a 3D model source, a big drawing) is sent in
     16 MB parts to signed links (`api/multipart.ts`, `signed-put.ts` `putParts`), three at a time, each retried. A
     try again sends only the parts that didn't arrive.
   - **Carrying on after the page closes.**
     - *Data set files:* choosing the same files again skips those already sent (by fingerprint), carries on a
       big file's parts, and takes a file whose bytes arrived (but wasn't marked stored) as done.
     - *3D models:* the same file again on the same asset carries on the same model (`resume`; the model id is kept in
       the browser).
     - The stopped task says how to carry on.

   Part endpoints: `POST /v1/uploads/multipart/status | links | complete` `{token}`. The token is signed for that file,
   that person and seven days. Test: `dev/smoke/upload_parts_smoke.py`.
5. **Done.** The operators' **Processing** card on `/operator` (`work/processing.ts`, `operator/processing-card.component.ts`):
   - **What runs and waits** across everyone: by class (running / limit, waiting), by pool (Pause / Resume: nothing new
     starts in a paused pool), each organisation's share, and each piece of work with Move to front and Cancel.
     Operators see a piece of work's kind and organisation, never its title or who queued it.
   - **The runners:** each runner records its machine (cores, memory) every 30 s (`work_runners`). The card shows the
     machines and suggests limits (`kinds.ts` `suggestedFor`: medium about one per two cores and 3 GB, heavy one per
     16 GB and 8 cores).
   - **Limits:** on the platform, per person and per organisation, by class, and waiting work per person. The order is
     defaults, then `WORK_LIMITS`, then what operators save (the `installation` record `processing`), read each time
     the runner picks work. Use suggested; Back to defaults.
   - **The installation check** has "Background processing": it fails with no runner, and warns when the limits are
     above what the machines suggest.

   Endpoints: `GET /v1/operator/processing`, `PUT …/limits`, `POST …/pools/:pool {paused}`, `POST …/tasks/:id/cancel`,
   `POST …/tasks/:id/front` (operators only). Test: `dev/smoke/operator_processing_smoke.py`.

Test: `dev/smoke/work_queue_smoke.py`.
