import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import { distinctUntilChanged, map, switchMap } from 'rxjs/operators';
import { of } from 'rxjs';
import { AssetProfile, InspectionType } from '../models/profile';
import { BackendService } from './backend.service';
import { OrgContextService } from './org-context.service';

/** When neither the organisation's profile nor the library has inspection types for an asset's type. */
export const GENERIC_TYPES: InspectionType[] = [
  { key: 'visual-inspection', title: 'Visual inspection', summary: 'Photos and video of the asset, looked at for visible defects.', methods: ['visual'], data: ['rgb', 'video'] },
];

/** The organisation's active asset class profiles, and which one applies to an asset (by its type); the kinds of
 *  inspection done on an asset. */
@Injectable({ providedIn: 'root' })
export class ProfileService {
  /** Active profiles (the current version of each). */
  readonly active$ = new BehaviorSubject<AssetProfile[]>([]);
  /** The library's profiles, the latest version of each. */
  readonly library$ = new BehaviorSubject<AssetProfile[]>([]);

  constructor(private backend: BackendService, private org: OrgContextService) {
    this.backend.orgSettings$.pipe(
      map(o => o?.id || null), distinctUntilChanged(),
      switchMap((id: string) => id ? this.backend.getOrgProfiles$(id) : of([])),
    ).subscribe(all => this.active$.next(all.filter(p => p.status === 'active')));
    this.backend.getProfileLibrary$().subscribe(all => {
      const latest = new Map<string, AssetProfile>();
      all.forEach(p => { if (!latest.has(p.key) || latest.get(p.key).version < p.version) { latest.set(p.key, p); } });
      this.library$.next(Array.from(latest.values()));
    });
  }

  /** The active profile for an asset: its site's for its type, else its client's, else the organisation's
   *  (functions/src/profile-scope.ts, the same rule); null without one. */
  profileFor(asset: any): AssetProfile | null { return this.profileAndWhy(asset)?.profile || null; }

  /** The same, with the level it came from: 'site', 'client' or 'org'. */
  profileAndWhy(asset: any): { profile: AssetProfile, from: 'site' | 'client' | 'org' } | null {
    if (!asset) { return null; }
    const classId = this.org.classOf(asset).id;
    const scope = (p: any): { kind: 'org' | 'client' | 'site', id?: string } => p?.scope?.kind === 'client' || p?.scope?.kind === 'site' ? p.scope : { kind: 'org' };
    const fits = this.active$.value.filter(p => (p.assetClasses || []).includes(classId)).filter(p => {
      const s = scope(p);
      const clientId = this.org.clientIdOf(asset);              // its site's client, else its own: one rule everywhere
      return s.kind === 'org' || (s.kind === 'client' && !!clientId && s.id === clientId) || (s.kind === 'site' && !!asset.siteId && s.id === asset.siteId);
    });
    const rank = { site: 0, client: 1, org: 2 };
    const when = (p: any) => String(p.createdAt?.$time || p.createdAt?.toDate?.()?.toISOString?.() || p.createdAt || '');
    const best = fits.sort((a, b) => rank[scope(a).kind] - rank[scope(b).kind] || when(b).localeCompare(when(a)))[0];
    return best ? { profile: best, from: scope(best).kind } : null;
  }

  /**
   * The kinds of inspection done on an asset: its profile's; a profile added before profiles had them takes its
   * library profile's (until the organisation takes that library version); without a profile, the library's for the
   * asset's type; else a general visual inspection. With where they came from.
   */
  typesFor(asset: any): { types: InspectionType[], from: string } {
    const own = this.profileFor(asset);
    if (own?.inspectionTypes?.length) { return { types: own.inspectionTypes, from: `the ${own.title} profile` }; }
    const classId = asset ? this.org.classOf(asset).id : null;
    const lib = this.library$.value.find(p => p.key === (own?.basedOn?.key || own?.key))
      || (!own && classId ? this.library$.value.find(p => (p.assetClasses || []).includes(classId)) : null);
    if (lib?.inspectionTypes?.length) { return { types: lib.inspectionTypes, from: `the library's ${lib.title} profile` }; }
    return { types: GENERIC_TYPES, from: '' };
  }
}
