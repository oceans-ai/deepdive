import { Component, Input, OnChanges, ChangeDetectionStrategy } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * A sealed inspection's state on its pages (blueprint 14.8; functions/src/api/change-requests.ts): which revision is
 * sealed, the amendment open and what it reopens, asking for a change (what and why), the change requests and, for
 * its Accountable Owner, deciding on them; its revisions. Nothing shows while it is a draft.
 */
@Component({
    selector: 'app-inspection-seal',
    styles: [`
    .seal { display: flex; align-items: center; gap: 10px; padding: 8px 16px; border-bottom: 1px solid var(--dd-line); font-size: 0.88rem; flex-wrap: wrap; background: var(--dd-raised); }
    .seal.amending { background: var(--dd-ok-soft); }
    .seal span.text { flex: 1 1 320px; }
    .seal mat-icon { color: var(--dd-ink-2); }
    .panel { padding: 12px 16px 16px; border-bottom: 1px solid var(--dd-line); background: var(--dd-surface); display: grid; gap: 12px; }
    .panel h3 { margin: 0; font-size: 0.95rem; }
    .req { border: 1px solid var(--dd-line); border-radius: 6px; padding: 10px 12px; display: grid; gap: 6px; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    .chip { font-size: 0.76rem; padding: 2px 8px; border-radius: 10px; background: var(--dd-raised); margin-right: 4px; }
    .row { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; align-items: center; }
    textarea { width: 100%; min-height: 64px; font: inherit; padding: 8px; border: 1px solid var(--dd-line); border-radius: 4px; }
    .pick { display: grid; gap: 4px; max-height: 180px; overflow: auto; border: 1px solid var(--dd-line); border-radius: 4px; padding: 6px 8px; }
    table { border-collapse: collapse; font-size: 0.84rem; } td, th { padding: 4px 10px 4px 0; text-align: left; }
  `],
    template: `
    @if (state?.sealed) {
      <div class="seal" [class.amending]="amending" role="status" id="seal-banner">
        <mat-icon>{{ amending ? 'edit_note' : 'verified' }}</mat-icon>
        @if (!amending) {
          <span class="text"><b>Sealed: revision {{ state.sealed.revision }}.</b> Its data and report can't change{{ state.locked ? '' : '; ask for a change if something is wrong' }}.</span>
        }
        @if (amending) {
          <span class="text"><b>Amendment open: revision {{ state.amendment.revision }}</b>
        ({{ state.amendment.kind === 'wording' ? 'the wording of the report' : 'data' }}). Reopened: {{ reopened }}. Everything else stays sealed.</span>
      }
      @if (waiting && state.mayDecide) {
        <span class="chip">{{ waiting }} waiting for your decision</span>
      }
      <button mat-stroked-button (click)="open = !open" id="seal-open">{{ open ? 'Close' : (state.mayDecide && waiting ? 'Decide' : 'Changes and revisions') }}</button>
    </div>
    @if (open) {
      <div class="panel">
        @if (state.locked) {
          <dd-upsell feature="change-requests"></dd-upsell>
        } @else {
        <div>
          <h3>Ask for a change</h3>
          <textarea [(ngModel)]="reason" placeholder="What is wrong, and why" aria-label="Why it should change" id="cr-reason"></textarea>
          <mat-checkbox color="primary" [(ngModel)]="wordingOnly" id="cr-wording">Only the report's wording (no data changes)</mat-checkbox>
          @if (!wordingOnly) {
            <div>
              <div class="muted">What it concerns</div>
              <div class="pick">
                @for (f of findings; track f) {
                  <mat-checkbox color="primary" [(ngModel)]="picked[f.id]" [attr.data-finding]="f.id">{{ f.defectClass || 'Finding' }}{{ f.severity ? ' · severity ' + f.severity : '' }}</mat-checkbox>
                }
                <mat-checkbox color="primary" [(ngModel)]="newFindings" id="cr-new">New findings</mat-checkbox>
                <mat-checkbox color="primary" [(ngModel)]="readings" id="cr-readings">Thickness readings</mat-checkbox>
              </div>
            </div>
          }
          <div class="row"><button mat-flat-button color="primary" (click)="raise()" [disabled]="busy || !reason.trim() || (!wordingOnly && !anyPicked)" id="cr-send">Send the request</button></div>
        </div>
        }
        @if (state.requests.length) {
          <div>
            <h3>Change requests</h3>
            @for (r of state.requests; track r) {
              <div class="req" [attr.data-request]="r.id">
                <div><b>{{ r.raisedByName || 'Someone' }}</b> <span class="muted">· {{ r.status }}{{ r.kind ? ' (' + r.kind + ')' : '' }} · revision {{ r.revision }}</span></div>
                <div>{{ r.reason }}</div>
                <div>@for (i of r.items; track i) {
                  <span class="chip">{{ i.label || i.kind }}</span>
                }</div>
                @if (r.note) {
                  <div class="muted">{{ r.status === 'declined' ? 'Declined: ' : 'Note: ' }}{{ r.note }}</div>
                }
                @if (state.mayDecide && r.status === 'open') {
                  <div class="row">
                    <input matInput [(ngModel)]="notes[r.id]" placeholder="Note (needed to decline)" style="flex: 1 1 200px; border: 1px solid var(--dd-line); border-radius: 4px; padding: 6px 8px">
                    <button mat-button (click)="decide(r, false)" [disabled]="busy || !notes[r.id]">Decline</button>
                    @if (r.wordingOnly) {
                      <button mat-stroked-button (click)="decide(r, true, 'wording')" [disabled]="busy">Accept: wording</button>
                    }
                    <button mat-flat-button color="primary" (click)="decide(r, true, 'data')" [disabled]="busy">Accept{{ r.wordingOnly ? ': data' : '' }}</button>
                  </div>
                }
              </div>
            }
          </div>
        }
        <div>
          <h3>Revisions</h3>
          <table><tbody>@for (v of state.revisions; track v) {
            <tr>
              <td><b>{{ v.revision }}</b></td><td>{{ when(v.sealedAt) | date:'medium' }}</td>
              <td class="muted">{{ v.amends ? 'amends ' + v.amends.revision + ' (' + v.amends.kind + ')' : 'first approval' }}{{ v.revision < state.sealed.revision ? ' · superseded' : '' }}</td>
              <td class="muted" title="Fingerprint of what was sealed">{{ v.hash?.slice(0, 12) }}</td></tr>
            }</tbody></table>
          </div>
        </div>
      }
    }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class InspectionSealComponent implements OnChanges {
  @Input() projectId: string | null = null;
  state: any = null;
  open = false;
  busy = false;
  findings: any[] = [];
  picked: Record<string, boolean> = {};
  newFindings = false;
  /** Its thickness (UT) readings reopened (change-requests.ts kind readings). */
  readings = false;
  wordingOnly = false;
  reason = '';
  notes: Record<string, string> = {};

  constructor(private backend: BackendService, private toastr: ToastrService) { }

  get amending(): boolean { return this.state?.amendment?.status === 'open'; }
  get waiting(): number { return (this.state?.requests || []).filter((r: any) => r.status === 'open').length; }
  get anyPicked(): boolean { return this.newFindings || this.readings || Object.values(this.picked).some(Boolean); }
  get reopened(): string { return (this.state?.amendment?.items || []).map((i: any) => i.label || i.kind).join(', '); }
  when(v: any): any { return v?.$time || v?.toDate?.() || v; }

  ngOnChanges(): void { this.open = false; this.load(); }

  load(): void {
    this.state = null;
    if (!this.projectId) { return; }
    const api = this.backend.platformApi;
    api.changeRequests.state(this.projectId).then(s => {
      this.state = s;
      if (s.sealed) { api.findings.list(this.projectId!).then(f => this.findings = f).catch(() => this.findings = []); }
    }).catch(() => this.state = null);
  }

  raise(): void {
    const items = this.wordingOnly ? [] : [
      ...this.findings.filter(f => this.picked[f.id]).map(f => ({ kind: 'finding', id: f.id, label: `${f.defectClass || 'Finding'} (${f.id.slice(-6)})` })),
      ...(this.newFindings ? [{ kind: 'new-finding', label: 'New findings' }] : []),
      ...(this.readings ? [{ kind: 'readings', label: 'Thickness readings' }] : [])];
    this.busy = true;
    this.backend.platformApi.changeRequests.raise(this.projectId!, { reason: this.reason.trim(), items, wordingOnly: this.wordingOnly })
      .then(() => { this.toastr.success('', 'Change requested: its Accountable Owner decides'); this.reason = ''; this.picked = {}; this.newFindings = false; this.readings = false; this.wordingOnly = false; this.load(); this.open = true; })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  decide(r: any, accept: boolean, kind?: 'data' | 'wording'): void {
    this.busy = true;
    this.backend.platformApi.changeRequests.decide(r.id, { accept, note: this.notes[r.id] || '', kind })
      .then(x => { this.toastr.success('', accept ? `Accepted: revision ${x.revision} is open` : 'Declined'); this.load(); this.open = true; })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
}
