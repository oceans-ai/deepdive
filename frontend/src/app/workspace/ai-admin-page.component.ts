import { ChangeDetectionStrategy, Component, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { FeaturesService } from '../services/features.service';

/**
 * Admin › AI (the AI plan, step F1; docs/AI.md): the AI engines the organisation can use (the installation's own, and
 * its own detectors, classifiers and language models, hosted or self-hosted, with their keys sealed); whether its
 * reviewed findings may train the shared base model (off unless an administrator turns it on); and how its defect
 * classes map to the shared catalogue (classes that map can be pooled; others stay in its own models).
 */
@Component({
  selector: 'app-ai-admin-page',
  template: `
    <div class="ai">
      <app-crumbs [trail]="[{ label: 'Admin', link: '/dashboard/admin' }, { label: 'AI' }]"></app-crumbs>
      <h1>AI</h1>
      <p class="sub">The engines that propose findings, your own models and what they learn from, your rules and alerts, and what you share. Every finding an
        engine proposes says which engine, model and version; every correction your reviewers make is kept to learn from.</p>
      @if (!canChange) { <p class="sub">Your administrators change these.</p> }

      <nav class="ai__tabs" role="tablist" aria-label="AI settings" data-part="ai-tabs">
        @for (t of tabs; track t.key) {
          <button type="button" role="tab" [attr.aria-selected]="tab === t.key" [class.on]="tab === t.key" (click)="setTab(t.key)" [attr.data-tab]="t.key" [title]="t.hint">{{ t.label }}</button>
        }
      </nav>

      @if (tab === 'engines') {
        <section class="ai__sec" data-part="ai-engines">
          <div class="ai__head"><h2>Engines</h2><span class="spacer"></span>
            @if (canChange && !editing) { <button type="button" class="link" (click)="startEngine()" data-act="ai-engine-add">Add an engine</button> }</div>
          <table class="ai__table">
            <thead><tr><th>Engine</th><th>Kind</th><th>Where</th><th>Key</th><th>Status</th><th></th></tr></thead>
            <tbody>
              @for (e of engines; track e.id) {
                <tr [attr.data-engine]="e.id">
                  <td><b>{{ e.name }}</b>@if (e.model) { <span class="muted"> · {{ e.model }}</span> }@if (e.builtIn) { <span class="chip">built in</span> }</td>
                  <td>{{ kindText(e.kind) }}</td>
                  <td class="muted">{{ e.builtIn ? 'this installation' : e.endpoint }}</td>
                  <td class="muted">{{ e.auth?.type === 'none' || !e.auth ? '—' : (e.auth.type === 'bearer' ? 'bearer ' : e.auth.header + ' ') + (e.auth.hint || '') }}</td>
                  <td>{{ e.builtIn ? e.status : (e.enabled ? (checks[e.id] || 'on') : 'off') }}</td>
                  <td class="acts">@if (!e.builtIn && canChange) {
                    <button type="button" class="link" (click)="check(e)" [attr.data-act]="'ai-engine-check'">Check</button>
                    <button type="button" class="link" (click)="startEngine(e)">Change</button>
                    <button type="button" class="link warn" (click)="remove(e)">Remove</button>
                  }</td>
                </tr>
              }
            </tbody>
          </table>
          @if (editing) {
            <div class="ai__form" data-part="ai-engine-form">
              <div class="row">
                <label>Name <input class="field" [(ngModel)]="editing.name" data-field="ai-name"></label>
                <label>Kind <select class="field" [(ngModel)]="editing.kind" data-field="ai-kind">
                  <option value="detector">Detector (finds defects in images)</option><option value="classifier">Classifier (sorts findings)</option>
                  <option value="llm">Language model (the standards assistant)</option></select></label>
              </div>
              <div class="row">
                <label class="wide">Address <input class="field wide" [(ngModel)]="editing.endpoint" placeholder="https://ai.example.com/v1" data-field="ai-endpoint"></label>
                @if (editing.kind === 'llm') { <label>Model <input class="field" [(ngModel)]="editing.model" placeholder="e.g. qwen2.5-14b-instruct" data-field="ai-model"></label> }
              </div>
              <div class="row">
                <label>Key <select class="field" [(ngModel)]="editing.authType" data-field="ai-auth"><option value="none">None</option><option value="bearer">Bearer token</option><option value="header">In a header</option></select></label>
                @if (editing.authType === 'header') { <label>Header <input class="field" [(ngModel)]="editing.header" placeholder="x-api-key"></label> }
                @if (editing.authType !== 'none') { <label>Key <input class="field" type="password" autocomplete="off" [(ngModel)]="editing.secret" [placeholder]="editing.hint ? 'kept (' + editing.hint + '); type to replace' : ''" data-field="ai-secret"></label> }
                <label class="chk"><input type="checkbox" [(ngModel)]="editing.enabled"> On</label>
              </div>
              <p class="hint">{{ editing.kind === 'llm' ? 'Any service with the OpenAI-compatible chat API: a self-hosted model (vLLM, Ollama, LM Studio) or a hosted one.' : 'A service with the platform\\'s detector contract (docs/AI.md): it receives images and returns the defects it finds, with their classes and outlines.' }}
                Keys are sealed when saved and never shown again.</p>
              <div class="row"><span class="spacer"></span>
                <button type="button" class="link" (click)="editing = null">Cancel</button>
                <button type="button" class="save" [disabled]="saving || !editing.name || !editing.endpoint" (click)="saveEngine()" data-act="ai-engine-save">Save</button></div>
            </div>
          }
        </section>

        <section class="ai__sec" data-part="ai-origins">
          <h2>Where the models come from</h2>
          <p class="hint">Every model runs inside this installation, offline: images and findings are never sent to the models' makers. Your own models are trained here,
            on your reviewed findings only, and belong to you.</p>
          @if (provenance.length) {
            <table class="ai__table">
              <thead><tr><th>What it does</th><th>Model</th><th>Made by</th><th>Licence</th><th>Trained on</th></tr></thead>
              <tbody>
                @for (p of provenance; track p.role) {
                  <tr [attr.data-origin]="p.id">
                    <td>{{ p.role }}</td>
                    <td><a [href]="p.url" target="_blank" rel="noopener">{{ p.name }}</a>@for (q of p.parts || []; track q.id) {<div class="muted" [title]="q.maker + ', ' + q.country + ' · ' + q.licence + ' · ' + q.data">+ {{ q.name }}</div>}</td>
                    <td>{{ p.maker }}<div class="muted">{{ p.country }}</div></td>
                    <td>@if (p.known) { {{ p.licence }}@if (p.commercialUse) { <div class="muted">commercial use allowed</div> } } @else { <span class="chip warn" title="This installation uses a model that is not on the record: check its licence and origin">not on the record</span> }</td>
                    <td class="muted ai__data" [title]="p.data">{{ p.data }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </section>
      }
      @if (tab === 'models') {
        <!-- training readiness (every edition; decided 2026-12-01): counts only, nothing is trained here -->
        <section class="ai__sec" data-part="ai-readiness">
          <div class="ai__head"><h2>Ready to train on your own data?</h2><span class="spacer"></span>
            <button type="button" class="link" (click)="loadReadiness()" data-act="ai-readiness-refresh">Refresh</button></div>
          <p class="hint">How your reviewed findings compare with what training a model of your own needs, kind by kind of asset and capture. It counts what is
            already here; nothing is trained and nothing leaves this installation. <b>Ready</b> is the minimum to train on; <b>good for a pilot</b> is where a
            model usually starts to help.</p>
          @if (readiness && !readiness.families.length) { <p class="hint" data-part="ai-readiness-none">Nothing reviewed yet: review the AI's proposals and mark findings in Review, and this fills up.</p> }
          @for (f of readiness?.families || []; track f.family) {
            <div class="rd" [attr.data-family]="f.family" [attr.data-ready]="f.ready">
              <div class="rd__head"><b>{{ familyName(f.pack ? f : famOf(f.family)) }}</b>
                <span class="rd__state" [class.ok]="f.ready" [class.good]="f.good" data-part="rd-model">{{ f.good ? 'Good for a pilot' : f.ready ? 'Ready for a model' : 'Model: not yet' }}</span>
                <span class="rd__state" [class.ok]="f.readyChecker" data-part="rd-checker">{{ f.readyChecker ? 'Ready for a checker' : 'Checker: not yet' }}</span>
                @if (f.classes?.length) { <span class="muted"> · {{ readyClasses(f) }}</span> }</div>
              <div class="rd__bars">
                @for (m of readinessMeasures; track m.key) {
                  <div class="rd__bar" [attr.data-measure]="m.key" [title]="m.hint">
                    <span class="rd__lbl">{{ m.label }}</span>
                    <span class="rd__track"><span class="rd__fill" [class.ok]="f.have[m.key] >= readiness.minimum[m.key]"
                      [style.width.%]="barPct(f.have[m.key], readiness.pilot[m.key])"></span>
                      <span class="rd__min" [style.left.%]="barPct(readiness.minimum[m.key], readiness.pilot[m.key])" title="The minimum"></span></span>
                    <span class="rd__n">{{ f.have[m.key] }} <span class="muted">/ {{ readiness.minimum[m.key] }}</span></span>
                  </div>
                }
              </div>
              @if (f.missing.length) { <p class="hint" data-part="ai-readiness-missing">For a model: {{ f.missing.join('; ') }}.</p> }
              @if (f.missingChecker.length) { <p class="hint" data-part="ai-readiness-missing-checker">For a checker: {{ f.missingChecker.join('; ') }}.</p> }
              @if (f.ready || f.readyChecker) {
                <p class="hint rd__next" data-part="ai-readiness-next">Enough to train {{ f.ready && f.readyChecker ? 'a model and a checker' : f.ready ? 'a model' : 'a checker' }} of your own on.
                  @if (f.readyChecker) { Learn its checker under <b>Checkers</b> below{{ checkerAllLocked ? ' (one kind of data on this edition)' : '' }}. }
                  @if (f.ready) {
                    @if (aiLocked) { A model of your own: a training pilot is run with you by Oceans.ai; ask your operator. }
                    @else { Train one under <b>Training data</b> below, or ask your operator about a training pilot run with you by Oceans.ai. }
                  }</p>
              }
            </div>
          }
        </section>
        @if (aiLocked) {
          <section class="ai__sec" data-part="ai-locked">
            <dd-upsell feature="ai-training"></dd-upsell>
          </section>
        }
        @if (true) {
        <!-- learning between training runs (functions/src/ai-calibration.ts): what the built-in detector took from the reviews -->
        <section class="ai__sec" data-part="ai-calibration">
          <div class="ai__head"><h2>Learnt from your reviews</h2><span class="spacer"></span>
            <button type="button" class="link" (click)="loadCalibration()" data-act="ai-calibration-refresh">Refresh</button></div>
          <p class="hint">Between trainings, the built-in AI adjusts itself to your reviewers' decisions on its proposals, with no model trained: a class whose proposals
            are mostly marked wrong is shown only when it is surer (its floor raised, at most to {{ calibration?.settings?.CAP }}); one whose proposals are nearly all right
            looks a little further. Where reviewers keep saying it boxed shadows, ground, reflections or frames, it learns to drop those. Proposals left standing on an
            image marked reviewed count as right. It adjusts a class after {{ calibration?.settings?.MIN_DECISIONS }} decisions, with some confirmed.</p>
          @if (calibration) {
            <label class="chk" data-part="ai-calibration-on"><input type="checkbox" [ngModel]="calibration.on" (ngModelChange)="setCalibration($event)" [disabled]="!canChange || saving"
              data-field="calibrate"> Adjust the built-in AI from our reviews</label>
            @if (calibration.on && !calFamilies.length) { <p class="hint">No decisions on the built-in AI's proposals yet.</p> }
            @for (f of calFamilies; track f.key) {
              <h3 class="ai__sub" [attr.data-family]="f.key">{{ familyName(f) }}
                <span class="muted">· {{ f.rejected }} marked wrong@if (f.reasonText) {: {{ f.reasonText }}}</span></h3>
              @if (f.background.length) { <p class="hint" data-part="ai-calibration-bg">Learnt to drop: {{ f.background.join(', ') }}</p> }
              <table class="ai__table">
                <thead><tr><th>Class</th><th>Right</th><th>Floor</th><th>Why</th></tr></thead>
                <tbody>
                  @for (c of f.classes; track c.key) {
                    <tr [attr.data-class]="c.key">
                      <td>{{ className(c.key) }}</td><td>{{ c.right }} of {{ c.decisions }}</td>
                      <td>@if (c.floor !== c.base) { <s class="muted">{{ c.base }}</s> → <b>{{ c.floor }}</b> } @else { {{ c.base }} }</td>
                      <td class="muted">{{ c.why }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            }
          }
        </section>
        }
        <!-- how good each family's AI is on your checked images (functions/src/api/ai-levels.ts) -->
        <section class="ai__sec" data-part="ai-levels">
          <div class="ai__head"><h2>Levels</h2><span class="spacer"></span>
            <button type="button" class="link" (click)="loadLevels()" data-act="ai-levels-refresh">Refresh</button></div>
          <p class="hint">How good the AI in use is (your model, else the first look), measured on each family's test set: <b>found</b>, the share of the defects
            people outlined that an AI proposal of the same class covers; <b>right</b>, the share of its proposals that cover one. Below the bar it is
            <b>Learning</b>: it runs only when someone starts it (unless running on upload is on) and its proposals are marked for training. At the bar it is
            <b>Assisting</b>. Either way, an AI proposal counts in reports and condition only once someone accepts it. Running on upload, set here, makes it look at
            new photos by itself at any level.</p>
          @if (levels) {
            <div class="ai__bar" data-part="ai-level-bar">
              <span>Bar: found at least</span>
              <input type="number" min="0" max="100" [(ngModel)]="bar.found" [disabled]="!canChange" aria-label="Found at least (%)" data-field="bar-found"> %,
              <span>right at least</span>
              <input type="number" min="0" max="100" [(ngModel)]="bar.right" [disabled]="!canChange" aria-label="Right at least (%)" data-field="bar-right"> %,
              <span>on at least</span>
              <input type="number" min="1" [(ngModel)]="bar.images" [disabled]="!canChange" aria-label="Checked images at least" data-field="bar-images"> checked images
              @if (canChange) { <button type="button" class="link" (click)="saveBar()" data-act="ai-bar-save">Save</button> }
            </div>
            @if (!levels.families.length) { <p class="hint">Nothing measured yet: a family is measured once it has a test set.</p> }
            @if (levels.families.length) {
              <table class="ai__table">
                <thead><tr><th>Family</th><th>Level</th><th>Found</th><th>Right</th><th>On</th><th>Engine</th><th title="The AI in use looks at new photos by itself">Runs on upload</th><th></th></tr></thead>
                <tbody>
                  @for (l of levels.families; track l.family) {
                    <tr [attr.data-level-family]="l.family">
                      <td><b>{{ familyName(famOf(l.family)) }}</b></td>
                      <td><span class="ai__level ai__level--{{ l.level }}" [title]="l.why">{{ levelWord[l.level] }}</span>
                        @if (l.level !== 'assisting') { <span class="muted"> · {{ l.why }}</span> }</td>
                      <td>{{ pct(l.score?.found) }}</td>
                      <td>{{ pct(l.score?.right) }}</td>
                      <td>@if (l.score) { {{ l.score.images }} images, {{ l.score.defects }} defects, {{ l.score.proposals }} proposals } @else { <span class="muted">–</span> }</td>
                      <td>{{ l.status === 'measuring' ? 'Being measured…' : engineName(l.engine) }}</td>
                      <td><label class="ai__onup" [title]="l.level === 'assisting' ? 'Look at new photos by itself' : 'Below the bar: its proposals stay marked for training'">
                        <input type="checkbox" [checked]="l.runOnUpload" [disabled]="!canChange" (change)="setRunOnUpload(l, $any($event.target).checked)"
                          [attr.data-run-on-upload]="l.family"> {{ l.runOnUpload ? 'On' : 'Off' }}</label></td>
                      <td class="acts">@if (canChange && l.testSet && l.status !== 'measuring') {
                        <button type="button" class="link" (click)="measure(l)" data-act="ai-level-measure">Measure again</button> }</td>
                    </tr>
                  }
                </tbody>
              </table>
            }
          }
        </section>
        <!-- what maintenance found where findings were (functions/src/api/maintenance.ts, ai-levels.ts field-outcomes) -->
        @if (field?.length) {
          <section class="ai__sec" data-part="ai-field-outcomes">
            <div class="ai__head"><h2>What maintenance found</h2></div>
            <p class="hint">Where a recommended job was done, what was found on site: the strongest check there is. A defect repaired, replaced or worse than
              reported was real (a training label as good as a second person's check); where no defect was found, the finding is no longer a label and
              its patch teaches the AI "not a defect".</p>
            <table class="ai__table">
              <thead><tr><th>Class</th><th>AI's findings</th><th>Right on site</th><th>People's findings</th><th>Right on site</th></tr></thead>
              <tbody>
                @for (c of field; track c.classKey) {
                  <tr [attr.data-field-class]="c.classKey">
                    <td><b>{{ c.name }}</b></td>
                    <td>{{ outcomeText(c.ai) }}</td><td>{{ pct(c.aiRight) }}</td>
                    <td>{{ outcomeText(c.person) }}</td><td>{{ pct(c.personRight) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </section>
        }
        @if (!relLocked) {
        <!-- fixed test sets (functions/src/api/ai-benchmarks.ts): images checked by a second person, never trained on -->
        <section class="ai__sec" data-part="ai-test-sets">
          <div class="ai__head"><h2>Test sets</h2><span class="spacer"></span>
            <button type="button" class="link" (click)="loadTestSets()" data-act="ai-test-sets-refresh">Refresh</button></div>
          <p class="hint">Each family's yardstick: images a second person checked (Review › Checked), frozen, never trained on. Every new model and checker is scored on
            the same test set, and put in use only when it beats the one in use there. Growing it with images checked since makes a new version: scores on different
            versions don't compare. Models trained before a test set was made may have learnt from some of its images.</p>
          @if (testSets && !testSets.families.length) { <p class="hint">No image checked by a second person yet.</p> }
          @if (testSets?.families.length) {
            <table class="ai__table">
              <thead><tr><th>Family</th><th>Test set</th><th>Checked, not in it yet</th><th></th></tr></thead>
              <tbody>
                @for (f of testSets.families; track f.family) {
                  <tr [attr.data-family]="f.family">
                    <td><b>{{ familyName(famOf(f.family)) }}</b></td>
                    <td>@if (f.testSet; as t) { v{{ t.version }} · {{ t.images }} images } @else { <span class="muted">none yet</span> }</td>
                    <td>{{ f.notYetIn }}</td>
                    <td class="acts">@if (canChange && f.notYetIn) { <button type="button" class="link" (click)="makeTestSet(f)" data-act="ai-test-set-make">
                      {{ f.testSet ? 'Add them (v' + (f.testSet.version + 1) + ')' : 'Make the test set' }}</button> }</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </section>
        }
        @if (true) {
        @if (relLocked) { <section class="ai__sec" data-part="ai-test-sets-locked"><dd-upsell feature="ai-relearning"></dd-upsell></section> }
        <!-- the checker (functions/src/api/ai-checkers.ts): is each candidate real, learnt from the decisions on candidates -->
        <section class="ai__sec" data-part="ai-checkers">
          <div class="ai__head"><h2>Checkers</h2><span class="spacer"></span>
            <button type="button" class="link" (click)="loadCheckers()" data-act="ai-checkers-refresh">Refresh</button></div>
          <p class="hint">A checker looks at each candidate a scan or the AI finds, on its own crop, and says how likely it is to be real and what it is. It learns from
            your reviewers' decisions on exactly those candidates: confirmed, reviewed or reclassified ones (and those left standing on images marked reviewed) are real;
            those marked wrong as not a defect are not. It needs {{ checkers?.minEach }} of each; its score is measured on decisions it did not learn from (5-fold
            cross-validation). It removes nothing: every candidate gets its verdict, for reviewers to see and sort by.</p>
          @if (checkerAllLocked) {
            <p class="hint" data-part="ai-checker-one">On this edition: a checker for one kind of data (the first one you learn). It learns on this installation's own
              processor: no graphics card needed, just a little more time.</p>
            <dd-upsell feature="ai-checker-all"></dd-upsell>
          }
          @if (checkers && !checkers.families.length) { <p class="hint">No decisions on candidates yet.</p> }
          @if (checkers?.families.length) {
            <table class="ai__table">
              <thead><tr><th>Family</th><th>Real</th><th>Not a defect</th><th>In use</th><th></th></tr></thead>
              <tbody>
                @for (f of checkers.families; track f.family) {
                  <tr [attr.data-family]="f.family">
                    <td><b>{{ familyName(famOf(f.family)) }}</b></td>
                    <td [title]="classesText(f.classes)">{{ f.real }}</td><td>{{ f.notReal }}</td>
                    <td>@if (checkerInUseOf(f.family); as c) { v{{ c.version }} · {{ pct(c.metrics?.accuracy) }} right, real ones found {{ pct(c.metrics?.realRecall) }},
                      not-defects told apart {{ pct(c.metrics?.notRecall) }} } @else { <span class="muted">none yet</span> }</td>
                    <td class="acts">@if (canChange) {
                      <button type="button" class="link" [disabled]="f.real < checkers.minEach || f.notReal < checkers.minEach || learning[f.family]" (click)="learnChecker(f.family)"
                        [title]="f.real < checkers.minEach || f.notReal < checkers.minEach ? 'Needs ' + checkers.minEach + ' of each' : 'Learn a new version from the decisions as they are now'"
                        data-act="ai-checker-learn">Learn a checker</button> }</td>
                  </tr>
                }
              </tbody>
            </table>
            @for (c of checkers.checkers; track c.id) {
              <p class="hint ai__ck" [attr.data-checker]="c.id">{{ familyName(famOf(c.family)) }} v{{ c.version }} · {{ c.status }}{{ c.retired ? ' · retired' : '' }}
                @if (c.error) { · {{ c.error }} }
                @if (c.metrics) { · learnt from {{ c.metrics.examples }} ({{ c.metrics.real }} real, {{ c.metrics.notReal }} not) }
                @if (c.bench) { · test set v{{ c.bench.version }}: {{ pct(c.bench.accuracy) }} right }
                @if (c.status === 'ready' && !c.retired) { · <b>{{ c.inUse ? 'in use' : 'not in use' }}</b> }
                @if (c.why) { <span class="muted"> ({{ c.why }})</span> }
                @if (canChange && c.status === 'ready' && !c.retired && !c.inUse) { <button type="button" class="link" (click)="useChecker(c)" data-act="ai-checker-use">Use it</button> }
                @if (canChange && c.status === 'ready' && !c.retired) { <button type="button" class="link" (click)="retireChecker(c)" data-act="ai-checker-retire">Retire</button> }</p>
            }
          }
        </section>
        }
        @if (!aiLocked) {
        <section class="ai__sec" data-part="ai-training">
          <div class="ai__head"><h2>Training data</h2><span class="spacer"></span>
            <button type="button" class="link" (click)="loadTraining()" data-act="ai-training-refresh">Refresh</button></div>
          <p class="hint">What your reviewers have confirmed, by kind of asset and capture: the labels your own models are trained on. Only findings reviewed, checked or
            accepted count; an image with one still waiting is left out until it is reviewed. An image marked reviewed with nothing on it teaches what is not a defect.
            A set keeps each image on the same side (train, val or the held-out test) in every version, so a model is never scored on what it learnt from.</p>
          @if (training?.learning; as l) {
            <div class="row" data-part="ai-learning">
              <label class="chk"><input type="checkbox" [(ngModel)]="l.auto" [disabled]="!canChange" data-field="learn-auto"> Learn by itself</label>
              <label>once a family has <input class="field num" type="number" min="1" step="1" [(ngModel)]="l.minCorrections" [disabled]="!canChange || !l.auto" data-field="learn-min">
                corrections since its last set (findings newly reviewed or accepted, changed after review, or AI proposals rejected)</label>
              @if (canChange) { <button type="button" class="save" [disabled]="saving" (click)="saveLearning()" data-act="learn-save">Save</button> }
            </div>
          }
          @if (training && !training.families.length) { <p class="hint" data-part="ai-training-none">No reviewed findings yet: mark images and findings reviewed in Review.</p> }
          @if (training?.families.length) {
            <table class="ai__table">
              <thead><tr><th>Family</th><th>Images</th><th>Labels</th><th>Classes</th><th>Corrections since the last set</th><th>Left out</th><th></th></tr></thead>
              <tbody>
                @for (f of training.families; track f.family) {
                  <tr [attr.data-family]="f.family">
                    <td><b>{{ familyName(f) }}</b></td><td>{{ f.images }}</td><td>{{ f.labels }}</td>
                    <td class="classes">@for (c of f.classes; track c.key) { <span class="chip" [title]="c.key">{{ c.name }} {{ c.labels }}</span> }
                      @if (!f.classes.length) { <span class="muted">clean examples only</span> }</td>
                    <td data-part="ai-corrections" [title]="correctionsTip(f)">{{ f.corrections?.total || 0 }}@if (training.learning?.auto) { <span class="muted"> of {{ training.learning.minCorrections }}</span> }
                      @if (f.corrections?.since) { <span class="muted"> · since v{{ f.corrections.since.version }}</span> } @else { <span class="muted"> · no set yet</span> }</td>
                    <td class="muted" [title]="'Images with findings still waiting for review: ' + (f.skipped?.waiting || 0) + '; images with a defect marked as a line or point (no outline): ' + (f.skipped?.shape || 0)">
                      {{ (f.skipped?.waiting || 0) + (f.skipped?.shape || 0) }}</td>
                    <td class="acts">@if (canChange) { <button type="button" class="link" [disabled]="building[f.family]" (click)="makeSet(f)" data-act="ai-training-make">Make a training set</button> }</td>
                  </tr>
                }
              </tbody>
            </table>
          }
          @if (training?.sets.length) {
            <h3>Training sets</h3>
            <table class="ai__table" data-part="ai-training-sets">
              <thead><tr><th>Family</th><th>Version</th><th>Status</th><th>Images (train · val · test)</th><th>Labels</th><th>Shared training</th><th>Made</th><th></th></tr></thead>
              <tbody>
                @for (s of training.sets; track s.id) {
                  <tr [attr.data-set]="s.id" [class.retired]="s.status === 'retired'">
                    <td>{{ familyName(s) }}</td><td>v{{ s.version }}</td>
                    <td>{{ s.status }}@if (s.trigger === 'auto') { <span class="chip" [title]="'Made by itself after ' + s.corrections + ' corrections'">by itself</span> }@if (s.error) { <span class="muted"> · {{ s.error }}</span> }</td>
                    <td>@if (s.counts) { {{ s.counts.images }} <span class="muted">({{ s.counts.splits.train.images }} · {{ s.counts.splits.val.images }} · {{ s.counts.splits.test.images }})</span> }</td>
                    <td>{{ s.counts?.labels ?? '' }}</td>
                    <td class="muted">{{ s.consent?.sharedTraining ? 'agreed when made' : 'own models only' }}</td>
                    <td class="muted">{{ when(s.builtAt || s.createdAt) }}</td>
                    <td class="acts">@if (canChange && s.status === 'ready') {
                      @if (modelsInfo?.trainer && (s.counts?.splits?.train?.labels || 0) >= (modelsInfo?.minTrainLabels || 10)) {
                        <button type="button" class="link" [disabled]="trainingNow[s.family]" (click)="train(s)" data-act="ai-train">Train a model</button> }
                      <button type="button" class="link" (click)="download(s)" data-act="ai-training-download">COCO file</button>
                      <button type="button" class="link warn" (click)="retire(s)" data-act="ai-training-retire">Retire</button> }</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </section>
        }

        @if (!aiLocked) {
        <section class="ai__sec" data-part="ai-models">
          <div class="ai__head"><h2>Your models</h2><span class="spacer"></span>
            <button type="button" class="link" (click)="loadModels()" data-act="ai-models-refresh">Refresh</button></div>
          <p class="hint">Detectors trained on your training sets, each a version of its family. Scores are AP50 (how well it finds and outlines defects, 0 to 100 %) on the
            validation images and on the held-out test images it never learnt from; precision and recall are at the confidence that did best on validation. A new model is a
            candidate: it is compared with the one in use on the same test images, and tried quietly beside each detection run, but it is not used in Review until an
            administrator chooses <b>Use</b>. The one before stays, to go back to.@if (modelsInfo && !modelsInfo.trainer) { The trainer is not set up on this installation. }</p>
          @if (models.length) {
            <table class="ai__table">
              <thead><tr><th>Family</th><th>Version</th><th>Status</th><th>Learnt from</th><th>Val AP50</th><th>Test AP50</th><th>Test precision · recall</th><th>Against the one in use</th><th>Trained</th><th></th></tr></thead>
              <tbody>
                @for (m of models; track m.id) {
                  <tr [attr.data-model]="m.id" [class.retired]="m.status === 'retired'">
                    <td>{{ familyName(m) }}</td><td>v{{ m.version }}</td>
                    <td>{{ statusOf(m) }}@if (m.trigger === 'auto') { <span class="chip" title="Trained by itself after enough corrections">by itself</span> }
                      @if (m.stage === 'candidate' && m.status === 'ready') { <span class="chip">candidate</span> }
                      @if (m.stage === 'active' && m.status === 'ready') { <span class="chip in-use" data-part="ai-model-in-use" title="Review's Run AI › Your model uses it">in use</span> }
                      @if (m.stage === 'previous' && m.status === 'ready') { <span class="chip earlier" title="Used before: it can be used again">used before</span> }@if (m.error) { <span class="muted"> · {{ m.error }}</span> }</td>
                    <td class="muted">set v{{ m.trainingSetVersion }}@if (m.startedFrom) { · on from v{{ m.startedFrom.version }} }</td>
                    <td>{{ pctOf(m.scores?.val) }}</td><td><b>{{ pctOf(m.scores?.test) }}</b></td>
                    <td class="muted">@if (m.scores?.testAt) { {{ pctOf(m.scores.testAt.precision) }} · {{ pctOf(m.scores.testAt.recall) }} <span [title]="'At confidence ' + m.scores.testAt.threshold">({{ m.scores.testAt.threshold }})</span> }</td>
                    <td data-part="ai-comparison" [title]="comparisonTip(m)">{{ comparisonOf(m) }}@if (m.worse) { <span class="chip warn">lower</span> }</td>
                    <td class="muted">{{ when(m.trainedAt || m.createdAt) }}@if (m.scores?.seconds) { · {{ minutesOf(m.scores.seconds) }} }</td>
                    <td class="acts">
                      @if (m.status === 'ready' && m.stage !== 'active') { <button type="button" class="link" (click)="showTrial(m)" data-act="ai-model-trial">Trial</button> }
                      @if (canChange && m.status === 'ready') {
                        @if (m.stage === 'active') { <button type="button" class="link" (click)="stopModel(m)" data-act="ai-model-stop">Stop using</button> }
                        @else { <button type="button" class="link" (click)="useModel(m)" data-act="ai-model-use">{{ m.stage === 'previous' ? 'Go back to this' : 'Use' }}</button> }
                        @if (m.stage !== 'active') { <button type="button" class="link warn" (click)="retireModel(m)" data-act="ai-model-retire">Retire</button> }
                      }</td>
                  </tr>
                  @if (trials[m.id]; as t) {
                    <tr class="trial" data-part="ai-trial" [attr.data-trial]="m.id"><td colspan="10">
                      @if (t.loading) { Scoring its trial… }
                      @else if (!t.images) { <span class="muted">Trial: {{ t.reason }}</span> }
                      @else {
                        Trial on <b>{{ t.images }}</b> reviewed image{{ t.images === 1 ? '' : 's' }} ({{ t.truths }} defect{{ t.truths === 1 ? '' : 's' }}), from {{ t.runs }} run{{ t.runs === 1 ? '' : 's' }}:
                        <b>v{{ m.version }}</b> found {{ pctOf(t.candidate.recall) }} at {{ pctOf(t.candidate.precision) }} precision ({{ t.candidate.hits }} found, {{ t.candidate.falseAlarms }} false, {{ t.candidate.missed }} missed);
                        <span [title]="t.engines.join(', ')">the engine in use</span> found {{ pctOf(t.current.recall) }} at {{ pctOf(t.current.precision) }} precision ({{ t.current.hits }} found, {{ t.current.falseAlarms }} false, {{ t.current.missed }} missed).
                      }
                    </td></tr>
                  }
                }
              </tbody>
            </table>
          } @else { <p class="hint" data-part="ai-models-none">No models yet: train one from a training set above.</p> }
        </section>
        }
      }
      @if (tab === 'rules') {
        <app-ai-methods></app-ai-methods>

        <section class="ai__sec" data-part="ai-progression">
          <h2>Progression alerts</h2>
          @if (progLocked) { <dd-upsell feature="progression-alerts"></dd-upsell> } @else {
          <p class="hint">A defect linked across visits raises an alert when it got worse faster than is usual on its asset: its rate a year above the asset's
            mean plus k standard deviations, once the asset has enough changes to judge by; until then, when its level went up or it grew by the share below.</p>
          @if (prog) {
            <div class="row">
              <label>k <input class="field num" type="number" min="0" max="5" step="0.5" [(ngModel)]="prog.sigma" [disabled]="!canChange" data-field="prog-sigma"> standard deviations</label>
              <label>judged by the spread from <input class="field num" type="number" min="2" max="100" step="1" [(ngModel)]="prog.minSamples" [disabled]="!canChange" data-field="prog-min"> changes</label>
              <label>until then, growth of <input class="field num" type="number" min="1" max="1000" step="5" [(ngModel)]="prog.growthPct" [disabled]="!canChange" data-field="prog-growth"> %</label>
              @if (canChange) { <button type="button" class="save" [disabled]="saving" (click)="saveProg()" data-act="prog-save">Save</button> }
            </div>
          }
          }
        </section>
      }
      @if (tab === 'sharing') {
        <section class="ai__sec" data-part="ai-consent">
          <h2>Shared training</h2>
          <label class="chk big"><input type="checkbox" [checked]="consent?.sharedTraining" [disabled]="!canChange || saving" (change)="setConsent($any($event.target).checked)" data-act="ai-consent">
            Let our reviewed findings help train the shared base model</label>
          <p class="hint">Off: your findings train only your own models. On: reviewed findings whose classes match the shared catalogue also train the shared base
            model, by kind of asset and capture; turning it off leaves them out of the next version (a version already released keeps what it learnt).
            @if (consent?.at) { Last changed {{ consentAt }}. }</p>
          <p class="hint" data-part="ai-share-terms">Switching it on accepts the <a href="/oceans-terms/shared-training" target="_blank" rel="noopener">shared training terms</a>
            for your organisation{{ consent?.termsVersion ? ' (version ' + consent.termsVersion + ' accepted)' : '' }}. It only records that your organisation is willing to share: nothing is sent. Any collection happens only after a formal contract between your organisation and Oceans.ai.</p>
          <p class="hint" data-part="ai-share-why">Why share: when Oceans.ai releases trained models built with shared data, organisations that share are first in
            line for them, free or at a discount. Your own models stay yours either way.</p>
        </section>

        <section class="ai__sec" data-part="ai-mapping">
          <h2>Your classes in the shared catalogue</h2>
          <p class="hint">A class matches the catalogue when your profile keeps the library's class; one you added matches the one you choose, or none (then it stays in your own models).
            Severity levels match by the condition your profile gives them.</p>
          @for (p of mapping; track p.profileKey) {
            <div class="ai__profile" [attr.data-profile]="p.profileKey">
              <h3>{{ p.title }} <span class="muted">{{ p.unmapped ? p.unmapped + ' not matched' : 'all matched' }}</span></h3>
              <table class="ai__table">
                <thead><tr><th>Class</th><th>In the catalogue</th></tr></thead>
                <tbody>
                  @for (c of p.classes; track c.key) {
                    <tr [attr.data-class]="c.key">
                      <td>{{ c.name }}</td>
                      <td>
                        @if (canChange && c.how !== 'same key') {
                          <select class="field" [ngModel]="c.catalogueKey || ''" (ngModelChange)="map(p, c, $event)" [attr.data-map]="c.key">
                            <option value="">— none (own models only)</option>
                            @for (k of catalogueFor(p); track k.key) { <option [value]="k.key">{{ k.name }}</option> }
                          </select>
                        } @else {
                          {{ c.catalogueKey ? nameIn(p, c.catalogueKey) : '— none' }} <span class="muted">{{ c.how === 'same key' ? '(the library\\'s)' : '' }}</span>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
              <p class="hint">Levels: @for (l of p.levels; track l.level) { <span>{{ l.level }} {{ l.label }} → {{ l.condition }}@if (!$last) {; }</span> }</p>
            </div>
          }
        </section>
      }
    </div>`,
  styles: [`
    .rd { border: 1px solid var(--dd-line); border-radius: 6px; padding: 8px 12px; margin: 8px 0; }
    .rd__head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; } .rd__head .muted { flex-basis: 100%; font-size: .8rem; }
    .rd__state { font-size: .74rem; padding: 0 8px; border-radius: 10px; background: var(--dd-raised); color: var(--dd-ink-2); }
    .rd__state.ok { background: var(--dd-primary-soft); color: var(--dd-primary); } .rd__state.good { background: #e3f3e3; color: #1b6e1b; }
    .rd__bars { display: grid; gap: 4px; margin: 6px 0; }
    .rd__bar { display: grid; grid-template-columns: 230px 1fr 90px; align-items: center; gap: 8px; font-size: .8rem; }
    .rd__track { position: relative; height: 8px; background: var(--dd-raised); border-radius: 4px; }
    .rd__fill { position: absolute; left: 0; top: 0; bottom: 0; background: var(--dd-ink-3); border-radius: 4px; } .rd__fill.ok { background: var(--dd-primary); }
    .rd__min { position: absolute; top: -3px; bottom: -3px; width: 2px; background: var(--dd-ink); }
    .rd__n { text-align: right; } .rd__next { color: var(--dd-ink); }
    @media (max-width: 700px) { .rd__bar { grid-template-columns: 1fr; } }
    .ai { padding: 16px 24px 32px; max-width: 1100px; display: flex; flex-direction: column; gap: 14px; }
    h1 { margin: 4px 0 0; } h2 { font-size: 1.05rem; margin: 0; } h3 { font-size: 0.95rem; margin: 6px 0; }
    .sub, .hint { color: var(--dd-ink-2); font-size: 0.84rem; margin: 0; max-width: 100ch; }
    .ai__sec { background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 6px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; }
    .ai__head { display: flex; align-items: center; gap: 10px; }
    .spacer { flex: 1; }
    .ai__table { width: 100%; border-collapse: collapse; font-size: 0.84rem; }
    .ai__bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 0.84rem; margin: 4px 0 10px; }
    .ai__bar input { width: 64px; padding: 2px 6px; border: 1px solid var(--dd-line-strong); border-radius: 4px; background: var(--dd-surface); color: var(--dd-ink-1); }
    .ai__onup { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
    .ai__level { font-weight: 600; padding: 1px 8px; border-radius: 10px; font-size: 0.78rem; }
    .ai__level--assisting { background: var(--dd-ok-soft); color: var(--dd-ok); }
    .ai__level--learning { background: var(--dd-primary-soft); color: var(--dd-primary-hover); }
    .ai__level--not-measured { background: var(--dd-raised); color: var(--dd-ink-2); border: 1px dashed var(--dd-line-strong); }
    .ai__table th { text-align: left; font-weight: 500; color: var(--dd-ink-2); padding: 5px 6px; border-bottom: 1px solid var(--dd-line); }
    .ai__table td { padding: 5px 6px; border-bottom: 1px solid var(--dd-line); vertical-align: middle; }
    .acts { white-space: nowrap; display: flex; gap: 10px; }
    .muted { color: var(--dd-ink-2); }
    .chip { font-size: 0.7rem; margin-left: 6px; padding: 1px 6px; border-radius: 8px; background: var(--dd-primary-soft); color: var(--dd-primary); }
    .link { border: 0; background: none; padding: 0; font: inherit; font-size: 0.82rem; color: var(--dd-primary); cursor: pointer; }
    .link.warn { color: var(--dd-critical); }
    .ai__form { border: 1px solid var(--dd-line); border-radius: 6px; padding: 10px; display: flex; flex-direction: column; gap: 8px; font-size: 0.84rem; }
    .row { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
    .row label { display: inline-flex; gap: 6px; align-items: center; color: var(--dd-ink-2); }
    .row label.wide { flex: 1; } .field.wide { flex: 1; min-width: 320px; }
    .field { font: inherit; font-size: 0.84rem; padding: 5px 7px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); }
    .num { width: 72px; }
    .chk { display: inline-flex; gap: 6px; align-items: center; } .chk.big { font-size: 0.9rem; }
    .save { border: 0; border-radius: 4px; background: var(--dd-primary); color: var(--dd-on-primary); padding: 5px 14px; font: inherit; cursor: pointer; }
    .save:disabled { opacity: .5; }
    .classes { display: flex; flex-wrap: wrap; gap: 4px; } .classes .chip { margin-left: 0; }
    .ai__sub { font-size: 0.92rem; margin: 14px 0 4px; } .ai__sub .muted { font-weight: 400; font-size: 0.8rem; }
    .ai__tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--dd-line); margin: 6px 0 16px; flex-wrap: wrap; }
    .ai__tabs button { border: none; background: none; padding: 9px 16px; font: inherit; font-weight: 500; color: var(--dd-ink-2, var(--dd-ink)); cursor: pointer;
      border-bottom: 2px solid transparent; margin-bottom: -1px; }
    .ai__tabs button.on { color: var(--dd-primary); border-bottom-color: var(--dd-primary); font-weight: 600; }
    .chip.warn { background: var(--dd-watch-soft); color: var(--dd-watch); margin-left: 0; }
    .chip.in-use { background: var(--dd-ok-soft); color: var(--dd-ok); }
    .chip.earlier { background: var(--dd-line); color: var(--dd-ink); }
    tr.trial td { background: var(--dd-raised); font-size: 0.85rem; }
    .ai__data { max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    tr.retired td { opacity: .55; }
  `],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false
})
export class AiAdminPageComponent implements OnInit {
  engines: any[] = [];
  consent: any = null;
  mapping: any[] = [];
  catalogue: any[] = [];
  checks: Record<string, string> = {};
  prog: { sigma: number, minSamples: number, growthPct: number } | null = null;
  saveProg(): void {
    const p = this.prog!;
    this.saving = true;
    this.backend.platformApi.ai.setProgressionSettings(this.orgId, { sigma: Number(p.sigma), minSamples: Number(p.minSamples), growthPct: Number(p.growthPct) })
      .then(() => { this.saving = false; this.toastr.success('', 'Saved: alerts follow at the next change'); })
      .catch(err => { this.saving = false; this.toastr.error('', err?.message || 'Could not save it'); });
  }
  editing: any = null;
  saving = false;
  training: { families: any[], sets: any[], learning?: { auto: boolean, minCorrections: number } } | null = null;
  models: any[] = [];
  provenance: any[] = [];
  modelsInfo: { minTrainLabels: number, trainer: boolean } | null = null;
  trainingNow: Record<string, boolean> = {};
  building: Record<string, boolean> = {};

  /** The page in tabs (the user's ask, 2026-11-18): ?tab= links to one. */
  readonly tabs = [
    { key: 'engines', label: 'Engines', hint: 'The engines that propose findings and answer questions, and where their models come from' },
    { key: 'models', label: 'Your models', hint: 'Training data from your reviews, and the models trained on it: compared, tried and used' },
    { key: 'rules', label: 'Rules and alerts', hint: 'Your own methods, and progression alerts across visits' },
    { key: 'sharing', label: 'Sharing', hint: 'Shared training, and your classes in the shared catalogue' },
  ];
  tab = 'engines';

  setTab(key: string): void {
    this.tab = key;
    this.router.navigate([], { relativeTo: this.route, queryParams: { tab: key === 'engines' ? null : key }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  constructor(public org: OrgContextService, private backend: BackendService, private toastr: ToastrService, private route: ActivatedRoute, private router: Router, private features: FeaturesService) {
    const t = this.route.snapshot.queryParamMap.get('tab');
    if (t && this.tabs.some(x => x.key === t)) { this.tab = t; }
  }

  get canChange(): boolean { return this.org.canEditSettings; }
  private get orgId(): string { return this.org.organisation?.id; }
  get consentAt(): string { const t = this.consent?.at; const d = new Date(t?.$time || t); return isNaN(+d) ? '' : d.toLocaleString(); }

  ngOnInit(): void { this.load(); }

  /** Training, the relearning loop and progression alerts need Professional (functions/src/features.ts). */
  aiLocked = false; progLocked = false;
  /** Test sets and learning by itself (Professional); checkers for one kind of data are in every edition, every kind with Professional. */
  relLocked = false; checkerAllLocked = false;
  /** Training readiness (functions/src/api/ai-training.ts readinessOf). */
  readiness: any = null;
  readonly readinessMeasures = [
    { key: 'labels', label: 'Outlined findings reviewed', hint: 'Findings people reviewed, checked or accepted, with their outline: what a model learns from' },
    { key: 'real', label: 'Confirmed as real', hint: 'AI proposals people confirmed as real defects' },
    { key: 'notReal', label: 'Marked not a defect', hint: 'AI proposals people marked as not a defect: what a model learns to leave out' },
    { key: 'checked', label: 'Images checked by a second person', hint: 'Review › Checked: a fair test a model never learns from' }];
  barPct(n: number, of: number): number { return Math.max(0, Math.min(100, of ? n / of * 100 : 0)); }
  readyClasses(f: any): string { return (f.classes || []).map((c: any) => `${c.name} ${c.labels}`).join(', '); }
  loadReadiness(): void {
    const id = this.orgId;
    if (!id) { return; }
    this.backend.platformApi.ai.readiness(id).then(r => { if (this.orgId === id) { this.readiness = r; } }).catch(() => this.readiness = { families: [], minimum: {}, pilot: {} });
  }

  load(): void {
    if (!this.orgId) { setTimeout(() => this.load(), 500); return; }
    this.features.of(this.orgId).then(f => {
      this.aiLocked = f.features['ai-training']?.allowed === false;
      this.relLocked = f.features['ai-relearning']?.allowed === false;
      this.checkerAllLocked = f.features['ai-checker-all']?.allowed === false;
      this.progLocked = f.features['progression-alerts']?.allowed === false;
    });
    this.loadReadiness();
    const ai = this.backend.platformApi.ai;
    ai.engines(this.orgId).then(r => this.engines = r.engines).catch(e => this.toastr.error('', e?.message || 'Could not read the engines'));
    ai.consent(this.orgId).then(r => this.consent = r).catch(() => null);
    ai.catalogue().then(r => this.catalogue = r.catalogue).catch(() => null);
    ai.provenance(this.orgId).then(r => this.provenance = r.models).catch(() => null);
    ai.mapping(this.orgId).then(r => this.mapping = r.profiles).catch(() => null);
    ai.progressionSettings(this.orgId).then(r => this.prog = { ...r }).catch(() => null);
    this.loadTraining();
  }

  /** Each family's level (functions/src/api/ai-levels.ts) and the bar, in percent for the form. */
  levels: { bar: any, families: any[] } | null = null;
  bar = { found: 50, right: 50, images: 20 };
  readonly levelWord: Record<string, string> = { 'not-measured': 'Not measured', learning: 'Learning', assisting: 'Assisting' };
  engineName(e: any): string { return !e ? '–' : e.model ? `${e.model.family} v${e.model.version}` : 'First look'; }
  field: any[] | null = null;
  outcomeText(o: any): string {
    const words: Record<string, string> = { repaired: 'repaired', replaced: 'replaced', 'no-defect-found': 'nothing found', 'worse-than-reported': 'worse' };
    const parts = Object.entries(o || {}).filter(([k]) => words[k]).map(([k, n]) => `${n} ${words[k]}`);
    return parts.length ? parts.join(', ') : '–';
  }
  loadLevels(): void {
    if (!this.orgId) { return; }
    this.backend.platformApi.ai.fieldOutcomes(this.orgId).then(r => this.field = r.classes).catch(() => null);
    this.backend.platformApi.ai.levels(this.orgId).then(r => {
      this.levels = r;
      this.bar = { found: Math.round(r.bar.found * 100), right: Math.round(r.bar.right * 100), images: r.bar.images };
    }).catch(() => null);
  }
  saveBar(): void {
    const b = { found: Number(this.bar.found) / 100, right: Number(this.bar.right) / 100, images: Math.round(Number(this.bar.images)) };
    this.backend.platformApi.ai.setLevelBar(this.orgId, b).then(() => { this.toastr.success('', 'Bar saved'); this.loadLevels(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save the bar'));
  }
  setRunOnUpload(l: any, on: boolean): void {
    this.backend.platformApi.ai.setRunOnUpload(this.orgId, l.family, on)
      .then(() => { l.runOnUpload = on; this.toastr.success('', on ? 'It looks at new photos by itself' : 'It runs only when someone starts it'); })
      .catch(e => { this.toastr.error('', e?.message || 'Could not change it'); this.loadLevels(); });
  }
  measure(l: any): void {
    this.backend.platformApi.ai.measureLevel(this.orgId, l.family).then(() => { this.toastr.info('', 'Measuring: it looks at the checked images now'); this.loadLevels(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not measure it'));
  }

  testSets: { families: any[] } | null = null;
  loadTestSets(): void {
    if (!this.orgId) { return; }
    this.backend.platformApi.ai.testSets(this.orgId).then(r => this.testSets = r).catch(() => null);
  }
  makeTestSet(f: any): void {
    this.backend.platformApi.ai.makeTestSet(this.orgId, f.family)
      .then(r => { this.toastr.success('', `Test set v${r.version}: ${r.images} images (${r.added} added)`); this.loadTestSets(); this.loadLevels(); setTimeout(() => this.loadCheckers(), 8000); })
      .catch(e => this.toastr.error('', e?.message || 'Could not make it'));
  }
  useChecker(c: any, confirm = false): void {
    this.backend.platformApi.ai.useChecker(this.orgId, c.id, confirm).then(() => { this.toastr.success('', `v${c.version} in use`); this.loadCheckers(); })
      .catch(e => {
        if (e?.status === 409 && !confirm && window.confirm(`${e.message}. Use it anyway?`)) { this.useChecker(c, true); return; }
        this.toastr.error('', e?.message || 'Could not use it');
      });
  }
  checkers: { families: any[], checkers: any[], minEach: number } | null = null;
  learning: Record<string, boolean> = {};
  loadCheckers(): void {
    if (!this.orgId) { return; }
    this.backend.platformApi.ai.checkers(this.orgId).then(r => this.checkers = r).catch(() => null);
  }
  famOf(key: string): any { const i = key.lastIndexOf('-'); return { pack: key.slice(0, i), modality: key.slice(i + 1) }; }
  checkerInUseOf(family: string): any {
    const ready = (this.checkers?.checkers || []).filter(c => c.family === family && c.status === 'ready' && !c.retired);
    return ready.find(c => c.inUse === true) || ready.find(c => c.inUse !== false) || null;
  }
  pct(v: any): string { return v == null ? '–' : `${Math.round(Number(v) * 100)} %`; }
  classesText(c: Record<string, number>): string { return Object.entries(c || {}).map(([k, n]) => `${this.className(k)}: ${n}`).join(', '); }
  learnChecker(family: string): void {
    this.learning[family] = true;
    this.backend.platformApi.ai.learnChecker(this.orgId, family)
      .then(r => { this.toastr.success('', `Learning the checker v${r.version}: it shows in the jobs bar`); this.loadCheckers(); setTimeout(() => this.loadCheckers(), 15000); })
      .catch(e => this.toastr.error('', e?.message || 'Could not start')).finally(() => this.learning[family] = false);
  }
  retireChecker(c: any): void {
    this.backend.platformApi.ai.retireChecker(this.orgId, c.id).then(() => { this.toastr.success('', `v${c.version} retired`); this.loadCheckers(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not retire'));
  }
  calibration: { on: boolean, families: Record<string, any>, settings: any } | null = null;
  calFamilies: any[] = [];
  private readonly reasonWords: Record<string, string> = { shadow: 'shadows', background: 'ground, grass or road', reflection: 'reflections', structure: 'frames or structure',
                                                           'not-defect': 'other things', minor: 'too minor', duplicate: 'duplicates' };
  loadCalibration(): void {
    if (!this.orgId) { return; }
    this.backend.platformApi.ai.calibration(this.orgId).then(r => {
      this.calibration = r;
      this.calFamilies = Object.entries(r.families || {}).map(([key, f]: [string, any]) => {
        const i = key.lastIndexOf('-');
        return { key, pack: key.slice(0, i), modality: key.slice(i + 1), rejected: f.rejected, background: f.background || [],
                 reasonText: Object.entries(f.reasons || {}).sort((a: any, b: any) => b[1] - a[1]).map(([k, n]) => `${n} ${this.reasonWords[k] || k}`).join(', '),
                 classes: Object.entries(f.classes || {}).map(([k, c]: [string, any]) => ({ key: k, ...c })).sort((a: any, b: any) => b.decisions - a.decisions) };
      }).sort((a, b) => a.key.localeCompare(b.key));
    }).catch(() => null);
  }
  setCalibration(on: boolean): void {
    this.saving = true;
    this.backend.platformApi.ai.setCalibration(this.orgId, on).then(() => { this.toastr.success('', on ? 'The built-in AI adjusts to your reviews' : 'The built-in AI no longer adjusts to your reviews'); this.loadCalibration(); })
      .catch(e => this.toastr.error('', e?.message || 'Could not save')).finally(() => this.saving = false);
  }
  /** A catalogue class's name by its key. */
  className(key: string): string {
    for (const p of this.catalogue || []) { const c = (p.classes || []).find((x: any) => x.key === key); if (c) { return c.name || key; } }
    return key;
  }

  loadTraining(): void {
    if (!this.orgId) { return; }
    this.loadCalibration();
    this.loadCheckers();
    this.loadTestSets();
    this.loadLevels();
    this.backend.platformApi.ai.training(this.orgId).then(r => this.training = r).catch(() => null);
    this.loadModels();
  }

  loadModels(): void {
    if (!this.orgId) { return; }
    this.backend.platformApi.ai.models(this.orgId).then(r => { this.models = r.models; this.modelsInfo = { minTrainLabels: r.minTrainLabels, trainer: r.trainer }; }).catch(() => null);
  }

  train(s: any): void {
    this.trainingNow[s.family] = true;
    this.backend.platformApi.ai.trainModel(this.orgId, s.id)
      .then(r => { this.toastr.success('', `Training ${this.familyName(s)} model v${r.version}: it shows in the jobs bar`); this.loadModels(); })
      .catch(err => this.toastr.error('', err?.message || 'Could not start it'))
      .finally(() => this.trainingNow[s.family] = false);
  }

  trials: Record<string, any> = {};

  comparisonOf(m: any): string {
    const c = m.comparison;
    if (!c || m.status !== 'ready') { return ''; }
    if (c.status === 'ready') { return `${this.pctOf(c.candidate?.map50)} vs ${this.pctOf(c.against?.map50)} (v${c.againstVersion})`; }
    if (c.status === 'queued' || c.status === 'scoring') { return `comparing with v${c.againstVersion}…`; }
    if (c.status === 'failed') { return 'comparison failed'; }
    return '—';
  }

  comparisonTip(m: any): string {
    const c = m.comparison;
    if (!c) { return ''; }
    if (c.status === 'ready') { return `On v${m.version}'s held-out test images: this model's AP50 ${this.pctOf(c.candidate?.map50)}, v${c.againstVersion} (in use when compared) ${this.pctOf(c.against?.map50)}`; }
    return c.reason || c.error || '';
  }

  showTrial(m: any): void {
    if (this.trials[m.id] && !this.trials[m.id].loading) { delete this.trials[m.id]; return; }
    this.trials[m.id] = { loading: true };
    this.backend.platformApi.ai.modelTrial(this.orgId, m.id).then(t => this.trials[m.id] = t)
      .catch(err => { delete this.trials[m.id]; this.toastr.error('', err?.message || 'Could not score its trial'); });
  }

  useModel(m: any): void {
    const name = `${this.familyName(m)} v${m.version}`;
    const lower = m.worse ? `\n\nIt scores lower than v${m.comparison.againstVersion} on the same test images (${this.pctOf(m.comparison.candidate?.map50)} against ${this.pctOf(m.comparison.against?.map50)}).` : '';
    if (!confirm(`Use ${name} for Run AI › Your model from now on?${lower}`)) { return; }
    this.backend.platformApi.ai.useModel(this.orgId, m.id, !!m.worse)
      .then(r => { this.toastr.success('', `${name} is in use${r.replaced ? ` (v${r.replaced.version} kept, to go back to)` : ''}`); this.loadModels(); })
      .catch(err => { this.toastr.warning('', err?.message || 'Could not use it'); this.loadModels(); });
  }

  stopModel(m: any): void {
    if (!confirm(`Stop using ${this.familyName(m)} v${m.version}? Run AI goes back to the first look for this kind until another is used.`)) { return; }
    this.backend.platformApi.ai.stopModel(this.orgId, m.id).then(() => this.loadModels()).catch(err => this.toastr.error('', err?.message || 'Could not stop it'));
  }

  retireModel(m: any): void {
    if (!confirm(`Retire ${this.familyName(m)} model v${m.version}? Findings it proposed keep saying it did.`)) { return; }
    this.backend.platformApi.ai.retireModel(this.orgId, m.id).then(() => this.loadModels()).catch(err => this.toastr.error('', err?.message || 'Could not retire it'));
  }

  statusOf(m: any): string {
    const p = m.progress || {};
    if (m.status === 'training' && p.stage === 'training') { return `training: epoch ${p.epoch} of ${p.epochs}`; }
    if (m.status === 'training' && p.stage === 'fetching') { return `fetching images (${p.done || 0} of ${p.total || '?'})`; }
    return m.status;
  }

  pctOf(v: any): string { return v === null || v === undefined ? '' : `${Math.round(Number(v) * 100)} %`; }
  minutesOf(s: number): string { return s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`; }

  correctionsTip(f: any): string {
    const c = f.corrections || {};
    return `Since ${c.since ? 'v' + c.since.version : 'the start'}: ${c.added || 0} labels new (findings reviewed or accepted), ${c.changed || 0} changed (class or outline), ${c.rejected || 0} AI proposals rejected`;
  }

  saveLearning(): void {
    const l = this.training!.learning;
    this.saving = true;
    this.backend.platformApi.ai.setLearning(this.orgId, !!l.auto, Number(l.minCorrections))
      .then(() => { this.saving = false; this.toastr.success('', l.auto ? `Learning starts by itself after ${l.minCorrections} corrections` : 'Training sets are made by hand only'); this.loadTraining(); })
      .catch(err => { this.saving = false; this.toastr.error('', err?.message || 'Could not save it'); });
  }

  familyName(f: any): string {
    const pack = ({ solar: 'Solar', wind: 'Wind', offshore: 'Offshore', process: 'Oil & gas and process', generic: 'General' } as any)[f.pack] || f.pack;
    return `${pack}, ${f.modality === 'thermal' ? 'thermal' : 'visual'}`;
  }

  when(t: any): string { const d = new Date(t?.$time || t); return isNaN(+d) ? '' : d.toLocaleDateString(); }

  makeSet(f: any): void {
    this.building[f.family] = true;
    this.backend.platformApi.ai.makeTrainingSet(this.orgId, f.family)
      .then(r => { this.toastr.success('', `Making ${this.familyName(f)} v${r.version}: it shows in the jobs bar`); this.loadTraining(); setTimeout(() => this.loadTraining(), 8000); })
      .catch(err => this.toastr.error('', err?.message || 'Could not make it'))
      .finally(() => this.building[f.family] = false);
  }

  download(s: any): void {
    this.backend.platformApi.ai.trainingSet(this.orgId, s.id).then(r => { if (r.link) { window.open(r.link, '_blank'); } })
      .catch(err => this.toastr.error('', err?.message || 'Could not open it'));
  }

  retire(s: any): void {
    if (!confirm(`Retire ${this.familyName(s)} v${s.version}? Models trained on it keep saying so; it is no longer offered for training.`)) { return; }
    this.backend.platformApi.ai.retireTrainingSet(this.orgId, s.id).then(() => this.loadTraining()).catch(err => this.toastr.error('', err?.message || 'Could not retire it'));
  }

  kindText(k: string): string { return ({ detector: 'Detector', classifier: 'Classifier', llm: 'Language model' } as any)[k] || k; }

  startEngine(e?: any): void {
    this.editing = e ? { id: e.id, name: e.name, kind: e.kind, endpoint: e.endpoint, model: e.model || '', authType: e.auth?.type || 'none', header: e.auth?.header || '',
                         hint: e.auth?.hint || null, secret: '', enabled: e.enabled !== false }
      : { name: '', kind: 'llm', endpoint: '', model: '', authType: 'none', header: '', secret: '', enabled: true };
  }

  saveEngine(): void {
    const e = this.editing;
    const auth: any = { type: e.authType, ...(e.authType === 'header' ? { header: e.header } : {}) };
    if (e.secret) { auth.secret = e.secret; }
    const body: any = { name: e.name, kind: e.kind, endpoint: e.endpoint, model: e.kind === 'llm' ? (e.model || null) : null, enabled: e.enabled, auth };
    this.saving = true;
    const ai = this.backend.platformApi.ai;
    (e.id ? ai.changeEngine(this.orgId, e.id, body) : ai.addEngine(this.orgId, body))
      .then(() => { this.saving = false; this.editing = null; this.load(); })
      .catch(err => { this.saving = false; this.toastr.error('', err?.message || 'Could not save it'); });
  }

  check(e: any): void {
    this.checks[e.id] = 'checking…';
    this.backend.platformApi.ai.checkEngine(this.orgId, e.id)
      .then(r => this.checks[e.id] = r.ok ? `reached (${r.ms} ms${r.models ? `, ${r.models.length} models` : ''})` : `not reached (${r.status || r.error})`)
      .catch(err => this.checks[e.id] = err?.message || 'not reached');
  }

  remove(e: any): void {
    this.backend.platformApi.ai.removeEngine(this.orgId, e.id).then(() => this.load()).catch(err => this.toastr.error('', err?.message || 'Could not remove it'));
  }

  setConsent(on: boolean): void {
    this.saving = true;
    this.backend.platformApi.ai.setConsent(this.orgId, on, on ? this.consent?.terms : null)
      .then(() => { this.saving = false; this.toastr.success('', on ? 'Your reviewed findings may train the shared model' : 'Your findings train your own models only'); this.load(); })
      .catch(err => { this.saving = false; this.toastr.error('', err?.message || 'Could not change it'); this.load(); });
  }

  catalogueFor(p: any): any[] { return this.catalogue.find(c => c.key === (p.basedOn?.key || p.profileKey))?.classes || []; }
  nameIn(p: any, key: string): string { return this.catalogueFor(p).find((c: any) => c.key === key)?.name || key; }

  map(p: any, c: any, key: string): void {
    this.backend.platformApi.ai.setMapping(this.orgId, p.profileKey, c.key, key || null)
      .then(() => this.load()).catch(err => this.toastr.error('', err?.message || 'Could not change it'));
  }
}
