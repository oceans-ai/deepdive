import { putSigned, putUpload } from './signed-put';
import { classMethods, guessMethods } from '../models/methods';
import { AssetProfile, ChangePolicy, classLevels, DefectClass, InspectionClass, policyOf, ProfileProposal, SeverityLevel } from '../models/profile';
import { ThermalRuleSet } from '../models/thermal-rules';
import { CONDITIONS, displayLevels } from '../models/condition';
import { Injectable } from '@angular/core';
import { BehaviorSubject, combineLatest, concat, defer, EMPTY, forkJoin, from, iif, merge, Observable, of, Subject, Subscription, throwError, zip } from 'rxjs';
import { catchError, concatMap, filter, timeout, debounceTime, delay, distinctUntilChanged, retryWhen, finalize, first, map, mergeMap, shareReplay, switchMap, take, takeUntil, tap, toArray, startWith } from 'rxjs/operators';
import { fromPromise } from 'rxjs/internal-compatibility';
import { environment } from '../../environments/environment';

import { HttpClient, HttpHeaders } from '@angular/common/http';
import { saveAs } from 'file-saver';
import { apiBaseUrl, PlatformApi } from './platform-api';
import { SignInService } from './sign-in.service';
import { platformApiUrl } from './sign-in-config';
import { LiveSocket, liveSets, revive, Topic } from './live-api';
import { v4 as uuidv4 } from 'uuid';
import { Project } from '../projects/item/project.type';
import { IFile } from '../models/file.interface';
import { UiService } from './ui.service';
import { Appearance, ThemeService } from './theme.service';

/** An inspection's defect classes from its `tags` record(s): those not deleted, levels named and coloured
 *  (displayLevels; older classes store label). */
export function classesOf(tagCollections: any[]): { tags: any[] } {
  if (!tagCollections.length) { return { tags: [] }; }
  const collection = tagCollections[0] as any;
  return { tags: (collection.tags || []).filter(x => x.status !== 'deleted').map(x => x.levels ? { ...x, levels: displayLevels(x.levels) } : x) };
}

/** What the review workspace follows of an inspection (BackendService.watchReview). */
export interface ReviewLive {
  inspection: any | null; evidence: any[]; findings: any[]; assetTags: any[];
  /** data sets, each with its path, deleted ones included */
  dataSets: any[]; classes: { tags: any[] }; comments: any[]; views: any[];
}

@Injectable({
  providedIn: 'root',
})
export class BackendService {
  /** configuration/constants: built-in values until the stored ones load (creating an inspection must not wait on them). */
  public CONSTANTS: any = {
    TAGS_MAX_COUNT: 50,
    tags_colors: ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#008080'],
  };
  public industries;
  public selectedGroups = []; // TODO: something strange, it's for ImageGroupDialogComponent, not for backend service
  public DOMAIN_CONTROL;
  /** The organisation in use (organisations/{id}): name, settings, roles. */
  public ORG_SETTINGS;
  /** The organisation whose settings apply, announced when it loads or changes (null before). */
  public orgSettings$ = new BehaviorSubject<any>(null);
  public USED_DATA;
  public getFoldersLoading$ = new BehaviorSubject<any>(true);
  public currentUser: any;        // the signed-in person (services/sign-in.service.ts SignedInUser)
  public currentUserData;
  public cancelFetchImage$ = new Subject<any>();
  public cancelFetchProjectImage$ = new Subject<any>();
  public cancelFetchProjectAnnotations$ = new Subject<any>();


  constructor(
    private signIn: SignInService,
    private httpClient: HttpClient,
    private uiService: UiService,
    private theme: ThemeService
  ) {
    this.currentUser = this.signIn.user;
    // whoever signed in (Keycloak: services/sign-in.service.ts)
    this.signIn.user$.subscribe(async (user) => {
      if (user) {
        this.currentUser = user;
        this.configuration$('constants')
          .pipe(retryWhen(errors => errors.pipe(delay(3000), take(5))))
          .subscribe((constants) => {
            const stored: any = constants.data() || {};
            this.CONSTANTS = { ...this.CONSTANTS, ...stored, tags_colors: stored.tags_colors?.length ? stored.tags_colors : this.CONSTANTS.tags_colors };
          }, () => null);
        this.configuration$('company')
          .pipe(retryWhen(errors => errors.pipe(delay(3000), take(5))))
          .subscribe((company: any) => {
            this.industries = company.data()?.industries || this.industries || [];
          }, () => null);
        this.getDomainControl(this.currentUser);
        //this.restoreImages();
        // this.addProjectIdToAnnotations();

      }
    })
  }



  domainControlValid(type) {
    if (!this.DOMAIN_CONTROL) {
      return false;
    } else if (this.DOMAIN_CONTROL.unlimited) {
      return true;
    } else {
      switch (type) {
        case 'invite':
          if (this.DOMAIN_CONTROL.invitedUsers > this.USED_DATA.invitedUsers) {
            return true;
          } else {
            return false;
          }
        case 'projects':
          if (this.DOMAIN_CONTROL.projects > this.USED_DATA.projects) {
            return true;
          } else {
            return false;
          }
        case 'assets':
          if (this.DOMAIN_CONTROL.assets > this.USED_DATA.assets) {
            return true;
          } else {
            return false;
          }

        case 'storage':
          if (this.DOMAIN_CONTROL.storage > this.USED_DATA.usedStorage) {
            return true;
          } else {
            return false;
          }
      }
    }
  }


  getProjects() {
    const { user } = this.signIn;
    const memberRoles = ['editor', 'owner', 'reviewer', 'approver', 'viewer'];
    return this.scopedList('projects', ref => ref.where(`people.${user.uid}.role`, 'in', memberRoles), 'companyId')
      .pipe(
        map((projects: any[]) => projects.map(p => this.withEffectiveMember(p))),
        debounceTime(500),
        map((projects: any[]) => projects.filter(project => !project.deletedDate))
      )
  }

  getProjectById(id): Observable<any> {
    return this.watchRecord$('projects', id).pipe(map(p => p ? this.withEffectiveMember(p) : p));
  }

  /** Store a report's logo (through the platform API's upload link once files are off Firebase); { link, bucketName,
   *  name }, or null without a file. */
  saveLogos(file: IFile) {
    if (!file?.file) { return of(null); }
    const f: any = file.file;
    return from(this.storeFile('logo', f, f.name || 'logo', f.type || 'image/png', {}, () => `logos/${uuidv4()}`)
      .then(r => ({ link: r.link, bucketName: r.path.split('/').pop(), name: f.name })));
  }



  getProject(id: string): Observable<any> {
    return this.watchRecord$('projects', id).pipe(map(p => this.withEffectiveMember(p)));
  }



  /** Add someone to an inspection (and its asset, client and campaigns), through the platform API. An Observable, as
   *  its callers subscribe. */
  addProjectPeople(id: string, role: string, readonly: boolean, userId: string, email: string, dailyReport: boolean): Observable<any> {
    return from(this.platformApi.orgs.addToInspection(id, { userId, role, readonly, email, dailyReport }));

  }






  /** Hand the inspection to someone on its team; the caller becomes an editor and the new owner is emailed. */
  updateProjectOwner(projectId: string, newOwnerId: string) {
    return from(this.platformApi.inspections.handOver(projectId, newOwnerId));
  }





  /** A person's profile, as the database's snapshot (callers use .data()). */
  getUser(id: string): Observable<any> {
    return from(this.platformApi.account.person(id).catch(e => e?.status === 404 ? null : Promise.reject(e))).pipe(map(r => this.snapshotOf(id, r)));
  }
  /** A person's profile: the signed-in person's own kept up to date; anyone else's read through the API. */
  getUser$(id: string): Observable<any> {
    if (id === this.getCurrentUser()?.uid) {
      return this.liveTopic({ type: 'mine', kind: 'user' }, ['user']).pipe(map(s => s.user[0] ? { ...s.user[0], _id: id } : undefined));
    }
    return from(this.platformApi.account.person(id).catch(() => null)).pipe(map((u: any) => u ? { ...u, _id: id } : undefined));
  }

  /** A record from the API in the shape of the database's document snapshot (exists, id, data()). */
  private snapshotOf(id: string, record: any): any {
    const d = record ? revive(record) : undefined;
    return { id, exists: !!record, data: () => d };
  }

  /** A configuration record (configuration/{id}), once, as a snapshot. */
  private configuration$(id: string): Observable<any> {
    return this.liveTopic({ type: 'global', kind: 'configuration', id }, ['configuration']).pipe(take(1), map(s => this.snapshotOf(id, s.configuration[0] || null)));
  }


  /** Measurements on the inspection's model (functions/src/api/models3d.ts); { id }. */
  addProjectMeasurements$(projectId: string, key: string, points: any[]): Promise<any> {
    return this.platformApi.modelViews.addMeasurement(projectId, key, points);
  }

  /** The inspection's measurements, once, as the database's query snapshot (callers use docs and data()). */
  getProjectMeasurements$(projectId: string): Observable<any> {
    return this.liveTopic({ type: 'inspection', projectId, kinds: ['measurements'] }, ['measurements'])
      .pipe(take(1), map(s => ({ docs: s.measurements.map(m => ({ id: m.id, data: () => m })) })));
  }

  updateProjectMeasurements$(projectId: string, measurementId: string, key: string, points: any[]): Promise<any> {
    return this.platformApi.modelViews.updateMeasurement(projectId, measurementId, key, points);
  }


  /** Who a daily report is sent to (the Send dialog), through the platform API (functions/src/api/dailyreports.ts). */
  updateProjectDailyReports$(initialsData: any, projectId: string): Promise<any> {
    const { id, ...fields } = initialsData || {};
    return this.platformApi.daily.update(projectId, id, fields);
  }











  getUsers(ids: string[]): Observable<any> {
    return from(this.platformApi.account.people([...ids])).pipe(map(list => list.map(u => { const r = revive(u); return { ...r, _id: r.id }; })));
  }

  /** The inspection's open invitations (by email), kept up to date; each with its id as _id. */
  getProspective(projectId: string): Observable<any> {
    return this.liveTopic({ type: 'inspection', projectId, kinds: ['prospective'] }, ['prospective'])
      .pipe(map(s => s.prospective.map(p => ({ ...p, _id: p.id }))));
  }





  getTags<T extends any = any>(
    projectId: string
  ): Observable<{ tags: any[] }> {
    if (!projectId) {
      return of()
    }
    return this.liveTopic({ type: 'inspection', projectId, kinds: ['classes'] }, ['classes']).pipe(map(s => classesOf(s.classes)));
  }

  /** The inspection's reports (each with its id as _id), kept up to date. */
  getReports(projectId): Observable<any> {
    return this.liveTopic({ type: 'inspection', projectId, kinds: ['reports'] }, ['reports']).pipe(map(s => s.reports.map(r => ({ ...r, _id: r.id }))));
  }

  getProjectPeople(peopleIds): Promise<any> {
    const users = [];
    let i = 0;
    return new Promise((resolve) => {
      if (!peopleIds.length) { resolve(users); return; }    // no team of its own (reached through organisation-wide grants)
      peopleIds.forEach(people => {
        this.getUser(people).pipe(take(1)).subscribe(user => {
          i++;
          users.push(user.exists ? { uid: user.id, ...user.data() } : null);   // older user records have no uid field
          if (i == peopleIds.length)
            resolve(users);
        });

      });

    });
  }






  /** Invite someone to the inspection by email (through the platform API, which emails them): someone with an account
   *  joins at once; others get an invitation, sent again when they already have one. */
  inviteUserToProject(projectId: string, email: string, userRole: string, readonly: boolean, assetName?: string, dailyReport?: boolean): Observable<any> {
    return from(this.platformApi.inspections.invite(projectId, { email, role: userRole, readonly: !!readonly, dailyReport: !!dailyReport }));
  }




  changeReadOnlyForProjectMember$(projectId: string, userRole: string, readonly: boolean, memberId: string) {
    return from(this.platformApi.inspections.setPerson(projectId, memberId, { role: userRole, readonly }));
  }

  changeReadOnlyForProspectiveMember$(memberId: string, readonly: boolean) {
    return from(this.platformApi.inspections.updateInvite(memberId, { readonly }));
  }

  changeRoleOnlyForProspectiveMember$(memberId: string, role: string) {
    return from(this.platformApi.inspections.updateInvite(memberId, { role }));
  }

  removeUserFromProject(projectId: string, userId: string): Observable<any> {
    return from(this.platformApi.inspections.removePerson(projectId, userId));
  }

  /** Withdraw an invitation (one already gone is fine). */
  removeProspectiveMember(memberId: string): Observable<any> {
    return from(this.platformApi.inspections.removeInvite(memberId).catch(e => e?.status === 404 ? undefined : Promise.reject(e)));
  }


  /**
   * A new inspection of an asset, through the platform API (functions/src/api/inspections.ts): the caller owns it,
   * with the members given; its classes come from the asset class profile given (in the shape the inspection screens
   * read: a tags record with levels, retired classes left out) or a standard class definition; the server adds its
   * report template and its daily report template. Resolves with its id.
   */
  createInspection(assetId: string, b: { name: string, inspectionDate: string, members?: { id: string, role: string, readonly?: boolean }[],
                                          projectType: string, profile?: AssetProfile | null, classDefinition?: string | null, [k: string]: any }): Promise<string> {
    const { profile, members, ...rest } = b;
    const team = (members || []).map(m => ({ id: m.id, role: m.role, readonly: !!m.readonly }));
    return this.platformApi.inspections.create(assetId, { ...rest, members: team, ...(profile ? this.profileClasses(profile) : {}) }).then(r => r.id);
  }

  /** What an inspection keeps of an asset class profile: the profile version it used and its classes (defect
   *  classes with the profile's severity scale; a class with levels of its own uses them). */
  private profileClasses(profile: AssetProfile): { profile: any, classes: any[] } {
    const colours = this.CONSTANTS.tags_colors;
    const classes = (profile.defectClasses || []).filter(d => !d.retired).map((d, i) => ({
      id: uuidv4(), tag: d.name, sensitivity: true, status: 'active', aiTag: false,
      description: d.description || '', chart: null, color: colours[i % colours.length], profileClassKey: d.key, methods: classMethods(d),
      ...(d.standards?.length ? { standards: [...d.standards] } : {}),
      ...(d.reference ? { reference: d.reference } : {}),
      ...(d.addOn ? { addOn: true } : {}),
      levels: classLevels(profile, d).map(l => ({ level: l.level, label: l.label, title: l.label, condition: l.condition,
                                                   color: (CONDITIONS[l.condition] || CONDITIONS.unknown).colour,
                                                   description: l.description || '', action: l.action || '' })),
    }));
    return { classes, profile: { id: profile.id || null, key: profile.key, version: profile.version, subVersion: profile.subVersion ?? null,
                                 basedOn: profile.basedOn || null, title: profile.title, scale: profile.severityScale?.name || '' } };
  }



  // ---------- the older image screens' reads, from the live sets of the inspection (platform API, live.ts)

  /** An asset's lifecycle events, live (functions/src/api/lifecycle.ts), newest first. */
  assetEvents$(assetId: string): Observable<any[]> {
    return this.liveTopic({ type: 'asset', assetId, kind: 'events' }, ['events'])
      .pipe(map(s => [...(s.events || [])].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))));
  }

  /** One of the caller's own live sets (mine: memberships, user, notifications, activityNotifications, ...). */
  mineSet$(kind: string): Observable<any[]> {
    return this.liveTopic({ type: 'mine', kind } as any, [kind]).pipe(map(s => s[kind] || []));
  }

  /** One of an organisation's live sets. */
  orgSet$(orgId: string, kind: string): Observable<any[]> {
    return this.liveTopic({ type: 'org', orgId, kind } as any, [kind]).pipe(map(s => s[kind] || []));
  }

  /** A record a long job writes as it goes, by its path (models/{id}, plant_layouts/{id}, projects/{id}/folders/{id}):
   *  the record, or null while there is none. */
  followPath$(path: string): Observable<any> {
    return this.liveTopic({ type: 'record', kind: 'path', id: path }, ['path']).pipe(map(s => s.path[0] || null));
  }

  /** One of the inspection's live sets. */
  inspectionSet$(projectId: string, kind: string): Observable<any[]> {
    return this.liveTopic({ type: 'inspection', projectId, kinds: [kind] }, [kind]).pipe(map(s => s[kind] || []));
  }

  private byFileName = (a: any, b: any) => String(a.fileName || '').localeCompare(String(b.fileName || ''));

  /** The inspection's images (not deleted), by file name; in a data set when one is given. */
  liveImages$(projectId: string, folderPath?: string): Observable<any[]> {
    return this.inspectionSet$(projectId, 'images').pipe(
      map(list => list.filter(i => i.deleted !== true && (folderPath === undefined || i.folderPath === folderPath)).sort(this.byFileName)));
  }

  liveVideos$(projectId: string, folderPath?: string): Observable<any[]> {
    return this.inspectionSet$(projectId, 'videos').pipe(
      map(list => list.filter(i => i.deleted !== true && (folderPath === undefined || i.folderPath === folderPath)).sort(this.byFileName)));
  }

  /** Images with their marked shapes (tags: the annotations record's polygons), kept up to date. */
  withShapes$(projectId: string, images$: Observable<any[]>, type?: string): Observable<any[]> {
    return combineLatest([images$, this.inspectionSet$(projectId, 'annotations')]).pipe(map(([images, annotations]) => {
      const by = new Map<string, any>();
      annotations.forEach(a => by.set(a.imageId, a));
      return images.map(i => ({ ...i, tags: by.get(i.id)?.polygons || [], ...(type ? { type } : {}) }));
    }));
  }

  /** The inspection's data sets as folders (flat: data sets have no sub-folders on the new platform). */
  dataSetFolders$(projectId: string): Observable<any[]> {
    return this.inspectionSet$(projectId, 'datasets').pipe(take(1), map(sets => sets.filter(f => !f.deletedDate).map(f => ({
      name: f.name, doc: f, docId: f.id, path: f.path, breadcrumb: { name: f.name }, children: [] }))
      .sort((a, b) => String(a.name).localeCompare(String(b.name)))));
  }

  /** As the database's snapshot (callers use docs, id and data()). */
  private asSnapshot(list: any[]): any {
    return { docs: list.map(x => ({ id: x.id, data: () => x, ref: { path: x.path || '' } })), size: list.length, empty: !list.length };
  }

  /** Paging the live lists (the older screens page by 32). */
  private livePage: { key: string, n: number } | null = null;

  getFolderContents$(folderPath, projectId): Observable<any> {
    return this.liveImages$(projectId, folderPath);
  }




  // =======================================
  // Get images with infinite scroll pagination
  latestEntry: any; // - for next scroll
  latestEntryForPrev: any;  // - for prev scroll
  // You need to return the doc to get the current cursor.

  // In your first query you subscribe to the collection and save the latest entry
  getFolderContentsFirst$(folderPath, projectId) {
    const key = `${projectId}|${folderPath}`;
    return this.liveImages$(projectId, folderPath).pipe(take(1), map(list => {
      this.livePage = { key, n: 32 }; this.latestEntry = list.length > 32 ? key : null;
      return list.slice(0, 32);
    }));
  }


  getVideoContentsAll$(folderPath, projectId) {
    return this.liveVideos$(projectId, folderPath);
  }


  // first query for tagging page


  getFolderContentsNext$(folderPath, projectId) {
    if (!this.latestEntry) { return of([]); }
    const key = `${projectId}|${folderPath}`;
    if (!this.livePage || this.livePage.key !== key) { return of([]); }
    return this.liveImages$(projectId, folderPath).pipe(take(1), map(list => {
      const from = this.livePage.n; this.livePage.n += 32; this.latestEntry = list.length > this.livePage.n ? key : null;
      return list.slice(from, from + 32);
    }));
  }
  // realized only for tagging page at the moment





  getFolders$(projectId): Observable<any> {
    return this.inspectionSet$(projectId, 'datasets').pipe(take(1), map(sets => this.asSnapshot(sets.filter(f => !f.deletedDate))));
  }



  scopeUpdate(projectId: string, projectScope: string) {
    return this.platformApi.inspections.update(projectId, { projectScope });
  }

  getProjectImages(projectId) {
    return this.liveImages$(projectId).pipe(take(1), map(l => this.asSnapshot(l)));
  }


  getProjectImages$(projectId: string,): Observable<any> {
    return this.liveImages$(projectId);
  }









  getImage$<T extends any>(imageId: string): Observable<T> {
    return this.watchRecord$('images', imageId).pipe(take(1), takeUntil(this.cancelFetchImage$), map(i => ({ ...(i || {}), id: imageId, type: 'images' }) as any));
  }

  getImage<T extends any>(imageId: string): Observable<T> {
    return this.watchRecord$('images', imageId).pipe(take(1), map(i => ({ ...(i || {}), id: imageId, type: 'images' }) as any));
  }



  /** The panel a DXF handle is in the inspection, or null. */
  getPanels<T extends any>(projectId: string, handleId: string): Observable<T> {
    return from(this.platformApi.drawings.panel(projectId, handleId)).pipe(map(r => r.panel ? { ...r.panel } : null));
  }


  getImageWithAnnotations(imageId: string): Observable<any> {
    return combineLatest([this.watchRecord$('images', imageId).pipe(take(1)), this.imageAnnotationsSet$(imageId).pipe(take(1))])
      .pipe(map(([image, a]: any[]) => ({ ...(image || {}), id: imageId, type: 'images', tags: a[0]?.polygons || [] })));
  }





  getVideo$<T extends any>(videoId: string): Observable<T> {
    return this.watchRecord$('videos', videoId).pipe(take(1), map((v: any) => ({ ...(v || {}), id: videoId, type: 'videos' })));
  }




  getImageGroup(projectId, imageId): Observable<any> {
    return this.inspectionSet$(projectId, 'imageGroups').pipe(take(1), map(gs => this.asSnapshot(gs.filter(g => (g.images || []).includes(imageId)))));
  }

  contextAnnotationId: string;




  /** An image's narration (through the platform API, functions/src/api/imagework.ts). */
  updateAnnotationNarration(imageId: string, projectId: string, narration: string, isGroupNarration: boolean, groupNarration: []) {
    return from(this.platformApi.imageWork.narrate(imageId, { narration: narration || '', isGroupNarration: !!isGroupNarration, groupNarration: groupNarration || [] }));
  }








  /** An inspection's defect classes, through the platform API (functions/src/api/classes.ts). */
  removeTag(id: string, projectId: string, tag: any): Observable<any> {
    return from(this.platformApi.inspections.removeClass(projectId, id));
  }

  editTag(id: string, projectId: string, levels: any, tag: any): Observable<any> {
    const changes: any = { levels: levels || [] };
    if (tag.description !== undefined) { changes.description = tag.description; }
    if (tag.scope) { changes.scope = tag.scope; }
    if (tag.chart) { changes.chart = tag.chart; }
    if (tag.methods?.length) { changes.methods = tag.methods; }
    return from(this.platformApi.inspections.updateClass(projectId, id, changes));
  }

  /** A class's status, sensitivity or AI flag (only those it is given; the rest of the class stays). */
  updateTagStatus(id: string, projectId: string, tag: any): Observable<any> {
    const changes: any = {};
    ['status', 'sensitivity', 'aiTag'].forEach(k => { if (tag?.[k] !== undefined) { changes[k] = tag[k]; } });
    return from(this.platformApi.inspections.updateClass(projectId, id, changes));
  }


  /** `scope`: for an inspection made from a profile, a class kept to the inspection (local, why, the standard class it falls under). */
  addTag(tag: string, sensitivity: boolean, projectId: string, aiTag, description: string, levels: any, chart: string,
         scope?: { local: boolean, localReason?: string, rollsUpTo?: string | null }, methods?: string[]): Observable<any> {
    return from(this.platformApi.inspections.addClass(projectId, {
      tag, sensitivity: !!sensitivity, aiTag: !!aiTag, description: description || '', levels: levels || [], ...(chart ? { chart } : {}),
      methods: methods?.length ? methods : guessMethods(tag), ...(scope?.local ? { scope } : {}) }));
  }

  /** An image's annotations record (live). */
  private imageAnnotationsSet$(imageId: string): Observable<any[]> {
    return this.liveTopic({ type: 'record', kind: 'imageAnnotations', id: imageId }, ['imageAnnotations']).pipe(map(s => s.imageAnnotations));
  }

  getImageAnnotations$<T extends any>(imageId: string): Observable<T> {
    if (!imageId) { console.error('Error: imageId is absent!'); return of() };
    return this.imageAnnotationsSet$(imageId).pipe(map(r => (r.length > 0 ? r[0] : null) as any));
  }

  getImageAnnotations<T extends any>(imageId: string): Observable<any> {
    return this.imageAnnotationsSet$(imageId).pipe(take(1), map(r => r.length > 0 ? { ...r[0] } : null));
  }













  getCurrentUser(): any {
    const { user } = this.signIn;
    return user;
  }


  getFoldersOf(docRef, path, result): void {
    result.children = [];
    docRef
      .collection('folders')
      .get()
      .then((querySnapshot) => {
        querySnapshot.forEach((doc) => {
          if (!doc.data().deletedDate) {
            result.children.push({
              id: doc.id,
              path: `${path}/folders/${doc.id}`,
              doc: doc.data(),
              name: doc.data().name,
              breadcrumb: {
                name: `${result.breadcrumb.name}/${doc.data().name}`,
              },
            });

          }
        });

        result.children = result.children.sort((a, b) =>
          a.name.localeCompare(b.name)
        );

        let i = 0;
        querySnapshot.forEach((doc) => {
          if (result.children[i]) {
            this.getFoldersOf(
              doc.ref,
              `${path}/folders/${doc.id}`,
              result.children[i]
            );
            i++;
          }
        });
      });
  }


















    sendEmailDailyReport(reportId: string,projectId:string): Observable<any> {
    return from(this.platformApi.daily.email(projectId, reportId));
  }





  getImageRelation$(projectId: string, parentImagePath: string): Observable<any> {
    return this.inspectionSet$(projectId, 'relations').pipe(map(rs => rs.filter(r => r.parentImagePath === parentImagePath)));
  }






  // ====================================
  // get ProjectRelations by scrolling
  latestRelationEntry: any; // - for next scroll
  relationsLimit: number = 6;













  // =====================











  // ---------- Daily report templates ----------
  // The organisation's library (report_templates, kind 'daily') and each inspection's own copies
  // (projects/{id}/daily-report-template, with libraryId when copied from the library). Callers sanitise the HTML.














  /** The sign-in's own name or photo (Firebase); with Keycloak its account page keeps them (the profile is saved
   *  through the API either way). */
  updateCurrentUserProfile(data): Promise<any> {
    const u = this.getCurrentUser();
    return u?.updateProfile ? u.updateProfile(data) : Promise.resolve();
  }

  /** Where people change their password or email with Keycloak (its account page), or null with Firebase. */






  /** Change the signed-in person's own profile (not their organisation: functions/src/api/account.ts). */
  updateUser(data): Promise<any> {
    if (!this.getCurrentUser()?.uid) {
      return;
    }
    return this.platformApi.account.updateMe(data);
  }

  addIndustry(industry: string, type): Promise<any> {
    return this.platformApi.account.industry(industry, type ? 'add' : 'only');
  }

  deleteIndustry(industry: string): Promise<any> {
    return this.platformApi.account.industry(industry, 'remove');
  }

  /** Store a profile photo. link: what the profile keeps (a path, signed as the profile is sent);
   *  previewUrl: what to show now. */
  updateProfilePic(file: IFile) {
    if (!file.file) { return of(null); }
    const f: any = file.file;
    return from(this.storeFile('profile-picture', f, f.name, f.type || 'image/jpeg', {}, () => `profile/${uuidv4()}`)
      .then(async r => ({ link: r.link, bucketName: r.path.split('/').pop(), name: f.name,
                          previewUrl: r.link === r.path ? await this.fileUrl(r.path) : r.link })));
  }

  valueChangesIndustries(): Observable<any> {
    return this.liveTopic({ type: 'mine', kind: 'user' }, ['user']).pipe(map(s => s.user[0]));
  }







  /** Listeners to check domain of the user */
  userSubscription = new Subscription();
  domainUsersSubscription = new Subscription();
  domainSubscription = new Subscription();
  orgSettingsSubscription = new Subscription();
  /** The signed-in person's profile record as it changes (users/{uid}). */
  readonly profile$ = new BehaviorSubject<any>(null);
  getDomainControl(currentUser) {
    this.userSubscription.unsubscribe();
    let filled = false, ensured = false;
    this.userSubscription = this.getUser$(currentUser.uid).subscribe(user => {
      this.currentUserData = user;
      this.profile$.next(user || null);
      // light or dark, as the person chose (on another device too); kept in this browser as well (theme.service.ts)
      const appearance = user?.appearance as Appearance | undefined;
      if (appearance && appearance !== this.theme.appearance) { this.theme.set(appearance); }
      // someone signing in with Keycloak for the first time has no profile yet: the API makes it from their sign-in
      if (!user && !ensured) { ensured = true; this.platformApi.account.ensureProfile().catch(() => null); }
      // the sign-up trigger can make the profile before the sign-in has a name: filled in once through the API
      const missing: any = {};
      if (user && !user.displayName && currentUser.displayName) { missing.displayName = currentUser.displayName; }
      if (user && !user.photoURL && currentUser.photoURL) { missing.photoURL = currentUser.photoURL; }
      if (!filled && Object.keys(missing).length) { filled = true; this.updateUser(missing)?.catch?.(() => null); }
      if (user && user.domain && (!this.USED_DATA || !this.DOMAIN_CONTROL)) {
        this.domainUsersSubscription.unsubscribe();
        this.domainUsersSubscription = (this.liveTopic({ type: 'global', kind: 'domainUsage', id: user.domain }, ['domainUsage']).pipe(map(s => s.domainUsage[0]))).subscribe((usedData: any) => {
          this.USED_DATA = usedData;
        });
        this.domainSubscription.unsubscribe();
        this.domainSubscription = (this.liveTopic({ type: 'global', kind: 'domainControl', id: user.domain }, ['domainControl']).pipe(map(s => s.domainControl[0])))
          .subscribe((domain) => {
            this.DOMAIN_CONTROL = domain;
          });

      }

      // The organisation whose settings and words apply: the home organisation, else the first one the
      // user is a client of.
      this.orgSettingsSubscription.unsubscribe();
      if (user) {
        this.orgSettingsSubscription = this.getMemberships().subscribe(orgs => {
          this.ORG_SETTINGS = orgs.find(o => o.id === user.domain) || orgs[0] || null;
          this.orgSettings$.next(this.ORG_SETTINGS);
        });
      }

      if (user && user.providerId && !user.isExternalUser && !user.domain && user.providerId == 'google.com') {
        // All the Google Sign-in user will be act as a external user
        this.updateUser({ isExternalUser: true });
      }
    });
  }



  getAssets(): Observable<any> {
    const { user } = this.signIn;
    return this.scopedList('assets', ref => ref.where('users', 'array-contains', user.uid), 'companyId');
  }

  // ---------- 3D models: new pipeline (services/model-tiler describes the record) ----------

  /** Base URL of the model tiler and tile server, or '' when not configured. */
  get modelTilerUrl(): string {
    return ((environment as any).modelTilerUrl || '').replace(/\/$/, '');
  }

  /** All 3D model records of an asset (older ones and new-pipeline ones). */
  getAssetModels$(assetId: string): Observable<any[]> {
    return this.liveTopic({ type: 'asset', assetId, kind: 'models' }, ['models']).pipe(map(s => s.models));
  }

  /** The signed-in user's ID token (sent with tile requests so the tile server can check access). */
  idToken(): Promise<string> {
    return this.signIn.idToken();
  }

  /**
   * Add a 3D model: upload its file (GLB; a zip of OBJ + MTL + textures; a .3tz or a zip of a tileset folder),
   * create the record, and start tiling. Emits upload progress (0-100), then the model id.
   */
  addModel3d(asset: any, file: File, options: { title?: string, upAxis: string | null, engine: string, projectId?: string | null }): Observable<{ progress: number, modelId?: string }> {
    return new Observable(sub => {
      let s: Subscription, modelId: string;
      // the API makes the record and says where the file goes (functions/src/api/filelinks.ts), then records it and
      // starts tiling once it is stored
      // the same file of this asset whose upload stopped (the page closed, the connection dropped) carries on where it
      // stopped: the model it was going to (kept in this browser), its parts already sent skipped
      const key = `deepdive.modelUpload.${asset.id}|${file.name}|${file.size}|${file.lastModified}`;
      let resume: string | null = null;
      try { resume = localStorage.getItem(key); } catch { resume = null; }
      this.platformApi.models.create(asset.id, { title: options.title, upAxis: options.upAxis, projectId: options.projectId || null, fileName: file.name, size: file.size, resume })
        .then(m => {
          modelId = m.modelId;
          try { localStorage.setItem(key, m.modelId); } catch { /* this tab only */ }
          if (m.stored) { sub.next({ progress: 100 }); return; }
          return putUpload(this.platformApi.uploads, m, file, 'application/octet-stream', p => sub.next({ progress: p }));
        })
        .then(() => this.platformApi.models.sourceStored(modelId, options.engine))
        .then(() => { try { localStorage.removeItem(key); } catch { /* fine */ } })
        .then(() => { sub.next({ progress: 100, modelId }); sub.complete(); })
        .catch(e => {
          sub.error(e);
        });
      return () => s?.unsubscribe();
    });
  }

  /** A model's camera file (Pix4D OPF, Metashape XML, COLMAP; functions/src/api/model-cameras.ts) uploaded and queued
   *  to be read; progress 0-100. */
  addModelCameras(modelId: string, file: File, options: { dataSet?: string | null, software?: string | null, shift?: number[] | null }): Observable<{ progress: number, done?: boolean }> {
    return new Observable(sub => {
      this.platformApi.models.cameras(modelId, { fileName: file.name, size: file.size, dataSet: options.dataSet || null, software: options.software || null, shift: options.shift || null })
        .then(t => putUpload(this.platformApi.uploads, t, file, 'application/octet-stream', p => sub.next({ progress: p })))
        .then(() => this.platformApi.models.camerasStored(modelId))
        .then(() => { sub.next({ progress: 100, done: true }); sub.complete(); })
        .catch(e => sub.error(e));
    });
  }

  /** An inspection's data sets: [{path, name, dataType}] (to pick the photos a model was built from). */
  dataSetsOf(projectId: string): Promise<{ path: string, name: string, dataType?: string }[]> {
    return this.getFolders$(projectId).toPromise().then((s: any) => s.docs.map((d: any) => ({ path: d.ref.path, name: d.data().name || d.id, dataType: d.data().dataType })));
  }

  // ---------- PV plant layouts (functions/src/layouts.ts, services/plant-layout) ----------

  /** An asset's plant layouts, newest first (at most one is 'ready'; earlier ones are 'replaced'). */
  getPlantLayouts$(assetId: string): Observable<any[]> {
    return this.liveTopic({ type: 'asset', assetId, kind: 'plantLayouts' }, ['plantLayouts'])
      .pipe(map(s => [...s.plantLayouts].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))));
  }

  /** Upload a layout DXF and start reading it; progress 0-100, then the layout's id. */
  uploadPlantLayout(asset: any, file: File): Observable<{ progress: number, layoutId?: string }> {
    return new Observable(sub => {
      let s: Subscription, layoutId: string;
      // the API makes the record and says where the drawing goes (functions/src/api/filelinks.ts)
      this.platformApi.files.newPlantLayout(asset.id, file.name, file.size)
        .then(l => {
          layoutId = l.layoutId;
          return putUpload(this.platformApi.uploads, l, file, 'application/dxf', p => sub.next({ progress: p }));
        })
        .then(() => this.platformApi.files.layoutSourceStored(layoutId))
        .then(() => {
          this.analysePlantLayout(layoutId, null).catch(() => null);     // the record's status follows the reading
          sub.next({ progress: 100, layoutId });
          sub.complete();
        })
        .catch(e => {
          sub.error(e);
        });
      return () => s?.unsubscribe();
    });
  }

  /** Read the drawing again with these choices (module size, gaps, stations, labels, pattern, location). */
  analysePlantLayout(layoutId: string, settings: any): Promise<any> {
    return this.platformApi.plant.analyse(layoutId, settings);
  }

  /** Drop the draft of a confirmed layout (names being changed): back to its confirmed version. */
  discardPlantLayoutDraft(layoutId: string): Promise<any> {
    return this.platformApi.plant.discardDraft(layoutId);
  }

  confirmPlantLayout(layoutId: string): Promise<{ version: number, path: string }> {
    return this.platformApi.plant.confirm(layoutId);
  }

  /** Place a data set's nadir images on the asset's layout (fitted to the modules in their temperatures). */
  placeDataSet(projectId: string, dataSetPath: string): Promise<{ layoutId: string, version: number, summary: any }> {
    return this.platformApi.plant.placeDataSet(projectId, dataSetPath);
  }

  /** An image placed by hand on the layout (x, y in layout metres from its origin, heading in degrees), or back to automatic. */
  placeImage(imageId: string, pose: { x: number, y: number, heading: number } | { reset: true }): Promise<any> {
    return this.platformApi.plant.placeImage(imageId, pose);
  }

  /** A layout file (draft or version) as JSON. */
  getPlantLayoutFile(path: string): Promise<any> {
    return this.fileUrl(path).then(url => this.httpClient.get(url).toPromise());
  }

  /** A link to read a stored file, signed by the platform API once it has checked access (functions/src/api/filelinks.ts). */
  async fileUrl(path: string): Promise<string> {
    return (await this.platformApi.files.link(path)).url;
  }

  /** Store a small file through the platform API's upload link: its path (records keep paths, signed as they are sent). */
  async storeFile(purpose: string, file: Blob, name: string, type: string, extra: any, _oldPath?: () => string): Promise<{ path: string, link: string }> {
    const up = await this.platformApi.files.upload({ purpose, name, type, size: file.size, ...extra });
    await putSigned(up.uploadUrl, file, type);
    return { path: up.path, link: up.path };
  }

  /** The inspection a model was made from (photogrammetry, a scan), or null for a design model. */
  setModelProject(modelId: string, projectId: string | null): Promise<void> {
    return this.platformApi.assets.updateModel(modelId, { projectId });
  }

  /** Which way is up for a model ('+z', '+y', ...); set from the viewer's Up control. */
  setModelUp(modelId: string, up: string): Promise<void> {
    return this.platformApi.assets.updateModel(modelId, { upAxis: up });
  }

  /** (Re)tile a model's uploaded source with an engine ('auto' picks one by what was uploaded). */
  startTiling(modelId: string, engine = 'auto'): Promise<any> { return this.platformApi.models.startTiling(modelId, engine); }

  /** Engines the tiler offers (built-in and registered external ones). */
  tilingEngines(): Promise<{ default: string, engines: { id: string, title: string }[] }> { return this.platformApi.models.engines(); }

  /** A pass to an asset's models' tiles for an hour (the tile server checks it, not the sign-in). */
  modelPass(assetId: string): Promise<{ token: string, expiresAt: number, models: string[] }> { return this.platformApi.models.pass(assetId); }

  /** Where the viewer loads a ready model from (tile server; it checks access with the asset's tile pass). */
  modelUrl(model: any): string {
    const t = model?.tiling;
    return t?.status === 'ready' ? `${this.modelTilerUrl}/tiles/${model.id}/${t.version}/${t.entry}` : '';
  }

  // ---------- Asset tags (functions/src/tags.ts describes the record) ----------

  getAssetTags(assetId: string): Observable<any[]> {
    return this.liveTopic({ type: 'asset', assetId, kind: 'assetTags' }, ['assetTags']).pipe(map(s => s.assetTags));
  }

  /** Create or update a tag. Placements come from labels on drawings and models and aren't edited here. */
  saveAssetTag(asset: any, tag: { id?: string, name: string, kind: string, parentId?: string, code?: string, description?: string,
               thermalMax?: any, thermalDelta?: any }): Promise<string> {
    // its own thermal limit (thermalMax, thermalDelta) overrides the profile's (functions/src/thermal.ts)
    const { id, ...fields } = tag;
    return this.platformApi.assets.saveTag(asset.id, id || null, { ...fields, parentId: tag.parentId || null });
  }

  /**
   * Put a tag on a drawing: writes the drawing label (title = tag name) that the tag sync turns into the tag's
   * placement. A label with the same id, or the same name, is moved rather than duplicated.
   */
  placeTagOnDrawing(drawingId: string, label: { id?: string, title: string, point: { x: number, y: number }, area?: any }): Promise<void> {
    return this.platformApi.assets.placeLabel('drawings', drawingId, label).then(() => undefined);
  }

  /**
   * Put a tag on a 3D model: writes the model label (title = tag name) that the tag sync turns into the tag's
   * placement. point3d is in the model's own frame; polygon3d marks an area. Firestore can't store nested arrays,
   * so polygon points are stored as {xyz: [x, y, z]}.
   */
  placeTagOnModel(modelId: string, label: { id?: string, title: string, point3d: number[], polygon3d?: number[][] }): Promise<void> {
    return this.platformApi.assets.placeLabel('models', modelId, label).then(() => undefined);
  }

  removeTagFromModel(modelId: string, labelId: string): Promise<void> {
    return this.platformApi.assets.removeLabel('models', modelId, labelId);
  }

  /** Take a tag off a drawing (removes its label there; the tag itself stays). */
  /** Findings that are the same defect, and the scans' findings off the panels, through the platform API. */
  get defects() { return this.platformApi.defects; }
  get uploads() { return this.platformApi.uploads; }
  get plant() { return this.platformApi.plant; }

  /** Merge a tag into another (the same thing made twice), through the platform API. */
  mergeTag(id: string, into: string): Promise<{ into: string, findings: number, items: number, children: number }> { return this.platformApi.tags.merge(id, into); }

  /** A tag placed by hand on a plant layout (layout metres), through the platform API. */
  placeTagOnLayout(layoutId: string, label: { id?: string, title: string, point: { x: number, y: number }, area?: any }): Promise<string> {
    return this.platformApi.layouts.placeTag(layoutId, label);
  }
  removeTagFromLayout(layoutId: string, labelId: string): Promise<void> { return this.platformApi.layouts.removeTag(layoutId, labelId); }

  removeTagFromDrawing(drawingId: string, labelId: string): Promise<void> {
    return this.platformApi.assets.removeLabel('drawings', drawingId, labelId);
  }

  deleteAssetTag(id: string): Promise<void> {
    return this.deleteAssetItem('tag', id);
  }

  /** Email the organisation's overdue and soon-due inspections to the caller (owners and admins). */
  emailDueList(orgId: string): Promise<{ count: number }> {
    return this.platformApi.uploads.emailDueList(orgId);
  }



  /** Findings at an asset (functions/src/findings.ts describes the record). */
  getAssetFindings(assetId: string): Observable<any[]> {
    return this.liveTopic({ type: 'asset', assetId, kind: 'findings' }, ['findings']).pipe(map(s => s.findings));
  }

  /** Findings of one inspection (the asset is part of the query so the security rules can check it). */
  getInspectionFindings(assetId: string, projectId: string): Observable<any[]> {
    return this.liveTopic({ type: 'inspection', projectId, kinds: ['findings'] }, ['findings']).pipe(map(s => s.findings));
  }

  /** The tab's connection to the platform API's live updates (live-api.ts), when the API runs as its own server
   *  (environment.apiUrl); null without it (the screens listen to the database). */
  get live(): LiveSocket | null {
    if (!platformApiUrl()) { return null; }
    if (!this.liveSocket) { this.liveSocket = new LiveSocket(`${apiBaseUrl().replace(/^http/, 'ws')}/v1/live`, () => this.signedInToken()); }
    return this.liveSocket;
  }
  private liveSocket: LiveSocket | null = null;

  /** A topic's sets by kind from the live socket; a topic that can't be seen gives empty sets, as refused reads do. */
  private liveTopic(topic: Topic, kinds: string[]): Observable<Record<string, any[]>> {
    const none: Record<string, any[]> = {};
    kinds.forEach(k => none[k] = []);
    return liveSets(this.live.follow(topic), kinds).pipe(catchError(() => of(none)));
  }

  /** The sign-in token once the sign-in is known: right after a page load it is still being restored (idToken()
   *  would give '' and the server would refuse the connection). Gives up after 20 s (the server then refuses it). */
  private signedInToken(): Promise<string> {
    return this.signIn.idToken();
  }

  /** One record, kept up to date (null while there is none, or when it can't be read). */
  watchRecord$(kind: 'images' | 'videos' | 'evidence' | 'projects' | 'assets', id: string): Observable<any> {
    return this.liveTopic({ type: 'record', kind, id }, [kind]).pipe(map(s => s[kind][0] || null));
  }

  /** An inspection's data sets (each with its path, deleted ones included), kept up to date. */
  watchDataSets$(projectId: string): Observable<any[]> {
    return this.liveTopic({ type: 'inspection', projectId, kinds: ['datasets'] }, ['datasets']).pipe(map(s => s.datasets));
  }

  /** An inspection's image records (deleted ones included), kept up to date. */
  watchInspectionImages$(projectId: string): Observable<any[]> {
    return this.liveTopic({ type: 'inspection', projectId, kinds: ['images'] }, ['images']).pipe(map(s => s.images));
  }

  /** The findings of one defect over the asset's inspections (functions/src/defects.ts links them). */
  watchDefectFindings$(assetId: string, defectId: string): Observable<any[]> {
    return this.liveTopic({ type: 'asset', assetId, kind: 'defectFindings', defectId }, ['defectFindings']).pipe(map(s => s.defectFindings));
  }


  /**
   * Everything the review workspace lists for an inspection, kept up to date: from the platform API's live updates
   * (one stream) when it runs as its own server, else from the database's listeners. Lists stay the same array
   * until they change. Refused parts are empty, as the listeners give.
   */
  watchReview(projectId: string): Observable<ReviewLive> {
    const byName = (a: any, b: any) => String(a.name).localeCompare(String(b.name));
    const byCreated = (a: any, b: any) => ((a.createdAt?.toMillis?.() ?? Date.now()) - (b.createdAt?.toMillis?.() ?? Date.now()));
    const kinds = ['inspection', 'evidence', 'findings', 'assetTags', 'datasets', 'classes', 'comments', 'views', 'orgViews'];
    // derived lists are made again only when what they come from changes, so they stay the same array otherwise
    const memo = <T>(fn: (...a: any[]) => T) => { let args: any[] = [], out: T; return (...a: any[]) => {
      if (a.length !== args.length || a.some((x, i) => x !== args[i])) { args = a; out = fn(...a); } return out; }; };
    const inspectionOf = memo((l: any[]) => l[0] ? this.withEffectiveMember(l[0]) : null);
    const classesFrom = memo((l: any[]) => classesOf(l));
    const commentsFrom = memo((l: any[]) => [...l].sort(byCreated));
    const viewsFrom = memo((own: any[], org: any[]) => [...own, ...org].sort(byName));
    return this.liveTopic({ type: 'inspection', projectId, kinds }, kinds).pipe(
      map(s => ({ inspection: inspectionOf(s.inspection), evidence: s.evidence, findings: s.findings, assetTags: s.assetTags,
                  dataSets: s.datasets, classes: classesFrom(s.classes), comments: commentsFrom(s.comments), views: viewsFrom(s.views, s.orgViews) })));
  }

  // ---------- Evidence (functions/src/evidence.ts) ----------

  /** The evidence record of an image or video (null while it is being made, or when its inspection has no asset). */
  getEvidence$(collection: 'images' | 'videos', id: string): Observable<any> {
    return this.watchRecord$('evidence', `${collection}_${id}`).pipe(map((e: any) => e && e.assetId ? e : null));
  }

  /** Evidence at a tag (the asset is part of the query so the security rules can check it). */
  getTagEvidence$(assetId: string, tagId: string): Observable<any[]> {
    return this.liveTopic({ type: 'asset', assetId, kind: 'tagEvidence', tagId }, ['tagEvidence']).pipe(map(s => s.tagEvidence));
  }



  /** An inspection's evidence (its images, snapshots, frames and videos). */
  getInspectionEvidence$(assetId: string, projectId: string): Observable<any[]> {
    return this.liveTopic({ type: 'inspection', projectId, kinds: ['evidence'] }, ['evidence']).pipe(map(s => s.evidence));
  }

  /** Snapshots of an image, or frames of a video. */
  getChildEvidence$(assetId: string, parentId: string): Observable<any[]> {
    return this.liveTopic({ type: 'asset', assetId, kind: 'children', parentId }, ['children']).pipe(map(s => s.children));
  }

  /** Findings marked on one image. */
  getImageFindings$(assetId: string, imageId: string): Observable<any[]> {
    return this.liveTopic({ type: 'asset', assetId, kind: 'imageFindings', imageId }, ['imageFindings']).pipe(map(s => s.imageFindings));
  }

  /** Put evidence at a tag; undoes an earlier unlink from that tag (through the platform API). */
  linkEvidenceToTag(e: any, tagId: string): Promise<void> {
    return this.platformApi.evidence.tag(e.id, tagId, 'link');
  }

  /** Take evidence off a tag: a tag chosen by hand is dropped; one from the image's link is excluded for it only. */
  unlinkEvidenceFromTag(e: any, tagId: string): Promise<void> {
    return this.platformApi.evidence.tag(e.id, tagId, 'unlink');
  }

  /** A video's narration (images keep theirs on their annotation). */
  setVideoNarration(e: any, text: string): Promise<void> {
    return this.platformApi.evidence.update(e.id, { narration: text });
  }

  /** Put a finding at a tag (in addition to tags its image is linked to); undoes an earlier unlink from that tag. */
  linkFindingToTag(finding: any, tagId: string): Promise<void> {
    return this.platformApi.findings.tag(finding.id, tagId, 'link');
  }

  /** Take a finding off a tag: a tag chosen by hand is dropped; a tag that comes from the image's link is excluded
   *  for this finding only (the image link and its other findings stay). Through the platform API. */
  unlinkFindingFromTag(finding: any, tagId: string): Promise<void> {
    return this.platformApi.findings.tag(finding.id, tagId, 'unlink');
  }

  private platformApiClient: PlatformApi | null = null;
  /** The platform API's clients (functions/src/api). */
  get platformApi(): PlatformApi {
    if (!this.platformApiClient) { this.platformApiClient = new PlatformApi(this.httpClient); }
    return this.platformApiClient;
  }

  /** Which drawing and 3D model are the asset's baseline references. */
  setBaselineReference(assetId: string, refType: 'drawing' | 'model', refId: string): Promise<void> {
    return this.platformApi.assets.update(assetId, { [refType === 'drawing' ? 'baselineDrawingId' : 'baselineModelId']: refId });
  }

  // ---------- Organisations ----------

  private memberships$: Observable<any[]>;
  private membershipsUid: string;
  private membershipsList: any[] = [];

  /**
   * Older screens look the current user up in an inspection's `people`. Someone who sees the inspection
   * through their organisation role (staff or client) gets a matching entry there: editor for owners,
   * admins and engineers, read-only viewer otherwise. The entry is never saved; `viaOrganisation` marks it.
   */
  withEffectiveMember(project: any): any {
    const uid = this.signIn.user?.uid || this.getCurrentUser()?.uid;
    if (!project || !uid || project.people?.[uid]) { return project; }
    const role = this.membershipsList.find(o => o.id === project.domain)?.roles?.[uid];
    if (!role) { return project; }
    const edit = ['owner', 'admin', 'engineer'].includes(role);
    return { ...project, people: { ...(project.people || {}), [uid]: { role: edit ? 'editor' : 'viewer', readonly: !edit } }, viaOrganisation: uid };
  }

  /** The organisations the current user belongs to (home organisation and any they are a client of). */
  getMemberships(): Observable<any[]> {
    const uid = this.signIn.user?.uid || this.getCurrentUser()?.uid;
    if (!this.memberships$ || this.membershipsUid !== uid) {
      this.membershipsUid = uid;
      const source$: Observable<any[]> = this.liveTopic({ type: 'mine', kind: 'memberships' }, ['memberships']).pipe(map(s => s.memberships));
      this.memberships$ = source$.pipe(
          catchError(() => of([])),
          tap(orgs => this.membershipsList = orgs),
          shareReplay({ bufferSize: 1, refCount: true }),
        );
    }
    return this.memberships$;
  }

  /**
   * Records of a collection the user can see: those listing them (per-item access), every record of an
   * organisation where they are staff, and the records of the clients they may see as a client member.
   * One query per source, because security rules are checked against each query, then merged by id.
   */
  private scopedList(collection: string, mine: (ref) => any, clientField: string | null): Observable<any[]> {
    // through the platform API when it runs as a server: it merges the same sources (functions/src/api/live.ts)
    const kinds: Record<string, 'projects' | 'assets' | 'sites' | 'companies' | 'campaigns'> =
      { projects: 'projects', assets: 'assets', sites: 'sites', 'assets-company': 'companies', campaign: 'campaigns' };
    const kind = kinds[collection];
    return this.liveTopic({ type: 'scoped', kind }, [kind]).pipe(map(s => s[kind]));
  }

  /** The current user's role in an organisation, or null. */
  roleIn(org: any): string | null {
    return org?.roles?.[this.signIn.user?.uid] || null;
  }



  createOrganisation(org: { name: string, deploymentMode: string, industryPreset: string }): Promise<{ orgId: string }> {
    return this.platformApi.orgs.create(org);
  }

  inviteToOrganisation(invite: { orgId: string, email: string, role: string, clientIds?: string[] }): Promise<any> {
    const { orgId, ...rest } = invite;
    return this.platformApi.orgs.invite(orgId, rest);
  }

  /** Answer an invitation shown in the app (invitations.ts). */
  respondToInvite(inviteId: string, accept: boolean): Promise<any> {
    return this.platformApi.invitations.respond(inviteId, accept);
  }


  removeMember(orgId: string, uid: string): Promise<any> {
    return this.platformApi.orgs.removeMember(orgId, uid);
  }

  /** Invitations addressed to the current user that are waiting for an answer. */
  getMyInvites(): Observable<any[]> {
    return this.liveTopic({ type: 'mine', kind: 'myInvites' }, ['myInvites']).pipe(map(s => s.myInvites as any[]));
  }


  /** Sites (operational locations) the current user can see. Optional level between Client and Asset. */
  getSites(): Observable<any> {
    const { user } = this.signIn;
    return this.scopedList('sites', ref => ref.where('users', 'array-contains', user.uid), 'clientId');
  }

  /** Create or update a site. `clientId` is the assets-company document of the client that owns it. */
  saveSite(site: { id?: string, name: string, clientId?: string, location?: string, siteType?: string,
                   latitude?: number, longitude?: number, description?: string }): Promise<string> {
    const data: any = { name: site.name, clientId: site.clientId || null, location: site.location || '', siteType: site.siteType || null,
                        latitude: site.latitude ?? null, longitude: site.longitude ?? null, description: site.description || '' };
    return this.platformApi.account.saveSite(site.id || null, data);
  }


  /** Change the organisation's deployment mode and word sets (owners and admins). */
  saveOrganisationSettings(settings: { deploymentMode?: string, industryPreset?: string, industryPresets?: string[], clientView?: string, dailyReports?: any, support?: any }): Promise<void> {
    const orgId = this.ORG_SETTINGS?.id;
    if (!orgId) { return Promise.reject(new Error('You are not in an organisation.')); }
    return this.platformApi.account.updateOrg(orgId, settings);
  }


  getCompanyAssets(): Observable<any> {
    const { user } = this.signIn;
    return this.scopedList('assets-company', ref => ref.where('users', 'array-contains', user.uid), null);
  }

  /** Store a reference drawing's file (through the platform API's upload link once files are off Firebase). */
  uploadTechnicalDrawing(file: IFile) {
    if (!file) { throw Error('File is undefined'); }
    const f: any = file;
    const ext = String(f.name || '').split('.').pop();
    return from(this.storeFile('technical-drawing', f, f.name, f.type || 'application/octet-stream', {}, () => `technical-drawing/${uuidv4()}.${ext}`)
      .then(r => ({ link: r.link, bucketName: r.path.split('/').pop(), name: f.name })));
  }

  uploadAssetsImage(file: IFile) {
    if (!file) { throw Error('File is undefined'); }
    const f: any = file;
    // link: what the record keeps (a path off Firebase, signed as the asset is sent); previewUrl: shown until then
    return from(this.storeFile('asset-picture', f, f.name, f.type || 'image/jpeg', {}, () => `assets/${uuidv4()}`)
      .then(async r => ({ link: r.link, bucketName: r.path.split('/').pop(), name: f.name,
                          previewUrl: r.link === r.path ? await this.fileUrl(r.path) : r.link }))).pipe(map(r => r));
  }

  // ---------- Asset class profiles (models/profile.ts) ----------

  /** Oceans AI's published profiles, every version. */
  getProfileLibrary$(): Observable<AssetProfile[]> {
    return this.liveTopic({ type: 'global', kind: 'profileLibrary' }, ['profileLibrary']).pipe(map(s => s.profileLibrary as any[]));
  }

  /** Oceans AI's published thermal rule sets, every version (models/thermal-rules.ts). */
  getThermalRuleSets$(): Observable<ThermalRuleSet[]> {
    return this.liveTopic({ type: 'global', kind: 'thermalRuleSets' }, ['thermalRuleSets']).pipe(map(s => s.thermalRuleSets as any[]));
  }

  /** An organisation's profiles, every version. */
  getOrgProfiles$(orgId: string): Observable<AssetProfile[]> {
    if (!orgId) { return of([]); }
    return this.liveTopic({ type: 'org', orgId, kind: 'profiles' }, ['profiles']).pipe(map(s => s.profiles as any[]));
  }

  /**
   * Save a new version of an organisation's profile (from the library, or edited): written as
   * asset_profiles/{orgId}__{key}__v{n}, and the version it replaces is marked superseded, in one write (with
   * the proposal it settles marked accepted). Its sub-version counts the organisation's changes since the library version it is
   * based on (v2.0, v2.1, ...); a lock carries over.
   */
  saveProfileVersion(orgId: string, profile: AssetProfile, previous: AssetProfile | null, changeNote: string,
                     basedOn: { key: string, version: number } | null,
                     proposal?: { id: string, classKey: string, note?: string } | null, replace = false): Promise<number> {
    // through the platform API (functions/src/api/profiles.ts), which refuses it when another version was saved since `previous`,
    // and when another active profile covers the same kinds at its level (code profile-clash) unless replace
    return this.platformApi.profiles.saveVersion(orgId, { profile: JSON.parse(JSON.stringify(profile)), previousVersion: previous?.version ?? null,
                                                           changeNote: changeNote || '', basedOn: basedOn || null, proposal: proposal || null, replace })
      .then(r => r.version);
  }

  /** What inspection teams may do with a profile's classes (set on its current version; new versions keep it). */
  setChangePolicy(profile: AssetProfile, policy: ChangePolicy): Promise<void> {
    return this.platformApi.profiles.setPolicy(profile.id, policy);
  }

  /** Classes kept to inspections that are now in the standard: those inspections' classes count under it. */
  adoptInspectionClasses(items: InspectionClass[], classKey: string): Promise<void> {
    if (!items.length) { return Promise.resolve(); }
    return this.platformApi.profiles.adoptClasses(items[0].domain, items.map(i => ({ projectId: i.projectId, tagId: i.tagId })), classKey).then(() => undefined);
  }

  /** Classes inspection teams kept to their inspections, for one profile. */
  getInspectionClasses$(orgId: string, key: string): Observable<InspectionClass[]> {
    if (!orgId) { return of([]); }
    return this.liveTopic({ type: 'org', orgId, kind: 'inspectionClasses', key }, ['inspectionClasses']).pipe(map(s => s.inspectionClasses as any[]));
  }


  /** Proposed changes to the organisation's profiles still waiting for a decision. */
  getOpenProposals$(orgId: string): Observable<ProfileProposal[]> {
    if (!orgId) { return of([]); }
    return this.liveTopic({ type: 'org', orgId, kind: 'openProposals' }, ['openProposals']).pipe(map(s => s.openProposals as any[]));
  }

  /** Every proposal for one profile (any status), newest first. */
  getProfileProposals$(orgId: string, key: string): Observable<ProfileProposal[]> {
    if (!orgId) { return of([]); }
    return this.liveTopic({ type: 'org', orgId, kind: 'profileProposals', key }, ['profileProposals']).pipe(map(s => s.profileProposals as any[]));
  }

  /** The proposals raised from one inspection. */
  getInspectionProposals$(orgId: string, projectId: string): Observable<ProfileProposal[]> {
    if (!orgId || !projectId) { return of([]); }
    return this.liveTopic({ type: 'org', orgId, kind: 'inspectionProposals', projectId }, ['inspectionProposals']).pipe(map(s => s.inspectionProposals as any[]));
  }

  /**
   * Reject a proposal, or record it as the same as an existing class (merged); the profile doesn't change. The
   * inspection keeps the class to itself, falling under the class it is the same as, or for a rejected one the class
   * the reviewer chose (rollsUpTo, or none).
   */
  decideProposal(p: ProfileProposal, status: 'rejected' | 'merged', note: string, classKey?: string | null): Promise<void> {
    return this.platformApi.profiles.decide(p.id, { status, note: note || '', classKey: classKey || null });
  }

  /**
   * Accept a proposal into a new version of the profile: an added class gets a key of its own, a changed one keeps
   * its key. `edited` is the class as the reviewer settled it (name, description, levels with what each counts as);
   * levels the same as the profile's scale aren't stored on the class.
   */
  acceptProposal(orgId: string, p: ProfileProposal, current: AssetProfile, edited: { name: string, description?: string, methods?: string[], levels?: SeverityLevel[] },
                 note: string): Promise<{ version: number, classKey: string }> {
    const profile: AssetProfile = JSON.parse(JSON.stringify(current));
    delete profile.levelMap;                       // the scale doesn't change
    const scaleText = JSON.stringify((profile.severityScale?.levels || []).map(l => [l.level, l.label, l.action || '', l.condition]));
    const levels = (edited.levels || []).map(l => ({ level: l.level, label: l.label, action: l.action || '', condition: l.condition,
                                                     ...(l.description ? { description: l.description } : {}) }));
    const ownLevels = levels.length && JSON.stringify(levels.map(l => [l.level, l.label, l.action, l.condition])) !== scaleText ? levels : null;
    const source = { proposalId: p.id, projectId: p.projectId, projectName: p.projectName || '', by: p.proposedBy || '', byName: p.proposedByName || '',
                     acceptedBy: this.getCurrentUser().uid, at: new Date().toISOString() };
    let cls: DefectClass;
    if (p.kind === 'change' && profile.defectClasses.find(d => d.key === p.classKey)) {
      cls = profile.defectClasses.find(d => d.key === p.classKey);
      Object.assign(cls, { name: edited.name, description: edited.description || '', changedFrom: source });
    } else {
      const slug = (x: string) => String(x || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'class';
      let key = slug(edited.name), n = 2;
      while (profile.defectClasses.some(d => d.key === key)) { key = `${slug(edited.name)}-${n++}`; }
      cls = { key, name: edited.name, description: edited.description || '', components: [], addedFrom: source };
      profile.defectClasses.push(cls);
    }
    if (ownLevels) { cls.levels = ownLevels; } else { delete cls.levels; }
    cls.methods = edited.methods?.length ? edited.methods : (p as any).proposed?.methods?.length ? (p as any).proposed.methods : classMethods(cls);
    const what = p.kind === 'add' ? `Added ${edited.name}` : `Changed ${edited.name}`;
    return this.saveProfileVersion(orgId, profile, current, `${what} (${p.id ? 'proposed' : 'kept to inspections'} from ${p.projectName || 'an inspection'})${note ? ': ' + note : ''}`,
                                   current.basedOn || null, p.id ? { id: p.id, classKey: cls.key, note } : null)
      .then(version => ({ version, classKey: cls.key }));
  }

  /**
   * Add a profile's components to an asset as tags (components keep their place in the breakdown, a code and the
   * data each captures). Components whose name is already a tag of the asset are left as they are. Resolves with
   * the number of tags added.
   */
  addTagsFromProfile(asset: any, profile: AssetProfile, existing: any[]): Promise<number> {
    // the server matches the asset's tags by name itself (functions/src/api/assets.ts)
    return this.platformApi.assets.tagsFromProfile(asset.id, { key: profile.key, version: profile.version, components: profile.components || [] });
  }

  /** Change an inspection's details (name, date, kind, camera); its imagery type stays. */
  updateInspection(projectId: string, changes: { name?: string, inspectionDate?: string, inspectionEndDate?: string | null, inspectionType?: string,
                                                 inspectionTypeKey?: string | null, inspectionTypeTitle?: string | null, methods?: string[], settings?: any, equipment?: any[],
                                                 cameraType?: string, cameraModel?: string, device?: string, maxTemperature?: number | null }): Promise<void> {
    return this.platformApi.inspections.update(projectId, changes);
  }

  /** Create or change a client (assets-company): its name, address and main contact. Resolves with its id. */
  saveClient(client: { id?: string, companyName: string, address?: string, city?: string, state?: string, zip?: string, country?: string,
                       phone?: string, contactName?: string, contactEmail?: string, contactPhone?: string }): Promise<string> {
    const fields = ['address', 'city', 'state', 'zip', 'country', 'phone', 'contactName', 'contactEmail', 'contactPhone'];
    const data: any = { companyName: client.companyName };
    fields.forEach(k => data[k] = (client as any)[k] || '');
    return this.platformApi.account.saveClient(client.id || null, data);
  }





  /** Add an asset (in the caller's organisation, listing them) or change one; the new asset's { id } (the server sets
   *  its organisation, people and who made it: functions/src/api/assets.ts). */
  addOrEditAssets(params): Observable<any> {
    const { id, ...fields } = params;
    return fromPromise(id ? this.platformApi.assets.update(id, fields).then(() => ({ id })) : this.platformApi.assets.create(fields));
  }


  labelSelection(assetId, baseModel): Observable<any> {
    return fromPromise(this.platformApi.assets.update(assetId, { baseModel }));
  }


  /** A new asset tag, e.g. DIVE-AT-LX3K9Q2A. Time-based, so it needs no count of everyone's assets. */
  newAssetTag(): string {
    return `DIVE-AT-${Date.now().toString(36).toUpperCase()}${Math.floor(Math.random() * 36).toString(36).toUpperCase()}`;
  }











  pageSize = 100;

  getBatchProjectImages$(projectId: string,): Observable<any> {
    return this.liveImages$(projectId).pipe(takeUntil(this.cancelFetchProjectImage$));
  }










  // Method to handle processing each batch


  public batchSize = 500;
  getBatchProjectAnnotations$(projectId: string): Observable<any> {
    // on the platform API: the inspection's annotations from the live connection (no classic service)
    return this.inspectionSet$(projectId, 'annotations').pipe(takeUntil(this.cancelFetchProjectAnnotations$));
  }


  // For fast data




  changeRole(projectId: string, userId: string, newRole: string, readonly: boolean = false, dailyReport: boolean = false): Observable<any> {
    return from(this.platformApi.inspections.setPerson(projectId, userId, { role: newRole, readonly: !!readonly, dailyReport: !!dailyReport }));
  }























  //Temp function to set projectId in annotations collections










  closeManualGeoPosition(id: string): Observable<any> {
    return from(this.platformApi.drawings.manualLinking(id));
  }






  /** Images linked to a drawing's or model's label for an inspection (functions/src/api/drawings.ts): added to its list. */
  linkImages(assetId: string, modelId: string, keyId: string, linkImages = [], type: string, projectId: string, modelType: string): Observable<any> {
    return from(this.platformApi.drawings.link({ assetId, modelId, projectId, mode: 'add', labelId: keyId, type, images: linkImages, modelType }));
  }


  /** The label's list is these images (in this order). */
  removedLinkedImages(assetId: string, modelId: string, keyId: string, linkImages, type: string, projectId: string): Observable<any> {
    return from(this.platformApi.drawings.link({ assetId, modelId, projectId, mode: 'set', labelId: keyId, type, images: linkImages || [] }));
  }



  private linkSet$(assetId: string, modelId: string, projectId: string): Observable<any> {
    return this.liveTopic({ type: 'asset', assetId, kind: 'linkImages', modelId, projectId }, ['linkImages']).pipe(map(s => s.linkImages[0] || null));
  }

  getLinkedImages(assetId: string, modelId: string, projectId: string) {
    if (!projectId || !modelId) { return of(null) }
    return this.linkSet$(assetId, modelId, projectId).pipe(take(1));
  }


  getDXFLinkedImages(assetId: string, modelId: string, projectId: string) {
    if (!projectId) { return of() }
    return this.linkSet$(assetId, modelId, projectId).pipe(take(1));
  }

  get3DModels$<T extends any>(assetId: string): Observable<T> {
    if (!assetId) { console.error('Error: assetId is absent!'); return of() };
    // the asset's baseline model when it has several
    return this.getAssetModels$(assetId).pipe(debounceTime(500), map((r: any[]) => {
      const baselineId = this.uiService.allAssets?.find(a => a.id === assetId)?.baselineModelId;
      return (r.find(m => m.id === baselineId) || (r.length > 0 ? r[0] : null)) as any;
    }));
  }



  get2DModels$<T extends any>(assetId: string): Observable<T> {
    if (!assetId) { console.error('Error: assetId is absent!'); return of() };
    const at = (d: any) => d.createdTime?.toMillis?.() || 0;
    return this.liveTopic({ type: 'asset', assetId, kind: 'drawings' }, ['drawings'])
      .pipe(debounceTime(300), map(s => [...s.drawings].sort((a, b) => at(a) - at(b)) as any));
  }

  get2DDXFModels$<T extends any>(assetId: string): Observable<T> {
    if (!assetId) { console.error('Error: assetId is absent!'); return of() };
    return this.get2DModels$<any[]>(assetId).pipe(map((list: any[]) => list.find(d => d.isDXFFile) || null));
  }









  lockOrientation(modelId: string): Observable<any> {
    return from(this.platformApi.modelViews.view(modelId, { orientationLocked: true }));
  }

  add2DModels$(assetId: string, fileUrl, fileName: string, isDXFFile: boolean = false, isKMLFile: boolean = false, isShapeFile: boolean = false): Observable<any> {
    if (!assetId) { console.error('Error: assetId is absent!'); return of() };
    return from(this.platformApi.drawings.add(assetId, { fileName, fileUrl, isDXFFile, isKMLFile, isShapeFile }));
  }

  update2DModels$(id: string, params: any): Observable<any> {
    if (!id) { console.error('Error: id is absent!'); return of() };
    return from(this.platformApi.assets.updateDrawing(id, params));
  }

  get3DModelLabels$<T extends any>(modelId: string): Observable<T> {
    return this.liveTopic({ type: 'record', kind: 'modelLabels', id: modelId }, ['modelLabels']).pipe(debounceTime(500), map(s => (s.modelLabels[0] || []) as any));
  }

  /** Labels placed on a model (added; the same id or title changes it). */
  create3DModelLabels(modelId: string, label): Observable<any> {
    return from(this.platformApi.modelViews.putLabels(modelId, label || []));
  }

  remove3DModelLabels(modelId: string, label): Observable<any> {
    return from(this.platformApi.assets.removeLabel('models', modelId, label.id));
  }

  /** A label's links gone (in every inspection). */
  removeLabelLinkImages(assetId: string, modelId: string, labelId: string) {
    return from(this.platformApi.drawings.removeLabelLinks(assetId, modelId, [labelId]));
  }

  removedDXFLabelLinkImages(assetId: string, modelId: string, labelsIds: any) {
    return from(this.platformApi.drawings.removeLabelLinks(assetId, modelId, labelsIds || []));
  }





  /** A ZIP of QR codes for a drawing's ('2D') or model's ('3D') location labels, made by the platform API. */
  exportQR(id: string, type: '2D' | '3D'): Promise<{ link: string, count: number }> {
    return type === '2D' ? this.platformApi.drawings.qrLabels(id) : this.platformApi.models.qrLabels(id);
  }


  getTechnicalDrawinglLabels$<T extends any>(id: string): Observable<T> {
    return this.liveTopic({ type: 'record', kind: 'drawingLabels', id }, ['drawingLabels']).pipe(debounceTime(500), map(s => (s.drawingLabels[0] || []) as any));
  }


  /** Labels placed on a drawing (added; a DXF's replace its own). */
  createTechnicalDrawingLabels(techDrawing, label, isDXF: boolean = false): Observable<any> {
    return from(this.platformApi.drawings.putLabels(techDrawing.id, label || [], isDXF));
  }

  removeTechnicalDrawingLabels(id: string, label): Observable<any> {
    return from(this.platformApi.assets.removeLabel('drawings', id, label.id));
  }

  /** The installation's published terms and privacy notice (legal.ts): acceptBy is the date people accept against. */
  getTerms(): Observable<any> {
    return from(this.platformApi.operator.published().catch(() => null));
  }

  /** Clears the sign-in token older versions kept on the profile (on signing out). */
  tokenUpdate(uid, token) {
    return this.platformApi.account.updateMe({ idToken: null }).catch(() => null);
  }


  removeTechnicalDrawing(id: string) {
    return this.deleteAssetItem('drawing', id);
  }

  /** Store a drawing's or model's screenshot (a data URL); { link, bucketName }. */
  uploadBase3DScreenshots(base64String: string) {
    if (!base64String) { throw Error('File is undefined'); }
    const [head, data] = base64String.split(',');
    const type = (/data:([^;]+)/.exec(head) || [])[1] || 'image/jpeg';
    const bytes = atob(data || ''), arr = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) { arr[i] = bytes.charCodeAt(i); }
    const blob = new Blob([arr], { type });
    return from(this.storeFile('screenshot', blob, 'screen.jpg', type, {}, () => `baseFiles/screens/${uuidv4()}`)
      .then(r => ({ link: r.link, bucketName: r.path.split('/').pop() })));
  }

  uploadLabelsJson(id: string, jsonData) {
    const blob = new Blob([JSON.stringify(jsonData)], { type: 'application/json' });
    return from(this.storeFile('drawing-labels', blob, `${id}.json`, 'application/json', { drawingId: id }, () => `labels/${id}.json`)).pipe(
      map(r => ({ link: r.link, bucketName: `${id}.json` })));
  }


  add3DScreenshots$(modelId: string, fileUrl: string): Observable<any> {
    return from(this.platformApi.modelViews.addScreen(modelId, fileUrl));
  }

  add2DScreenshots$(modelId: string, fileUrl: string): Observable<any> {
    return from(this.platformApi.drawings.addScreen(modelId, fileUrl));
  }

  /** How a model, or an inspection's model, is shown (functions/src/api/models3d.ts). */
  defaultCameraPosition$(modelId: string, modelOptions): Observable<any> {
    return from(this.platformApi.modelViews.view(modelId, { modelOptions }));
  }

  defaultProjectCameraPosition$(projectId: string, modelOptions): Observable<any> {
    return from(this.platformApi.modelViews.inspectionView(projectId, { modelOptions }));
  }

  projectModelOrientation$(projectId: string, orientation): Observable<any> {
    return from(this.platformApi.modelViews.inspectionView(projectId, { orientation }));
  }

  baseModelOrientation$(modelId: string, orientation): Observable<any> {
    return from(this.platformApi.modelViews.view(modelId, { orientation }));
  }

  projectModelRCFile$(projectId: string, url: string): Observable<any> {
    return from(this.platformApi.modelViews.inspectionView(projectId, { rcFile: url }));
  }

  baseModelRCFile$(modelId: string, url: string): Observable<any> {
    return from(this.platformApi.modelViews.view(modelId, { rcFile: url }));
  }

  update3DScreenshots$(modelId: string, screens): Observable<any> {
    return from(this.platformApi.modelViews.setScreens(modelId, screens || []));
  }

  update2DScreenshots$(modelId: string, screens): Observable<any> {
    return from(this.platformApi.drawings.setScreens(modelId, screens || []));
  }

  update2Dlabels$(modelId: string, labelsFile, levels): Observable<any> {
    return fromPromise(this.platformApi.assets.updateDrawing(modelId, { labelsFile, levels }));
  }






  getSummary(projectId) {
    return this.inspectionSet$(projectId, 'summary').pipe(take(1), map(l => l[0] || null));
  }







  getNotifications(): Observable<any> {
    const at = (n: any) => n.createdTime?.toMillis?.() || 0;
    return this.liveTopic({ type: 'mine', kind: 'notifications' }, ['notifications'])
      .pipe(map(s => [...s.notifications].sort((a, b) => at(b) - at(a))));
  }

  deleteNotification(id): Promise<any> {
    return this.platformApi.account.deleteNotification(id);
  }

  readNotification(id): Promise<any> {
    return this.platformApi.account.readNotification(id);
  }



  cleanupAnnotations(projectId, tag) {
    return from(this.platformApi.ai.cleanupClass(projectId, tag));
  }








  updateProjectAlignment(id: string, alignments): Promise<any> {
    return this.platformApi.modelViews.inspectionView(id, { modelOptions: alignments, aligned: true });
  }

  getServerTime() {
    return new Date();
  }



  /** The current inspection's model becomes a model of the asset (the server copies it from the inspection). */
  markAsBaseline$(assetId: string, size: number, gltfUrl: [], modelOptions: any, ownModel: boolean = false, tilesUrl: string): Observable<any> {
    return from(this.platformApi.modelViews.baseline(assetId, this.uiService.project?.id));
  }



  /* croppedLinkedImage(projectId: string, annotationId: string, imageId: string, polygonId: string, folderPath: string) {
     return this.httpClient.post(
       `${environment.cropping}`,
       {
         projectId: projectId,
         annotationId: annotationId,
         imageId: imageId,
         polygonId: polygonId,
         folderPath: folderPath
       }
     );
   }*/


  getFile(url: string): Observable<any> {
    return this.httpClient.get(url, { responseType: 'text' });
  }

  getExcelFile(url: string): Observable<any> {
    return this.httpClient.get(url, { responseType: 'blob' });
  }











  /** Delete an asset and its empty inspections (functions/src/deletion.ts: its creator, while it holds no data). */
  deleteAsset(assetId: string) {
    return from(this.platformApi.deletion.deleteAsset(assetId));
  }

  /** Whether an asset or inspection can be deleted by the signed-in user, and what is in the way. */
  deletionCheck(kind: 'asset' | 'inspection', id: string): Promise<{ mayDelete: boolean, canDelete: boolean, isCreator: boolean,
                                                                   blockers: { text: string, where?: string, projectId?: string }[], inspections?: number }> {
    return this.platformApi.deletion.check(kind, id);
  }

  deleteInspection(projectId: string): Promise<any> {
    return this.platformApi.deletion.deleteInspection(projectId);
  }


  createFeaturesandFolders(lastProjectId: string, projectId: string, isFolders: boolean, isFeatures: boolean) {
    return from(this.platformApi.inspections.copySetup(projectId, lastProjectId, isFolders, isFeatures));
  }

  /** The inspection's scope documents and certificates, kept up to date. */
  getProjectDocuments(projectId): Observable<any> {
    return this.liveTopic({ type: 'inspection', projectId, kinds: ['documents'] }, ['documents']).pipe(map(s => s.documents));
  }

  addProjectDocuments(projectId, document: { url: string, fileName: string, isCertificate?: boolean, documentName?: string }): Promise<any> {
    return this.platformApi.inspections.addDocument(projectId, document);
  }

  deleteProjectDocuments(projectId, id): Promise<any> {
    return this.platformApi.inspections.removeDocument(projectId, id);
  }

  /** Whether the inspection's report includes its certificates / documents ({ certificates } or { documents }). */
  includeCertificate(projectId, params: { certificates?: boolean, documents?: boolean }): Promise<any> {
    return this.platformApi.inspections.update(projectId, params);
  }

  deleteModel(id: string) {
    return this.deleteAssetItem('model', id);
  }

  /** What is linked to a tag, reference drawing or 3D model, and whether it can be deleted (functions/src/references.ts). */
  assetItemUsage(kind: 'tag' | 'drawing' | 'model', id: string): Promise<{ canDelete: boolean, reasons: string[], findings: number,
                 linkedImages: number, childTags: number, placedTags: string[] }> {
    return this.platformApi.deletion.itemUsage(kind, id);
  }

  /** Delete a tag, reference drawing or 3D model; refused while data is linked to it. */
  deleteAssetItem(kind: 'tag' | 'drawing' | 'model', id: string): Promise<any> {
    return this.platformApi.deletion.deleteItem(kind, id);
  }



  /** A DXF or KML base drawing removed (through the deletion route, which checks nothing depends on it). */
  deleteDXFModel(id: string) {
    return this.deleteAssetItem('drawing', id);
  }


  getCampaignList(): Observable<any> {
    const { user } = this.signIn;
    return this.scopedList('campaign', ref => ref.where('users', 'array-contains', user.uid), 'companyId');
  }






  /** Images recorded as frames of videos (through the platform API). */
  addImagesToVideos(images): Observable<any> {
    return from(this.platformApi.imageWork.videoFrames((images || []).map(u => ({ imageId: u.imageId, videoId: u.videoId, frame: u.frame, logFrame: u.logFrame }))));
  }

  // Function to update documents in batches









  













}
