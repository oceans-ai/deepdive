import { Component, Input, OnChanges, ChangeDetectionStrategy } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { FeaturesService } from '../services/features.service';

/**
 * Leavers and handover on the Organisation page (platform plan, identity D3; functions/src/api/handover.ts): start a
 * handover for someone leaving (on a day) or moving inside the company; its pack (what they are accountable for, their
 * open items, their recent decisions); a successor named per scope, who accepts on their Home page. A leaver whose
 * scopes still wait on their day is held (keeps access) until they are taken over.
 */
@Component({
    selector: 'app-org-handovers',
    styles: [`
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .org-card__head h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .lead { color: var(--dd-ink-2); margin: 0 0 10px; font-size: 0.9rem; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    .form { display: flex; gap: 12px; flex-wrap: wrap; align-items: flex-end; margin: 6px 0 12px; }
    .form label { display: grid; gap: 4px; font-size: 0.86rem; }
    select, input[type=date] { padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: 4px; background: var(--dd-surface); font: inherit; }
    .ho { border: 1px solid var(--dd-line); border-radius: 6px; padding: 12px 14px; margin: 10px 0; }
    .ho__head { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; align-items: baseline; }
    .ho__head b { font-size: 0.98rem; }
    .state { font-size: 0.78rem; padding: 2px 10px; border-radius: 10px; white-space: nowrap; background: var(--dd-raised); color: var(--dd-ink-2); }
    .state.held { background: var(--dd-watch-soft); color: var(--dd-watch); }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; margin-top: 6px; }
    td, th { padding: 6px; border-bottom: 1px solid var(--dd-line); vertical-align: middle; text-align: left; }
    th { color: var(--dd-ink-2); font-weight: 500; }
    .ok { color: var(--dd-ok); } .wait { color: var(--dd-watch); }
    .items { display: flex; gap: 18px; flex-wrap: wrap; font-size: 0.84rem; margin-top: 8px; color: var(--dd-ink-2); }
    .items span b { font-weight: 600; }
    details { margin-top: 8px; font-size: 0.84rem; } summary { cursor: pointer; color: var(--dd-ink-2); }
    .row-actions { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; align-items: center; }
  `],
    template: `
    @if (data && (data.mayStart || data.handovers.length)) {
      <mat-card appearance="outlined" class="org-card" id="handovers">
        <div class="org-card__head">
          <div><h2>Leavers and handovers</h2>
          <p class="lead">When someone leaves or moves on, what they are accountable for is handed to a successor, who accepts it. A leaver keeps access
          past their day until every scope is taken over.</p></div>
        </div>
        @if (locked) { <dd-upsell feature="handovers"></dd-upsell> }
        @if (data.mayStart && !locked) {
          <div class="form">
            <label>Who
              <select [(ngModel)]="draft.uid" id="ho-who"><option value="">Choose someone</option>
              @for (p of people; track p) {
                <option [value]="p.uid">{{ p.name }}</option>
              }</select></label>
              <label>What
                <select [(ngModel)]="draft.kind" id="ho-kind"><option value="leaving">Leaving the organisation</option><option value="moving">Moving inside the company</option></select></label>
                @if (draft.kind === 'leaving') {
                  <label>Their last day
                    <input type="date" [(ngModel)]="draft.leaveOn" id="ho-date"></label>
                  }
                  <button mat-stroked-button color="primary" (click)="start()" [disabled]="busy || !draft.uid || (draft.kind === 'leaving' && !draft.leaveOn)" id="ho-start">Start a handover</button>
                </div>
              }
              @if (!data.handovers.length) {
                <p class="muted">No handovers under way.</p>
              }
              @for (h of data.handovers; track h) {
                <div class="ho" [attr.data-handover]="h.id">
                  <div class="ho__head">
                    <div><b>{{ h.name }}</b> · {{ h.kind === 'moving' ? 'moving inside the company' : ('leaving ' + (when(h.leaveOn) | date:'d MMM y')) }}</div>
                    <span class="state" [class.held]="h.status === 'held'">{{ h.status === 'held' ? 'Held: waiting for successors' : (h.waiting ? h.waiting + ' to take over' : 'All taken over') }}</span>
                  </div>
                  @if (h.status === 'held' && h.heldBecause) {
                    <p class="muted">{{ h.heldBecause }}</p>
                  }
                  @if (h.scopes.length) {
                    <table><thead><tr><th>Accountable for</th><th>Successor</th><th></th></tr></thead><tbody>
                    @for (s of h.scopes; track s) {
                      <tr [attr.data-scope]="s.scope.kind + ':' + s.scope.id">
                        <td>{{ s.scopeName }} <span class="muted">({{ s.scope.kind === 'org' ? 'organisation' : s.scope.kind }})</span></td>
                        <td>
                          @if (s.acceptedAt) {
                            <span class="ok">{{ s.successorName }} took over</span>
                          }
                          @if (!s.acceptedAt && s.settled) {
                            <span class="muted">Someone else was named</span>
                          }
                          @if (!s.acceptedAt && !s.settled) {
                            @if (s.successor) {
                              <span class="wait">{{ s.successorName }}: waiting for them to accept</span>
                            }
                            @if (!s.successor) {
                              <span class="wait">Nobody named{{ s.declinedAt ? ' (the last one declined)' : '' }}{{ s.successorLeft ? ' (the last one left)' : '' }}</span>
                            }
                          }
                        </td>
                        <td>@if (!s.acceptedAt && !s.settled) {
                          <div class="row-actions">
                            <select [(ngModel)]="pick[h.id + s.scope.id]" [attr.aria-label]="'Successor for ' + s.scopeName" class="ho-pick">
                              <option value="">Name a successor</option>
                              @for (p of peopleBut(h.uid); track p) {
                                <option [value]="p.uid">{{ p.name }}</option>
                              }</select>
                              <button mat-button color="primary" (click)="nominate(h, s)" [disabled]="busy || !pick[h.id + s.scope.id]" class="ho-name">Name</button>
                            </div>
                          }</td></tr>
                        }</tbody></table>
                      }
                      @if (!h.scopes.length) {
                        <p class="muted">They aren't the Accountable Owner of anything here{{ h.kind === 'leaving' ? ': they leave on their day.' : '.' }}</p>
                      }
                      <div class="items">
                        <span><b>{{ h.openItems.inspections.length }}</b> open inspection{{ h.openItems.inspections.length === 1 ? '' : 's' }}</span>
                        <span><b>{{ h.openItems.signatures.length }}</b> signature{{ h.openItems.signatures.length === 1 ? '' : 's' }} on unsealed reports</span>
                        <span><b>{{ h.openItems.changeRequests.length }}</b> open change request{{ h.openItems.changeRequests.length === 1 ? '' : 's' }}</span>
                        <span><b>{{ h.openItems.deputyFor.length }}</b> deputy slot{{ h.openItems.deputyFor.length === 1 ? '' : 's' }}</span>
                      </div>
                      @if (h.openItems.inspections.length || h.decisions.length) {
                        <details>
                          <summary>Open inspections and recent decisions</summary>
                          @for (p of h.openItems.inspections; track p) {
                            <p>Inspection: {{ p.name }}</p>
                          }
                          @for (d of h.decisions; track d) {
                            <p>Decided {{ when(d.decidedAt) | date:'d MMM y' }}: change request {{ d.status }}{{ d.note ? ' — ' + d.note : '' }}</p>
                          }
                          @if (h.openItems.signatures.length) {
                            <p class="muted">T3 signatures on unsealed reports are removed when they leave: someone else signs that slot afresh.</p>
                          }
                        </details>
                      }
                      <div class="row-actions"><button mat-button (click)="cancel(h)" [disabled]="busy" class="ho-cancel">Cancel the handover</button></div>
                    </div>
                  }
                </mat-card>
              }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class OrgHandoversComponent implements OnChanges {
  @Input() orgId = '';
  @Input() memberIds: string[] = [];
  data: any = null;
  people: { uid: string, name: string }[] = [];
  draft: any = { uid: '', kind: 'leaving', leaveOn: '' };
  pick: Record<string, string> = {};
  busy = false;

  /** Handovers need Enterprise (functions/src/features.ts): those under way can still finish. */
  locked = false;
  constructor(private backend: BackendService, private toastr: ToastrService, private features: FeaturesService) { }

  private get api() { return this.backend.platformApi; }
  when(v: any): any { return v?.$time || v?.toDate?.() || v; }
  peopleBut(uid: string) { return this.people.filter(p => p.uid !== uid); }

  ngOnChanges(): void { if (this.orgId) { this.features.allowed(this.orgId, 'handovers').then(a => this.locked = !a); this.load(); } }

  async load(): Promise<void> {
    this.data = await this.api.handovers.list(this.orgId).catch(() => null);
    if (this.data && this.memberIds.length && !this.people.length) {
      const ps = await this.api.account.people(this.memberIds).catch(() => []);
      this.people = this.memberIds.map(uid => {
        const p = ps.find((x: any) => x.id === uid || x.uid === uid);
        return { uid, name: p?.displayName || p?.email || uid };
      }).sort((a, b) => a.name.localeCompare(b.name));
    }
  }

  private run(p: Promise<any>, ok: string): void {
    this.busy = true;
    p.then(() => { this.toastr.success('', ok); return this.load(); }).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  start(): void {
    const d = this.draft;
    this.run(this.api.handovers.start(this.orgId, { uid: d.uid, kind: d.kind, ...(d.kind === 'leaving' ? { leaveOn: new Date(d.leaveOn + 'T00:00:00') } : {}) })
      .then(() => this.draft = { uid: '', kind: 'leaving', leaveOn: '' }), 'Handover started');
  }
  nominate(h: any, s: any): void {
    const to = this.pick[h.id + s.scope.id];
    this.run(this.api.handovers.nominate(h.id, s.scope, to), 'Successor named: they are asked to accept');
  }
  cancel(h: any): void {
    if (!window.confirm(`Cancel the handover for ${h.name}? Nothing moves, and they stay.`)) { return; }
    this.run(this.api.handovers.cancel(h.id), 'Handover cancelled');
  }
}
