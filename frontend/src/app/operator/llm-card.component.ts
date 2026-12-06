import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { interval, Subscription } from 'rxjs';
import { BackendService } from '../services/backend.service';

/**
 * The operators' Language model card (/operator; functions/src/api/llm.ts, functions/src/llm-catalogue.ts): the model
 * every organisation's language-model features use, the models this installation can choose (Apertus, the default, or
 * Mistral), whether each fits the machine's GPU, and the one in use. Choosing downloads only that model, on this
 * machine, in the background (the task list shows how far), then switches. Read again every five seconds.
 */
@Component({
  selector: 'app-llm-card',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="lc__head">
      <h2>Language model</h2>
      @if (v) {
        <span class="sub" data-part="gpu">
          @if (v.gpu) { This machine's GPU: <b>{{ v.gpu.count > 1 ? v.gpu.count + ' × ' : '' }}{{ v.gpu.name }} · {{ gb(v.gpu.memoryMB[0]) }} GB</b>{{ v.gpu.count > 1 ? ' each' : '' }} }
          @else { <span class="bad">No GPU found on this machine: a model can't run here; connect one your organisation runs elsewhere (Admin › AI › engines)</span> }
        </span>
      }
    </div>
    <p class="sub">Each model shows the GPU memory it needs on its own, and what is recommended so it runs beside the first-look detector,
      photogrammetry{{ v?.tier === 'community' ? '' : ' and training' }} without anything taking turns.{{ v?.anyModel ? ' Enterprise: any model can be chosen; the sizes are guidance.' : ' Models too big for the GPU of this machine cannot be chosen.' }}</p>
    <p class="sub">Used by every organisation here for the standards assistant and other language features. Only the model you choose is downloaded, to this
      machine, from its maker's own repository. Organisations can still connect their own model (Admin › AI).</p>
    @if (v) {
      <div class="lc__now" data-part="in-use">
        <b>{{ nameOf(v.chosen.model) }}</b>
        <span class="sub">{{ v.chosen.how === 'default' ? 'the default' : v.chosen.how === 'setting' ? 'set by LLM_MODEL' : 'chosen ' + when(v.chosen.at) }}</span>
        @if (v.inUse; as u) {
          <span class="chip" [class.ok]="u.state === 'ready'" [class.warn]="u.state === 'failed'" [title]="u.error || u.step || ''" data-part="state">{{ stateText(u) }}</span>
        } @else {
          <span class="chip warn" title="The service that serves this model isn't running">not running</span>
        }
      </div>
      @if (v.inUse?.state === 'failed' && v.inUse?.error) { <p class="bad" data-part="error">{{ v.inUse.error }}</p> }
      <table class="lc__table" data-part="models">
        <thead><tr><th>Model</th><th>Made by</th><th class="n" title="Download, once">Size</th>
          <th title="The GPU memory the model needs on its own">On its own</th>
          <th [title]="'The GPU memory recommended so everything runs at once: the model plus about ' + v.companionsGB + ' GB for the first-look detector, photogrammetry' + (v.tier === 'community' ? '' : ' and training')">Recommended</th><th></th></tr></thead>
        <tbody>
          @for (m of v.models; track m.id) {
            <tr [attr.data-model]="m.id" [class.on]="m.id === v.chosen.model">
              <td>
                <a [href]="m.url" target="_blank" rel="noopener" [title]="m.note || ''">{{ m.name }}</a>
                @if (m.isDefault) { <span class="tag" title="The default: used until you choose another">default</span> }
                @if (m.images) { <mat-icon class="ic" title="Reads images as well as text">image</mat-icon> }
                @if (m.tested) { <mat-icon class="ic ok" title="Run through the platform's own checks">verified</mat-icon> }
                @if (m.gated) { <mat-icon class="ic" [class.bad]="!v.hfToken" [title]="v.hfToken ? 'Gated by its maker: the server has a Hugging Face token' : 'Gated by its maker: set HF_TOKEN on the server, of a Hugging Face account that accepted its terms'">lock</mat-icon> }
              </td>
              <td>{{ m.maker }}<div class="sub">{{ m.country }} · {{ m.licence }}</div></td>
              <td class="n">{{ m.downloadGB | number:'1.0-1' }} GB@if (m.downloaded) { <div class="sub" title="Already on this machine: switching to it needs no download">here</div> }</td>
              <td><span class="chip" [class.ok]="m.fit.fits === true" [class.bad]="m.fit.level === 'no'">{{ m.minGpuGB }} GB</span></td>
              <td>
                <span class="chip" [class.ok]="m.fit.level === 'all'" [class.warn]="m.fit.level === 'alone'" [class.bad]="m.fit.level === 'no'" [title]="m.fit.why" [attr.data-fit]="m.fit.level">{{ m.fit.recommendedGB }} GB</span>
                @if (m.fit.level === 'alone') { <div class="sub warn" data-part="fit-alone">Fits only on its own: the detector, photogrammetry{{ v.tier === 'community' ? '' : ' and training' }} then use the processor (slower)</div> }
                @if (m.fit.level === 'no') { <div class="sub bad">Too big for this machine's GPU</div> }
                @if (m.runtime !== 'vllm' && !m.runtimeRunning) { <div class="sub bad" title="docker compose -f dev/docker-compose.yml -f dev/docker-compose.gpu.yml --profile llm-apertus15 up -d llm-apertus15">needs the llm-apertus15 service</div> }
              </td>
              <td class="act">
                @if (m.id === v.chosen.model) { <span class="sub">in use</span> }
                @else { <button mat-stroked-button (click)="choose(m)" [disabled]="busy || (m.fit.level === 'no' && !v.anyModel) || m.fit.fits === null && !v.anyModel" [attr.data-action]="'choose-' + m.id"
                  [title]="m.fit.level === 'no' && v.anyModel ? 'Bigger than the GPU of this machine: Enterprise installations are set up for it' : ''">Use</button> }
              </td>
            </tr>
          }
        </tbody>
      </table>
    }
  `,
  styles: [`
    .chip.bad { color: var(--dd-critical, #c62828); border-color: var(--dd-critical, #c62828); }
    .sub.warn { color: var(--dd-warn, #a86400); } .sub.bad { color: var(--dd-critical, #c62828); }
    .lc__head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
    .lc__now { display: flex; align-items: center; gap: 10px; margin: 8px 0 12px; flex-wrap: wrap; }
    .lc__table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
    .lc__table th { text-align: left; font-weight: 600; color: var(--dd-ink-2); border-bottom: 1px solid var(--dd-line); padding: 6px 8px; }
    .lc__table td { border-bottom: 1px solid var(--dd-line); padding: 6px 8px; vertical-align: top; }
    .lc__table tr.on td { background: rgba(106, 63, 208, .06); }
    .n { text-align: right; white-space: nowrap; }
    .act { text-align: right; white-space: nowrap; }
    .ic { font-size: 16px; width: 16px; height: 16px; vertical-align: -3px; margin-left: 4px; color: var(--dd-ink-2); cursor: help; }
    .ic.ok { color: var(--dd-ok, #2e7d32); }
    .bad, .ic.bad { color: var(--dd-warn, #b3261e); }
    .tag { font-size: 0.72rem; border: 1px solid var(--dd-line); border-radius: 8px; padding: 0 6px; margin-left: 6px; }
    .chip { font-size: 0.76rem; border-radius: 10px; padding: 1px 8px; background: var(--dd-line); cursor: help; }
    .chip.ok { background: rgba(46, 125, 50, .14); }
    .chip.warn { background: rgba(179, 38, 30, .14); }
    .sub { color: var(--dd-ink-2); font-size: 0.8rem; }
  `],
})
export class LlmCardComponent implements OnInit, OnDestroy {
  v: any = null;
  busy = false;
  private sub?: Subscription;

  constructor(private backend: BackendService, private toastr: ToastrService, private cd: ChangeDetectorRef) { }

  ngOnInit(): void {
    this.load();
    this.sub = interval(5000).subscribe(() => this.load());
  }
  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  load(): void {
    this.backend.platformApi.operator.llm().then(v => { this.v = v; this.cd.markForCheck(); }).catch(() => null);
  }

  gb(mb: number): number { return Math.round((mb || 0) / 1024); }
  nameOf(id: string): string { return this.v?.models.find((m: any) => m.id === id)?.name || id; }
  when(t: any): string { const d = new Date(t?.$time || t); return isNaN(+d) ? '' : d.toLocaleString(); }

  stateText(u: any): string {
    switch (u.state) {
      case 'ready': return u.model === this.v.chosen.model ? 'answering' : 'answering (the previous model)';
      case 'downloading': return u.total ? `downloading ${(u.done / 1e9).toFixed(1)} of ${(u.total / 1e9).toFixed(1)} GB` : 'downloading';
      case 'loading': return 'loading onto the GPU';
      case 'failed': return 'failed';
      default: return 'idle';
    }
  }

  choose(m: any): void {
    if (m.fit?.level === 'alone' && !window.confirm(`${m.name} fits this GPU only on its own. The first-look detector, photogrammetry${this.v?.tier === 'community' ? '' : ' and training'} will then use the processor: they keep working, more slowly. Use it?`)) { return; }
    const size = m.downloaded ? 'It is on this machine already.' : `It downloads ${m.downloadGB} GB once.`;
    if (!confirm(`Use ${m.name} for every organisation here? ${size} The current model keeps answering while it downloads, then stops while the new one loads.`)) { return; }
    this.busy = true;
    this.backend.platformApi.operator.chooseLlm(m.id)
      .then(r => { this.busy = false; this.v = r.overview; this.cd.markForCheck(); this.toastr.success('The task list shows how far it is', `Switching to ${m.name}`); })
      .catch(e => { this.busy = false; this.cd.markForCheck(); this.toastr.error('', e?.message || 'Could not choose it'); });
  }
}
