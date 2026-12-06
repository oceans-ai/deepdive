import { ChangeDetectionStrategy, ChangeDetectorRef, Component } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * The operators' Personal data card (/operator#personal-data; functions/src/api/erasure.ts; security review G2, G7):
 * a person found by email; what the installation holds about them, as a file (a subject access request); their
 * erasure, confirmed with their email; the erasure register. Every look-up, export, erasure and reading of the
 * register is in the audit log.
 */
@Component({
  selector: 'app-personal-data-card',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2>Personal data</h2>
    <p class="sub">When someone asks what this installation holds about them, or asks to be erased. Find them by email.</p>
    <form class="pd__find" (ngSubmit)="find()">
      <input [(ngModel)]="email" name="email" placeholder="their email address" data-field="person-email" aria-label="Their email address">
      <button mat-stroked-button type="submit" [disabled]="busy || !email" data-action="find-person">Find</button>
    </form>
    @if (looked && !person) { <p data-part="no-person">No one with that email has an account here.</p> }
    @if (person) {
      <div class="pd__person" data-part="person">
        <b>{{ person.name || person.email }}</b> · {{ person.email }}
        @if (person.organisations?.length) { <div class="sub">{{ orgNames() }}</div> }
        @if (person.signedSealed) { <div class="sub" data-part="signed-sealed">Signed {{ person.signedSealed }} sealed report{{ person.signedSealed === 1 ? '' : 's' }}: these keep their name (a legal obligation to keep signed records).</div> }
        <div class="pd__acts">
          <button mat-stroked-button (click)="exportIt()" [disabled]="busy" data-action="export-person">Download what we hold</button>
          @if (person.operator) { <span class="sub">An operator: remove them as operator before erasing them.</span> }
          @else if (!erasing) { <button mat-stroked-button color="warn" (click)="erasing = true" data-action="erase-person">Erase…</button> }
        </div>
        @if (erasing) {
          <div class="pd__erase" data-part="erase">
            <p><b>Erasing can't be undone.</b> Their account goes (sign-in, profile, roles, notifications, invitations). Where their work stays for others
              (comments, history, findings), their name becomes "Former user #n". Sealed reports they signed keep their name, as the law requires;
              the erasure register says which.</p>
            <label>Type their email to confirm<input [(ngModel)]="confirm" data-field="erase-confirm"></label>
            <button mat-flat-button color="warn" (click)="erase()" [disabled]="busy || confirm.trim().toLowerCase() !== person.email.toLowerCase()" data-action="confirm-erase">Erase them</button>
            <button mat-button (click)="erasing = false">Cancel</button>
          </div>
        }
      </div>
    }
    @if (done) { <p data-part="erased">Erased: they are now <b>{{ done.label }}</b> ({{ done.records.changed }} records changed, {{ done.records.removed }} removed).</p> }
    <h3>The erasure register <button mat-button (click)="register()" data-action="show-register">Show</button></h3>
    @if (entries) {
      @if (!entries.length) { <p class="sub">No one has been erased.</p> }
      @for (e of entries; track e.n) {
        <div class="pd__entry" [attr.data-erasure]="e.n"><b>{{ e.label }}</b> · {{ e.at | date:'d MMM y' }}
          @if (e.sealedReports?.length) { · signed: @for (s of e.sealedReports; track s.sealId) { <span class="tag">{{ s.title || s.reportId }} rev {{ s.revision }}</span> } }
        </div>
      }
      <p class="sub">The register is for operators only, and each reading of it is in the audit log.</p>
    }`,
  styles: [`
    .sub { color: var(--dd-ink-2); font-size: .88rem; } h3 { font-size: 1rem; margin: 18px 0 6px; }
    .pd__find { display: flex; gap: 8px; } .pd__find input, .pd__erase input { font: inherit; padding: 6px 8px; border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); background: var(--dd-surface); color: var(--dd-ink); min-width: 280px; }
    .pd__person { margin-top: 12px; padding: 12px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); }
    .pd__acts { display: flex; gap: 8px; align-items: center; margin-top: 8px; }
    .pd__erase { margin-top: 10px; display: grid; gap: 8px; } .pd__erase label { display: grid; gap: 4px; }
    .pd__entry { padding: 4px 0; border-top: 1px solid var(--dd-line); } .tag { margin-left: 6px; font-size: .75rem; padding: 1px 6px; border: 1px solid var(--dd-line); border-radius: 3px; }
  `],
})
export class PersonalDataCardComponent {
  email = ''; confirm = '';
  person: any = null; looked = false; erasing = false; busy = false;
  done: any = null; entries: any[] | null = null;
  constructor(private backend: BackendService, private toastr: ToastrService, private cdr: ChangeDetectorRef) { }
  private api() { return this.backend.platformApi.operator; }
  orgNames() { return (this.person?.organisations || []).map((o: any) => o.name || o.id).join(', '); }
  find() {
    this.busy = true; this.done = null; this.erasing = false; this.confirm = '';
    this.api().person(this.email.trim()).then(r => { this.person = r.person; this.looked = true; })
      .catch(e => this.toastr.error(e.message)).finally(() => { this.busy = false; this.cdr.markForCheck(); });
  }
  exportIt() {
    this.busy = true;
    this.api().exportPerson(this.person.uid).then(data => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = `deepdive-person-${this.person.email}.json`; a.click(); URL.revokeObjectURL(a.href);
    }).catch(e => this.toastr.error(e.message)).finally(() => { this.busy = false; this.cdr.markForCheck(); });
  }
  erase() {
    this.busy = true;
    this.api().erasePerson(this.person.uid, this.confirm.trim()).then(r => { this.done = r; this.person = null; this.erasing = false; this.entries = null; })
      .catch(e => this.toastr.error(e.message)).finally(() => { this.busy = false; this.cdr.markForCheck(); });
  }
  register() {
    this.api().erasures().then(r => { this.entries = r.erasures || []; this.cdr.markForCheck(); }).catch(e => this.toastr.error(e.message));
  }
}
