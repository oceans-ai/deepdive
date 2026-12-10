import { KINDS, KindInfo, kindOf, setEquipmentKinds } from '../models/equipment';

const NO_ADDITIONS = { measurements: [] as any[], standards: [] as any[], equipmentKinds: [] as any[], dataSources: [] as any[] };
import { Injectable } from '@angular/core';
import { BackendService } from './backend.service';
import { UiService } from './ui.service';
import {
  ASSET_CLASSES, AssetClass, assetClassOf, DEFAULT_DEPLOYMENT_MODE, DeploymentMode, findPreset, HierarchyLevel, IndustryPreset,
  INDUSTRY_PRESETS, TERMS
} from '../models/hierarchy';

/**
 * The organisation's structure settings and the words to show for each level.
 * Settings come from the organisation in use (organisations/{id}: deploymentMode, industryPresets, roles).
 * An organisation can work with several word sets (e.g. wind and solar): an asset's words follow its asset
 * class and a site's its site type; where a page mixes them, the neutral words ("Sites", "Assets") are used.
 */
@Injectable({ providedIn: 'root' })
export class OrgContextService {
  readonly terms = TERMS;

  constructor(private backend: BackendService, private ui: UiService) { }

  get mode(): DeploymentMode {
    return (this.backend.ORG_SETTINGS?.deploymentMode as DeploymentMode) || DEFAULT_DEPLOYMENT_MODE;
  }

  get isServiceProvider(): boolean {
    return this.mode === 'service-provider';
  }

  /** The organisation in use: the user's own, or the first one they are a client of. */
  get organisation(): any {
    return this.backend.ORG_SETTINGS;
  }

  /** The current user's role in that organisation: owner, admin, engineer, viewer, client, or null. */
  get role(): string | null {
    return this.backend.roleIn(this.organisation);
  }

  /** Owners and admins manage settings, people and clients. */
  get canEditSettings(): boolean {
    return ['owner', 'admin'].includes(this.role);
  }

  /** Owners, admins and the organisation's standards reviewers manage its asset class profiles; on roles and grants,
   *  anyone who may administer its standards (an Organisation Admin, a Standards Admin: functions/src/identity/packs.ts). */
  get managesStandards(): boolean {
    return this.canEditSettings || (this.role === 'engineer'
      && (this.organisation?.standardsReviewers || []).includes(this.backend.getCurrentUser()?.uid))
      || this.administers('standards');
  }

  /** What the caller may do in the organisation (GET /v1/me/permissions), asked once per organisation. */
  private perms: { orgId: string, permissions: string[], administerOnly: string[] } | null = null;
  private permsAsked = '';
  /** May administer the organisation, or that part of it (administerOnly: e.g. a Standards Admin's 'standards'). */
  administers(area: string): boolean {
    const orgId = this.organisation?.id;
    if (!orgId) { return false; }
    if (this.permsAsked !== orgId) {
      this.permsAsked = orgId;
      this.backend.platformApi.identity.permissions({ org: orgId })
        .then(p => { this.perms = { orgId, permissions: p.permissions || [], administerOnly: p.administerOnly || [] }; })
        .catch(() => { this.perms = null; });
    }
    const p = this.perms && this.perms.orgId === orgId ? this.perms : null;
    // the whole organisation (administer), or that part of it (administerOnly lists the parts administered in part)
    return !!p && (p.permissions.includes('administer') || p.administerOnly.includes(area));
  }

  /** Clients only look; they don't create or change records. */
  get canEdit(): boolean {
    return ['owner', 'admin', 'engineer'].includes(this.role) || !this.organisation;
  }

  /** The word sets the organisation works with (industryPresets; older records have one industryPreset). */
  get presets(): IndustryPreset[] {
    const o = this.backend.ORG_SETTINGS;
    const ids: string[] = o?.industryPresets?.length ? o.industryPresets : [o?.industryPreset || 'generic'];
    return INDUSTRY_PRESETS.filter(p => ids.includes(p.id));
  }

  /** The words used where a page isn't about one kind of asset: the single word set, or neutral words. */
  get preset(): IndustryPreset {
    const sets = this.presets;
    return sets.length === 1 ? sets[0] : findPreset('generic');
  }

  /** The industry packs (functions/src/packs.ts), loaded once. */
  private packListData: any[] = [];
  get packList(): any[] { this.loadPacks(); return this.packListData; }
  private packsAsked = false;
  private packsLoaded: Promise<void> | null = null;
  private loadPacks(): void {
    if (this.packsAsked) { return; }
    this.packsAsked = true;
    this.packsLoaded = this.backend.platformApi.packs.list().then(l => {
      this.packListData = l || [];
      this.refreshKinds();
    }).catch(() => { this.packsAsked = false; this.packsLoaded = null; });
  }
  /** Once the industry packs are loaded (pages that draw only when their own data changes wait for it). */
  packsReady(): Promise<void> { this.loadPacks(); return this.packsLoaded || Promise.resolve(); }
  /** Every pack's kinds of equipment (P6) and the organisation's own (P7). */
  private refreshKinds(): void {
    setEquipmentKinds([...this.packListData.flatMap(p => p.equipmentKinds || []), ...(this.addData?.equipmentKinds || [])]);
    this.eqKey = '';
  }

  /**
   * The organisation's own additions on top of its packs (industry packs P7: functions/src/packs.ts Additions):
   * measurements, standards, equipment kinds, data sources. Loaded once; `setAdditions` after a change.
   */
  get additions(): { measurements: any[], standards: any[], equipmentKinds: any[], dataSources: any[] } {
    const id = this.organisation?.id;
    if (id && this.addFor !== id) {
      this.addFor = id;
      this.backend.platformApi.packs.ofOrg(id).then(r => this.setAdditions((r as any).additions)).catch(() => this.addFor = '');
    }
    return this.addData || NO_ADDITIONS;
  }
  setAdditions(a: any): void { this.addData = { ...NO_ADDITIONS, ...(a || {}) }; this.refreshKinds(); }
  private addData: any = null; private addFor = '';
  /** The measurements findings of an asset class can carry: its pack's, the common ones, and the organisation's own. */
  measurementsFor(classId: string): any[] {
    const p = this.packOfClass(classId);
    const own = this.additions.measurements.filter((m: any) => !m.pack || m.pack === p?.key);
    const key = `${p?.key}|${own.map((m: any) => m.key).join()}`;
    // each key once, a built-in one first (an organisation's own of the same key, made before it was built in: issue #5)
    if (key !== this.mKey) { this.mKey = key; this.mList = (p ? [...(p.measurements || []), ...(p.common || []), ...own] : own).filter((m: any, i: number, all: any[]) => all.findIndex(x => x.key === m.key) === i); }
    return this.mList;
  }
  private mKey = ''; private mList: any[] = [];
  /** The organisation's own measurements a defect class asks for (the words its name holds). */
  ownAsks(classId: string, defectClass: string): string[] {
    const p = this.packOfClass(classId), name = String(defectClass || '').toLowerCase();
    return this.additions.measurements.filter((m: any) => (!m.pack || m.pack === p?.key) && (m.askedFor || []).some((w: string) => w && name.includes(String(w).toLowerCase())))
      .map((m: any) => m.key);
  }
  /** The standards of the organisation's packs, and its own (each code once). */
  get myStandards(): { code: string, title: string, pack?: string | null }[] {
    const all = [...this.packList.filter(p => this.packs.includes(p.key)).flatMap(p => p.standards || []), ...this.additions.standards];
    return all.filter((st, i) => all.findIndex(x => x.code === st.code) === i);
  }
  /** The kinds of equipment the organisation's packs use (main pack's first; Other last); the built-in ones until loaded. */
  get equipmentKinds(): KindInfo[] {
    const list = this.packList.filter(p => this.packs.includes(p.key)).sort((a, b) => this.packs.indexOf(a.key) - this.packs.indexOf(b.key));
    if (!list.length) { return KINDS; }
    const keys = [...new Set([...list.flatMap(p => (p.equipmentKinds || []).map((k: any) => k.key)), ...this.additions.equipmentKinds.map((k: any) => k.key)])]
      .filter(k => k !== 'other');
    const key = keys.join();
    if (key !== this.eqKey) { this.eqKey = key; this.eqKinds = [...keys.map(k => kindOf(k)), kindOf('other')]; }
    return this.eqKinds;
  }
  private eqKey = ''; private eqKinds: KindInfo[] = [];
  /** The data sources a data set of an asset of this class can come from: its pack's images and video. */
  dataSetSources(classId: string): any[] {
    const p = this.packOfClass(classId);
    const all = [...(p?.dataSources || []), ...this.additions.dataSources.filter((d: any) => !d.pack || d.pack === p?.key)].filter((d: any) => d.dataType);
    const key = all.map((d: any) => d.key).join();
    if (key !== this.srcKey) { this.srcKey = key; this.srcList = all; }
    return this.srcList;
  }
  private srcKey = ''; private srcList: any[] = [];

  /** The organisation's industry packs (the main one first). */
  get packs(): string[] { const p = this.backend.ORG_SETTINGS?.packs; return Array.isArray(p) && p.length ? p : ['generic']; }

  /** Asset classes from the organisation's industry packs (what "New asset" offers); older records: its word sets'. */
  get assetClasses(): AssetClass[] {
    this.loadPacks();
    const list = this.packList;
    const fromPacks = list.length && Array.isArray(this.backend.ORG_SETTINGS?.packs)
      ? new Set(list.filter(p => this.packs.includes(p.key)).flatMap(p => p.assetClasses)) : null;
    if (fromPacks) { return ASSET_CLASSES.filter(c => fromPacks.has(c.id) || c.id === 'generic-asset'); }
    const ids = this.presets.map(p => p.id);
    return ASSET_CLASSES.filter(c => ids.includes(c.presetId));
  }

  /** The word for a level in this organisation, e.g. label('site', true) -> "Wind farms" (neutral when mixed). */
  label(level: HierarchyLevel, plural = false): string {
    const l = this.preset.labels[level];
    return plural ? l.plural : l.singular;
  }

  /** An asset's class (wind turbine, solar block, ...). */
  classOf(asset: any): AssetClass {
    return assetClassOf(asset, this.presets[0]?.id);
  }

  /** The class of the asset with this id (its industry pack's measurements follow it), e.g. 'wind-turbine'. */
  classIdOf(assetId: string | null | undefined): string {
    return this.classOf(this.ui.allAssets?.find((a: any) => a.id === assetId) || null).id;
  }
  /** The industry (pack key) an asset class belongs to: 'generic' until the packs are loaded. */
  industryOf(classId: string): string { return this.packOfClass(classId)?.key || 'generic'; }

  /** Admin's industry tabs (shared/industry-tabs.component.ts) for the kinds of asset a page shows: each industry they
   *  belong to, the organisation's own packs first, with how many. */
  industryTabs(classIds: string[]): { key: string, label: string, count: number }[] {
    return this.industryTabsOf(classIds.map(c => this.industryOf(c)));
  }
  /** The same, for things whose industry (pack key) is known. */
  industryTabsOf(keys: string[]): { key: string, label: string, count: number }[] {
    const counts = new Map<string, number>();
    keys.forEach(k => counts.set(k, (counts.get(k) || 0) + 1));
    const order = (k: string) => { const i = this.packs.indexOf(k); return i < 0 ? 100 + (k === 'generic' ? 50 : 0) : i; };
    return [...counts.entries()].sort((a, b) => order(a[0]) - order(b[0]))
      .map(([key, count]) => ({ key, label: this.packList.find(p => p.key === key)?.name || key.charAt(0).toUpperCase() + key.slice(1), count }));
  }

  /** The industry pack an asset class belongs to (functions/src/packs.ts), once the packs are loaded. */
  packOfClass(classId: string): any {
    return this.packList.find(p => (p.assetClasses || []).includes(classId)) || this.packList.find(p => p.key === 'generic') || null;
  }

  /**
   * The modules an asset has switched on (industry packs P5: plant layout, PV module scan, 3D model, 2D drawings): its
   * owner organisation's choice for its class, else its pack's. Asked once per asset; `forget` after a change.
   */
  modulesOf(assetId: string | null | undefined): Promise<string[]> {
    if (!assetId) { return Promise.resolve([]); }
    if (!this.moduleCache.has(assetId)) {
      this.moduleCache.set(assetId, this.backend.platformApi.packs.ofAsset(assetId).then(r => r.modules || [])
        .catch(() => { this.moduleCache.delete(assetId); return ['drawings', 'model-3d', 'plant-layout', 'pv-scan']; }));
    }
    return this.moduleCache.get(assetId);
  }
  private moduleCache = new Map<string, Promise<string[]>>();
  forgetModules(): void { this.moduleCache.clear(); }

  /** What an asset is called, e.g. "Turbine". */
  assetWord(asset: any, plural = false): string {
    const w = this.classOf(asset).word;
    return plural ? w.plural : w.singular;
  }

  /** What a site is called, from its type, e.g. "Wind farm" (the organisation's word when it has no type). */
  siteWord(site: any, plural = false): string {
    const p = site?.siteType ? findPreset(site.siteType) : this.preset;
    return plural ? p.labels.site.plural : p.labels.site.singular;
  }

  /** Where Home starts: Clients for a service provider; Sites if the owner uses sites; otherwise Assets. */
  get startLevel(): HierarchyLevel {
    if (this.isServiceProvider) { return 'client'; }
    return this.ui.allSites.length ? 'site' : 'asset';
  }

  /**
   * The client an asset belongs to: its site's (a site belongs to one client), else its own (no site, or a site with no
   * client). One rule for every view (Home's cards and levels, the client's and site's pages, lists, search, profiles),
   * so an asset is counted under the same client wherever it is seen.
   */
  clientIdOf(asset: any): string | null {
    return this.ui.allSites.find(s => s.id === asset?.siteId)?.clientId || asset?.companyId || null;
  }

  clientOf(asset: any): any {
    const id = this.clientIdOf(asset);
    return id ? this.ui.allCompanies.find(c => c.id === id) || null : null;
  }

  siteOf(asset: any): any {
    return this.ui.allSites.find(s => s.id === asset?.siteId) || null;
  }

  assetsOfSite(siteId: string): any[] {
    return this.ui.allAssets.filter(a => a.siteId === siteId);
  }

  assetsOfClient(clientId: string): any[] {
    return this.ui.allAssets.filter(a => this.clientIdOf(a) === clientId);
  }

  sitesOfClient(clientId: string): any[] {
    return this.ui.allSites.filter(s => s.clientId === clientId);
  }

  inspectionsOfAsset(assetId: string): any[] {
    return this.ui.allProjects.filter(p => p.assetId === assetId && !p.deleted);
  }
}
