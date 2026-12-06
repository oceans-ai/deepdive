import { Component, ChangeDetectionStrategy, OnDestroy, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { filter, take, takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import * as XLSX from 'xlsx';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';
import { ASSET_CLASSES, AssetClass, INDUSTRY_PRESETS, findAssetClass } from '../models/hierarchy';

type Step = 'organisation' | 'sites' | 'assets' | 'team' | 'done';
const STEPS: { key: Step, label: string }[] = [
  { key: 'organisation', label: 'Organisation' }, { key: 'sites', label: 'Sites' }, { key: 'assets', label: 'Assets' },
  { key: 'team', label: 'Team' }, { key: 'done', label: 'Done' },
];
/** The industry a word set belongs to, on people's profiles (configuration/company industries). */
const INDUSTRY_OF: Record<string, string> = {
  solar: 'Renewable energy', 'offshore-wind': 'Renewable energy', 'offshore-oil-gas': 'Offshore oil and gas', maritime: 'Maritime',
  infrastructure: 'Infrastructure', 'process-plant': 'Oil and gas and process',
};

/**
 * A new organisation's guided setup (/dashboard/setup; onboarding O2; functions/src/api/setup-guide.ts): its owner's
 * first steps, each skippable, where they are kept on the organisation (setupGuide), so it can be finished later:
 *   1 the organisation: its name, who it works for, its kinds of asset (word sets) and its role names (pack);
 *   2 its first sites (and, for an organisation that inspects for others, their clients);
 *   3 its first assets, one at a time or from a spreadsheet (a template to fill in; checked before anything is made);
 *   4 its team, invited with their roles;
 * then a summary. Home offers it again until it is done (workspace/home.component.ts).
 */
@Component({
  selector: 'app-setup-guide',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <div class="ws-page">
      <div class="ws-bar">
        <div><h1>Set up {{ org.organisation?.name || 'your organisation' }}</h1>
          <div class="ws-bar__sub">A few steps to get going. Skip any of them; you can come back from Home.</div></div>
        <div class="ws-bar__actions"><button mat-stroked-button (click)="later()" data-act="later">Finish later</button></div>
      </div>
      <div class="ws-body sg">
        <ol class="sg__steps" aria-label="Steps">
          @for (s of steps; track s.key; let i = $index) {
            <li [class.on]="step === s.key" [class.done]="isDone(s.key)">
              <button type="button" (click)="go(s.key)" [attr.aria-current]="step === s.key ? 'step' : null">
                <span class="n">@if (isDone(s.key)) {<mat-icon>check</mat-icon>} @else { {{ i + 1 }} }</span>{{ s.label }}</button>
            </li>
          }
        </ol>

        <mat-card appearance="outlined" class="sg__card" [attr.data-step]="step">
          @switch (step) {
            @case ('organisation') {
              <h2>Your organisation</h2>
              <div class="sg__grid">
                <div><label class="dlg-label" for="sg-name">Name</label>
                  <mat-form-field appearance="outline" class="w-100"><input matInput id="sg-name" [(ngModel)]="o.name" required></mat-form-field></div>
                <div><label class="dlg-label">It works</label>
                  <mat-radio-group [(ngModel)]="o.mode" class="sg__radios">
                    <mat-radio-button value="asset-owner">on its own assets</mat-radio-button>
                    <mat-radio-button value="service-provider">for clients (it inspects their assets)</mat-radio-button>
                  </mat-radio-group></div>
              </div>
              <label class="dlg-label">Industry packs (choose one or more; the first you choose is the main one)</label>
              <div class="sg__chips" role="group" aria-label="Industry packs">
                @for (p of packList; track p.key) {
                  <button type="button" class="chip" [class.on]="o.packs.includes(p.key)" [attr.aria-pressed]="o.packs.includes(p.key)"
                    (click)="togglePack(p.key)" [attr.data-pack]="p.key">{{ p.name }}@if (o.packs[0] === p.key) { <b class="sg__main">main</b> }<small>{{ p.summary }}</small></button>
                }
              </div>
              @if (mainPack; as m) {
                <p class="hint" data-part="pack-roles">Role names from {{ m.name }}: {{ m.roleNames.join(', ') }}.</p>
              }
              <p class="hint">Roles decide what people can do. You can rename them, or make your own, in Admin › People and roles.</p>
              <div class="sg__actions"><span></span>
                <button mat-flat-button color="primary" (click)="saveOrganisation()" [disabled]="busy || !o.name.trim() || !o.packs.length">Save and continue</button></div>
            }
            @case ('sites') {
              <h2>{{ siteWords }}</h2>
              <p class="hint">{{ serviceProvider ? 'The clients you work for and their sites.' : 'Where your assets are.' }} Add one now; add more any time.</p>
              @if (mySites.length) {
                <ul class="sg__made">@for (s of mySites; track s.id) {<li><mat-icon>place</mat-icon>{{ s.name }}@if (clientName(s.clientId); as c) {<span> · {{ c }}</span>}</li>}</ul>
              }
              <form class="sg__grid" (ngSubmit)="addSite()" #sf="ngForm">
                @if (serviceProvider) {
                  <div><label class="dlg-label" for="sg-client">Client</label>
                    <mat-form-field appearance="outline" class="w-100"><input matInput id="sg-client" name="client" [(ngModel)]="site.client" [matAutocomplete]="clientsAc" required>
                    <mat-autocomplete #clientsAc="matAutocomplete">@for (c of ui.allCompanies; track c.id) {<mat-option [value]="c.companyName">{{ c.companyName }}</mat-option>}</mat-autocomplete>
                    </mat-form-field></div>
                }
                <div><label class="dlg-label" for="sg-site">Name</label>
                  <mat-form-field appearance="outline" class="w-100"><input matInput id="sg-site" name="site" [(ngModel)]="site.name" required></mat-form-field></div>
                @if (o.presets.length > 1) {
                  <div><label class="dlg-label" for="sg-site-type">Type</label>
                    <mat-form-field appearance="outline" class="w-100"><mat-select id="sg-site-type" name="siteType" [(ngModel)]="site.type">
                      @for (p of chosenPresets; track p.id) {<mat-option [value]="p.id">{{ p.labels.site.singular }} ({{ p.name }})</mat-option>}
                    </mat-select></mat-form-field></div>
                }
                <div><label class="dlg-label" for="sg-loc">Location (optional)</label>
                  <mat-form-field appearance="outline" class="w-100"><input matInput id="sg-loc" name="location" [(ngModel)]="site.location"></mat-form-field></div>
                <div class="sg__add"><button mat-stroked-button type="submit" [disabled]="busy || !sf.valid"><mat-icon>add</mat-icon> Add</button></div>
              </form>
              <div class="sg__actions"><button mat-button (click)="go('organisation')">Back</button>
                <span><button mat-button (click)="skip('sites')">Skip</button>
                <button mat-flat-button color="primary" (click)="complete('sites')" [disabled]="busy || !mySites.length">Continue</button></span></div>
            }
            @case ('assets') {
              <h2>{{ org.label('asset', true) }}</h2>
              <mat-button-toggle-group [(ngModel)]="assetWay" aria-label="How to add assets" class="sg__way">
                <mat-button-toggle value="one">One at a time</mat-button-toggle><mat-button-toggle value="sheet">From a spreadsheet</mat-button-toggle>
              </mat-button-toggle-group>
              @if (myAssets.length) {
                <ul class="sg__made">@for (a of myAssets; track a.id) {<li><mat-icon>{{ classOf(a.assetClass)?.icon || 'category' }}</mat-icon>{{ a.assetName }}@if (siteName(a.siteId); as s) {<span> · {{ s }}</span>}</li>}</ul>
              }
              @if (assetWay === 'one') {
                <form class="sg__grid" (ngSubmit)="addAsset()" #af="ngForm">
                  <div><label class="dlg-label" for="sg-asset">Name</label>
                    <mat-form-field appearance="outline" class="w-100"><input matInput id="sg-asset" name="asset" [(ngModel)]="asset.name" required maxlength="120"></mat-form-field></div>
                  <div><label class="dlg-label" for="sg-asset-type">Type</label>
                    <mat-form-field appearance="outline" class="w-100"><mat-select id="sg-asset-type" name="assetClass" [(ngModel)]="asset.cls" required>
                      @for (c of classes; track c.id) {<mat-option [value]="c.id">{{ c.word.singular }}</mat-option>}
                    </mat-select></mat-form-field></div>
                  <div><label class="dlg-label" for="sg-asset-site">Where</label>
                    <mat-form-field appearance="outline" class="w-100"><mat-select id="sg-asset-site" name="siteId" [(ngModel)]="asset.siteId" placeholder="No site">
                      <mat-option [value]="null">No site</mat-option>
                      @for (s of mySites; track s.id) {<mat-option [value]="s.id">{{ s.name }}</mat-option>}
                    </mat-select></mat-form-field></div>
                  <div class="sg__add"><button mat-stroked-button type="submit" [disabled]="busy || !af.valid"><mat-icon>add</mat-icon> Add</button></div>
                </form>
              } @else {
                <p class="hint">Fill in the template: one row per asset, with its {{ serviceProvider ? 'client, ' : '' }}site and type. Sites{{ serviceProvider ? ' and clients' : '' }}
                  are made where they don't exist yet; an asset already at a site isn't added twice.</p>
                <div class="sg__sheet">
                  <button mat-stroked-button type="button" (click)="downloadTemplate()"><mat-icon>download</mat-icon> Download the template</button>
                  <label class="file-btn"><mat-icon>upload_file</mat-icon> Choose a filled-in file
                    <input type="file" accept=".xlsx,.xls,.csv" (change)="readSheet($event)" hidden data-input="sheet"></label>
                </div>
                @if (sheet) {
                  <div class="sg__preview" data-preview>
                    <div class="sg__counts">
                      <b>{{ sheet.rows.length }}</b> rows ·
                      @if (sheet.check) {
                        new: <b>{{ sheet.check.assets }}</b> {{ many(sheet.check.assets, 'asset') }}, <b>{{ sheet.check.sites }}</b> {{ many(sheet.check.sites, 'site') }}@if (serviceProvider) {, <b>{{ sheet.check.clients }}</b> {{ many(sheet.check.clients, 'client') }}}
                        · already there: <b>{{ sheet.check.existing }}</b>
                      } @else { checking… }
                    </div>
                    @if (sheet.unknownTypes.length) {
                      <p class="warn">Types not recognised, added as general assets: {{ sheet.unknownTypes.join(', ') }}</p>
                    }
                    @if (problems.length) {
                      <ul class="errs">@for (e of problems.slice(0, 8); track e.row) {<li>Row {{ e.row + 1 }}: {{ e.error }}</li>}</ul>
                    }
                    <table class="sg__table">
                      <thead><tr>@if (serviceProvider) {<th>Client</th>}<th>Site</th><th>Asset</th><th>Type</th></tr></thead>
                      <tbody>@for (r of sheet.rows.slice(0, 8); track $index) {<tr>@if (serviceProvider) {<td>{{ r.client }}</td>}<td>{{ r.site }}</td><td>{{ r.asset }}</td><td>{{ classOf(r.assetClass)?.word?.singular || '—' }}</td></tr>}</tbody>
                    </table>
                    @if (sheet.rows.length > 8) {<p class="hint">and {{ sheet.rows.length - 8 }} more</p>}
                    <button mat-flat-button color="primary" (click)="importSheet()" [disabled]="busy || !sheet.check?.assets" data-act="import">
                      Add {{ sheet.check?.assets || 0 }} {{ sheet.check?.assets === 1 ? 'asset' : 'assets' }}</button>
                  </div>
                }
              }
              <div class="sg__actions"><button mat-button (click)="go('sites')">Back</button>
                <span><button mat-button (click)="skip('assets')">Skip</button>
                <button mat-flat-button color="primary" (click)="complete('assets')" [disabled]="busy || !(myAssets.length || imported)">Continue</button></span></div>
            }
            @case ('team') {
              <h2>Your team</h2>
              <p class="hint">Invite the people who'll work here. Each gets an email to join, with the role you choose. Roles can be narrowed to a site later.</p>
              @for (p of team; track $index; let i = $index) {
                <div class="sg__person">
                  <mat-form-field appearance="outline" class="sg__email"><input matInput type="email" [(ngModel)]="p.email" [name]="'email' + i" placeholder="name@company.com" aria-label="Email"></mat-form-field>
                  <mat-form-field appearance="outline" class="sg__role"><mat-select [(ngModel)]="p.roleId" [name]="'role' + i" aria-label="Role" placeholder="Role">
                    @for (r of roles; track r.id) {<mat-option [value]="r.id">{{ r.name }}</mat-option>}
                  </mat-select></mat-form-field>
                  @if (p.sent) {<span class="sent"><mat-icon>check</mat-icon> Invited</span>}
                  @else if (team.length > 1) {<button mat-icon-button (click)="team.splice(i, 1)" aria-label="Remove"><mat-icon>close</mat-icon></button>}
                </div>
              }
              <button mat-button (click)="team.push({ email: '', roleId: defaultRole })"><mat-icon>person_add</mat-icon> Another person</button>
              @if (industryChoices.length) {
                <label class="dlg-label sg__indl">Industries they work in <span class="hint">(on their profiles)</span></label>
                <div class="sg__chips" role="group" aria-label="Industries they work in">
                  @for (i of industryChoices; track i) {
                    <button type="button" class="chip" [class.on]="teamIndustries.includes(i)" [attr.aria-pressed]="teamIndustries.includes(i)"
                      (click)="toggleTeamIndustry(i)" [attr.data-industry]="i">{{ i }}</button>
                  }
                </div>
              }
              <div class="sg__actions"><button mat-button (click)="go('assets')">Back</button>
                <span><button mat-button (click)="skip('team')">Skip</button>
                <button mat-flat-button color="primary" (click)="sendInvites()" [disabled]="busy || !toInvite.length" data-act="invite">
                  Send {{ toInvite.length || '' }} {{ toInvite.length === 1 ? 'invitation' : 'invitations' }}</button></span></div>
            }
            @case ('done') {
              <h2>{{ allDone ? 'All set' : 'Nearly there' }}</h2>
              <ul class="sg__summary">
                @for (s of steps.slice(0, 4); track s.key) {
                  <li [class.ok]="isDone(s.key)"><mat-icon>{{ isDone(s.key) ? 'check_circle' : 'radio_button_unchecked' }}</mat-icon>
                    {{ summaryOf(s.key) }}@if (!isDone(s.key)) { <button mat-button (click)="go(s.key)">Do it now</button>}</li>
                }
              </ul>
              <p class="hint">Next: plan an inspection on one of your assets, or fine-tune how assets are inspected in Admin › Standards and profiles.</p>
              <div class="sg__actions"><a mat-button routerLink="/dashboard/admin">Open Admin</a>
                <button mat-flat-button color="primary" (click)="finish()" data-act="finish">Go to Home</button></div>
            }
          }
        </mat-card>
      </div>
    </div>`,
  styles: [`
    .sg__main { font-size: 0.68rem; text-transform: uppercase; margin-left: 6px; color: var(--dd-primary); }
    .sg { max-width: 920px; }
    .sg__steps { display: flex; gap: 6px; list-style: none; padding: 0; margin: 0 0 14px; flex-wrap: wrap; }
    .sg__steps button { display: inline-flex; align-items: center; gap: 8px; font: inherit; font-size: 0.9rem; padding: 6px 12px 6px 6px; cursor: pointer;
      background: var(--dd-surface); color: var(--dd-ink-2); border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); }
    .sg__steps .n { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--dd-raised);
      font-family: var(--dd-font-mono); font-size: 12px; }
    .sg__steps .n mat-icon { font-size: 15px; width: 15px; height: 15px; }
    .sg__steps li.done .n { background: var(--dd-ok-soft); color: var(--dd-ok); }
    .sg__steps li.on button { color: var(--dd-primary); border-color: var(--dd-primary); background: var(--dd-primary-soft); font-weight: 600; }
    .sg__steps li.on .n { background: var(--dd-primary); color: var(--dd-on-primary); }
    .sg__card { padding: 22px 24px; }
    h2 { margin: 0 0 8px; font-size: 1.2rem; }
    .hint { color: var(--dd-ink-2); font-size: 0.9rem; margin: 4px 0 12px; }
    .warn { color: var(--dd-watch); font-size: 0.88rem; }
    .sg__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 0 14px; align-items: start; }
    .sg__add { padding-top: 26px; }
    .sg__radios { display: grid; gap: 6px; padding-top: 4px; }
    .sg__chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 16px; }
    .chip { display: grid; text-align: left; gap: 1px; font: inherit; font-size: 0.9rem; font-weight: 600; padding: 7px 12px; cursor: pointer;
      background: var(--dd-surface); color: var(--dd-ink); border: 1px solid var(--dd-line-strong); border-radius: var(--dd-radius); }
    .chip small { font-weight: 400; font-size: 0.76rem; color: var(--dd-ink-2); }
    .chip.on { border-color: var(--dd-primary); background: var(--dd-primary-soft); color: var(--dd-primary); box-shadow: inset 0 0 0 1px var(--dd-primary); }
    .sg__pack { width: 220px; }
    .sg__indl { display: block; margin-top: 10px; }
    .sg__made { list-style: none; padding: 0; margin: 0 0 12px; display: flex; flex-wrap: wrap; gap: 6px; }
    .sg__made li { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px 4px 8px; background: var(--dd-raised); border-radius: var(--dd-radius-sm); font-size: 0.88rem; }
    .sg__made li span { color: var(--dd-ink-2); }
    .sg__made mat-icon { font-size: 17px; width: 17px; height: 17px; color: var(--dd-ink-2); }
    .sg__way { display: inline-flex; margin: 4px 0 14px; }
    .sg__sheet { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
    .file-btn { display: inline-flex; align-items: center; gap: 6px; background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm);
      padding: 7px 14px; cursor: pointer; font-weight: 600; font-size: 0.9rem; }
    .sg__preview { margin-top: 14px; padding: 12px 14px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); display: grid; gap: 8px; justify-items: start; }
    .sg__counts { font-size: 0.92rem; }
    .sg__counts b { font-family: var(--dd-font-mono); font-weight: 500; }
    .errs { color: var(--dd-critical); margin: 0; padding-left: 18px; font-size: 0.86rem; }
    .sg__table { border-collapse: collapse; font-size: 0.86rem; width: 100%; }
    .sg__table th { text-align: left; font-weight: 600; color: var(--dd-ink-2); border-bottom: 1px solid var(--dd-line); padding: 4px 6px; }
    .sg__table td { border-bottom: 1px solid var(--dd-line); padding: 4px 6px; }
    .sg__person { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .sg__email { flex: 1 1 260px; } .sg__role { flex: 0 1 240px; }
    .sent { display: inline-flex; align-items: center; gap: 4px; color: var(--dd-ok); font-weight: 600; margin-bottom: 18px; }
    .sg__actions { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--dd-line); }
    .sg__summary { list-style: none; padding: 0; margin: 0 0 8px; display: grid; gap: 6px; }
    .sg__summary li { display: flex; align-items: center; gap: 8px; color: var(--dd-ink-2); }
    .sg__summary li.ok { color: var(--dd-ink); } .sg__summary li.ok mat-icon { color: var(--dd-ok); }
  `],
})
export class SetupGuideComponent implements OnInit, OnDestroy {
  readonly steps = STEPS;
  readonly presets = INDUSTRY_PRESETS;
  step: Step = 'organisation';
  completed: string[] = [];
  busy = false;
  o = { name: '', mode: 'asset-owner', presets: ['generic'] as string[], packs: ['generic'] as string[] };
  site = { client: '', name: '', type: null as string | null, location: '' };
  asset = { name: '', cls: null as string | null, siteId: null as string | null };
  assetWay: 'one' | 'sheet' = 'one';
  sheet: { rows: any[], unknownTypes: string[], check: any } | null = null;
  problems: { row: number, error: string }[] = [];
  roles: any[] = [];
  team: { email: string, roleId: string, sent?: boolean }[] = [];
  /** the industries the team's invitations put on their profiles: the inviter's choice, starting from step 1's */
  teamIndustries: string[] = [];
  /** what was made here, until the live lists bring it */
  private madeSites: any[] = [];
  private madeAssets: any[] = [];
  /** assets added from a spreadsheet here (the live list brings them) */
  imported = 0;
  private destroy$ = new Subject<void>();

  constructor(public org: OrgContextService, public ui: UiService, private backend: BackendService, private router: Router,
              private toastr: ToastrService) { }

  get orgId(): string { return this.org.organisation?.id; }
  get api() { return this.backend.platformApi; }
  get serviceProvider(): boolean { return this.o.mode === 'service-provider'; }
  /** The word sets chosen (the general one only when nothing else is). */
  get chosenPresets() {
    const all = this.presets.filter(p => this.o.presets.includes(p.id));
    return all.length > 1 ? all.filter(p => p.id !== 'generic') : all;
  }
  get siteWords(): string { return this.chosenPresets.length === 1 ? this.chosenPresets[0].labels.site.plural : 'Sites'; }
  get classes(): AssetClass[] {
    // the asset classes of the chosen industry packs
    const fromPacks = new Set(this.packList.filter(p => this.o.packs.includes(p.key)).flatMap((p: any) => p.assetClasses));
    if (fromPacks.size) { return ASSET_CLASSES.filter(c => fromPacks.has(c.id)); }
    const own = ASSET_CLASSES.filter(c => this.o.presets.includes(c.presetId));
    return own.length ? own : ASSET_CLASSES.filter(c => c.presetId === 'generic');
  }
  get mySites(): any[] {
    const live = this.ui.allSites.filter(s => !s.deleted);
    return [...live, ...this.madeSites.filter(m => !live.some(s => s.id === m.id))];
  }
  get myAssets(): any[] {
    const live = this.ui.allAssets.filter((a: any) => !a.deleted);
    return [...live, ...this.madeAssets.filter(m => !live.some((a: any) => a.id === m.id))];
  }
  get toInvite() { return this.team.filter(p => !p.sent && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()) && p.roleId); }
  get defaultRole(): string { return this.roles.find(r => r.key === 'inspector' || /inspector/i.test(r.name))?.id || this.roles[0]?.id || ''; }
  get allDone(): boolean { return STEPS.slice(0, 4).every(s => this.isDone(s.key)); }

  ngOnInit(): void {
    this.backend.orgSettings$.pipe(filter(Boolean), take(1), takeUntil(this.destroy$)).subscribe((org: any) => {
      this.o = {
        name: org.name || '', mode: org.deploymentMode || (org.kind === 'vendor' ? 'service-provider' : 'asset-owner'),
        presets: org.industryPresets?.length ? [...org.industryPresets] : [org.industryPreset || 'generic'],
        packs: Array.isArray(org.packs) && org.packs.length ? [...org.packs] : ['generic'],
      };
      this.api.packs.list().then(l => this.packList = l || []).catch(() => null);
      this.completed = [...(org.setupGuide?.completed || [])];
      this.step = (STEPS.find(s => s.key !== 'done' && !this.completed.includes(s.key))?.key) || 'done';
      this.site.type = this.o.presets[0];
      this.teamIndustries = this.industriesFor(this.o.presets);
      this.api.identity.roles(org.id).then(r => {
        this.roles = (r.roles || []).filter((x: any) => !x.retired);
        this.team = [{ email: '', roleId: this.defaultRole }];
      }).catch(() => null);
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  isDone(k: string): boolean { return k === 'done' ? this.allDone : this.completed.includes(k); }
  go(k: Step): void { this.step = k; }
  next(): void { this.step = STEPS[STEPS.findIndex(s => s.key === this.step) + 1]?.key || 'done'; }
  classOf(id: string) { return findAssetClass(id); }
  many(n: number, word: string): string { return n === 1 ? word : word + 's'; }
  siteName(id: string): string { return this.mySites.find(s => s.id === id)?.name || ''; }
  clientName(id: string): string { return this.ui.allCompanies.find(c => c.id === id)?.companyName || ''; }

  private industriesFor(presets: string[]): string[] {
    return Array.from(new Set(presets.map(p => INDUSTRY_OF[p]).filter(i => i && (!this.industryChoices.length || this.industryChoices.includes(i)))));
  }

  /** The industry packs (functions/src/packs.ts): the first chosen is the main one (its role names). */
  packList: any[] = [];
  get mainPack(): any { return this.packList.find(p => p.key === this.o.packs[0]) || null; }
  togglePack(key: string): void {
    // the Generic pack is the start: choosing an industry replaces it as the main one
    let list = this.o.packs.includes(key) ? this.o.packs.filter((k: string) => k !== key) : [...this.o.packs, key];
    if (key !== 'generic' && list.includes(key) && list[0] === 'generic') { list = [key, ...list.filter((k: string) => k !== key && k !== 'generic')]; }
    this.o.packs = list;
  }

  private run<T>(p: Promise<T>): Promise<T> {
    this.busy = true;
    return p.catch(e => { this.toastr.error('', e.message); throw e; }).finally(() => this.busy = false);
  }

  /** A step done: kept on the organisation, then on to the next. */
  complete(k: string): void {
    if (!this.completed.includes(k)) { this.completed = [...this.completed, k]; }
    this.api.orgs.setupGuide(this.orgId, { completed: this.completed }).catch(e => this.toastr.error('', e.message));
    this.next();
  }

  skip(_k: string): void { this.next(); }

  saveOrganisation(): void {
    let presets: string[] = this.o.presets;
    this.run(this.api.account.updateOrg(this.orgId, { name: this.o.name.trim(), deploymentMode: this.o.mode })
      // its industry packs: their word sets and the main one's role names follow (api/packs.ts)
      .then(() => this.api.packs.set(this.orgId, this.o.packs)).then(r => { presets = r.industryPresets; this.o.presets = presets; })
      // the owner works in these too (their profile's industries: what "New asset" offers them)
      .then(() => {
        const industries = Array.from(new Set(presets.map(p => INDUSTRY_OF[p]).filter(Boolean)));
        return Promise.all(industries.map(i => this.api.account.industry(i, 'add').catch(() => null)))
          .then(() => { if (industries.length) { this.ui.profileNudge = false; } });
      })
      .then(() => this.api.identity.roles(this.orgId)).then(r => {
        this.roles = (r.roles || []).filter((x: any) => !x.retired);
        this.team = this.team.map(p => ({ ...p, roleId: this.roles.some(x => x.id === p.roleId) ? p.roleId : this.defaultRole }));
        this.site.type = presets[0];
        this.teamIndustries = this.industriesFor(presets);
        this.complete('organisation');
      })).catch(() => null);
  }

  addSite(): void {
    const clientName = this.site.client.trim();
    const client = this.ui.allCompanies.find(c => (c.companyName || '').toLowerCase() === clientName.toLowerCase());
    const clientId = !this.serviceProvider ? Promise.resolve(null)
      : client ? Promise.resolve(client.id) : this.api.account.saveClient(null, { companyName: clientName });
    this.run(clientId.then(cid => this.api.account.saveSite(null, {
      name: this.site.name.trim(), clientId: cid, siteType: this.o.presets.length > 1 ? this.site.type : this.o.presets[0], location: this.site.location.trim(),
    }).then(id => {
      this.madeSites.push({ id, name: this.site.name.trim(), clientId: cid });
      this.asset.siteId = id;
      this.toastr.success('', `${this.site.name.trim()} added`);
      this.site = { client: this.site.client, name: '', type: this.site.type, location: '' };
    }))).catch(() => null);
  }

  addAsset(): void {
    const c = findAssetClass(this.asset.cls);
    const site = this.mySites.find(s => s.id === this.asset.siteId);
    const name = this.asset.name.trim();
    this.run(this.api.assets.create({ assetName: name, assetClass: c?.id || null, assetType: c?.legacyType || 'other', siteId: site?.id || null,
                                      companyId: site?.clientId || null, companyName: this.clientName(site?.clientId), inspectionIntervalMonths: 12 })
      .then(r => {
        this.madeAssets.push({ id: r.id, assetName: name, assetClass: c?.id, siteId: site?.id || null });
        this.toastr.success('', `${name} added`);
        this.asset = { name: '', cls: this.asset.cls, siteId: this.asset.siteId };
      })).catch(() => null);
  }

  // ---------- assets from a spreadsheet

  private get columns(): string[] { return [...(this.serviceProvider ? ['Client'] : []), 'Site', 'Asset', 'Type']; }

  downloadTemplate(): void {
    const cls = this.classes;
    const eg = (i: number) => cls[i % cls.length]?.word.singular || 'Asset';
    const site = this.chosenPresets[0]?.labels.site.singular || 'Site';
    const rows = [1, 2, 3].map(i => [...(this.serviceProvider ? ['Example client'] : []), `Example ${site.toLowerCase()}`, `${eg(i - 1)} ${String(i).padStart(2, '0')}`, eg(i - 1)]);
    const sheet = XLSX.utils.aoa_to_sheet([this.columns, ...rows]);
    const types = XLSX.utils.aoa_to_sheet([['Types you can use'], ...ASSET_CLASSES.filter(c => this.o.presets.includes(c.presetId) || c.presetId === 'generic').map(c => [c.word.singular])]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Assets');
    XLSX.utils.book_append_sheet(book, types, 'Types');
    XLSX.writeFile(book, 'deepdive-assets.xlsx');
  }

  /** A type as written in the sheet: an asset class's name (either form) or id; the organisation's own first. */
  private matchType(t: string): AssetClass | null {
    const k = t.trim().toLowerCase();
    if (!k) { return null; }
    const hit = (c: AssetClass) => [c.id, c.word.singular, c.word.plural].some(x => x.toLowerCase() === k);
    return this.classes.find(hit) || ASSET_CLASSES.find(hit) || null;
  }

  readSheet(ev: any): void {
    const file: File = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) { return; }
    const r = new FileReader();
    r.onload = () => {
      try {
        const book = XLSX.read(new Uint8Array(r.result as ArrayBuffer), { type: 'array' });
        const all: any[][] = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, defval: '', raw: false });
        const head = (all[0] || []).map((h: any) => String(h).trim().toLowerCase());
        const col = (n: string) => head.indexOf(n);
        if (col('asset') < 0) { this.toastr.error('', 'The first sheet needs an "Asset" column (use the template)'); return; }
        const unknown = new Set<string>();
        const generic = findAssetClass('generic-asset');
        const rows = all.slice(1).filter(x => x.some((v: any) => String(v).trim())).map(x => {
          const get = (n: string) => col(n) >= 0 ? String(x[col(n)] ?? '').trim() : '';
          const t = get('type'), c = this.matchType(t) || (t ? (unknown.add(t), generic) : generic);
          return { client: get('client'), site: get('site'), asset: get('asset'), assetClass: c?.id || null, assetType: c?.legacyType || 'other' };
        });
        this.sheet = { rows, unknownTypes: [...unknown], check: null };
        this.problems = [];
        this.api.orgs.importAssets(this.orgId, rows, true)
          .then(c => { if (this.sheet?.rows === rows) { this.sheet.check = c; this.problems = c.errors; } })
          .catch(e => this.toastr.error('', e.message));
      } catch (e: any) { this.toastr.error('', 'That file could not be read: ' + (e?.message || e)); }
    };
    r.readAsArrayBuffer(file);
  }

  importSheet(): void {
    const rows = this.sheet.rows;
    this.run(this.api.orgs.importAssets(this.orgId, rows, false)).then(c => {
      this.problems = c.errors;
      this.toastr.success('', `${c.assets} ${c.assets === 1 ? 'asset' : 'assets'} added` + (c.sites ? `, ${c.sites} ${c.sites === 1 ? 'site' : 'sites'}` : ''));
      this.imported += c.assets;
      this.sheet = c.errors.length ? { ...this.sheet, check: { ...c, assets: 0 } } : null;
    }).catch(() => null);
  }

  // ---------- the team

  get industryChoices(): string[] { return this.backend.industries || []; }

  toggleTeamIndustry(i: string): void {
    this.teamIndustries = this.teamIndustries.includes(i) ? this.teamIndustries.filter(x => x !== i) : [...this.teamIndustries, i];
  }

  sendInvites(): void {
    const list = this.toInvite;
    this.run(Promise.all(list.map(p => this.api.invitations.invite(this.orgId, { email: p.email.trim().toLowerCase(), type: 'employee',
                                                                                 grants: [{ roleId: p.roleId, scope: { kind: 'org', id: this.orgId } }],
                                                                                 industries: this.teamIndustries })
      .then(() => { p.sent = true; }).catch(e => this.toastr.error('', `${p.email}: ${e.message}`))))).then(() => {
      const sent = list.filter(p => p.sent).length;
      if (sent) { this.toastr.success('', `${sent} ${sent === 1 ? 'invitation' : 'invitations'} sent`); }
      if (list.every(p => p.sent)) { this.complete('team'); }
    }).catch(() => null);
  }

  summaryOf(k: string): string {
    switch (k) {
      case 'organisation': return `${this.o.name || 'Organisation'}: ${this.chosenPresets.map(p => p.name).join(', ')}`;
      case 'sites': return `${this.mySites.length} ${this.mySites.length === 1 ? 'site' : 'sites'}`;
      case 'assets': { const n = Math.max(this.myAssets.length, this.imported); return `${n} ${n === 1 ? 'asset' : 'assets'}`; }
      default: { const n = this.team.filter(p => p.sent).length; return n ? `${n} ${n === 1 ? 'person' : 'people'} invited` : 'No one invited yet'; }
    }
  }

  later(): void {
    this.api.orgs.setupGuide(this.orgId, { status: 'skipped' }).catch(() => null).then(() => this.router.navigate(['/dashboard/home']));
  }

  finish(): void {
    this.api.orgs.setupGuide(this.orgId, { status: this.allDone ? 'done' : 'skipped', completed: this.completed })
      .catch(() => null).then(() => this.router.navigate(['/dashboard/home']));
  }
}
