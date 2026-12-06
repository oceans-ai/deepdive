import { Component, Input, OnChanges, ChangeDetectionStrategy } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * Qualifications in an organisation on grants (platform plan, identity C4; functions/src/api/qualifications.ts): one's
 * own (added, waiting for verification, verified, turned down, expiring), adding one with its certificate; for people
 * who manage access, those waiting for verification and everyone's, and recording one for someone; for
 * administrators, whether signing needs a qualification and the organisation's own types.
 */
@Component({
    selector: 'app-org-qualifications',
    styles: [`
    .org-card { padding: 24px 28px; margin-top: 16px; }
    .org-card__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    .org-card__head h2 { margin: 0 0 4px; font-size: 1.1rem; }
    .lead { color: var(--dd-ink-2); margin: 0 0 10px; font-size: 0.9rem; }
    .muted { color: var(--dd-ink-2); font-size: 0.82rem; }
    .sub { margin: 18px 0 8px; font-size: 1rem; }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; margin-top: 6px; }
    th { text-align: left; font-size: 0.72rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); padding: 6px; border-bottom: 1px solid var(--dd-line); }
    td { padding: 8px 6px; border-bottom: 1px solid var(--dd-line); vertical-align: top; }
    .st { font-size: 0.75rem; padding: 2px 8px; border-radius: 10px; white-space: nowrap; }
    .st.pending { background: var(--dd-watch-soft); color: var(--dd-watch); }
    .st.verified { background: var(--dd-ok-soft); color: var(--dd-ok); }
    .st.rejected, .st.expired { background: var(--dd-critical-soft); color: var(--dd-critical); }
    .st.soon { background: var(--dd-watch-soft); color: var(--dd-watch); }
    .tier { font-size: 0.72rem; padding: 1px 6px; border-radius: 8px; border: 1px solid var(--dd-line); margin-right: 3px; }
    .edit { background: var(--dd-raised); border: 1px solid var(--dd-line); border-radius: 6px; padding: 12px 14px; margin: 8px 0 12px; }
    .form { display: grid; gap: 4px 12px; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); align-items: end; }
    .row-actions { display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap; align-items: center; }
    .settings { display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }
    .w-100 { width: 100%; }
    input[type=date] { padding: 8px; border: 1px solid var(--dd-line); border-radius: 4px; font: inherit; width: 100%; box-sizing: border-box; }
  `],
    template: `
    @if (member) {
      <mat-card appearance="outlined" class="org-card" id="qualifications">
        <div class="org-card__head">
          <div><h2>Qualifications</h2>
          <p class="lead">Certificates that let people sign reports. Add yours with its certificate; someone who manages access verifies it. Only verified,
          unexpired ones count, for the tiers their type covers (T2 engineering, T3 safety / regulatory).</p></div>
          @if (canAdminister) {
            <div class="settings">
              @if (!enforcementLocked) { <mat-slide-toggle color="primary" [checked]="needs" (change)="setNeeds($event.checked)" id="q-needed">Signing needs a verified qualification</mat-slide-toggle> }
              <button mat-button color="primary" (click)="addingType = !addingType" id="q-type-open">+ A type of our own</button>
            </div>
          }
        </div>
        @if (canAdminister && enforcementLocked) { <dd-upsell feature="qualifications"></dd-upsell> }
        @if (addingType) {
          <div class="edit">
            <div class="form">
              <div><label class="dlg-label">Name</label><mat-form-field appearance="outline" class="w-100"><input matInput [(ngModel)]="typeDraft.name" name="tname" id="q-type-name"></mat-form-field></div>
              <div><label class="dlg-label">Covers</label>
              <div><mat-checkbox color="primary" [(ngModel)]="typeDraft.t2" name="t2">T2 engineering</mat-checkbox>&nbsp;
              <mat-checkbox color="primary" [(ngModel)]="typeDraft.t3" name="t3">T3 safety / regulatory</mat-checkbox></div></div>
            </div>
            <div class="row-actions"><button mat-button (click)="addingType = false">Cancel</button>
            <button mat-flat-button color="primary" (click)="addType()" [disabled]="busy || !typeDraft.name || (!typeDraft.t2 && !typeDraft.t3)">Add type</button></div>
          </div>
        }
        @if (mayVerify && waiting.length) {
          <h3 class="sub">Waiting for verification</h3>
          <table><thead><tr><th>Who</th><th>Qualification</th><th>Issued by</th><th>Expires</th><th></th></tr></thead>
          <tbody>@for (q of waiting; track q) {
            <tr [attr.data-q]="q.id">
              <td>{{ q.name }}</td><td>{{ q.typeName }}<div class="muted">{{ q.number }}</div></td><td>{{ q.issuer }}</td><td>{{ when(q.expires) | date:'mediumDate' }}</td>
              <td><div class="row-actions">
                @if (q.file) {
                  <a mat-button (click)="open(q)">Certificate</a>
                }
                @if (turningDown !== q.id) {
                  <button mat-flat-button color="primary" (click)="verify(q, true)" [disabled]="busy || q.uid === me">Verify</button>
                  <button mat-button (click)="turningDown = q.id; note = ''" [disabled]="q.uid === me">Turn down</button>
                }
                @if (turningDown === q.id) {
                  <mat-form-field appearance="outline"><input matInput [(ngModel)]="note" placeholder="Why" [attr.aria-label]="'Why ' + q.typeName + ' is turned down'"></mat-form-field>
                  <button mat-button (click)="turningDown = ''">Cancel</button>
                  <button mat-flat-button color="warn" (click)="verify(q, false)" [disabled]="busy || !note">Turn down</button>
                }
              </div></td></tr>
            }</tbody></table>
          }
          <div class="org-card__head" style="margin-top: 12px">
            <h3 class="sub" style="margin-top: 6px">{{ mayVerify ? 'Everyone' : 'Yours' }}</h3>
            <button mat-stroked-button color="primary" (click)="adding = !adding; draft = fresh()" id="q-add-open"><mat-icon>workspace_premium</mat-icon> Add a qualification</button>
          </div>
          @if (adding) {
            <div class="edit">
              <div class="form">
                @if (mayVerify) {
                  <div><label class="dlg-label">For</label>
                  <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="draft.uid" name="for" id="q-for">
                    @for (m of members; track m) {
                      <mat-option [value]="m.uid">{{ m.uid === me ? 'Me' : m.name }}</mat-option>
                    }</mat-select></mat-form-field></div>
                  }
                  <div><label class="dlg-label">Type</label>
                  <mat-form-field appearance="outline" class="w-100"><mat-select [(ngModel)]="draft.type" name="type" id="q-type">
                    @for (t of types; track t) {
                      <mat-option [value]="t.key">{{ t.name }} <span class="muted">({{ t.tiers.join(', ') }})</span></mat-option>
                    }</mat-select></mat-form-field></div>
                    <div><label class="dlg-label">Issued by</label><mat-form-field appearance="outline" class="w-100"><input matInput [(ngModel)]="draft.issuer" name="issuer" id="q-issuer"></mat-form-field></div>
                    <div><label class="dlg-label">Number</label><mat-form-field appearance="outline" class="w-100"><input matInput [(ngModel)]="draft.number" name="number" id="q-number"></mat-form-field></div>
                    <div><label class="dlg-label">Valid from</label><input type="date" [(ngModel)]="draft.validFrom" name="from" id="q-from"></div>
                    <div><label class="dlg-label">Expires</label><input type="date" [(ngModel)]="draft.expires" name="expires" id="q-expires"></div>
                    <div><label class="dlg-label">Certificate (PDF or image)</label><input type="file" accept="application/pdf,image/*" (change)="pickFile($event)" id="q-file"></div>
                  </div>
                  @if (draft.uid === me || !mayVerify) {
                    <div class="muted">It counts once someone who manages access has verified it.</div>
                  }
                  <div class="row-actions"><button mat-button (click)="adding = false">Cancel</button>
                  <button mat-flat-button color="primary" (click)="add()" [disabled]="busy || !draft.type || !draft.issuer || !draft.expires" id="q-save">Add</button></div>
                </div>
              }
              @if (shown.length) {
                <table>
                  <thead><tr>@if (mayVerify) {
                    <th>Who</th>
                    }<th>Qualification</th><th>Covers</th><th>Issued by</th><th>Expires</th><th>Status</th><th></th></tr></thead>
                    <tbody>@for (q of shown; track q) {
                      <tr [attr.data-q]="q.id">
                        @if (mayVerify) {
                          <td>{{ q.name }}</td>
                        }
                        <td>{{ q.typeName }}<div class="muted">{{ q.number }}</div></td>
                        <td>@for (t of q.tiers; track t) {
                          <span class="tier">{{ t }}</span>
                        }</td>
                        <td>{{ q.issuer }}</td>
                        <td>{{ when(q.expires) | date:'mediumDate' }}</td>
                        <td><span class="st" [ngClass]="statusClass(q)" [matTooltip]="q.note || ''">{{ statusText(q) }}</span></td>
                        <td><div class="row-actions">
                          @if (q.file) {
                            <a mat-button (click)="open(q)">Certificate</a>
                          }
                          <button mat-icon-button (click)="withdraw(q)" [attr.aria-label]="'Withdraw ' + q.typeName" matTooltip="Withdraw"><mat-icon>delete_outline</mat-icon></button>
                        </div></td></tr>
                      }</tbody>
                    </table>
                  }
                  @if (!shown.length) {
                    <p class="muted">No qualifications recorded yet.</p>
                  }
                </mat-card>
              }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class OrgQualificationsComponent implements OnChanges {
  @Input() orgId = '';
  @Input() memberIds: string[] = [];

  member = false;
  canAdminister = false;
  mayVerify = false;
  needs = false;
  /** Enforcing them at signing needs Enterprise (functions/src/features.ts); recording and verifying them: every edition. */
  enforcementLocked = false;
  types: any[] = [];
  all: any[] = [];
  members: any[] = [];
  me = '';
  adding = false;
  addingType = false;
  turningDown = '';
  note = '';
  busy = false;
  file: File | null = null;
  draft: any = this.fresh();
  typeDraft: any = { name: '', t2: true, t3: false };

  constructor(private backend: BackendService, private toastr: ToastrService) { }

  private get api() { return this.backend.platformApi; }
  when(v: any): any { return v?.$time || v?.toDate?.() || v; }
  get waiting(): any[] { return this.all.filter(q => q.status === 'pending'); }
  get shown(): any[] { return this.all.filter(q => q.status !== 'pending' || !this.mayVerify); }

  fresh() { return { uid: this.me, type: '', issuer: '', number: '', validFrom: '', expires: '' }; }

  ngOnChanges(): void { if (this.orgId) { this.load(); } }

  async load(): Promise<void> {
    this.me = this.backend.getCurrentUser()?.uid || '';
    const mine = await this.api.identity.permissions({ org: this.orgId }).catch(() => ({ permissions: [] as string[] }));
    this.canAdminister = mine.permissions.includes('administer');
    const [types, list] = await Promise.all([this.api.qualifications.types(this.orgId).catch(() => null), this.api.qualifications.list(this.orgId).catch(() => null)]);
    this.member = !!types && !!list;
    if (!types || !list) { return; }
    this.types = types.types;
    this.needs = types.signingNeedsQualification;
    this.enforcementLocked = types.enforcementLocked === true;
    this.all = list.qualifications;
    this.mayVerify = list.mayVerify;
    if (this.mayVerify && this.memberIds.length) {
      const people = await this.api.account.people(this.memberIds).catch(() => []);
      this.members = (people as any[]).map(p => ({ uid: p.id || p.uid, name: p.displayName || [p.firstName, p.lastName].filter(Boolean).join(' ') || p.email }));
    }
    if (!this.draft.uid) { this.draft.uid = this.me; }
  }

  pickFile(e: Event): void { const files = (e.target as HTMLInputElement).files; this.file = files && files.length ? files[0] : null; }

  statusText(q: any): string {
    if (q.status === 'verified' && q.expired) { return 'Expired'; }
    if (q.status === 'verified' && q.expiresSoon) { return 'Expires soon'; }
    return ({ pending: 'Waiting for verification', verified: 'Verified', rejected: 'Turned down' } as any)[q.status] || q.status;
  }
  statusClass(q: any): string { return q.status === 'verified' ? (q.expired ? 'expired' : q.expiresSoon ? 'soon' : 'verified') : q.status; }

  private done(p: Promise<any>, ok: string): void {
    this.busy = true;
    p.then(() => { this.toastr.success('', ok); return this.load(); }).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }

  add(): void {
    const d = this.draft;
    const run = async () => {
      let file: string | undefined;
      if (this.file) {
        const f = this.file;
        file = (await this.backend.storeFile('qualification-certificate', f, f.name, f.type || 'application/pdf', { orgId: this.orgId },
                                             () => `qualifications/${this.orgId}/${this.me}/${Date.now()}-${f.name.replace(/[^\w.-]+/g, '_')}`)).path;
      }
      const r = await this.api.qualifications.add(this.orgId, { type: d.type, issuer: d.issuer, number: d.number || undefined, validFrom: d.validFrom || undefined,
                                                                expires: d.expires, file, ...(d.uid && d.uid !== this.me ? { uid: d.uid } : {}) });
      this.adding = false; this.file = null; this.draft = this.fresh();
      return r;
    };
    this.done(run(), d.uid && d.uid !== this.me ? 'Qualification recorded' : 'Added: waiting for verification');
  }

  verify(q: any, accept: boolean): void {
    this.done(this.api.qualifications.verify(q.id, accept, accept ? undefined : this.note).then(() => { this.turningDown = ''; }),
              accept ? `${q.typeName} verified` : `${q.typeName} turned down`);
  }

  withdraw(q: any): void {
    if (!window.confirm(`Withdraw ${q.typeName}? It no longer counts for signing (signatures made with it keep it).`)) { return; }
    this.done(this.api.qualifications.withdraw(q.id), 'Withdrawn');
  }

  setNeeds(on: boolean): void {
    this.done(this.api.qualifications.signingSettings(this.orgId, on).then(() => { this.needs = on; }),
              on ? 'Signing now needs a verified qualification' : 'Signing no longer needs a qualification');
  }

  addType(): void {
    const t = this.typeDraft;
    this.done(this.api.qualifications.addType(this.orgId, { name: t.name, tiers: [t.t2 ? 'T2' : '', t.t3 ? 'T3' : ''].filter(Boolean) })
      .then(() => { this.addingType = false; this.typeDraft = { name: '', t2: true, t3: false }; }), 'Type added');
  }

  async open(q: any): Promise<void> {
    try { window.open(await this.backend.fileUrl(q.file), '_blank'); } catch (e) { this.toastr.error('', (e as any).message); }
  }
}
