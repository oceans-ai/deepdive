import { MailApi } from '../setup/mail-settings.component';
import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { FeaturesService } from '../services/features.service';
import { HelpService } from '../help/help.service';
import { SectionTab } from '../shared/section-tabs.component';

/**
 * The installation's operators (/operator; functions/src/api/operator.ts): the installation check and its edition
 * (functions/src/api/install-checks.ts), its organisations (names, kinds, how many
 * members and administrators: none of their data), a new organisation with its first administrator invited, and an
 * administrator invited for one that has none.
 */
@Component({
    selector: 'app-operator',
    template: `
    <div class="op">
      <div class="op__bar">
        <div><h1>This installation</h1><div class="sub">How this copy of deepdive is set up, and the organisations it holds. You set them up; their own people see their data.</div></div>
        <span class="op__acts"><button mat-button type="button" (click)="help.open()" data-act="help-here" title="Help on this screen (F1)"><mat-icon>help_outline</mat-icon> Help</button>
          <a mat-button href="/dashboard">Open deepdive</a></span>
      </div>
      @if (denied) {
        <p class="error">Only this installation's operators see this page.</p>
      }
      @if (!denied && community && (!community.community || community.community.version !== community.current.community)) {
        <div class="op__noterms" data-part="community-terms" role="alert">
          <mat-icon>gavel</mat-icon>
          <span><b>Accept Oceans.ai's terms for this installation.</b> Read the <a href="/oceans-terms/community" target="_blank" rel="noopener">Community terms
            for operators</a>{{ community.community ? ' (a new version)' : '' }} and Oceans.ai's <a href="/oceans-terms/privacy" target="_blank" rel="noopener">privacy notice</a>.
            <button mat-stroked-button type="button" (click)="acceptCommunity()" data-act="accept-community">I accept them for the organisation that runs it</button></span>
        </div>
      }
      @if (!denied && noTerms) {
        <div class="op__noterms" data-part="no-terms" role="alert">
          <mat-icon>gpp_bad</mat-icon>
          <span><b>No terms of use or privacy notice for this installation's users.</b> People use it without accepting any terms, and are told
            nothing about how their personal data is handled. As its operator (the data controller), you carry the risk of that.
            Publish your own on <a href="/operator#legal" (click)="tab = 'legal'">Terms and privacy</a>; deepdive offers none of its own.</span>
        </div>
      }
      @if (!denied) {
        <!-- one section at a time (shared/section-tabs.component.ts): the same tabs as Admin's long pages -->
        <app-section-tabs [sections]="tabs" [(active)]="tab"></app-section-tabs>
        @switch (tab) {
          @case ('installation') {
        <mat-card appearance="outlined" class="op__card" data-card="installation">
          <div class="op__inst">
            <h2>Installation</h2>
            @if (edition) {
              <span class="edition" title="The edition follows the licence (below): Community is the free platform; Professional and Enterprise come with a licence from Oceans.ai"
                    data-part="edition" [attr.data-tier]="tierOf(edition.level)">{{ edition.label }}</span>
            }
          </div>
          <app-install-checks [run]="runCheck" [sendTest]="sendTest" [testState]="testState" [mailTo]="myEmail"></app-install-checks>
        </mat-card>
        <mat-card appearance="outlined" class="op__card" data-card="licence">
          <app-licence-card></app-licence-card>
        </mat-card>
        <mat-card appearance="outlined" class="op__card" data-card="support">
          <app-support-card></app-support-card>
        </mat-card>
        <mat-card appearance="outlined" class="op__card" data-card="hosting">
          <h2>Who runs this copy</h2>
          <p class="sub">Decides how reports for clients with a brand kit look.</p>
          <mat-radio-group [value]="hostedBy" (change)="hostedBy = $event.value; saveHosting()" class="op__radios" aria-label="Who runs this copy">
            <mat-radio-button value="service-provider" id="hosting-provider">A service provider, for its clients: reports are co-branded (each template places the provider's logo)</mat-radio-button>
            <mat-radio-button value="client" id="hosting-client">The client itself: reports are entirely in the client's brand</mat-radio-button>
          </mat-radio-group>
        </mat-card>
        <mat-card appearance="outlined" class="op__card" data-card="sample">
          <h2>Sample organisations</h2>
          <p class="sub">Made-up organisations to explore deepdive with before using your own data, one per industry. You join each one you add as its
            administrator, and switch to it from the top bar. Everything in them is made up.</p>
          @for (s of samples; track s.key) {
            <div class="sample" [attr.data-sample]="s.key">
              <div><b>{{ s.label }}</b>: {{ sampleText(s.key) }}</div>
              @switch (s.state) {
                @case ('building') { <p data-part="sample-state" data-state="building"><mat-icon class="spin">autorenew</mat-icon> Being made (a minute or so)…</p> }
                @case ('ready') {
                  <p data-part="sample-state" data-state="ready">{{ s.name }} is ready.</p>
                  <div class="row">
                    <button mat-flat-button color="primary" type="button" (click)="openSample(s)" data-act="sample-open">Open it</button>
                    <button mat-button type="button" (click)="removeSample(s)" [disabled]="busy" data-act="sample-remove">Remove it</button>
                  </div>
                }
                @case ('failed') {
                  <p class="error" data-part="sample-state" data-state="failed">It couldn't be made: {{ s.error }}</p>
                  <div class="row"><button mat-flat-button color="primary" type="button" (click)="addSample(s)" [disabled]="busy" data-act="sample-add">Try again</button>
                    <button mat-button type="button" (click)="removeSample(s)" [disabled]="busy" data-act="sample-remove">Remove what was made</button></div>
                }
                @default { <button mat-stroked-button color="primary" type="button" (click)="addSample(s)" [disabled]="busy" data-act="sample-add">Add this sample</button> }
              }
            </div>
          }
        </mat-card>
        <mat-card appearance="outlined" class="op__card" data-card="support">
          <h2>Support contact</h2>
          <p class="sub">Shown in everyone's help menu (?). Until it's set, people see {{ supportForm.fallback || 'your email' }}.
            An organisation can set its own on Admin › Organisation: its people then see that one.</p>
          <form class="row" (ngSubmit)="saveSupport()" #sf="ngForm">
            <div><label class="dlg-label">Email</label><mat-form-field appearance="outline" class="w-100"><input matInput name="supEmail" type="email" [(ngModel)]="supportForm.email" required id="support-email"></mat-form-field></div>
            <div><label class="dlg-label">Name (optional)</label><mat-form-field appearance="outline" class="w-100"><input matInput name="supName" [(ngModel)]="supportForm.name" placeholder="e.g. IT service desk" id="support-name"></mat-form-field></div>
            <div><label class="dlg-label">Web page (optional)</label><mat-form-field appearance="outline" class="w-100"><input matInput name="supUrl" [(ngModel)]="supportForm.url" placeholder="https://" id="support-url"></mat-form-field></div>
            <button mat-flat-button color="primary" type="submit" [disabled]="busy || !sf.valid" id="support-save">Save</button>
          </form>
        </mat-card>
        <mat-card appearance="outlined" class="op__card" data-card="maps">
          <app-maps-card></app-maps-card>
        </mat-card>
          }
          @case ('email') {
        <mat-card appearance="outlined" class="op__card" data-card="email">
          <h2>Email</h2>
          <p class="sub">Your organisation's email provider, for every email deepdive sends: invitations, alerts, reports, password resets and account set-up.</p>
          <app-mail-settings [api]="mailApi" [mailTo]="myEmail"></app-mail-settings>
        </mat-card>
          }
          @case ('problems') {
        <mat-card appearance="outlined" class="op__card" data-card="problems">
          <h2>Problems reported</h2>
          <p class="sub">What people reported with ? › Report a problem, newest first. Each went by email to their support contact (their organisation's own, else this installation's), who replies to them.</p>
          @if (!problems.length) { <p class="sub" data-part="problems-none">None reported.</p> }
          @for (p of problems; track p.id) {
            <div class="prob" [class.done]="p.status === 'done'" [attr.data-problem]="p.id">
              <div class="prob__head"><b>{{ p.name || p.email || 'Someone' }}</b>@if (p.orgName) { <span>, {{ p.orgName }}</span> }
                <span class="sub"> · {{ when(p.at) }} · sent to {{ p.sentTo || 'nobody (no support contact)' }}</span>
                <button mat-button type="button" class="prob__state" (click)="markProblem(p)" [attr.data-act]="'problem-' + (p.status === 'done' ? 'reopen' : 'done')">{{ p.status === 'done' ? 'Open again' : 'Mark done' }}</button></div>
              <div class="prob__what">{{ p.what }}</div>
              <details><summary>The screen and errors</summary>
                <div class="sub">{{ p.page || 'not given' }} · {{ p.userAgent || '' }}</div>
                @for (e of p.errors || []; track $index) { <div class="prob__err">{{ e.at }} {{ e.method }} {{ e.path }} {{ e.status }}: {{ e.message }}</div> }
              </details>
            </div>
          }
        </mat-card>
          }
          @case ('organisations') {
        <mat-card appearance="outlined" class="op__card" data-card="organisations">
          <h2>Organisations ({{ orgs.length }})</h2>
          <div class="op__scroll">
          <table class="orgs">
            <thead><tr><th>Name</th><th>Kind</th><th class="n">Members</th><th class="n">Administrators</th><th></th></tr></thead>
            <tbody>
              @for (o of orgs; track o) {
                <tr>
                  <td [attr.data-org-row]="o.id">{{ o.name }}@if (o.sample) {
                    <span class="tag" title="A made-up sample organisation: it doesn't count">sample</span>
                  }
                  @if (o.clients) {
                    <span class="tag" data-part="org-clients" title="Its clients, looked after in its Admin › Clients and sites">{{ o.clients }} client{{ o.clients === 1 ? '' : 's' }}</span>
                  }
                  </td>
                  <td>{{ o.kind === 'vendor' ? 'Inspects for others' : o.kind === 'enterprise' ? 'Owns assets' : '—' }}</td>
                  <td class="n">{{ o.members }}</td>
                  <td class="n">{{ o.admins }}</td>
                  <td>@if (!o.admins) {
                    <button mat-button (click)="inviteAdmin(o)">Invite an administrator</button>
                  }</td>
                </tr>
              }
            </tbody>
          </table>
          </div>
        </mat-card>
        <mat-card appearance="outlined" class="op__card" data-card="new-organisation">
          <h2>New organisation</h2>
          @if (!roomForOrganisation) {
            <dd-upsell feature="several-organisations"></dd-upsell>
            <p class="sub" data-part="org-room">{{ orgLimitText }}</p>
          } @else {
          <form class="row" (ngSubmit)="create()" #f="ngForm">
            <div><label class="dlg-label">Name</label><mat-form-field appearance="outline" class="w-100"><input matInput name="name" [(ngModel)]="name" required></mat-form-field></div>
            <div><label class="dlg-label">Kind</label><mat-form-field appearance="outline" class="w-100">
            <mat-select name="kind" [(ngModel)]="kind">
              <mat-option value="enterprise">Owns assets</mat-option><mat-option value="vendor">Inspects for others</mat-option>
            </mat-select></mat-form-field></div>
            <div><label class="dlg-label">Its first administrator's email</label><mat-form-field appearance="outline" class="w-100">
            <input matInput name="adminEmail" type="email" [(ngModel)]="adminEmail" required></mat-form-field></div>
            <button mat-flat-button color="primary" type="submit" [disabled]="busy || !f.valid">Create and invite</button>
          </form>
          }
        </mat-card>
          }
          @case ('processing') {
        <mat-card appearance="outlined" class="op__card" data-card="processing">
          <app-processing-card></app-processing-card>
        </mat-card>
          }
          @case ('llm') {
        <mat-card appearance="outlined" class="op__card" data-card="llm">
          <app-llm-card></app-llm-card>
        </mat-card>
          }
          @case ('environment') {
        <mat-card appearance="outlined" class="op__card" data-card="environment">
          <app-environment-card></app-environment-card>
        </mat-card>
          }
          @case ('api-limits') {
        <mat-card appearance="outlined" class="op__card" data-card="api-limits">
          <app-api-limits-card></app-api-limits-card>
        </mat-card>
          }
          @case ('personal-data') {
        <mat-card appearance="outlined" class="op__card" data-card="personal-data">
          <app-personal-data-card></app-personal-data-card>
        </mat-card>
          }
          @case ('legal') {
        <mat-card appearance="outlined" class="op__card" data-card="legal">
          <app-legal-card></app-legal-card>
        </mat-card>
          }
          @case ('published-standards') {
        <mat-card appearance="outlined" class="op__card" data-card="published-standards">
          <app-published-standards-card></app-published-standards-card>
        </mat-card>
          }
        }
      }
    </div>`,
    styles: [`
    .op__noterms { display: flex; gap: 10px; align-items: flex-start; margin: 0 0 12px; padding: 10px 12px; border: 1px solid var(--dd-critical, #c62828);
                   border-left-width: 4px; border-radius: 6px; background: color-mix(in srgb, var(--dd-critical, #c62828) 7%, transparent); font-size: .9rem; }
    .op__noterms mat-icon { color: var(--dd-critical, #c62828); flex: none; }
    .sample { border-top: 1px solid var(--dd-line); padding: 10px 0; } .sample p { margin: 4px 0; }
    .prob { border-top: 1px solid var(--dd-line); padding: 10px 0; } .prob.done { opacity: 0.6; }
    .prob__head { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; } .prob__state { margin-left: auto; }
    .prob__what { white-space: pre-wrap; margin: 4px 0; } .prob__err { font-family: var(--dd-font-mono); font-size: 0.78rem; overflow-wrap: anywhere; }
    .op__radios { display: grid; gap: 8px; }
    /* left-aligned like the other pages (no centring gap); the column may shrink, wide tables scroll inside their card */
    .op { max-width: 1280px; margin: 0; padding: 24px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
    .op__scroll { overflow-x: auto; }
    .op__bar { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 1.5rem; } h2 { margin: 0 0 12px; font-size: 1.1rem; }
    .sub { color: var(--dd-ink-2); }
    .op__card { padding: 20px; }
    .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0 12px; align-items: end; }
    .row button { margin-bottom: 22px; }
    .orgs { width: 100%; border-collapse: collapse; }
    .orgs th, .orgs td { text-align: left; padding: 8px 6px; border-bottom: 1px solid var(--dd-line); }
    .orgs .n { text-align: right; font-variant-numeric: tabular-nums; }
    .tag { margin-left: 8px; font-size: 0.75rem; padding: 1px 6px; border: 1px solid var(--dd-line); border-radius: 3px; color: var(--dd-ink-2); }
    .error { color: var(--dd-critical); }
    .op__inst { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
    .edition { font-family: var(--dd-font-display); font-weight: 600; font-size: 0.82rem; letter-spacing: .04em; text-transform: uppercase;
      color: var(--dd-ink-2); border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius-sm); padding: 1px 8px;
      display: inline-flex; align-items: center; gap: 6px; }
    .edition select { font: inherit; text-transform: none; letter-spacing: 0; border: 0; background: transparent; color: var(--dd-ink); cursor: pointer; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class OperatorComponent implements OnInit {
  /** The page's sections, one at a time (#key in the address). */
  tab = 'installation';
  get tabs(): SectionTab[] {
    const noAdmin = this.orgs.filter(o => !o.admins).length;
    return [
      { key: 'installation', label: 'Installation', icon: 'dns', hint: 'Its edition, the installation check, who runs this copy and the support contact everyone sees.' },
      { key: 'legal', label: 'Terms and privacy', icon: 'gavel', hint: 'Who is responsible for personal data here, and the terms of use and privacy notice everyone accepts.' },
      { key: 'personal-data', label: 'Personal data', icon: 'person_search', hint: 'What the installation holds about someone, as a file; erasing someone; the erasure register.' },
      { key: 'email', label: 'Email', icon: 'mail', hint: 'The mail server every email goes through: invitations, alerts, reports and password resets.' },
      { key: 'problems', label: 'Problems', icon: 'report', badge: this.problemsOpen || undefined, hot: this.problemsOpen > 0,
        hint: 'Problems people reported (? › Report a problem): each also went to their support contact by email.' },
      { key: 'organisations', label: 'Organisations', icon: 'apartment', badge: noAdmin || this.orgs.length, hot: noAdmin > 0,
        hint: noAdmin ? `${noAdmin} organisation${noAdmin === 1 ? ' has' : 's have'} no administrator yet: invite one.` : 'The organisations this installation holds, and a new one with its first administrator.' },
      { key: 'processing', label: 'Processing', icon: 'memory', hint: 'How much heavy work (3D builds, AI, reports) runs at once, for whom, and what is waiting.' },
      { key: 'llm', label: 'Language model', icon: 'psychology', hint: 'The self-hosted language model the standards assistant and AI features use.' },
      { key: 'environment', label: 'Environmental data', icon: 'thunderstorm', hint: 'Where weather comes from, and how sensors\' readings are kept over the years.' },
      { key: 'api-limits', label: 'API limits', icon: 'speed', hint: 'How many calls organisations and their service accounts may make.' },
      { key: 'published-standards', label: 'Published standards', icon: 'menu_book', hint: 'Whether organisations may read published standards into the standards assistant.' },
    ];
  }
  // the installation's mail server (setup/mail-settings.component.ts)
  mailApi: MailApi = {
    read: () => this.backend.platformApi.operator.mail(),
    test: b => this.backend.platformApi.operator.mailTest(b),
    save: b => this.backend.platformApi.operator.mailSave(b),
    reset: () => this.backend.platformApi.operator.mailReset(),
  };
  orgs: any[] = [];
  denied = false;
  name = ''; kind = 'enterprise'; adminEmail = '';
  busy = false;
  edition: { level: string, label: string } | null = null;

  // the installation check (setup/install-checks.component.ts), and the edition with it
  tierOf(level: string): string { return ['professional', 'enterprise'].includes(level) ? level : 'community'; }

  runCheck = () => this.backend.platformApi.operator.checks().then(r => { this.edition = r.edition; return r.checks; });
  sendTest = (to: string) => this.backend.platformApi.operator.testMail(to);
  testState = (id: string) => this.backend.platformApi.operator.testMailState(id);
  get myEmail(): string { return this.backend.currentUser?.email || ''; }

  /** One organisation below Enterprise (functions/src/features.ts): the new-organisation form only when one more fits. */
  roomForOrganisation = true; orgLimitText = '';
  constructor(private backend: BackendService, private toastr: ToastrService, public help: HelpService, private features: FeaturesService) { }

  supportForm = { email: '', name: '', url: '', fallback: '' };
  hostedBy = 'service-provider';
  saveHosting(): void {
    this.backend.platformApi.brandKits.setHosting(this.hostedBy).then(() => this.toastr.success('', 'Saved')).catch(e => this.toastr.error('', e.message));
  }

  /** Problems people reported (functions/src/api/problems.ts). */
  problems: any[] = [];
  problemsOpen = 0;
  loadProblems(): void { this.backend.platformApi.operator.problems().then(r => { this.problems = r.problems; this.problemsOpen = r.open; }).catch(() => null); }
  markProblem(p: any): void {
    const status = p.status === 'done' ? 'open' : 'done';
    this.backend.platformApi.operator.setProblem(p.id, status).then(() => this.loadProblems()).catch(e => this.toastr.error('', e.message));
  }
  when(t: any): string { const d = new Date(t?.$time || t); return isNaN(+d) ? '' : d.toLocaleString(); }
  /** The made-up sample organisations, one per industry (functions/src/sample/sample-org.ts). */
  samples: { key: string, label: string, name: string, state: string, orgId?: string, error?: string | null }[] = [];
  private sampleTimer: any = null;
  sampleText(key: string): string {
    return key === 'renewables' ? 'a solar block (aerial thermography, a visual inspection) and a wind turbine (a drone blade inspection), its findings on generated illustrations.'
      : 'a refinery with a pressure vessel, piping and a storage tank, inspections with openly licensed photos and reviewed findings, UT readings over two campaigns.';
  }
  loadSample(): void {
    clearTimeout(this.sampleTimer);
    this.backend.platformApi.operator.samples().then(r => {
      this.samples = r.samples;
      if (r.samples.some(s => s.state === 'building')) { this.sampleTimer = setTimeout(() => this.loadSample(), 4000); }
    }).catch(() => null);
  }
  addSample(s: { key: string, label: string }): void {
    this.busy = true;
    this.backend.platformApi.operator.addSample(s.key).then(() => { this.toastr.info('', `The ${s.label} sample is being made`); this.loadSample(); })
      .catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
  removeSample(s: { key: string, label: string }): void {
    if (!window.confirm(`Remove the ${s.label} sample and everything in it? Anyone who joined it loses it too.`)) { return; }
    this.busy = true;
    const done = () => { this.toastr.success('', `The ${s.label} sample is removed`); this.loadSample(); };
    this.backend.platformApi.operator.removeSample(s.key).then(done)
      .catch(e => {
        // people's own work in it: asked again, never removed silently
        if (e?.code === 'sample-has-work' && window.confirm(`${e.message}.\n\nRemove the sample with their work?`)) {
          return this.backend.platformApi.operator.removeSample(s.key, true).then(done);
        }
        this.toastr.error('', e.message);
      }).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
  openSample(s: { orgId?: string }): void {
    if (!s.orgId) { return; }
    this.backend.platformApi.account.setHome(s.orgId).then(() => window.location.assign('/dashboard/home')).catch(e => this.toastr.error('', e.message));
  }

  /** The installation publishes no terms of use or privacy notice yet (legal.ts): the warning above the tabs. */
  noTerms = false;
  /** Oceans.ai's Community terms: accepted here (setup, or this page), and their current version. */
  community: any = null;
  acceptCommunity(): void {
    this.backend.platformApi.operator.acceptCommunity(this.community.current.community)
      .then(r => { this.community = { ...this.community, community: r.community }; this.toastr.success('', 'Accepted'); })
      .catch(e => this.toastr.error('', e.message));
  }

  ngOnInit(): void {
    this.backend.platformApi.operator.published().then((l: any) => { this.noTerms = !(l?.terms?.version && l?.privacy?.version); }).catch(() => null);
    this.backend.platformApi.operator.oceansAccepted().then(r => { this.community = r; }).catch(() => null);
    this.load();
    this.loadSample();
    this.loadProblems();
    this.backend.platformApi.brandKits.hosting().then(h => this.hostedBy = h.hostedBy).catch(() => null);
    this.backend.platformApi.account.support().then(x => {
      this.supportForm = x.set ? { email: x.email || '', name: x.name || '', url: x.url || '', fallback: '' } : { email: '', name: '', url: '', fallback: x.email || '' };
    }).catch(() => null);
  }

  saveSupport(): void {
    this.busy = true;
    const f = this.supportForm;
    this.backend.platformApi.operator.setSupport({ email: f.email.trim(), name: f.name.trim(), url: f.url.trim() })
      .then(() => this.toastr.success('', 'Support contact saved'))
      .catch(e => this.toastr.error('', e.message))
      .finally(() => this.busy = false);
  }

  load(): void {
    this.features.forget();
    this.features.of(null).then(f => {
      this.roomForOrganisation = f.roomForOrganisation !== false;
      this.orgLimitText = f.tier === 'enterprise' || (f.tier === 'professional' && (this.orgs?.length || 0) > 1)
        ? 'This installation has as many organisations as its licence gives: contact Oceans.ai for more.'
        : 'This installation runs one organisation, with any number of clients (Admin › Clients and sites); sample organisations don\'t count. More organisations come with Enterprise, or with Professional as an add-on.';
    });
    this.backend.platformApi.operator.organisations().then(o => this.orgs = o).catch(e => { if (e.status === 403) { this.denied = true; } else { this.toastr.error('', e.message); } });
  }

  create(): void {
    this.busy = true;
    this.backend.platformApi.operator.createOrganisation({ name: this.name.trim(), kind: this.kind, adminEmail: this.adminEmail.trim() })
      .then(() => { this.toastr.success('', `${this.name} set up; ${this.adminEmail} invited`); this.name = ''; this.adminEmail = ''; this.load(); })
      .catch(e => this.toastr.error('', e.message))
      .finally(() => this.busy = false);
  }

  inviteAdmin(o: any): void {
    const email = (window.prompt(`Who should administer ${o.name}? Their email:`) || '').trim();
    if (!email) { return; }
    this.backend.platformApi.operator.inviteAdmin(o.id, email)
      .then(() => this.toastr.success('', `${email} invited`))
      .catch(e => this.toastr.error('', e.message));
  }
}
