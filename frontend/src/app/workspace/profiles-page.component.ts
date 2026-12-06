import { savedIndustry } from '../shared/industry-tabs.component';
import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { combineLatest, Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, startWith, switchMap, takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { AssetProfile, versionLabel } from '../models/profile';
import { findAssetClass } from '../models/hierarchy';
import { ProfileService } from '../services/profile.service';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { UiService } from '../services/ui.service';

/** Latest version of each profile key in a list of versions. */
export function latestByKey(profiles: AssetProfile[]): Map<string, AssetProfile> {
  const out = new Map<string, AssetProfile>();
  profiles.forEach(p => { if (!out.has(p.key) || out.get(p.key).version < p.version) { out.set(p.key, p); } });
  return out;
}

/**
 * The organisation's standards: its asset class profiles (with updates available from the Oceans AI library) and
 * the library's profiles it can add, and how many proposed changes wait for review. Owners, admins and standards
 * reviewers add and change them.
 */
@Component({
    selector: 'app-profiles-page',
    template: `
    <div class="ws-page">
      <div class="ws-bar"><div><h1>Standards and profiles</h1>
      <div class="ws-bar__sub">How each kind of {{ org.label('asset').toLowerCase() }} is inspected and reported</div></div></div>
      <div class="ws-body ws-form wide-form">
        <app-industry-tabs [tabs]="industryTabs" [(selected)]="industry"></app-industry-tabs>
        <section class="ws-form__section">
          <h2>Your profiles</h2>
          <p class="hint">A profile sets an asset type's components (its starting tags), {{ org.terms.defectClass.plural.toLowerCase() }}, severity
          scale and what data to capture. New {{ org.terms.inspection.plural.toLowerCase() }} use the profile of their {{ org.label('asset').toLowerCase() }}'s type and record its version.</p>
          @if (loaded && !mine.length) {
            <app-empty-state [compact]="true" icon="rule" title="No profiles yet" help="admin-profiles"
              text="A profile sets an asset type's parts, defect classes, severity scale and inspection types. Add one from the library below for each type you inspect, then make it your own."></app-empty-state>
          }
          @for (r of shownMine; track r) {
            <a class="profile-row" [routerLink]="['/dashboard/admin/profiles', r.profile.key]">
              <div class="profile-row__main">
                <b>{{ r.profile.title }}</b>
                <span class="muted">{{ classNames(r.profile) }} · {{ r.assets }} {{ r.assets === 1 ? org.label('asset').toLowerCase() : org.label('asset', true).toLowerCase() }}
                  · <span class="scope" [attr.data-scope]="r.profile.scope?.kind || 'org'">{{ scopeText(r.profile) }}</span>
                  @if (r.profile.status === 'inactive') { · <span class="off" data-part="inactive">switched off</span> }</span>
              </div>
              @if (r.proposals) {
                <span class="badge badge--proposals" title="Changes proposed from inspections, waiting for review">{{ r.proposals }} proposed</span>
              }
              @if (r.profile.locked) {
                <mat-icon class="lock" title="Locked: inspection teams can't add or change classes">lock</mat-icon>
              }
              @if (r.update) {
                <span class="badge" title="A newer version is in the Oceans AI library">Update: library v{{ r.update }}</span>
              }
              <span class="version">{{ label(r.profile) }}</span>
            </a>
          }
        </section>
    
        <!-- daily report templates: Admin › Report templates › Daily reports (the reports plan, R6 and R8) -->
    
        <section class="ws-form__section">
          <h2>Library from Oceans AI</h2>
          <p class="hint">Starting profiles informed by European renewables and process-plant practice. Adding one makes your own copy to adjust;
          when Oceans AI publishes a new version you choose whether to take it.</p>
          @if (loaded && !available.length) {
            <p class="hint">You have added every library profile.</p>
          }
          @for (g of libraryGroups; track g.title) {
            <h3 class="lib-group" [attr.data-group]="g.mine ? 'mine' : 'other'">{{ g.title }}</h3>
            @for (p of g.profiles; track p.key) {
              <div class="profile-row" [attr.data-library]="p.key">
                <div class="profile-row__main">
                  <b>{{ p.title }}</b>
                  <span class="muted">{{ packName(p) }} · {{ classNames(p) }}</span>
                  <span class="summary">{{ p.summary }}</span>
                </div>
                <span class="version">v{{ p.version }}</span>
                @if (org.managesStandards) {
                  <button mat-stroked-button color="primary" (click)="add(p)" [disabled]="adding === p.key">
                  {{ adding === p.key ? 'Adding…' : 'Add' }}</button>
                }
              </div>
            }
          }
          @if (!org.managesStandards) {
            <p class="note">Only an organisation owner, admin or standards reviewer can add or change profiles.</p>
          }
        </section>

        <section class="ws-form__section" data-part="standards-library">
          <h2>Standards your industry packs refer to</h2>
          <p class="hint">The standards each of your packs' work is informed by. A profile's references can be picked from these; your
          profiles, reports and exports say "informed by", never that they comply.</p>
          @for (p of shownPacks; track p.key) {
            <h3 class="lib-group">{{ p.name }}</h3>
            <table class="std-table">
              @for (st of p.standards; track st.code) { <tr [attr.data-standard]="st.code"><td class="code">{{ st.code }}</td><td>{{ st.title }}</td></tr> }
            </table>
          }
          @if (org.additions.standards.length) {
            <h3 class="lib-group" data-group="own-standards">Your own</h3>
            <table class="std-table">
              @for (st of org.additions.standards; track st.code) { <tr [attr.data-standard]="st.code"><td class="code">{{ st.code }}</td><td>{{ st.title }}</td></tr> }
            </table>
          }
          <p class="hint">Add your own under <a routerLink="/dashboard/admin/packs">Industry packs</a>.</p>
        </section>
      </div>
    </div>`,
    styles: [`
    .wide-form { max-width: 1000px; }
    .scope[data-scope=client], .scope[data-scope=site] { color: var(--dd-primary); font-weight: 600; } .off { color: var(--dd-critical, #c62828); }
    .profile-row { display: flex; align-items: center; gap: 12px; padding: 12px 4px; border-top: 1px solid var(--dd-line); color: var(--dd-ink); }
    a.profile-row:hover { background: var(--dd-primary-soft); text-decoration: none; color: var(--dd-ink); }
    .profile-row__main { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .profile-row__main b { font-size: 0.92rem; }
    .muted { font-size: 0.78rem; color: var(--dd-ink-2); }
    .summary { font-size: 0.8rem; color: var(--dd-ink-2); }
    .version { font-size: 0.78rem; font-weight: 600; color: var(--dd-ink-2); }
    .badge--proposals { color: var(--dd-primary-hover) !important; background: var(--dd-primary-soft) !important; }
    .lock { font-size: 18px; width: 18px; height: 18px; color: var(--dd-ink-2); }
    .badge { font-size: 0.72rem; font-weight: 600; color: var(--dd-watch); background: var(--dd-watch-soft); border-radius: 10px; padding: 2px 8px; }
    .note { font-size: 0.8rem; color: var(--dd-ink-2); margin: 10px 0 12px; }
    .lib-group { font-size: 0.8rem; text-transform: uppercase; letter-spacing: .04em; color: var(--dd-ink-2); margin: 14px 0 4px; }
    .std-table { border-collapse: collapse; font-size: 0.85rem; margin-bottom: 6px; }
    .std-table td { padding: 3px 12px 3px 0; vertical-align: top; }
    .std-table .code { font-weight: 600; white-space: nowrap; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ProfilesPageComponent implements OnInit, OnDestroy {
  mine: { profile: AssetProfile, update: number | null, assets: number, proposals: number }[] = [];
  available: AssetProfile[] = [];
  loaded = false;
  adding: string = null;
  private orgVersions: AssetProfile[] = [];
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, public org: OrgContextService, private ui: UiService, private toastr: ToastrService,
              private profiles: ProfileService) { }

  /** The organisation's industry packs, and the library's profiles grouped: its packs' first (packs plan, P4). */
  get myPacks(): any[] { const mine = this.org.packs; return this.org.packList.filter(p => mine.includes(p.key)); }
  /** A library profile's pack: the one that lists it (a flare's profile: Oil & gas and process), else its first kind of asset's. */
  packOf(p: any): any {
    return this.org.packList.find((x: any) => (x.profiles || []).includes(p.key)) || this.org.packOfClass((p.assetClasses || [])[0] || 'generic-asset');
  }
  packName(p: any): string { return this.packOf(p)?.name || p.industry || ''; }
  /** The industry shown (shared/industry-tabs.component.ts: kept across Admin's pages). */
  industry = savedIndustry();
  private industryOfProfile(p: any): string { return this.packOf(p)?.key || 'generic'; }
  private shown = (p: any) => this.industry === 'all' || this.industryOfProfile(p) === this.industry;
  get industryTabs() {
    const all = [...this.mine.map(r => r.profile), ...this.available];
    return this.org.industryTabsOf(all.map((p: any) => this.industryOfProfile(p)));
  }
  get shownMine() { return this.mine.filter(r => this.shown(r.profile)); }
  get shownPacks() { return this.industry === 'all' ? this.myPacks : this.myPacks.filter(p => p.key === this.industry); }

  get libraryGroups(): { title: string, mine: boolean, profiles: any[] }[] {
    const mine = this.org.packs;
    const inMine = this.available.filter(p => this.shown(p) && mine.includes(this.packOf(p)?.key));
    const others = this.available.filter(p => this.shown(p) && !inMine.includes(p));
    return [
      ...(inMine.length ? [{ title: 'For your industry packs', mine: true, profiles: inMine }] : []),
      ...(others.length ? [{ title: 'Other industries', mine: false, profiles: others }] : []),
    ];
  }

  ngOnInit(): void {
    // the organisation's settings may still be loading when this page opens directly
    const orgId$ = this.backend.orgSettings$.pipe(map(o => o?.id), filter(Boolean), distinctUntilChanged());
    const mine$ = orgId$.pipe(switchMap((id: string) => this.backend.getOrgProfiles$(id)));
    const proposals$ = orgId$.pipe(switchMap((id: string) => this.backend.getOpenProposals$(id)));
    // assets arriving later update the counts
    combineLatest([this.backend.getProfileLibrary$(), mine$, proposals$, this.ui.changeAssetOrProjectData$.pipe(startWith(null))])
      .pipe(takeUntil(this.destroy$)).subscribe(([library, mine, proposals]) => {
        this.orgVersions = mine;
        const lib = latestByKey(library), own = latestByKey(mine);
        this.mine = Array.from(own.values()).sort((a, b) => a.title.localeCompare(b.title)).map(p => {
          const l = lib.get(p.basedOn?.key || p.key);
          return { profile: p, update: p.basedOn && l && l.version > p.basedOn.version ? l.version : null,
                   proposals: proposals.filter(x => x.profileKey === p.key).length,
                   // the assets it is the profile for (its level: the organisation's, a client's, a site's)
                   assets: this.ui.allAssets.filter(a => this.profiles.profileFor(a)?.key === p.key).length };
        });
        this.available = Array.from(lib.values()).filter(p => !own.has(p.key)).sort((a, b) => a.industry.localeCompare(b.industry) || a.title.localeCompare(b.title));
        this.loaded = true;
      });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  label(p: AssetProfile): string { return versionLabel(p); }

  /** "All assets", "North Sea Wind Ltd's", "Hornsea site's": which assets a profile is for. */
  scopeText(p: AssetProfile): string {
    const s = p.scope;
    return s?.kind === 'client' ? `${s.name || 'a client'}'s (client)` : s?.kind === 'site' ? `${s.name || 'a site'}'s (site)` : 'all assets';
  }

  classNames(p: AssetProfile): string {
    return (p.assetClasses || []).map(id => findAssetClass(id)?.word.plural || id).join(', ');
  }

  add(p: AssetProfile): void {
    this.adding = p.key;
    const previous = this.orgVersions.filter(v => v.key === p.key).sort((a, b) => b.version - a.version)[0] || null;
    const save = (replace: boolean) => this.backend.saveProfileVersion(this.org.organisation.id, p, previous, `Added from the Oceans AI library (v${p.version})`,
                                                                       { key: p.key, version: p.version }, null, replace);
    save(false)
      // one active profile per kind of asset for all assets: another already is, so ask before replacing it
      .catch(e => e?.code === 'profile-clash' && confirm(`${e.message}\n\nThe one replaced is switched off (kept, and can be switched on again, or made a client's or a site's own).`)
        ? save(true) : Promise.reject(e?.code === 'profile-clash' ? Object.assign(new Error('Not added'), { quiet: true }) : e))
      .then(() => this.toastr.success('', `${p.title} added`))
      .catch(e => { if (!e?.quiet) { this.toastr.error('', e?.message || 'Could not add'); } })
      .finally(() => this.adding = null);
  }
}
