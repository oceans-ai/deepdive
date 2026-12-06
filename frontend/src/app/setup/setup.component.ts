import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { BackendService } from '../services/backend.service';
import { SignInService } from '../services/sign-in.service';
import { MailApi } from './mail-settings.component';
import { InstallCheck } from '../services/platform-api';

/**
 * The first run of an installation (/setup; functions/src/api/operator.ts): whoever installed it enters the setup code
 * (from the deployment's settings or the API's log) and becomes its first operator; for a single-company installation,
 * also its organisation's first administrator. Then straight on to set up their account (Keycloak: terms, password,
 * name) and into the app. Between the code and the account, the installation check (setup/install-checks.component.ts):
 * the database, sign-in, file storage, the app's address, the optional services and a test email; then the mail server
 * (setup/mail-settings.component.ts: their email provider, or skipped for the outbox).
 */
@Component({
    selector: 'app-setup',
    template: `
    <div class="setup">
      <mat-card appearance="outlined" class="setup__card">
        @if (needed === null) {
          <p>Checking this installation…</p>
        }
        @if (needed === false) {
          <h1>deepdive is set up</h1>
          <p class="meta">This installation has its operators already.</p>
          <div class="actions"><a mat-flat-button color="primary" href="/dashboard">Sign in</a></div>
        }
        @if (needed) {
          <h1>Set up deepdive</h1>
          <ol class="steps" aria-label="Steps">
            <li [class.on]="step === 'code'">Setup code</li><li [class.on]="step === 'check'">Check</li><li [class.on]="step === 'email'">Email</li><li [class.on]="step === 'installation'">This installation</li><li [class.on]="step === 'account'">You and your organisation</li>
          </ol>
          @if (step === 'code') {
            <form (ngSubmit)="toCheck()" #c="ngForm">
              <p class="meta">You'll run this installation. Enter the setup code from its settings (SETUP_CODE), or from the platform API's log when it started.</p>
              <div><label class="dlg-label">Setup code</label><mat-form-field appearance="outline" class="w-100">
              <input matInput name="code" [(ngModel)]="code" required autocomplete="off"></mat-form-field></div>
              <div><label class="dlg-label">Your email</label><mat-form-field appearance="outline" class="w-100">
              <input matInput name="email" type="email" [(ngModel)]="email" required email autocomplete="email"></mat-form-field></div>
              @if (error) { <p class="error">{{ error }}</p> }
              <div class="actions"><button mat-flat-button color="primary" type="submit" [disabled]="busy || !c.valid">Next</button></div>
            </form>
          }
          @if (step === 'check') {
            <p class="meta">Whether this installation has what it needs. Fix anything marked red before going on; the rest can wait.</p>
            <app-install-checks [run]="runCheck" [sendTest]="sendTest" [testState]="testState" [mailTo]="email" (ready)="usable = $event" (checked)="checks = $event"></app-install-checks>
            <div class="actions">
              <button mat-button type="button" (click)="step = 'code'">Back</button>
              <button mat-flat-button color="primary" type="button" (click)="step = 'email'" [disabled]="!usable">Next</button>
            </div>
          }
          @if (step === 'email') {
            <p class="meta">Where deepdive sends its emails: invitations, alerts, reports and password resets. Use your organisation's own email provider.
              No details to hand? Skip it: emails are kept on this machine until you set it on the Operator page.</p>
            <app-mail-settings [api]="mailApi" [mailTo]="email"></app-mail-settings>
            <div class="actions">
              <button mat-button type="button" (click)="step = 'check'">Back</button>
              <button mat-flat-button color="primary" type="button" (click)="toInstallation()" data-act="setup-email-next">Next</button>
            </div>
          }
          @if (step === 'installation') {
            <form (ngSubmit)="step = 'account'" #i="ngForm">
              <h2 class="sub">Support contact</h2>
              <p class="meta">Who people contact for help with their account: shown in everyone's help menu. Each organisation can set its own later
                (Admin › Organisation); its people then see that one instead.</p>
              <div class="row2">
                <div><label class="dlg-label">Email</label><mat-form-field appearance="outline" class="w-100">
                <input matInput name="supEmail" type="email" [(ngModel)]="supEmail" required email data-field="setup-support-email"></mat-form-field></div>
                <div><label class="dlg-label">Name (optional)</label><mat-form-field appearance="outline" class="w-100">
                <input matInput name="supName" [(ngModel)]="supName" placeholder="e.g. IT service desk" data-field="setup-support-name"></mat-form-field></div>
              </div>
              <div><label class="dlg-label">Web page (optional)</label><mat-form-field appearance="outline" class="w-100">
              <input matInput name="supUrl" [(ngModel)]="supUrl" placeholder="https://" pattern="https://.+" data-field="setup-support-url"></mat-form-field></div>
              <h2 class="sub">Licence (optional)</h2>
              <p class="meta">Without one, this installation runs Community, the free edition. Professional and Enterprise come with a licence
                from Oceans.ai: paste it here, or add it later on Operator › Installation.</p>
              <mat-form-field appearance="outline" class="w-100"><textarea matInput name="licence" rows="2" [(ngModel)]="licence"
                placeholder="deepdive-licence-1.…" data-field="setup-licence"></textarea></mat-form-field>
              @if (licence.trim()) {
                <mat-checkbox name="licenceAccept" [(ngModel)]="licenceAccept" required data-field="setup-licence-accept">I accept the
                  <a href="/oceans-terms/licence" target="_blank">licence terms</a>, including the access terms for the official images, for the
                  organisation that runs this installation.</mat-checkbox>
              }
              <h2 class="sub">Terms</h2>
              <mat-checkbox name="communityAccept" [(ngModel)]="communityAccept" required data-field="setup-community-accept">I accept Oceans.ai's
                <a href="/oceans-terms/community" target="_blank" rel="noopener">Community terms for operators</a> for the organisation that runs this
                installation, and have read Oceans.ai's <a href="/oceans-terms/privacy" target="_blank" rel="noopener">privacy notice</a>.</mat-checkbox>
              <p class="meta">This installation's own terms of use and privacy notice for its users are yours: publish them on Operator › Terms and privacy
                after setup (deepdive offers none of its own). Until you do, people use it without accepting any terms, at your risk as its operator.</p>
              <h2 class="sub">Keep informed (optional)</h2>
              <mat-checkbox name="keepInformed" [(ngModel)]="keepInformed" data-field="setup-keep-informed">Tell me about new versions and security
                updates: sends your email (next step) and this installation's id to Oceans.ai, nothing else. Unsubscribe any time.</mat-checkbox>
              <h2 class="sub">Samples to explore</h2>
              <mat-checkbox name="sample" [(ngModel)]="sample" data-field="setup-sample">Add made-up sample organisations for the industries you
                choose next (Oil & gas: a refinery; Renewables: a solar block and a wind turbine), to look around in before using your own data.
                Remove them any time on Operator › Installation.</mat-checkbox>
              <h2 class="sub">Optional parts</h2>
              <ul class="parts" data-part="setup-parts">
                @for (p of parts; track p.key) {
                  <li [attr.data-part-state]="p.state" [attr.data-key]="p.key"><mat-icon [class.on]="p.state === 'ok'">{{ p.state === 'ok' ? 'check_circle' : 'remove_circle_outline' }}</mat-icon>
                    <span><b>{{ p.label }}</b>: {{ p.detail }}</span></li>
                }
              </ul>
              <p class="meta">Add or remove them on the server with <code>./deepdive parts</code>.</p>
              <div class="actions">
                <button mat-button type="button" (click)="step = 'email'">Back</button>
                <button mat-flat-button color="primary" type="submit" [disabled]="!i.valid" data-act="setup-installation-next">Next</button>
              </div>
            </form>
          }
          @if (step === 'account') {
            <form (ngSubmit)="submit()" #f="ngForm">
              <div><label class="dlg-label">Your name</label><mat-form-field appearance="outline" class="w-100">
              <input matInput name="name" [(ngModel)]="name" autocomplete="name"></mat-form-field></div>
              <mat-radio-group name="shape" [(ngModel)]="shape" class="shape">
                <mat-radio-button value="one">For one organisation: mine (I'll also be its administrator)</mat-radio-button>
                <mat-radio-button value="many">For several organisations, each with its own administrators (Enterprise; Professional as an add-on)</mat-radio-button>
              </mat-radio-group>
              @if (shape === 'one') {
                <div><label class="dlg-label">Organisation's name</label><mat-form-field appearance="outline" class="w-100">
                <input matInput name="orgName" [(ngModel)]="orgName" required></mat-form-field></div>
                <mat-radio-group name="kind" [(ngModel)]="kind" class="shape">
                  <mat-radio-button value="enterprise">It owns the assets</mat-radio-button>
                  <mat-radio-button value="vendor">It inspects assets for others</mat-radio-button>
                </mat-radio-group>
                <label class="dlg-label">Its industries</label>
                <p class="meta">Each industry pack brings its kinds of assets, profiles and standards, inspection types and reports. Choose one or more;
                  the first is its main one. You can change them later (Admin › Industry packs).</p>
                @if (sample) { <p class="meta" data-part="setup-samples">Samples added: {{ sampleNames }}.</p> }
                <div class="packs" data-part="setup-packs">
                  @for (p of packList; track p.key) {
                    <label class="pack" [class.on]="packs.has(p.key)"><input type="checkbox" [checked]="packs.has(p.key)" (change)="togglePack(p.key)" [attr.data-pack]="p.key">
                      <span><b>{{ p.name }}</b><small>{{ p.summary }}</small></span></label>
                  }
                </div>
              }
              @if (error) { <p class="error">{{ error }}</p> }
              <div class="actions">
                <button mat-button type="button" (click)="step = 'installation'">Back</button>
                <button mat-flat-button color="primary" type="submit" [disabled]="busy || !f.valid || (shape === 'one' && !packs.size)">Set up</button>
              </div>
            </form>
          }
        }
      </mat-card>
    </div>`,
    styles: [`
    .setup { min-height: 90vh; display: grid; place-items: center; padding: 24px 16px; }
    .setup__card { width: 100%; max-width: 600px; padding: 28px; }
    .steps { display: flex; gap: 6px; list-style: none; padding: 0; margin: 0 0 16px; counter-reset: s; flex-wrap: wrap; }
    .steps li { counter-increment: s; font-size: 0.82rem; color: var(--dd-ink-3); padding: 3px 10px 3px 6px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); }
    .steps li::before { content: counter(s); font-family: var(--dd-font-mono); margin-right: 6px; }
    .steps li.on { color: var(--dd-primary); border-color: var(--dd-primary); background: var(--dd-primary-soft); font-weight: 600; }
    form { display: grid; gap: 4px; }
    h1 { margin: 0 0 8px; font-size: 1.5rem; }
    .meta { color: var(--dd-ink-2); margin: 0 0 14px; }
    .shape { display: grid; gap: 8px; margin: 4px 0 16px; }
    .error { color: var(--dd-critical); }
    h2.sub { font-size: 1rem; margin: 14px 0 4px; }
    .row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .parts { list-style: none; padding: 0; margin: 4px 0; display: grid; gap: 6px; font-size: 0.9rem; }
    .parts li { display: flex; gap: 8px; align-items: flex-start; } .parts mat-icon { color: var(--dd-ink-3); font-size: 20px; width: 20px; height: 20px; } .parts mat-icon.on { color: var(--dd-ok); }
    .packs { display: grid; gap: 6px; margin: 4px 0 14px; }
    .pack { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); cursor: pointer; }
    .pack.on { border-color: var(--dd-primary); background: var(--dd-primary-soft); }
    .pack span { display: grid; } .pack small { color: var(--dd-ink-2); }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class SetupComponent implements OnInit {
  needed: boolean | null = null;
  step: 'code' | 'check' | 'email' | 'installation' | 'account' = 'code';
  keepInformed = false;
  // This installation: its support contact (the installer's email to start with), edition, which optional parts run
  supEmail = ''; supName = ''; supUrl = ''; licence = ''; sample = false;
  communityAccept = false; communityTerms = 0; licenceAccept = false; licenceTerms = 0;
  /** The samples for the industries ticked (as the API's samplesFor: Solar or Wind, Renewables; the others, Oil & gas). */
  get sampleKeys(): string[] {
    const packs = this.shape === 'one' && this.packs.size ? [...this.packs] : ['process'];
    return [...new Set(packs.map(p => ['solar', 'wind'].includes(p) ? 'renewables' : 'oil-gas'))];
  }
  get sampleNames(): string { return this.sampleKeys.map(k => k === 'renewables' ? 'Renewables (solar and wind)' : 'Oil & gas and process').join(', ') || 'none yet: tick an industry'; }
  checks: InstallCheck[] = [];
  get parts(): InstallCheck[] { return this.checks.filter(c => c.key.startsWith('part:')); }
  // the first organisation's industry packs, in the order ticked (the first is its main one)
  packList: { key: string, name: string, summary: string }[] = [];
  packs = new Set<string>();
  togglePack(k: string): void { if (this.packs.has(k)) { this.packs.delete(k); } else { this.packs.add(k); } this.packs = new Set(this.packs); }
  toInstallation(): void {
    if (!this.supEmail) { this.supEmail = this.email.trim(); }
    this.step = 'installation';
  }
  code = ''; email = ''; name = ''; shape: 'one' | 'many' = 'one'; orgName = ''; kind = 'enterprise';
  busy = false; error = ''; usable = false;

  // the installation check, with the setup code (app-install-checks)
  runCheck = () => this.backend.platformApi.operator.setupCheck(this.code.trim());
  sendTest = (to: string) => this.backend.platformApi.operator.setupTestMail(this.code.trim(), to);
  testState = (id: string) => this.backend.platformApi.operator.setupTestMailState(this.code.trim(), id);
  // the mail server (app-mail-settings), with the setup code
  mailApi: MailApi = {
    read: () => this.backend.platformApi.operator.setupMail(this.code.trim()),
    test: b => this.backend.platformApi.operator.setupMailTest(this.code.trim(), b),
    save: b => this.backend.platformApi.operator.setupMailSave(this.code.trim(), b),
  };

  constructor(private backend: BackendService, private signIn: SignInService) { }

  ngOnInit(): void {
    this.backend.platformApi.operator.oceansTerms('licence').then(t => this.licenceTerms = t.version).catch(() => null);
    this.backend.platformApi.operator.oceansTerms('community').then(t => this.communityTerms = t.version).catch(() => null);
    this.backend.platformApi.operator.setupInfo().then(r => { this.needed = r.needed; this.packList = r.packs || []; }).catch(e => { this.needed = true; this.error = e.message; });
  }

  /** The code is checked by the installation check itself (a wrong one says so there, with Back). */
  toCheck(): void { this.error = ''; this.usable = false; this.step = 'check'; }

  submit(): void {
    this.busy = true; this.error = '';
    this.backend.platformApi.operator.setUp({
      code: this.code.trim(), email: this.email.trim(), name: this.name.trim(),
      organisation: this.shape === 'one' ? { name: this.orgName.trim(), kind: this.kind, packs: [...this.packs] } : null,
      support: this.supEmail.trim() ? { email: this.supEmail.trim(), name: this.supName.trim() || null, url: this.supUrl.trim() || null } : null,
      ...(this.licence.trim() ? { licence: this.licence.trim(), acceptLicenceTerms: this.licenceAccept ? this.licenceTerms : null } : {}),
      ...(this.sample ? { samples: this.sampleKeys } : {}),
      ...(this.keepInformed ? { keepInformed: true } : {}),
      acceptCommunityTerms: this.communityAccept ? this.communityTerms : null,
    })
      .then(r => this.signIn.signIn(r.returnTo, r.ticket ? { dd_invite: r.ticket } : {}))
      .catch(e => { this.error = e.message; this.busy = false; });
  }
}
