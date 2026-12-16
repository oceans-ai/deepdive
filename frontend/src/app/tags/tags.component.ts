import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { BackendService } from '../services/backend.service';
import { MatDialog } from '@angular/material/dialog';
import { TagAddDialogComponent } from '../tag-add-dialog/tag-add-dialog.component';
import { BehaviorSubject, combineLatest, Observable, of, Subscription } from 'rxjs';
import { Project } from '../projects/item/project.type';
import { filter, map, tap } from 'rxjs/operators';
import { UiService } from '../services/ui.service';
import { ToastrService } from 'ngx-toastr';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { AssetProfile, policyOf, ProfileProposal, versionLabel } from '../models/profile';
import { classMethods, Method, methodOf, methodsOf as inspectionMethodsOf, methodsText } from '../models/methods';
@Component({
    selector: 'app-tags',
    templateUrl: './tags.component.html',
    styleUrls: ['./tags.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TagsComponent implements OnInit, OnDestroy {
  public projects$: Observable<Project[]>;
  public tags;
  public filterTags;
  public aiTags;
  public projects;
  public summary: { features: Record<string, number> } | null = null;
  private summarySubscription?: Subscription;
  // public selected: string;
  public canEdit = false;
  public tagSubscription: Subscription;
  public selectedSubscription: Subscription = new Subscription();
  public statuses = [
    'active',
    'de-active'
  ];
  public canEditRoles = [
    'owner',
    'editor'
  ];

  public loading$: BehaviorSubject<boolean> = new BehaviorSubject(true);
  /** The profile the inspection was made from (current version), and what its classes have proposed. */
  public profile: AssetProfile = null;
  public proposals = new Map<string, ProfileProposal>();
  private profileSubscription: Subscription;

  get selected(): string {
    return this.uiService.selectedProjectId;
  }

  set selected(value: string) {
    this.uiService.selectedProjectId = value;
  }
  constructor(private confirmDialog: ConfirmDialog, public backendService: BackendService, public dialog: MatDialog,
    public uiService: UiService, private toast: ToastrService) {
    if (!this.selected) {
      this.loading$.next(false);
    }
  }

  getTags(): any {
    if (!this.selected) { return }
    if (this.tagSubscription) {
      this.tagSubscription.unsubscribe();
    }
    // each class's findings counted from the inspection's findings as they are now (the stored summary is only
    // made again on request, so it missed findings added since: a class of another method with findings was hidden)
    this.summarySubscription?.unsubscribe();
    this.summarySubscription = this.backendService.inspectionSet$(this.selected, 'findings').subscribe((findings: any[]) => {
      const features: Record<string, number> = {};
      for (const f of findings || []) {
        const c = String(f?.defectClass || '').trim();
        if (c && !f.deleted) { features[c] = (features[c] || 0) + 1; }
      }
      this.summary = { features };
    });
    this.tagSubscription = this.backendService.getTags(this.selected).subscribe(({ tags }) => {
      this.loading$.next(false);
      this.filterTags = this.tags = tags.sort((tag1, tag2) => tag1.tag.localeCompare(tag2.tag))
        .map(tag => {
          return {
            ...tag
          };
        });
      const project = this.projects.find(p => p.id === this.selected);
      const currentRole = project?.people?.[this.backendService.getCurrentUser().uid]?.role;
      const orgRole = this.backendService.roleIn(this.backendService.ORG_SETTINGS);
      this.canEdit = this.canEditRoles.indexOf(currentRole) !== -1 || ['owner', 'admin', 'engineer'].includes(orgRole);
      this.inspectionMethods = project ? inspectionMethodsOf(project) : [];
      this.watchProfile(project);
    }, error => {
      this.loading$.next(false);
    });
  }

  private watchProfile(project: any): void {
    if (this.profileSubscription) { this.profileSubscription.unsubscribe(); }
    this.profile = null;
    this.proposals = new Map();
    const used = project?.profile;
    if (!used?.key || !project.domain) { return; }
    this.profileSubscription = combineLatest([this.backendService.getOrgProfiles$(project.domain),
                                              this.backendService.getInspectionProposals$(project.domain, project.id)])
      .subscribe(([versions, proposals]) => {
        const mine = versions.filter(v => v.key === used.key);
        this.profile = mine.find(v => v.status === 'active') || mine.sort((a, b) => b.version - a.version)[0] || null;
        this.proposals = new Map(proposals.filter(p => p.status !== 'withdrawn').map(p => [p.tagId, p]));
      });
  }

  /** Locked profiles: inspection teams can't add or change classes. */
  get locked(): boolean { return !!this.profile && policyOf(this.profile) === 'locked'; }

  /** What the dialog needs to offer proposing a class or keeping it to the inspection. */
  private profileData(): any {
    if (!this.profile || this.locked) { return { fromProfile: null }; }
    return { fromProfile: this.profile.title, policy: policyOf(this.profile),
             standardClasses: (this.profile.defectClasses || []).filter(d => !d.retired).map(d => ({ key: d.key, name: d.name })) };
  }

  get policy(): string { return this.profile ? policyOf(this.profile) : null; }

  className(key: string): string { return this.profile?.defectClasses?.find(d => d.key === key)?.name || ''; }

  /** Where a class stands against the organisation's standard. */
  standing(tag: any): { text: string, kind: string, tip?: string } | null {
    if (!this.profile) { return null; }
    const p = this.proposals.get(tag.id);
    if (tag.local && p?.status !== 'open') {
      const under = tag.rollsUpTo ? this.className(tag.rollsUpTo) : '';
      return { text: under ? `Only in this inspection · under ${under}` : 'Only in this inspection', kind: 'local',
               tip: [tag.localReason, under ? `Counted under ${under}` : 'Not counted under a standard class'].filter(Boolean).join(' · ') };
    }
    if (p?.status === 'open') { return { text: p.kind === 'add' ? 'Proposed addition' : 'Proposed change', kind: 'open', tip: 'Waiting for your standards reviewers' }; }
    if (p?.status === 'accepted') { return { text: 'In the standard', kind: 'accepted', tip: p.decisionNote || 'Accepted by your standards reviewers' }; }
    if (p?.status === 'merged') { return { text: 'Same as a standard class', kind: 'merged', tip: p.decisionNote || '' }; }
    if (p?.status === 'rejected') { return { text: 'Not in the standard', kind: 'rejected', tip: p.decisionNote || 'Not accepted by your standards reviewers' }; }
    return tag.profileClassKey ? { text: 'Standard', kind: 'standard' } : { text: 'Only in this inspection', kind: 'local' };
  }

  /** The inspection's methods (models/methods.ts): its classes for them are listed, the rest on asking (1.0.3). */
  inspectionMethods: string[] = [];
  everyMethod = false;
  private fits(tag: any): boolean {
    return !this.inspectionMethods.length || classMethods(tag).some(m => this.inspectionMethods.includes(m)) || !!this.getFindingCount(tag);
  }
  /** The classes listed: those for the inspection's methods (and any with findings here), or all of them. */
  get shownTags(): any[] { return this.everyMethod ? (this.filterTags || []) : (this.filterTags || []).filter(t => this.fits(t)); }
  get otherMethodCount(): number { return (this.filterTags || []).filter(t => !this.fits(t)).length; }
  get inspectionMethodsText(): string { return methodsText(this.inspectionMethods); }

  /** The methods a class applies to (data of other kinds doesn't offer it). */
  methodsOf(tag: any): Method[] { return classMethods(tag).map(methodOf); }

  get profileText(): string {
    return this.profile ? `${this.profile.title} ${versionLabel(this.profile)}` : '';
  }

  getSearch(event) {
    const search = event.target.value;
    if (search) {
      this.filterTags = this.tags.filter(tag => {
        return tag.tag.toLocaleLowerCase()?.includes(search.toLocaleLowerCase());
      });
    } else {
      this.filterTags = this.tags;
    }
  }

  ngOnInit(): void {
    this.selectedSubscription = this.uiService.getProjectsEvent$.pipe(
      tap((projects: []) => {
        this.projects = projects;
        this.projects$ = of(projects);
        if (projects && projects.length === 0) {
          this.loading$.next(false);
        }
      }),
    ).subscribe(() => {
      if (this.selected) {
        this.getTags();
      }
    });
  }

  ngOnDestroy(): void {
    this.selectedSubscription.unsubscribe();
    if (this.profileSubscription) { this.profileSubscription.unsubscribe(); }
    this.summarySubscription?.unsubscribe();
    if (this.tagSubscription) {
      this.tagSubscription.unsubscribe();
    }
  }

  openDialog(): void {
    this.dialog.open(TagAddDialogComponent, {
      width: '40vw',
      height: '100vh',
      panelClass: 'top-mr-dialog',
      data: {
        tags: this.tags ? this.tags : [],
        projectId: this.selected,
        inspectionMethods: this.inspectionMethods,
        ...this.profileData(),
      }
    });
  }
  removeTag(tag): void {
    const newTag = {
      tag: tag.tag,
      created_at: tag.created_at,
      uuid: tag.uuid
    };
    if (this.summary && this.summary.features[tag.tag]) {
      this.confirmDialog
        .open(
          `Delete this class? Its findings in this inspection lose their class.`,
          {
            trueButtonTitle: 'Yes',
            falseButtonTitle: 'No'
          }
        )
        .afterClosed()
        .subscribe((modelResult: boolean) => {
          if (modelResult) {
            this.backendService.removeTag(tag.id, this.selected, newTag).subscribe(result => {
              this.backendService.cleanupAnnotations(this.selected,tag.tag).subscribe();
            });
          }
        });
    } else {
      this.backendService.removeTag(tag.id, this.selected, newTag).subscribe(result => {
      });
    }
  }

  editTag(tag): void {
    this.dialog.open(TagAddDialogComponent, {
      width: '40vw',
      height: '100vh',
      panelClass: 'top-mr-dialog',
      data: {
        tags: this.tags ? this.tags : [],
        tag: tag,
        edit: true,
        findingCount: this.getFindingCount(tag) || 0,
        projectId: this.selected,
        inspectionMethods: this.inspectionMethods,
        ...this.profileData(),
      }
    });
  }

  getFindingCount(tag) {
    if (this.summary && this.summary.features[tag.tag]) {
      return this.summary.features[tag.tag];
    }
  }

  updateTagStatus(tag, { value }): void {
    const newTag = {
      tag: tag.tag,
      created_at: tag.created_at,
      uuid: tag.uuid,
      status: value,
      levels: tag.levels || [],
      sensitivity: !!tag.sensitivity
    };

    this.backendService.updateTagStatus(tag.id, this.selected, newTag).subscribe(result => {
      console.log(result);
    });
  }

  changeProject(id): void {
    this.selected = id;
    this.tags = [];
    this.uiService.changeProjectEvent$.next();
    if (this.selected) {
      this.getTags();
    }
  }

  isSearch: boolean = false;
  searchToggle() {
    this.isSearch = !this.isSearch;
  }
  getToolTip(level) {
    return `${level.title} Action: ${level.action || '-'} `
  }
}
