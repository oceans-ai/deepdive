import { Component, ChangeDetectionStrategy, ChangeDetectorRef, Input, OnChanges, OnDestroy, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { take, takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { AssetProfile, versionLabel } from '../models/profile';
import { findAssetClass } from '../models/hierarchy';
import { ProfileService } from '../services/profile.service';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';

interface KindRow {
  classId: string; word: string; count: number;
  /** what its assets take: each profile with the level it came from and how many assets */
  takes: { profile: AssetProfile | null, from: 'site' | 'client' | 'org' | null, scopeName: string | null, count: number }[];
}

/**
 * A client's or a site's profiles (functions/src/profile-scope.ts: one active profile per kind of asset at each level,
 * the nearest winning): the ones made its own, and which profile each kind of its assets takes and why. "Give it its
 * own" copies the profile a kind takes now and makes the copy this place's.
 */
@Component({
  selector: 'app-place-profiles',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <section class="pp" data-part="place-profiles">
      <h2>Profiles for this {{ placeWord.toLowerCase() }}'s {{ org.label('asset', true).toLowerCase() }}</h2>
      <p class="hint">An {{ org.label('asset').toLowerCase() }} takes its {{ org.label('site').toLowerCase() }}'s profile for its kind, else its {{ org.label('client').toLowerCase() }}'s, else the organisation's.</p>
      @if (own.length) {
        <div class="pp__own">
          <span class="pp__lbl">Its own:</span>
          @for (p of own; track p.key) {
            <a class="pp__chip" [routerLink]="['/dashboard/admin/profiles', p.key]" [attr.data-own]="p.key">{{ p.title }} <em>{{ label(p) }} · {{ classNames(p) }}</em></a>
          }
        </div>
      }
      @if (rows.length) {
        <table class="pp__table">
          <tbody>
            @for (r of rows; track r.classId) {
              <tr [attr.data-kind]="r.classId">
                <th>{{ r.word }} <span class="muted">({{ r.count }})</span></th>
                <td>
                  @for (t of r.takes; track $index; let last = $last) {
                    <span class="pp__take">@if (t.profile) {<a [routerLink]="['/dashboard/admin/profiles', t.profile.key]">{{ t.profile.title }}</a><span class="muted"> {{ label(t.profile) }} · {{ fromText(t) }}{{ r.takes.length > 1 ? ', ' + t.count : '' }}</span>} @else {<span class="muted">No profile{{ r.takes.length > 1 ? ' (' + t.count + ')' : '' }}</span>}{{ last ? '' : ';' }}</span>
                  }
                </td>
                <td class="pp__act">
                  @if (org.managesStandards && canOwn(r)) {
                    <button mat-button type="button" color="primary" (click)="giveOwn(r)" [disabled]="busy" [attr.data-act]="'own-profile-' + r.classId">Give it its own…</button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      } @else { <p class="hint">No {{ org.label('asset', true).toLowerCase() }} here yet.</p> }
      @if (org.managesStandards) {
        <p class="hint">Or open a profile in <a routerLink="/dashboard/admin/profiles">Standards and profiles</a> and choose <b>Applies to</b>.</p>
      }
    </section>`,
  styles: [`
    .pp { margin-top: 24px; padding: 16px 20px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius); background: var(--dd-surface); }
    .pp h2 { font-size: 1rem; font-weight: 600; margin: 0 0 4px; }
    .hint { color: var(--dd-ink-2); font-size: 0.82rem; margin: 0 0 8px; }
    .hint a, .pp a { color: var(--dd-primary); }
    .muted { color: var(--dd-ink-2); }
    .pp__own { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 6px 0 10px; }
    .pp__lbl { font-size: 0.84rem; color: var(--dd-ink-2); }
    .pp__chip { padding: 2px 10px; border: 1px solid var(--dd-line); border-radius: 14px; font-size: 0.84rem; text-decoration: none; }
    .pp__chip em { font-style: normal; color: var(--dd-ink-2); }
    .pp__table { width: 100%; border-collapse: collapse; font-size: 0.86rem; margin-bottom: 6px; }
    .pp__table th, .pp__table td { text-align: left; padding: 6px 8px 6px 0; border-top: 1px solid var(--dd-line); vertical-align: middle; }
    .pp__table th { font-weight: 500; white-space: nowrap; width: 1%; padding-right: 20px; }
    .pp__take { margin-right: 6px; }
    .pp__act { text-align: right; width: 1%; white-space: nowrap; }
  `],
})
export class PlaceProfilesComponent implements OnInit, OnChanges, OnDestroy {
  @Input() kind: 'client' | 'site' = 'client';
  @Input() placeId: string;
  @Input() placeName: string;
  @Input() assets: any[] = [];
  own: AssetProfile[] = [];
  rows: KindRow[] = [];
  busy = false;
  private destroy$ = new Subject<void>();

  constructor(public org: OrgContextService, private profiles: ProfileService, private backend: BackendService,
              private toastr: ToastrService, private router: Router, private cd: ChangeDetectorRef) { }

  get placeWord(): string { return this.org.label(this.kind); }

  ngOnInit(): void { this.profiles.active$.pipe(takeUntil(this.destroy$)).subscribe(() => { this.build(); this.cd.markForCheck(); }); }
  ngOnChanges(): void { this.build(); }
  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  label(p: AssetProfile): string { return versionLabel(p); }
  classNames(p: AssetProfile): string { return (p.assetClasses || []).map(id => findAssetClass(id)?.word.plural || id).join(', '); }

  fromText(t: KindRow['takes'][0]): string {
    if (t.from === this.kind) { return `this ${this.placeWord.toLowerCase()}'s own`; }
    if (t.from === 'site') { return `${t.scopeName || 'its ' + this.org.label('site').toLowerCase()}'s (${this.org.label('site').toLowerCase()})`; }
    if (t.from === 'client') { return `${t.scopeName || 'its ' + this.org.label('client').toLowerCase()}'s (${this.org.label('client').toLowerCase()})`; }
    return `the organisation's`;
  }

  /** A kind whose assets don't all take this place's own already, and that has a profile to copy. */
  canOwn(r: KindRow): boolean { return r.takes.some(t => t.profile) && !r.takes.every(t => t.from === this.kind); }

  private build(): void {
    const mine = (p: any) => p?.scope?.kind === this.kind && p.scope.id === this.placeId;
    this.own = this.profiles.active$.value.filter(mine);
    const byClass = new Map<string, KindRow>();
    (this.assets || []).forEach(a => {
      const cls = this.org.classOf(a);
      if (!byClass.has(cls.id)) { byClass.set(cls.id, { classId: cls.id, word: findAssetClass(cls.id)?.word.plural || cls.word?.plural || cls.id, count: 0, takes: [] }); }
      const row = byClass.get(cls.id); row.count++;
      const why = this.profiles.profileAndWhy(a);
      const t = row.takes.find(x => (x.profile?.key || null) === (why?.profile.key || null));
      if (t) { t.count++; } else { row.takes.push({ profile: why?.profile || null, from: why?.from || null, scopeName: (why?.profile as any)?.scope?.name || null, count: 1 }); }
    });
    this.rows = Array.from(byClass.values()).sort((x, y) => x.word.localeCompare(y.word));
  }

  /** Copy the profile the kind takes now (the most common one) and make the copy this place's own. */
  async giveOwn(r: KindRow): Promise<void> {
    const from = r.takes.filter(t => t.profile).sort((x, y) => y.count - x.count)[0]?.profile;
    if (!from) { return; }
    const where = `${this.placeName || 'this ' + this.placeWord.toLowerCase()}`;
    if (!confirm(`Copy "${from.title}" (${this.classNames(from)}) for ${where}?\n\n${where}'s ${this.classNames(from).toLowerCase()} will take the copy, which you can then change.`)) { return; }
    this.busy = true;
    try {
      const orgId = this.org.organisation.id;
      const keys = new Set((await this.backend.getOrgProfiles$(orgId).pipe(take(1)).toPromise()).map(p => p.key));
      const slug = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      const base = `${from.key}-${slug(this.placeName) || this.kind}`.slice(0, 56).replace(/-+$/, '');
      let key = base; for (let i = 2; keys.has(key); i++) { key = `${base}-${i}`; }
      const copy: any = JSON.parse(JSON.stringify(from));
      ['id', 'version', 'subVersion', 'status', 'createdAt', 'createdBy', 'basedOn', 'changeNote', 'replacedBy', 'scope', 'domain'].forEach(k => delete copy[k]);
      copy.key = key; copy.title = `${from.title} (${this.placeName || this.placeWord})`;
      const scope = { kind: this.kind, id: this.placeId };
      const save = (replace: boolean) => this.backend.platformApi.profiles.saveVersion(orgId, {
        profile: copy, previousVersion: null, changeNote: `Copied from ${from.title} (${versionLabel(from)}) for ${where}`,
        basedOn: (from as any).basedOn || null, scope, replace });
      const res = await save(false).catch(e => {
        if (e?.code !== 'profile-clash') { throw e; }
        return confirm(`${e.message}\n\nThe one replaced is switched off (kept: it can be switched on again).`) ? save(true) : null;
      });
      if (res) {
        this.toastr.success('', `${copy.title} made`);
        this.router.navigate(['/dashboard/admin/profiles', key]);
      }
    } catch (e) {
      this.toastr.error('', e?.message || 'Could not copy it');
    } finally { this.busy = false; this.cd.markForCheck(); }
  }
}
