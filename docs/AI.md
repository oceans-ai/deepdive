# The AI framework

The plan agreed on 2026-11-17 (the user's goals: detection that learns from reviewers; progression across visits;
patterns across data sets; maintenance later; user-defined methods; open-source AI first with customers' own engines
pluggable; an assistant chat). Four layers, built in this order:

| Step | What | Learning? |
|---|---|---|
| **F1** | Engines behind one contract, with a registry; where each finding came from; every correction kept; the shared catalogue and each organisation's mapping to it; consent to shared training; the same defect across visits, suggested | no |
| F2 | Progression: change between visits, rate, compared with the asset's own spread; alerts in Review and the dashboard | no |
| F3 | Methods people define (scope, calculation, limit, action), tried against history, approved, scheduled | no |
| F4a | Solar detection: open-vocabulary start, then per-organisation fine-tuning from corrections, scored and promoted | yes |
| F4b | The shared solar base model, from consenting organisations | yes |
| F4c | Wind detection, the same way | yes |
| F5–F6 | The assistant chat: read-only first, then actions people confirm | language model |
| F7 | Patterns across notes; maintenance records; degradation and prediction | yes |

**Decisions:**
- Training is on an organisation's own data. A shared base model learns only from organisations that turned it on.
- Compute runs both in the cloud and on-prem.
- Solar comes first, then wind. Training data comes from public sets with licences that allow it, from reviews in the app, and from synthetic data.
- A self-hosted language model is the default, and organisations can link their own hosted one.
- **AI looks only where the asset is** (the user, 2026-11-18): the parts of an image that match the plan's components (a solar plant's placed modules) or a 3D model's components (by the model's cameras) are processed, not the whole image, for every kind of asset; detection and training alike. An image that isn't placed is looked at whole, and says so.

**F4a's parts:** 1 open-vocabulary first look; 2a training sets; 2b training; 2c using trained models; **2e AI only within the asset's components** (plan placement first, then 3D model components); 2d a module classifier (InfraredSolarModules). EU pre-training of our own starting weights waits for hardware.

## F1: the foundations

### Engines (functions/src/api/ai-engines.ts)

There are two kinds of engine:
- **built in:** the open-vocabulary detector, the organisation's trained models (both `services/ai-detector`) and the self-hosted language model (`LLM_URL`, `LLM_MODEL`);
- **an organisation's own:** registered in **Admin › AI** by its administrators, as a detector, a classifier or a language model.

Each engine record holds:
- its address;
- a key, if it needs one (bearer, or in a named header). The key is sealed with AES-256-GCM under the installation's `SECRETS_KEY` (else `SERVICE_SECRET`) by functions/src/secret-box.ts, and never shown again; screens see its last four characters.
- the modalities, kinds of asset and catalogue classes it covers;
- whether it is on.

**Check** calls the engine to see that it answers: a detector's `GET /health`, a language model's `GET /models`.

The server calls the addresses it is given, so each one is checked first:
- http(s) only;
- no user name or password in the address;
- private, loopback, link-local and cloud-metadata addresses are refused unless the installation sets `AI_ENGINES_ALLOW_PRIVATE=1` (an on-prem installation whose engines run inside its own network). Checked when connecting too, not only when saved: a name that answers differently to the call (DNS rebinding) is refused, IPv4 hidden inside IPv6 (`::ffff:…`, NAT64) and carrier-grade NAT (100.64/10) count as private, and redirects are never followed (`functions/src/net-guard.ts`).

**Contracts:**
- **Language models:** the OpenAI-compatible chat API (`/models`, `/chat/completions`). That covers self-hosted servers (vLLM, Ollama, LM Studio) and hosted ones.
- **Detectors (the platform's contract, v1):**
  - The platform calls `POST {endpoint}/detect` with `{ jobId, model, classes, images: [{ id, url, width, height, modality }], context: { assetClass, inspectionId }, callback: { url, token } }`.
  - The engine answers 202 and later calls back with `{ jobId, token, results: [{ imageId, detections: [{ class, confidence, shape, points }] }] }`.
  - `class` is a catalogue key. Points are in the image's own pixels.
  - `GET {endpoint}/health` answers 200.
  - Run from Review › **Run AI** (its name: this image, this data set, all images), or `POST /v1/inspections/:id/detect { engineId }`.
- **Classifiers (the platform's contract, v1; functions/src/api/ai-checkers.ts, 2026-11-30):**
  - The platform calls `POST {endpoint}/classify` with `{ items: [{ id, imageUrl, fallbackUrl?, width, height, box, features }] }`, up to 200 candidates a call, and waits for the answer (up to 30 minutes).
  - `imageUrl` is the original when it holds more than the medium copy (`fallbackUrl`), by a public link valid 6 hours. `box` (`[x0, y0, x1, y1]`) is in the medium copy's pixels (`width`, `height`): scale it to the image opened.
  - The engine answers `{ results: { <id>: { real: 0..1, classKey? } } }`. A score outside 0..1 is ignored; `classKey` is a suggested class (a catalogue or the organisation's own key).
  - Kept on each candidate as `check: { real, classKey, engineId, engineName, at }`, shown as the built-in checker's verdict is.
  - Run from Review › **Run AI** (its name: this data set's candidates, all candidates), or `POST /v1/inspections/:id/check { engineId }`. A detector's id is refused (400).

### Where a finding came from

An AI run's proposal (api/ai-detect.ts) carries `ai: { engineId, model, version, runId, confidence, proposed: { defectClass, shape, points } }`. The finding keeps it (jobs/findings.ts) with `origin: 'ai'`.

In Review, the finding shows "Proposed by <model> v<version> · <confidence> sure".

### Corrections kept (functions/src/ai-feedback.ts)

Each review action on an AI-proposed finding is one `ai_feedback` record. The events are:

| Event | When |
|---|---|
| accepted | the proposal is confirmed |
| reviewed | its status is set without changes |
| reclassified | the class changes (from and to) |
| reshaped | the outline changes (`iou`: how much it still overlaps the proposal) |
| severity | the level changes (from and to) |
| rejected | it is said not to be there |

Each record carries:
- the organisation, the asset and its kind, the capture type;
- the engine, model and version, and its confidence;
- what was proposed;
- the standard class;
- who and when.

Training sets are built from these records and from the findings as they end up.

### The shared catalogue, and each organisation's mapping (functions/src/api/ai-catalogue.ts)

The **catalogue** is the latest library profiles' defect classes, per kind of asset (`GET /v1/ai/catalogue`). An organisation's profile class maps to it:
- **automatically** when the class keeps the library's key ("the library's");
- through `rollsUpTo` for a local class;
- or to the class an administrator chooses in Admin › AI (`PUT /v1/orgs/:orgId/ai/mapping`).

A class mapped to none stays in the organisation's own models. Severity levels map by the condition the profile already gives each level (none, minor, moderate, severe). Only findings whose class and level map can be pooled. That keeps classes and review standards the same across organisations.

### Consent to shared training

`PUT /v1/orgs/:orgId/ai/consent { sharedTraining }` is set by administrators in Admin › AI and is **off unless turned on**. Each change is kept with who and when.
- **On:** the organisation's reviewed, mapped findings may also train the shared base model.
- **Off again:** they are left out of the next version. A version already released keeps what it learnt.

### The same defect at an earlier visit (functions/src/defect-tracks.ts)

A finding is matched with the asset's findings at earlier inspections. The earlier finding must have the same standard class (else the same class name) and be at the same place:

| Place | Score |
|---|---|
| the same solar module | 0.9 |
| the same blade within 1.5 m (the same side +0.2, chord within 15 % +0.1) | 0.6–0.9 |
| the tower within 1 m (facing within 20° +0.3) | 0.5–0.8 |
| the same place on the nacelle | 0.6 |
| the same jacket member (elevation within 1 m +0.2) | 0.6–0.8 |
| within 1 m of elevation and an hour of clock position | 0.7 |
| a tag in common | +0.1, or 0.4 alone |

How suggestions work:
- **Shown:** scores of 0.5 or more, at most three per finding, and only from inspections the person can see.
- **API:** `GET /v1/findings/:id/earlier` for one finding; `GET /v1/inspections/:id/track-suggestions` for a whole inspection.
- **In Review:** under **Seen before?**, with a **Same defect** button. Confirming links them as the same defect (`POST /v1/defects/same`). Nothing is linked by itself. Progression (F2) is measured along these links.

**Tested by** dev/smoke/ai_f1_smoke.py (made-up records): engines (refusals, sealed keys, check), provenance from an AI run, each feedback event, the catalogue and mapping, consent, suggestions and linking, the screens.

## F2: progression and alerts (functions/src/progression.ts, functions/src/api/progression.ts; which steps are unusual: the commercial module's progression-unusual.ts)

**Tracks:** the same defect at successive visits, as people linked it (F1's suggestions, confirmed).

**Measures:** between each visit and the one before, every measure that changed:
- the severity level;
- the outline's area and length, when both images have a scale;
- a thermal finding's ΔT;
- the condition measurements whose worse way the pack says (metal loss, wall thickness, pit depth, damaged area, scour, marine growth, CP potential).

Each gets its change, its change per year (by the inspections' dates), and how far it went the worse way.

**The asset's own spread:** the mean and standard deviation of each measure's yearly rate the worse way, across the asset's steps (by standard class, else across classes). A step is **unusual** when it went the worse way faster than the mean plus k standard deviations.
- **Settings** (Admin › AI › Progression alerts): k defaults to 1; it is judged by the spread once there are at least 5 changes; until then a growth share of 50 % applies.
- **With too few changes,** simpler rules: its level went up, or it grew by half or more.

**Alerts** (records `ai_alerts`, one per track, finding and measure):
- Made by the work kind `progression` (light, pool analysis), queued per asset when a defect is linked, when a linked finding's level, outline or measurements change, or on request (`POST /v1/assets/:id/progression/run`). One running when a change comes: a next run is queued after it.
- Made again with each analysis. A person's acknowledged or dismissed is kept. One no longer unusual is resolved.
- Each carries its reason ("Damaged area 220 → 320 cm²: 100 cm² a year the worse way, above this asset's usual 25 ± 34 (18 changes)") and the finding's image.

**Where they show:**
- the dashboard (Home), "Getting worse faster than usual": open, acknowledge, dismiss;
- Review's finding panel, **Progression**: what changed since the visit before, the alert, acknowledge or dismiss;
- the API: `GET /v1/assets/:id/progression`, `/v1/assets/:id/alerts`, `/v1/inspections/:id/alerts`, `/v1/orgs/:orgId/alerts`; `PATCH /v1/alerts/:id {status}`.

Also: a Review link with only a finding opens that finding's own image.

**Tested by** dev/smoke/ai_f2_smoke.py (18 checks, made-up records): six tracks over four visits, one growing ten times faster; the simple rules on a second asset; linking and correcting analyse by themselves; decisions kept, resolved; the settings; the screens.

## F3: methods people define (functions/src/ai-methods.ts, functions/src/api/ai-methods.ts)

An organisation's own rules for what matters across its data sets and visits, set up in **Admin › AI › Methods**.

| Part | What |
|---|---|
| **Scope** | a kind of asset; defect classes (standard keys or names; none: any); tag words (a finding at a tag whose name holds one; none: any); the measure (severity, area, length, ΔT, or a pack measurement) |
| **Calculation** | `value` the latest visit's value · `change` since the visit before, the worse way · `rate` that change a year · `spread` that rate in the asset's own standard deviations · `count` how many more findings in scope than at the visit before (the asset, or each tag named) |
| **Limit** | `>` `>=` `<` `<=` a number |
| **Action** | an alert at a level: information, warning or critical |

**Its life:**
1. Drafted by an organisation's editors.
2. **Tried on history:** each asset in scope, every visit. The result says what it would have raised, by year and asset, with examples, and is kept as the version's try.
3. **Approved** by an administrator, only once that version has been tried. Every asset it covers is then analysed.
4. **Changed while active:** it becomes the next version's draft and stops until approved again.
5. **Retired:** its open alerts are resolved.

**Running:** active methods run in each asset's analysis (the work kind of F2, now "Analysing an asset (progression, methods)"). The analysis runs:
- when its findings change: any finding, once its organisation runs methods; a new one too;
- when a method is approved;
- every night at 02:30 UTC (the jobs worker's `nightly-methods`).

Only hits at the asset's latest visit are alerts. Each carries the method, its version and level, its reason ("Hot ΔT: ΔT 30 K > 20") and the finding's image. They show on the dashboard (with the level) and resolve like F2's when no longer true.

**Tested by** dev/smoke/ai_f3_smoke.py (22 checks, made-up records): the refusals; trying count, value and rate methods on history; approval only after a try; alerts at the latest visit only; a finding changed and the alert following; a change making a new draft; retiring; the nightly schedule; the screens.

## Where the models come from (sovereignty; functions/src/ai-provenance.ts)

Sovereignty is a requirement for many of the industries served (the user, 2026-11-18). What that means here:
- **Running:** every built-in model runs inside the installation, offline (its weights kept in the service's image or volume, `HF_HUB_OFFLINE`). Images, findings and text are never sent to a model's maker.
- **Weights:** they come from the maker's own repository, never a third party's conversion.
- **Origin:** no model of Chinese origin. Grounding DINO (IDEA Research) and RT-DETR (Peking University / Baidu) were replaced on 2026-11-18.
- **Licences:** permissive, commercial use allowed (Apache-2.0). Research-only weights are never used. Franca (valeo.ai, France), the closest EU-made vision model, is research-only, so it can't be used.
- **Your models** are trained in the installation, on the organisation's reviewed findings only, and belong to it.

| Does | Model | Made by | Licence | Trained on |
|---|---|---|---|---|
| First look: defects named in words | OWLv2 base (`google/owlv2-base-patch16-ensemble`) | Google, US | Apache-2.0 | Web images labelled automatically (WebLI) |
| First look: each defect's outline | Segment Anything ViT-base (`facebook/sam-vit-base`) | Meta, US | Apache-2.0 | SA-1B, 11 million licensed photographs |
| Starting point of your trained models | RF-DETR medium (`Roboflow/rf-detr-medium`), DINOv2 backbone | Roboflow, US; Meta, US | Apache-2.0 | COCO 2017, after Objects365 |
| Language model | The one the operator chose (below); by default Apertus 8B Instruct (`swiss-ai/Apertus-8B-Instruct-2509`) | Swiss AI Initiative (EPFL, ETH Zurich, CSCS), Switzerland; or Mistral AI, France | Apache-2.0 | Apertus: openly published text in over 1,000 languages, opt-outs respected, data and recipe published; Mistral: not published |

**On screen:** Admin › AI › Where the models come from (`GET /v1/orgs/:orgId/ai/provenance`, staff) lists them. A model an installation sets that is not on the record is shown as "not on the record". The API is told the services' model names: `AI_OPEN_VOCAB_MODEL`, `AI_TRAINER_BASE`, `LLM_MODEL`.

## The language model (functions/src/llm-catalogue.ts, functions/src/api/llm.ts, services/llm)

**GPU sizes and sharing (2026-12-02).** Each model shows the GPU memory it needs on its own (`minGpuGB`) and a
recommended size: that plus what else uses the GPU in the edition (`COMPANIONS_GB`: the first-look detector and
photogrammetry, 8 GB; with training from Professional, 16 GB). `fitOf(model, gpu, tier)` gives a level: `all` (fits
with everything: the model gets only its share, `--gpu-memory-utilization` from the platform, capped by the launcher
at what is free when it starts), `alone` (fits only by itself: the operator confirms; the detector, the checker and
training choose the processor when the GPU lacks room, or on running out of GPU memory; photogrammetry is sent
`--no-gpu`), or `no` (too big: not choosable on Community and Professional; Enterprise may choose any model). The
GPU is the language model service's report, else the installer's (`DEEPDIVE_GPU_NAME`, `DEEPDIVE_GPU_MB`). Under WSL
the GPU's free memory isn't reported across processes and memory spills into system memory instead of failing.

The installation's own language model is chosen by its operators on the **Operator page › Language model** [Community + Professional]. It serves every organisation on the installation (an organisation can still connect its own: Admin › AI › engines). Apertus 8B stays the default.

**Only the chosen model is downloaded**, on the installation's machine, from its maker's own repository, into the `llm-models` volume. Nothing is bundled with deepdive. Mistral publishes each model twice (its own format and Hugging Face's): only one copy is fetched.

**The list** (all Apache-2.0 open weights, checked on the makers' model cards on 2026-11-26):

| Model | Maker | Reads images | Download | GPU memory (in all) | Notes |
|---|---|---|---|---|---|
| Apertus 8B Instruct (2509), the default | Swiss AI Initiative, Switzerland | No | 16.1 GB | 16 GB | 8 bits on loading (`fp8_per_tensor`) |
| Apertus 70B Instruct (2509) | Swiss AI Initiative | No | 141 GB | 80 GB | |
| Apertus 1.5B Instruct (v1.1) | Swiss AI Initiative | No | 2.8 GB | 6 GB | for trying the platform; rough answers; **tested** |
| Apertus 1.5 8B / 70B | Swiss AI Initiative | Yes | 18 / 145 GB | 24 / 160 GB | Swiss AI's own vLLM build (service `llm-apertus15`); gated: `HF_TOKEN` |
| Ministral 3 3B / 8B / 14B Instruct | Mistral AI, France | Yes | 4.7 / 10.4 / 15.7 GB | 8 / 16 / 24 GB | Mistral's own FP8 release; 3B **tested** |
| Mistral Small 3.2 24B Instruct | Mistral AI | Yes | 48 GB | 64 GB | |
| Mistral Small 4 (119B MoE, 6.5B active) | Mistral AI | Yes | 121 GB | 160 GB | |

*Tested* means run through the platform's own checks (the standards assistant) on the test machine (an 8 GB RTX 4060). The others are listed from their makers' cards and need a bigger GPU to test. Training data: Apertus publishes its data and recipe; Mistral AI doesn't publish its training data.

**How it works:**
- The `llm` service (`services/llm`) is a launcher on the vLLM image. Every 5 seconds it reports to the API (`POST /v1/llm/launcher`, signed with `SERVICE_SECRET`): its state (idle, downloading with bytes done and total, loading, ready, failed), the machine's GPUs, the models it has. The answer says which model to serve, with its vLLM arguments. The platform never controls Docker.
- **Choosing** (`POST /v1/operator/llm/choose`, operators only) checks the model fits the GPUs the launcher reported, and that a gated model has a token on the server. It then starts a background task ("Language model: …") that follows the launcher: the download in GB, loading, then done (or the launcher's error). The current model keeps answering while the next one downloads. It stops while the next one loads, because one GPU holds one model.
- A model that doesn't fit is not downloaded: the launcher reports why (on first start, the default Apertus 8B on a GPU under 16 GB).
- A model needing more than one GPU is spread over them (`--tensor-parallel-size`, a power of two).
- Two runtimes share port 5019, one serving at a time: `llm` (standard vLLM) and `llm-apertus15` (Swiss AI's build, `--profile llm-apertus15`). The one not serving the choice stays idle.
- **Settings on the service:** `HF_TOKEN` (gated models: an account that accepted their terms; never typed in the web page), `LLM_CONTEXT` (16384), `LLM_GPU_SHARE` (0.85), `LLM_EXTRA_ARGS`. On the 8 GB test GPU (about 1.8 GB held by the desktop), Ministral 3 3B needs `LLM_GPU_SHARE=0.8 LLM_CONTEXT=4096`, with the AI detector stopped. The launcher's error names this case (no room left for the KV cache).
- The API's `LLM_MODEL` is only a fallback when nothing has been chosen. The features ask the server which model it serves (`GET /v1/models`), so a switch needs no restart.
- Gated models, licences and provenance: each listed model is on the provenance record (Admin › AI › Where the models come from), and every output says which model wrote it.

**Not yet:** an "other model (untested)" entry by Hugging Face name; loading weights from a folder for installations with no internet; opening the model's API to an organisation's other tools (Professional, with keys and limits).

**Next for sovereignty:** pre-train our own starting weights for the detector in the EU, on data licensed for commercial use (such as Open Images) and customers' unlabelled images where they agree. The weights are then ours, with every data set on the record.

## Originals, at full resolution (functions/src/ai-images.ts; services/*/tiles.py)

The user's rule (2026-11-19): every AI scan and every training run, and all other processing, reads the **originals**, never the medium copies. Display may use lighter copies (Review loads the original once zoomed past the medium copy's detail).
- **Which copy:** the original whenever it holds more than the medium copy, which is every visual photo (a 5280 px drone photo against its 1280 px copy). Otherwise the medium copy is used: a 640 × 512 thermal frame's medium copy is the same picture upscaled. The medium copy also goes as `fallbackUrl`, for an original a service cannot open or that is not the same picture (a different shape). Originals are turned upright by their EXIF orientation, as the medium copies were.
- **Coordinates stay in the medium copy's pixels.** Findings, regions and labels are unchanged; the job says the medium size and the services scale what they find back.
- **Tiles:** a detector reads under 1,000 px, so an original larger than 1.25 tiles across is cut into overlapping 1,280 px tiles (192 px shared; `AI_TILE`, `AI_TILE_OVERLAP`). A tile with under 1 % of the asset's regions in view is skipped. The tiles' finds are merged per class: overlapping (IoU 0.5) or mostly inside one another (70 %), the most confident kept. A box's largest size (`maxArea`) is a share of the tile looked at. Segment Anything outlines each box in a window around it at full resolution.
- **Training on the same tiles:** the trainer cuts each original into tiles once (masked to the regions first). It keeps every tile with a label (a label at least half inside, clipped) and as many tiles without one, or two for an image with no labels. A model learns on what it is later shown; trained models detect tile by tile too.
- **Time:** on the DTU Nordtank originals about 11 s a photo (15 tiles) on the dev GPU, against about 2.5 s for a medium copy. Region masks are drawn at no more than 1,600 px and enlarged: growing a 15-megapixel mask pixel by pixel took minutes.
- **Other processing on originals:** placing visual photos on a plant layout and the photo check before a photogrammetry build now read the originals too. Photogrammetry builds always did.

## F4a, part 1: the built-in open-vocabulary detector and detection runs

**The detector service** (services/ai-detector; `AI_DETECTOR_URL`; dev: port 5017, 4 GB, the GPU through dev/docker-compose.gpu.yml):
- **What it is:** OWLv2 base (Google) finds boxes for classes named in words; Segment Anything (ViT-base, Meta) outlines each box. Both are Apache-2.0, downloaded once at image build and kept in the image, so an on-prem installation runs offline. Until 2026-11-18 it was Grounding DINO tiny (IDEA Research, China); see "Where the models come from".
- **The contract** (detector v1, above): `POST /detect` (signed by the platform), progress and results called back, `POST /jobs/:id/cancel`, `GET /health`. One job at a time.
- **What it looks for** is per catalogue class (functions/src/ai-prompts.ts): its phrases, the captures it is seen in (thermal or visual), a minimum confidence and a **maximum size** as a share of the image. Open-vocabulary models readily box a whole roof; a defect is a small part.
- **By pack** (2026-11-19): one key means different things in different industries (solar delamination is bubbles under glass; a blade's is peeling laminate), so phrases are per pack (solar, wind). A class a pack has no phrases for is looked for by its name, at a floor of 0.25 and at most 15 % of the image (a bare name such as "Deformation" at 0.10 boxed every shadow).
- **Background phrases** per pack (`background` in the job: shadow, grass, sky, a clean blade, ...) go to OWLv2 with the classes' phrases; a box that matches one of them best is dropped.
- **Visual background** (`visualBackground`, visual images only): solar's clean panels, concrete and its cracks, shadows on the ground. Solar visual phrases name the defect, not the panel ("milky white patch on blue cells", not "... on a solar panel"): a phrase with "solar panel" in it is matched best by any clean module (the July 2023 Solar block set: 336 clean modules proposed as glass breakage). Microcracks are not looked for: only electroluminescence images show them.
- **What zero-shot cannot do** (2026-11-19, the same set at full resolution, defects painted onto modules: dirt, a crack pattern, a white patch): OWLv2 found none of them, whole or on one-module crops. Visual solar defects need a model trained on the organisation's own corrections; the built-in first look now proposes little there rather than many false ones.
- **Its limit:** on the Nordtank 2018 flight these cut 807 proposals on 60 photos to 45, none on grass or shadows, but most of the 45 still box whole blade tips or tower sections. Zero-shot detection does not tell a blade defect from a blade; wind needs trained models (2a-2c) from reviewers' corrections.

**Runs** (functions/src/api/ai-detect.ts):
- **Starting one:** `POST /v1/inspections/:id/detect {engineId?, scope: image|dataSet|all, imageId?, dataSet?, classes?}` by the inspection's editors, or from Review's **Run AI › First look** (shown for thermal inspections too).
- **Which classes:** the inspection's own classes that match the catalogue (their profile class, or what a local class rolls up to).
- **Which engine:** the built-in one, or an organisation's detector engine (its key added to the call).
- **The job:** work kind `detect` (heavy, pool `ai`) sends the medium images (signed links), the classes and a callback, and holds until the engine reports. Each run is a record (`ai_runs`) with its progress; `GET /v1/inspections/:id/detect-runs` lists them.
- **The report** (`POST /v1/ai/detect/report`): checked by the run's own token, with its own 50 MB body limit. What is found becomes AI proposals on the images (a thermal image's as thermal), with their provenance (engine, model, version, confidence, the class key). Their findings follow with origin `ai`, so F1's corrections, F2's progression and F3's methods all apply. A class the inspection lacks is left out. Run again, the engine's earlier proposals that no one has confirmed are replaced; confirmed and people's own stay.

**Speed and quality** (2026-11-17, an RTX 4060 in Docker, 12 visual photos at 1280 px and 12 thermal at 640 × 512 from a customer rooftop set, local only):
- **Speed:** about 0.65 s a visual image and 0.3 s a thermal one; the models load in about 3 s.
- **Quality, zero-shot:** a crude first look. Before the size limits, whole roofs were boxed as "module offline" or "glass breakage". After them, 2 hot-spot and 1 bypass-diode candidates in the 12 thermal images, but "shading" still boxes ordinary shadows.
- It gives reviewers candidates to confirm or correct. Real accuracy comes from training on reviewed findings (part 2: solar thermal first, pre-trained on InfraredSolarModules, MIT).

**Tested by** dev/smoke/ai_detect_smoke.py (16 checks): the refusals; a run end to end with the built-in detector; an engine's report written exactly (visual and thermal, provenance, findings, re-run replacing only unconfirmed, a wrong token refused); Review's menu.

## F4a, part 2a: training sets from reviewed findings

**Model families** are a pack and a capture (solar-thermal, solar-visual, wind-visual, …): one detector per family, whose classes are the shared catalogue's. An organisation's own class names go to the catalogue class they map to (Admin › AI › Your classes in the shared catalogue), so its models and a shared one use the same classes.

**What is a label** (functions/src/ai-training-set.ts):
- **What maintenance found** counts most: a finding confirmed on site (repaired, replaced, worse than reported) weighs as a checked one; one where nothing was found is no label and teaches "not a defect" (docs/MAINTENANCE.md).
- **Only findings reviewed, checked or accepted.** A finding a person draws in Review is reviewed by them from the start (2026-11-24); anything else waits for review, whether made by a scan or an AI proposal corrected but not yet reviewed. Learning only from what reviewers settled keeps relearning in step with reviews (the user's decision, 2026-11-17).
- **Which images count:**
  - An image whose findings of the family's classes are all labels.
  - An image marked reviewed (or checked) with none, as a clean example: the model learns what is not a defect.
  - An image with a finding still waiting is left out, because the model would otherwise learn that the defect is not there. So is one with a defect marked as a line or a point (no outline). A circle becomes a 16-point polygon.
- **A defect an engine missed:** a finding added by hand on an image an engine has looked at is kept as an `added` correction (`ai_feedback`), with that engine. It is used for the engine's scores, and is a label at once (its maker reviewed it).
- **Weights:** checked (by a second person) 1; reviewed or accepted 0.8.
- **Own classes** (2026-11-30): a class the organisation added and matched to no catalogue class is a label under its own key and name, marked `own: true` in the families and the set's classes. Own models learn it; it is never pooled for shared training.

**Close-ups of defects** (2026-11-23, Community): a visual data set can be marked as close-ups (Review › the data set's
edit form, "Close-ups of defects"; `closeUps` on `POST`/`PATCH /v1/datasets`). These are pictures cut close around
defects, e.g. the crops in another inspector's report. In a close-up the whole picture is the defect, so detectors never
train on them (their images are left out of training sets). The checker learns from their reviewed findings instead,
as real examples, although they were drawn by hand (`api/ai-checkers.ts` otherwise learns only from candidates a scan or
the AI proposed). Checked by `dev/smoke/close_ups_smoke.py`.

**Splits:** train 80 %, val 10 % (used to decide when to stop), test 10 % (held out; models are promoted on its scores).
- Fixed by a hash of the image's data set. Overlapping photos of one flight would otherwise sit on both sides.
- Fixed by a hash of the image itself when the family has fewer than 5 data sets.
  Images that share a defect (one seen in overlapping images: its other views, or findings grouped as one defect) go together, by the first of them, so a defect is never trained on and tested on at once.

**One defect, several images:** a thermal scan finding is filed once, on its best view (the image where its module is nearest the centre), and keeps its other views (`otherViews`: each image it is abnormal in too, with its box there; `services/thermal/utils/module_scan.py`, `functions/src/api/scans.ts`). Counts, lists and reports see one finding; Review draws it on each of those images ("Seen here, filed on another image"); training puts a label on each of them under the finding's review (an image that shows the defect without a label would teach that it isn't there), except where the image has its own finding of the defect already. Findings without stored views (AI proposals, marks by hand) are shown on the other placed images by mapping them through the placements, for display only.
- The same image is on the same side in every version, so no model is scored on what an earlier one learnt from.

**Sets** (functions/src/api/ai-training.ts; Admin › AI › Training data):
- `GET /v1/orgs/:orgId/ai/training` gives the families as they stand (images, labels by class, images left out) and the sets made. Staff can see it.
- `POST …/ai/training-sets {family}` makes a new version as work (kind `training-set`).
- `GET …/ai/training-sets/:id` returns one set with a link to its COCO file. `DELETE` retires it (it is kept, because models trained on it still refer to it). Administrators can do these.
- **A set** is a COCO file in storage (`ai/training/<org>/<set>/coco.json`). Its categories are the catalogue keys; each image has its storage path, side, data set and inspection; each annotation has its outline, box, weight, finding and source.
- **Its record** (`ai_training_sets`) holds the counts by side and class, and the organisation's shared-training consent at the time it was made.

**Learning by itself:**
- **What counts:** each family counts its corrections since its latest set. These are labels new since then (findings newly reviewed or accepted), labels changed (class or outline, compared against the set's `labels.json`), and AI proposals rejected after it.
- **The threshold:** once the count reaches the organisation's threshold, a new set is made by itself (marked "by itself", with the count). An hourly check (`ai-learning-check`, jobs/worker.ts) does this, and it does not repeat without new corrections. From part 2b, a model is trained with it.
- **The setting:** `PUT /v1/orgs/:orgId/ai/learning {auto, minCorrections}`, or Admin › AI › Training data. The default is on, after 25 corrections.

**Tested by** dev/smoke/ai_training_smoke.py (38 checks).

## F4a, part 2b: models trained on training sets

**The trainer service** (services/ai-trainer; `AI_TRAINER_URL`; dev: port 5018, 6 GB, the GPU through dev/docker-compose.gpu.yml):
- **The model:** it fine-tunes RF-DETR medium (Roboflow; COCO-pretrained, on Meta's DINOv2 backbone; Apache-2.0, kept in the image so an on-prem installation trains offline). Any detector transformers loads as `AutoModelForObjectDetection` can be the base instead (`BASE_MODEL`). Until 2026-11-18 it was RT-DETR r18 (Peking University / Baidu, China). A previous model of another kind is not learnt on from: the first model after a change of base starts from the base's weights.
- **Its contract** follows the detector's:
  - `POST /train`, signed by the platform, carrying the set's images (signed read links), their boxes, weights and sides; the classes; the settings; optionally the model to start from; and upload links for the model's files.
  - Progress is reported by stage and epoch; then ready (scores and files) or failed.
  - `POST /jobs/:id/cancel` and `GET /health`.
- **No storage keys:** it reads images through links and writes the model through the upload links it is given.
  - The installation's own services (the trainer, the built-in detector) get links signed for the store's address inside the installation (`serviceReadLink`, `serviceWriteLink` in api/files.ts). Browsers and an organisation's outside engines get the public ones.
  - A detection run counts the images its engine couldn't look at (`unread`). A run that could look at none has failed.
- **Training:**
  - Flips and brightness and contrast changes.
  - Images are drawn by their labels' weights.
  - An epoch is at least 320 images (`MIN_IMAGES_PER_EPOCH`): a small set is drawn again, so it still gets the steps a detector of this kind needs.
  - Scored on val after each epoch (AP at IoU 0.5 by class, and their mean). The best epoch is kept, and training stops early when val has not improved for a while (a quarter of the epochs, at least 10).
  - When val has no defects on it (a small set's can have none), a tenth of train is held back and scored instead (`valFrom` says so).
- **Scores:**
  - The best epoch is scored on val and on the held-out test: AP50 by class and its mean.
  - It also gives precision, recall and F1 at the confidence that does best on val. That confidence is the threshold detection will use, and test is scored at the same one.
- **Files:** `model.safetensors`, `config.json`, `preprocessor_config.json` and `metrics.json`, under `ai/models/<org>/<model>/`.

**Models** (functions/src/api/ai-models.ts; record `ai_models`):
- `POST /v1/orgs/:orgId/ai/models {trainingSetId, params?: {epochs 1–300 (50), batch 1–32 (4), imageSize 320|480|576|640|800 (576, the size RF-DETR medium learnt at)}}`. Administrators start it; it runs as work kind `train-model` (heavy, pool `ai`, so it takes turns with detection and 3D builds on the one GPU).
- `GET …/ai/models` lists the models with their scores (staff). `GET …/:id` returns one with its full scores and history. `DELETE` retires it.
- `POST /v1/ai/train/report` is where the trainer reports, checked by the model's own token.
- **Versions:** each model is a numbered version of its family, with the set (and set version) it learnt from. It starts from the family's latest ready model when the classes are the same (`startedFrom`), else from the COCO weights. A model is never learnt on from when it, or any model it learnt on from, had one of the new set's test images on its train or val side (for example after a fixed test set was made from images trained on before): the next one down is tried, else the COCO weights. Otherwise the new model would be scored on pictures it had already seen (2026-11-24).
- **Stage:** `candidate`. It is not used until an administrator chooses to use it (part 2c below).
- **Minimum:** a set needs at least 10 labels in train (`AI_MIN_TRAIN_LABELS`).
- **By itself:** a set made by itself (the organisation's threshold of corrections) is trained by itself. The trainer reports back to the API address saved with the learning setting, or `PLATFORM_API_URL`.
- **Cancelled or failed work:** cancelled from the jobs bar, or failed, the model is marked failed and its set says so (work/queue.ts `subjectEnded`; the same for training sets and detection runs).
- **On screen:** Admin › AI › Your models lists each version with its status (epoch by epoch while training), the set it learnt from, the model it started from, and its validation and test AP50. It also shows precision and recall at its confidence. A training set with enough labels has **Train a model**.

**Speed and quality** (2026-11-17, an RTX 4060, made-up thermal pictures of module rows with bright hot spots and diode stripes; 31 train images, 138 labels):
- **Speed:** about 0.3 s a step at 640 px with batches of 8. 15 epochs of 40 batches took 3 minutes.
- **v1, from the COCO weights:** test AP50 57 % (hot spot 63 %, diode 51 %).
- **v2:** 2 more epochs starting from v1 reached 94 %.
- These are made-up pictures. Real accuracy will show on reviewed customer data.

**With RF-DETR medium** (2026-11-18, the same machine and kind of made-up pictures; 30 train images, 132 labels):
- **Speed:** batches of 4 at 576 px; 12 epochs of 320 images took about 4 minutes. A batch of 8 at 640 px needs 7.5 GB of the GPU, so 4 is the default.
- **v1, from the COCO weights:** test AP50 99.6 % (hot spot 99 %, diode 100 %), against RT-DETR's 57 %. **v2** reached 100 %.
- The same caution applies: these are made-up pictures.

**Tested by** dev/smoke/ai_models_smoke.py (22 checks).

## F4a, part 2c: using trained models (comparison, trials, approval)

**Stages** (`ai_models.stage`):
- `candidate`: trained, not used.
- `active`: the family's model in use, one at a time.
- `previous`: used before, kept to go back to.
- Every change is kept in the model's `history` (used, replaced, used again, stopped), with who and when.

**Compared on the same test images** (work kind `evaluate-model`, heavy, pool `ai`):
- When a candidate is ready and its family has a model in use with the same classes, the trainer scores the model in use on the candidate's held-out test images (`POST /evaluate` on services/ai-trainer, at its own validation-best confidence).
- `comparison` then holds both AP50s, by class, and the operating points.
- There is no comparison when none is in use, when the classes differ, or when the set has no test defects; `comparison.reason` says why. `POST …/ai/models/:id/compare` runs it again.

**Trials:**
- Every detection run, of any engine, also runs the family's candidate (the latest ready one newer than the model in use) on the same images, quietly. This is a shadow run: an `ai_runs` record with `shadow`, `trialOf` and `pairedRunId`, through the built-in detector.
- Its results go to storage (`ai/trials/<org>/<model>/<run>.json`) and are never shown as proposals.
- `GET …/ai/models/:id/trial` (functions/src/api/ai-trials.ts) scores it once reviewers have settled those images: every finding reviewed or accepted, or the image marked reviewed with none, and none of them images it learnt from.
- The candidate's detections and the engine in use's proposals are both scored against what reviewers confirmed, at IoU 0.5 by class. The engine in use's count includes its proposals that reviewers rejected (`ai_feedback` now keeps the run). Results are hits, false alarms, misses, precision, recall and F1.
- Reviewers start from the engine in use's proposals, which leans the comparison its way: a candidate that still does better is better.

**Using one:** `POST …/ai/models/:id/use {confirm?}` (administrators).
- A candidate must have been compared with the model in use first, when they can be compared. Otherwise the comparison is queued and the call answers 409.
- If the candidate scores lower on the same test images, `confirm: true` is needed. The screen asks first, and the history keeps that it was confirmed lower.
- The model in use becomes `previous`. Using a `previous` one again is going back, with no comparison needed.
- `POST …/:id/stop` stops using it: detection falls back to the first look.
- A model in use can't be retired.

**Detection with it:**
- Engine `builtin-trained` ("Your trained models") runs the family's model in use on the images of its capture, through the built-in detector. The detector service fetches the model's files by signed link, keeps the last few loaded (services/ai-detector/trained.py) and detects at the model's validation-best confidence. Segment Anything outlines each box.
- Proposals say the family and version (`ai.model`, `ai.version`) and `ai.modelId`.
- `GET /v1/inspections/:id/ai-models` lists the models in use and on trial for an inspection's kind of asset.

**On screen:**
- **Admin › AI › Your models:** an "in use" or "used before" chip; "Against the one in use" (the comparison, with a "lower" chip); **Trial** (its trial so far); **Use**, **Go back to this**, **Stop using**.
- **Review › Run AI:** "Your model: this image / this data set / all images", shown when a model is in use for the inspection's kind of asset.

**Tested by** dev/smoke/ai_promote_smoke.py, on made-up thermal pictures: two models trained, compared, trialled, used, gone back to and stopped.

## Levels: how good the AI is, on your own checked images (functions/src/api/ai-levels.ts, 2026-11-24)

The AI is not switched off until it is good enough: people correcting its proposals is how it learns. Instead each family says how good it is, measured on the organisation's own checked images, wherever the AI runs.

**Measured.** The family's engine in use (its model in use, else the built-in first look) looks at the images of the family's fixed test set (images a second person checked: ai-benchmarks.ts) as a quiet run (ai-detect.ts `startMeasureRuns`: shadow runs with a `measureId`, results in `ai/measures/`, never shown as proposals). It is scored on whole images against what people outlined there, on the asset only:

- **found**: of the defects people outlined, the share an AI proposal of the same class covers (any of it: the two boxes share at least a tenth of the smaller one);
- **right**: of the AI's proposals, the share that cover a defect of the same class.

So "found 50 %" means it pointed at half the defects a person marked: what a reviewer cares about. It is measured again by itself when the test set grows and when a model goes into use or stops, and by hand from Admin › AI › Levels. The trainer's AP50 (boxes matching at IoU 0.5, on tiles) stays the score models are compared on: it punishes area defects outlined as many small pieces (one photo of the Ivan set has about 150 rust specks), so it isn't what the levels use.

**The level**, against the organisation's bar (`organisations.ai.levels.bar`; default found 50 %, right 50 %, 20 checked images; administrators change it):

| Level | When | What it means |
|---|---|---|
| Not measured | no test set, fewer checked images than the bar asks, or measured with another engine than the one in use now | as Learning, and "check some photos to measure it" |
| Learning | measured, below the bar | runs only when someone starts it, unless an administrator turned on running on upload; its proposals are marked "For training" in Review |
| Assisting | measured, at or above the bar | proposals shown as usual, still waiting for review |

Run AI in Review says each capture's level and score; the finding panel marks a proposal of an AI below the bar "For training" (its tooltip says why). Clients never see levels: they see only findings people stood behind (docs/IDENTITY.md, "What clients see of findings").

**An AI proposal no one accepted** (an AI engine's, not a scan's measured temperatures: `functions/src/ai-pending.ts`, the same rule in `frontend/src/app/models/condition.ts`) is never counted in reports, exports, maps, asset summaries or condition until someone accepts or reviews it, at any level.

**Running on upload** (`organisations.ai.runOnUpload[family] = { on, by, at, reportBase }`, set per family on Admin › AI › Levels): a photo made ready (media/prepare.ts) asks for one "AI on new photos" job per inspection and capture (work kind `detect-upload`, waiting requests merged); it runs the engine in use on every photo of the family not yet looked at this way (`images.aiOnUpload`), as the person who uploaded them. It runs at any level once an administrator turns it on (the user's decision); a run that can't start leaves the photos unmarked.

    GET  /v1/orgs/:orgId/ai/levels                         each family's level, score, engine, running on upload; the bar: staff
    PUT  /v1/orgs/:orgId/ai/levels/bar                     { found, right, images }: administrators
    POST /v1/orgs/:orgId/ai/levels/:family/measure         measured again now: administrators
    PUT  /v1/orgs/:orgId/ai/levels/:family/run-on-upload   { on }: administrators
    GET  /v1/inspections/:id/ai-levels                     this inspection's families: its people

Checks: `dev/smoke/ai_levels_smoke.py` (the bar, scoring on planted results, the levels, the export without unaccepted proposals, running on upload end to end).

## F4a, part 2e: AI looks only at the asset (functions/src/ai-regions.ts)

The user's rule (2026-11-18): only the parts of an image that match the plan's components, or a 3D model's components, are processed, not the whole image. It holds for every kind of asset, in detection and training alike.

**Regions:** each image's are the asset's components in view, as outlines in its medium copy's pixels.
- **Plan** (done): an image placed on its plant's layout (`images.layout`) gets the layout's modules in view. This is the same projection Review draws, with the lens's distortion (`k1`) and the share of a module's width seen (`wf`).
- **3D model** (done): the asset's 3D model seen from each photo's camera (api/model-regions.ts, services/photogrammetry/model_regions.py).
  - A turbine's model is taken by its parts: blade-A, blade-B, blade-C, hub, nacelle, tower.
  - Any other model (a photogrammetry build, an uploaded model with its cameras) is taken as a whole.
  - Each photo is drawn small (256 pixels across): each part's triangles are filled, and a large mesh's vertices are splatted with the gaps closed. The cells are kept as rectangles in the medium copy's pixels.
  - It runs as work kind `model-regions` (light, pool `cameras`), queued with every findings placement (after a build, a camera import, photos placed on a turbine, or a nudge), and is kept as `models.regions3d` with its file `models-source/<id>/regions.json`.
  - A photo the model's cameras place but which shows none of it is left out. A photo with no camera is looked at whole.
  - The plan comes first: an image placed on a plant layout uses its modules.
  - A turbine model wins over a whole mesh (2026-11-19): a photogrammetry build holds the ground, trees and buildings around the asset too, so a photo a turbine model places is looked at on the turbine's parts only (none in view: not at all). A whole mesh is used only for photos no turbine model places. On the DTU Nordtank 2018 flight, merging both let the grass and shadows through.
- **Not placed:** the image is looked at whole, and the run counts it.
- **Placed with no component in view:** there is nothing of the asset to look at, so the image is left out.

**Detection** (api/ai-detect.ts):
- Each image goes with its regions (`images[].regions`, in the pixels of its `width`).
- The built-in detector masks everything off them (services/ai-detector/regions.py). The rest is filled with the regions' own median colour, with a 1.5 %-of-the-diagonal allowance for the placement's error.
- A detection off the regions is dropped by the platform too, whatever the engine did: its box's centre must be inside a region or within the allowance.
- Each run records `regions: {plan, model, whole, none}`, the number of images looked at within the plan, within a 3D model's parts, looked at whole, and left out.
- Trials (shadow runs) follow the same rule.

**Training** (api/ai-training.ts, services/ai-trainer):
- Each placed image of a set carries its regions in the COCO file.
- The trainer masks the rest exactly as detection does, so a model learns on what it is later shown.
- A reviewed label off the regions is left out (`skipped.offAsset`), as is an image with none of the asset in view (`skipped.noAsset`).
- The corrections count still compares every label, so leaving these out doesn't count as a change.
- Trials and comparisons score only what is on the asset.

**Tested by** dev/smoke/ai_regions_smoke.py, on a made-up layout and picture with hot spots on both halves and modules on the left half only:
- the placed picture's proposals are on the modules only;
- the same picture unplaced is looked at whole;
- one placed with no module in view is not sent;
- the training set keeps only the labels on modules. 6 checks.

dev/smoke/turbine_models_smoke.py covers the 3D side:
- a made-up turbine's 72 photos all show it, by part;
- the finding's photo shows blade B where the finding is;
- a detection run looks at all 72 photos within the turbine and none whole.

## The module classifier (F4a 2d): what was found (2026-11-23)

**Edition:** Community and Professional (public MIT data only).

A classifier for a solar module's thermal crop: what is wrong with it, if anything. Tried as a starting checker for
solar thermal, so an organisation has one before its own reviews train it. The experiments were offline, in the
trainer's image; their scripts are local, not in the repository.

- **Data:** InfraredSolarModules (Raptor Maps, MIT; 20,000 single-module crops, 24 x 40 px, 8-bit). Its classes map
  onto the solar profile:
  - Cell, Cell-Multi, Hot-Spot and Hot-Spot-Multi → hot spot;
  - Diode and Diode-Multi → bypass diode;
  - Offline-Module → module offline;
  - Shadowing → shading;
  - Soiling → soiling; Vegetation → vegetation;
  - No-Anomaly → not a defect;
  - Cracking left out (unreliable in thermal images).
- **On the data set** (a fifth held out): DINOv2-small fine-tuned end to end gets 86 % of classes right, finds 95 %
  of real defects and passes 90 % of clean modules. Frozen, with a linear layer on top (the checker's way), it gets
  69 %. Training takes two minutes on an RTX 4060.
- **On a real flight** (a customer's H20T set, local only; 1,013 modules, nearly all clean), trained on the data set
  alone, it flags 20–80 % of the clean modules as defective, whatever grey mapping is used. The data set's look (its
  camera, palette, noise) is not a site's.
- **With the site's own modules:** adding half the flight's modules that had no scan candidate as clean examples cut
  false flags on the other half to 3.9 % (0.6 % at 90 % sure), with no loss on the data set. Whether it still catches
  a site's real defects can't be told until a flight's candidates are reviewed.
- **Crops must be exactly one module:** a window around a candidate takes in ground and frames, which then look like
  shading or vegetation. So the PV scan now gives each candidate its module (`pv_scan.py` `module_of`: its row cut
  into modules by the frame period and where the frames fall; `candidate.module` {poly, box}, in map pixels; tested by
  `services/thermal/tests/test_pv_scan.py`). A plant layout's outlines are better where an image is placed on one.

Not yet in the product: the next step waits on a reviewed real flight to measure against.

## Relearning: find, then check (plan of 2026-11-19)

The platform does not train a detector to find everything in whole photos from a season's few dozen corrections. It
keeps what already finds candidates well, and learns to **check** them: for each candidate, on its crop, is it real, and
if so, what is it. Every review decision is then a clean example on exactly the patch in question (confirmed: yes;
reclassified: yes, as that class; marked wrong: no, with why). The same loop for every industry; what finds the
candidates differs by pack:

| Pack, capture | Candidates from | The checker learns |
|---|---|---|
| Solar, thermal | the PV thermography scan (modules on the layout, ΔT, pattern) | a real hot cell or a frame, clamp, ground, reflection; its type |
| Solar, visual | every module on the layout, as a crop (zero-shot cannot find these: see above) | clean, soiling, breakage, vegetation... per module |
| Wind, blades | zero-shot on the blade parts; zones along each blade from the turbine model | erosion stage, crack, damage per zone; change in the same zone between visits (the timeline) |
| Towers, jackets, offshore steel | fixed patches on the structure | the share corroded or coated, and how badly |
| Subsea | frames of the ROV video, in patches | marine growth, scour, damage (its own pictures: turbid water, artificial light) |
| No layout or model | zero-shot on the asset's parts | real or not, its type |

Built once, for all packs, in this order:

1. **Step 1 (done):** what "reviewed" means, and why a proposal is wrong.
   - An image reviewed (or checked) has every defect on it marked. Training takes "nothing here" examples only from such images (`complete` in the set); an image not complete gives its labels only.
   - Marking a proposal wrong asks why, in one tap (optional; `REJECT_REASONS`, `functions/src/ai-feedback.ts`):
     - not a defect (a shadow; ground, grass or road; a reflection; a frame, clamp or structure; something else): a hard negative on its image (`hardNegatives`), the trainer's "nothing here" tiles first;
     - real but too minor: an area left out of training (`ignore`, blanked), never "nothing here";
     - a duplicate: nothing.
   - A wrong class or outline is not "wrong": changed in place, it is a label of what it is.
   - The reviewer may add a note (kept for people and audit; not read by training).
   - Trainer: `services/ai-trainer/trainer.py` `items_of`, tested by `services/ai-trainer/tests/test_items.py`.
2. **Learning between training runs (done; `functions/src/ai-calibration.ts`, Admin › AI › Your models › Learnt from your reviews, `dev/smoke/ai_calibration_smoke.py`):** the built-in detector adjusted per organisation, family and class from its reviewers' decisions, with no model trained.
   - **The floor** (confidence below which proposals are dropped): raised where most proposals are marked wrong, to the lowest confidence above which at least half were right (to 0.6 when none is); lowered a step under the lowest seen where nearly all near the floor were right (never more than 0.1 under the starting floor); unchanged with fewer than 8 decisions.
   - **A fair picture first:** reviewers mark wrong ones and leave the right. A proposal still standing on an image marked reviewed counts as right, and a class is adjusted only once at least 3 decisions are confirmations or made on reviewed images; until then it stays as it starts, and says so.
   - **Background learnt:** a reason given for at least 5 and a fifth of a family's rejections (shadows, ground, reflections, frames) adds its phrases as background for that capture, except one a class of the pack is looked for by.
   - **Only the phrases in use:** decisions count only on runs started since the pack's phrases last changed (`PROMPTS_SINCE`, `functions/src/ai-prompts.ts`: change it with them).
   - A run records what it sent (`ai_runs.calibration`); an organisation can turn it off.
3. **The checker (built; `functions/src/api/ai-checkers.ts`, `services/ai-trainer/checker.py`, Admin › AI › Your models › Checkers, `dev/smoke/ai_checker_smoke.py`):** per organisation and family, learnt from its reviewers' decisions on candidates (scans' and the AI's), then run on every new scan's and AI run's candidates; each finding keeps its verdict (`finding.check`: how likely real, what class, which checker), shown in its panel. It removes nothing.
   - **Examples:** real: a candidate reviewed, checked or accepted (its class as it is now, so a reclassified one teaches its right class), or left standing on an image marked reviewed; not: one marked wrong as not a defect (half weight when no reason was given); too minor or a duplicate: none. At least 10 of each.
   - **What it sees:** the candidate's crop with its surroundings (thermal: from the temperature map, in degrees above the image's reference; visual: from the original), described by DINOv2-small (Meta, Apache-2.0; in the provenance table), with what the scan measured (ΔT, size, pattern, views); a class-balanced softmax regression on top, stored as plain numbers (`checker.npz`).
   - **Scored before use:** 5-fold cross-validation on the decisions (share right; real ones found; not-defects told apart), shown with each version; the latest ready version is used; one can be retired.
   - **Tested** on made-up thermal maps: hot spots against frame lines with the same measurements (only the crops tell them apart): 12 of 12 new candidates right.
   - **Fixed candidates on visual images (built; `zonesOf`, `dev/smoke/ai_zones_smoke.py`):** every module wholly in view of an image placed on the plant layout (solar visual, where the zero-shot AI can't find the defects), else patches along each part a 3D model places in the image (a blade along its main axis, a tower; squares about the part's width). Learnt from: a finding on one is that module or patch, real, as its class; the modules and patches with no finding on images marked reviewed, not a defect (half weight, 6 an image). Checked: on images not yet reviewed, each module or patch with no finding on it; those the checker is at least 70 % sure of filed as proposals (origin `checker`) to confirm or mark wrong, never twice on one. Run after scans and AI runs, or from Run AI › Checker.
   - **Tested** on made-up photos: 14 reviewed photos of 63 modules, two soiled on each; on 3 new photos it filed 5 of the 6 soiled modules and 3 of 366 clean ones.
4. **Review order by doubt (done; Review's list › "To review", `review-navigator` `doubtGroups`, `dev/smoke/review_doubt_smoke.py`):** the images not yet reviewed in the order that teaches the checker most.
   - **Most in doubt first:** images whose undecided candidates (a scan's or the AI's) the checker is least sure of (doubt 1 at an even chance, 0 when it is certain either way), each kind (class) in turn so the queue mixes them.
   - **Not checked yet:** images whose candidates have no verdict yet (no checker for them), the weakest first (lowest AI confidence or ΔT: the most uncertain), kinds in turn.
   - **Nothing to decide:** to confirm clean; **Reviewed:** last. Next, previous and "Mark reviewed, next" follow the order.
5. **A fixed test set per family (done; `functions/src/api/ai-benchmarks.ts`, Admin › AI › Your models › Test sets, `dev/smoke/ai_checker_smoke.py`):** images a second person checked (Review › Checked), frozen by version, never trained on.
   - **Models:** a training set puts the test set's images on its test side and nothing else there (the others train 85 %, val 15 %), so every candidate model is compared with the one in use on the same images; using one that scores lower still needs confirming (as before). Models trained before the test set was made may have learnt from some of its images.
   - **Checkers:** never learn from the test set's candidates; each new one is scored on them (with at least 3 real and 3 not) and put in use only when it is right more often there than the one in use (on the same version); otherwise it is kept, not in use, saying why; an administrator can use it anyway, confirming. Without a test set a new checker is used on its cross-validation, and says so.
   - **Grown** with images checked since: a new version (scores on different versions don't compare); the family's checkers are scored on it again.
