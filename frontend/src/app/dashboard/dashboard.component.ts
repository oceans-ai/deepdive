import { ChangeDetectorRef, Component, ElementRef, OnDestroy, OnInit, Renderer2, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { SignInService } from '../services/sign-in.service';
import { ActivatedRoute, NavigationEnd, NavigationStart, Router } from '@angular/router';
import { DomSanitizer } from '@angular/platform-browser';
import { MatIconRegistry } from '@angular/material/icon';
import { BackendService } from '../services/backend.service';
import { MatDialog } from '@angular/material/dialog';
import { combineLatest, from, interval, Observable, of, Subject, Subscription } from 'rxjs';
import { Project } from '../projects/item/project.type';
import { debounce, filter, map, takeUntil, takeWhile, tap } from 'rxjs/operators';
import { UiService } from '../services/ui.service';
import { Overlay } from '@angular/cdk/overlay';
import { take } from 'rxjs/operators';
import { ThemeService } from '../services/theme.service';
import { OrgContextService } from '../services/org-context.service';
import { TourService } from '../shared/tour.component';
import { ReportProblemService } from '../shared/report-problem.component';
import { HelpService } from '../help/help.service';

@Component({
    selector: 'dashboard',
    templateUrl: './dashboard.component.html',
    styleUrls: ['./dashboard.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class DashboardComponent implements OnInit, OnDestroy {

  @ViewChild('supportInfo') supportInfo: ElementRef;
  @ViewChild('clickIcon') clickIcon: ElementRef;
  @ViewChild('termsDialog') termsDialog: any;
  dialogRef;
  isShowSupportInfo = false;
  public isMenuOpen = false;
  public projects$: Observable<Project[]>;
  public projects = [];
  public notifications = [];
  public isNew = 0;
  public subs: Subscription = new Subscription();
  public videoSubs: Subscription = new Subscription();


  get selected(): string {
    return this.uiService.selectedProjectId;
  }

  set selected(value: string) {
    this.projectInfo(value)
    this.uiService.selectedProjectId = value;
    if (value) {
      const project = this.projects.find(o => o.id == this.selected);
      const asset = this.uiService.allAssets.find(asset => asset.id == project.assetId)
      this.uiService.asset = asset;
    }
  }

  get selectedAssetNode() {
    return this.uiService.selectedAssetNode;
  }


  private onDestroy$ = new Subject();

  constructor(
    public readonly signIn: SignInService,
    public readonly tour: TourService,
    public readonly help: HelpService,
    public readonly problems: ReportProblemService,
    private readonly router: Router,
    private readonly iconRegistry: MatIconRegistry,
    private readonly sanitizer: DomSanitizer,
    private route: ActivatedRoute,
    public backendService: BackendService,
    public dialog: MatDialog,
    public uiService: UiService,
    private renderer: Renderer2,
    private overlay: Overlay,
    private changeDetector: ChangeDetectorRef,
    public theme: ThemeService,
    public org: OrgContextService
  ) {
    const addIcon = name => {
      iconRegistry.addSvgIcon(
        name,
        sanitizer.bypassSecurityTrustResourceUrl(`assets/icons/${name}.svg`)
      );
    };
    addIcon('package');
    addIcon('members');
    addIcon('reports');
    addIcon('tags');
    addIcon('logout');
    addIcon('trash');
    addIcon('pencil_outline');

  }

  ngOnDestroy(): void {
    this.onDestroy$.next();
    this.onDestroy$.complete();
  }


  listenProjects(): any {
    combineLatest(
      this.backendService.getAssets(),
      this.backendService.getCompanyAssets(),
      this.backendService.getProjects(),
      this.backendService.getCampaignList(),
      this.backendService.getSites()
    )
      .pipe(
        takeUntil(this.onDestroy$)
      ).subscribe(([assets, companyAssets, projects, campaigns, sites]: any) => {
        this.uiService.allSites = (sites || []).filter(o => !o.deleted);
        this.projects = projects;
        this.uiService.allProjects = this.projects;
        this.uiService.allAssets = assets.filter(o => !o.deleted);
        this.uiService.allCompanies = companyAssets.filter(o => !o.deleted);;
        this.uiService.campaigns = campaigns;
        this.uiService.changeAssetOrProjectData$.next();
      });
  }

  isProfileRoute(): boolean {
    return this.router.url.includes('/user-profile');
  }

  isWelcomeRoute(): boolean {
    return this.router.url.includes('/welcome');
  }

  /** Home is active anywhere inside the Client › Site › Asset › Inspection structure. */
  isWorkspaceRoute(): boolean {
    return /^\/dashboard\/(home|clients|sites|assets|projects)(\/|$)/.test(this.router.url.split('?')[0]);
  }


  /** The support contact (functions/src/api/my-account.ts): the organisation's own, else the installation's. */
  support: { email: string | null, name: string | null, url: string | null, from?: string, orgName?: string | null } | null = null;
  /** deepdive's version and edition, in the brand line's tooltip (About). */
  versionLine = 'About deepdive';
  /** The organisations I work for (more than one: Switch organisation in the top bar), and the one I'm in. */
  myOrgs: { id: string, name: string, sample: boolean, home: boolean }[] = [];
  get homeOrg() { return this.myOrgs.find(o => o.home) || null; }
  switchOrg(id: string): void {
    this.backendService.platformApi.account.setHome(id).then(() => window.location.assign('/dashboard/home')).catch(e => window.alert(e?.message || 'Could not switch'));
  }
  /** Read when the help menu opens: the organisation one works in now. */
  loadSupport(): void {
    this.backendService.platformApi.account.support(this.backendService.ORG_SETTINGS?.id || null).then(x => this.support = x).catch(() => null);
  }
  /** Whether I run this installation (its operators' page, /operator, in the top bar). */
  isOperator = false;

  ngOnInit(): void {
    this.loadSupport();
    this.backendService.platformApi.account.version().then(v => this.versionLine = `deepdive ${v.version} ${v.edition ? v.edition[0].toUpperCase() + v.edition.slice(1) : ''}: about`).catch(() => null);
    this.backendService.platformApi.account.myOrganisations().then(r => this.myOrgs = r.organisations).catch(() => null);
    this.backendService.platformApi.operator.isOperator().then(x => this.isOperator = x).catch(() => this.isOperator = false);
    this.listenProjects();
    this.uiService.changeProjectEvent$.pipe(
      takeUntil(this.onDestroy$)
    ).subscribe(() => {
      if (this.uiService.selectedProjectId != this.uiService.projectInfo.projectId) {
        this.projectInfo(this.uiService.selectedProjectId)
      }
    });

    this.uiService.colorPaletteChange$.pipe(
      takeUntil(this.onDestroy$)
    ).subscribe((data: any) => {
      if (this.uiService.projectInfo.projectId) {
        if (data.fetch && this.uiService.imageSubscription.closed) {
          this.getImages(this.uiService.projectInfo.projectId);
        }
        if (!data.fetch && !this.uiService.imageSubscription.closed
          && this.images.length) {
          this.uiService.imageSubscription.unsubscribe();
        }
      }
    })

    this.uiService.anomalyDetectionChange$.pipe(
      takeUntil(this.onDestroy$)
    ).subscribe((data: any) => {
      if (this.uiService.projectInfo.projectId) {
        if (data.fetch && this.uiService.annotationSubscription.closed) {
          this.getAnnotations(this.uiService.projectInfo.projectId);
        }
        if (!data.fetch && !this.uiService.annotationSubscription.closed
          && this.annotations.length
        ) {
          this.uiService.annotationSubscription.unsubscribe();
        }
      }
    })

    /* if (this.checkUrlForProjectSelect()) {
       this.getProject();
     }
     this.router.events.pipe(filter(event => event instanceof NavigationEnd), takeUntil(this.onDestroy$)).subscribe((event) => {
 
       if (this.checkUrlForProjectSelect() && (!this.router.url.includes('images/'))) {
         this.getProject();
       }
     });
     */
    this.uiService.updateAssetNodeEvent$.subscribe((projects: any) => {
      this.getProject(projects);
    })

    const userSubscription = this.backendService.getUser(this.backendService.getCurrentUser().uid).pipe(take(1)).subscribe(user => {
      // industries matter to people who create assets, i.e. members of their own organisation
      const profile: any = user.data() || {};      // (a first Keycloak sign-in has none yet: the API makes it)
      // no nudge: an asset's industry follows its type (asset-form-page industry), a person's industries don't gate creating them
      this.uiService.profileNudge = false;
      combineLatest([this.backendService.getMyInvites(), this.backendService.getMemberships()])
        .pipe(takeUntil(this.onDestroy$)).subscribe(([invites, orgs]) => {
          this.uiService.orgNudge = invites.length ? 'invites' : (!profile.domain && !orgs.length ? 'no-org' : null);
        });
      this.backendService.getTerms().subscribe(terms => {
        const termsDate = terms?.acceptBy ? new Date(terms.acceptBy) : null;      // (none published: nothing to accept)
        // (asked even before the profile exists: the API refuses everything else until it is accepted)
        const mine: any = user.data() || {};
        const had = mine.termsAccepted?.toDate ? mine.termsAccepted.toDate() : mine.termsAccepted ? new Date(mine.termsAccepted) : null;
        if (termsDate && (!had || termsDate > had)) {
          this.dialogRef = this.dialog.open(this.termsDialog, {
            width: '450px',
            disableClose: true,
            data: {
              termsDate: termsDate,
              acceptBy: terms.acceptBy,
              controller: terms?.controller || null,
            },
            scrollStrategy: this.overlay.scrollStrategies.noop(),
          });
          //this.dialogRef.updatePosition({ top: '10px' });   
        }
      })
      userSubscription.unsubscribe();


      this.backendService.getNotifications().pipe(
        takeUntil(this.onDestroy$)
      ).subscribe((notifications) => {
        this.notifications = notifications;
        this.isNew = this.notifications.filter(o => o.isRead != true).length;
      });
    });

    /* this.route.queryParams.subscribe((params) => {
       if (params.addToProject) {
         this.isAddingPeople=true;
         this.uiService.selectedProjectId = params.addToProject;
         const readonly = params.readonly === 'true' ? true : false;
         this.backendService.addProjectPeople(params.addToProject, params.role, readonly).subscribe((result) => {
           this.isAddingPeople=false;
           this.router.navigateByUrl(`dashboard/projects/${params.addToProject}`);
         }, error => {
           this.isAddingPeople=false;
         });
       }
     });
     */
  }

  ngAfterViewInit(): void {
    if (document) {
      this.renderer.listen(document, 'click', ($event) => {

        if (this.supportInfo &&
          $event.target !== this.supportInfo.nativeElement &&
          $event.target !== this.clickIcon.nativeElement
        ) {
          this.isShowSupportInfo = false;
        }
      });
    }

  }

  ngAfterViewChecked() {
    this.changeDetector.detectChanges();
  }

  /** Light to dark and back (Preferences also has "follow the device"); kept on the profile too. */
  toggleTheme(): void {
    const next = this.theme.isDark ? 'light' : 'dark';
    this.theme.set(next);
    this.backendService.updateUser({ appearance: next })?.catch?.(() => null);
  }

  logout(): void {
    this.backendService.tokenUpdate(this.backendService.getCurrentUser().uid, null).then(user => {
      // Firebase: signed out here; Keycloak: its session ends too, then back to the app
      this.signIn.signOut().then(res => {
        //  this.router.navigate(['/']);
        document.location.reload();
      })
    })
  }


  public onSidenavClick(): void {
    this.isMenuOpen = false;
  }

  images = [];
  annotations = [];
  interval: Subscription;
  projectInfo(id) {
    if (this.uiService.projectInfo.projectId == id) {
      return;
    }
    if (!id) {
      this.clear(false)
      return
    }
    /*this.subs = combineLatest(
      from(this.backendService.getProjectImages$(id)),
      from(this.backendService.getBatchProjectAnnotations(id))

    ).pipe(takeUntil(this.onDestroy$)).subscribe(([images, annotations]) => {
      this.clear(true);
      images.forEach((image, i) => {
        let filter = annotations.filter(o => o.imageId == image.id)[0];
        images[i].tags = filter && filter.polygons ? (filter as any).polygons : [];
        images[i].verifiedAnnotations = filter && filter.polygons ? (filter as any).verifiedAnnotations : false;
        images[i].isAIDetection = filter && filter.polygons ? (filter as any).isAIDetection : false;

        this.uiService.projectInfo.annotations = this.uiService.projectInfo.annotations + images[i].tags.length;
      });
      this.uiService.projectImageContexts = images;
      this.uiService.projectInfo.loading = false;
      this.uiService.projectInfo.images = images.length;
      this.uiService.projectInfo.annotatedImages = images.filter(o => o.tags && o.tags.length).length
      this.uiService.projectInfo.unAnnotatedImages = images.length - this.uiService.projectInfo.annotatedImages;
    })
    */

    //  this.annotations = [];
    this.clear(false);
    if (this.router.url.includes("projects")) {
      this.images = [];
      // Load all project images and annotations and data will be re-use on labels and other sections
      this.uiService.projectInfo.loading = true;
      this.uiService.projectInfo.projectId = id; //cache this id to prevent multiple call
      this.getImages(id);
      this.getAnnotations(id);
    }
  }


  getImages(id) {
    this.uiService.imageSubscription.unsubscribe();
    this.uiService.imageSubscription = (this.backendService.getBatchProjectImages$(id))
      .pipe(takeUntil(this.onDestroy$)).subscribe((images: any) => {
        if (!this.uiService.project) {
          const project = this.uiService.allProjects.find(o => o.id == id);
          if (project && (project.thermalColorConversionStatus === 'queued'
            || project.thermalColorConversionStatus === 'processing')) {
            this.uiService.imageSubscription.unsubscribe();
          }
        }
        this.uiService.projectImages = this.images = images;
        this.uiService.projectInfo.images = this.images.length;
      });
  }

  getAnnotations(id) {
    this.uiService.annotationSubscription.unsubscribe();
    if (this.subs) {
      this.subs.unsubscribe();
    }
    this.uiService.annotationSubscription = this.backendService.getBatchProjectAnnotations$(id)
      .pipe(takeUntil(this.onDestroy$)).subscribe((response: any) => {
        this.uiService.projectInfo.loading = false;
        const annotations = response;
        this.uiService.projectInfo.projectId = id; //cache this id to prevent multiple call
        if (!annotations || !annotations.length) {
          return;
        }
        const observable = interval(300);
        this.subs = observable.pipe(
          filter(() => {
            return this.images.length != 0
          })
        ).subscribe(() => {
          this.subs.unsubscribe();
          if (!this.uiService.project) {
            const project = this.uiService.allProjects.find(o => o.id == id);
            if (project && (project.anomalyDetectionStatus === 'queued'
              || project.anomalyDetectionStatus === 'processing')) {
              this.uiService.annotationSubscription.unsubscribe();
            }
          }

          // Function to update image properties based on the annotation filter
          const updateImageProperties = (image, filter) => {
            image.tags = filter.polygons || [];
            image.thermalPolygons = filter.thermalPolygons || [];
            image.coldspots = filter.coldspots || [];
            image.hotspots = filter.hotspots || [];
            image.verifiedAnnotations = filter.polygons ? filter.verifiedAnnotations : false;
            image.isAIDetection = filter.polygons ? filter.isAIDetection : false;
          };

          // Create a mapping of imageId to annotation
          const annotationMapping = new Map();
          annotations.forEach(annotation => {
            annotationMapping.set(annotation.imageId, annotation);
          });

          // Update properties for this.images
          this.images.forEach((image, i) => {
            const filter = annotationMapping.get(image.id) || {};
            updateImageProperties(this.images[i], filter);
          });

          // Update properties for this.uiService.images
          this.uiService.images.forEach(image => {
            const filter = annotations.find(o => o.imageId === image.id) || {};
            updateImageProperties(image, filter);
          });
          this.uiService.projectImageContexts = this.images;
        })
      })

  }

  clear(loading) {
    this.uiService.projectInfo.images = 0;
    this.uiService.projectInfo.annotations = 0;
    this.uiService.projectInfo.annotatedImages = 0;
    this.uiService.projectInfo.unAnnotatedImages = 0;
    this.uiService.projectImageContexts = [];
    this.uiService.projectInfo.loading = loading;
  }


  /*getAnnotations(id, images) {
    if (this.annotationSubscription) {
      this.annotationSubscription.unsubscribe();
    }
    this.uiService.projectInfo.loading = true;
    this.backendService.cancelFetchAnnotations$.next();
    this.annotationSubscription = this.backendService.getBatchProjectAnnotations(id)
      .subscribe((annotations) => {
        this.clear(true);
        images.forEach((image, i) => {
          let filter = annotations.filter(o => o.imageId == image.id)[0];
          images[i].tags = filter && filter.polygons ? (filter as any).polygons : [];
          images[i].verifiedAnnotations = filter && filter.polygons ? (filter as any).verifiedAnnotations : false;
          images[i].isAIDetection = filter && filter.polygons ? (filter as any).isAIDetection : false;

          this.uiService.projectInfo.annotations = this.uiService.projectInfo.annotations + images[i].tags.length;
        });
        this.uiService.projectImageContexts = images;
        this.uiService.projectInfo.loading = false;
        this.uiService.projectInfo.images = images.length;
        this.uiService.projectInfo.annotatedImages = images.filter(o => o.tags && o.tags.length).length;
        this.uiService.projectInfo.unAnnotatedImages = images.length - this.uiService.projectInfo.annotatedImages;

      });
  }
*/
  getProject(projects): void {
    this.projects = projects;
    if (this.projects.length > 0) {
      if (!this.selected) {
        this.selected = this.projects[0].id;
      }
      else {
        if (!this.projects.find(o => o.id == this.selected)) {
          this.selected = this.projects[0].id;
        }
      }
      if (this.uiService.projectInfo.projectId != this.selected)
        this.projectInfo(this.selected);
    } else {
      this.selected = null;
    }
    this.uiService.getProjectsEvent$.next(projects);
  }

  checkUrlForProjectSelect(): boolean {
    return this.router.url.includes('members') || this.router.url.includes('tags') || this.router.url.includes('reports') || this.router.url.includes('projects/');
  }

  checkUrlForProjectDetailSelect(): boolean {
    return this.router.url.includes('projects/');
  }

  /** Accepted: the server records it (legal.ts acceptTerms) and lets the app's calls through from now on; the app
   *  starts again so what was refused until now loads. */
  acceptTerms(data) {
    this.backendService.platformApi.operator.acceptTerms(data.acceptBy).then(() => {
      this.dialogRef.close();
      location.reload();
    }).catch(e => {
      if (e?.code === 'terms-changed') { this.dialogRef.close(); location.reload(); return; }   // a newer version: asked again
      window.alert(e?.message || 'Could not record it: try again');
    });
  }

  declineTerms() {
    this.dialogRef.close();
    this.logout();
  }

  getShortName(name) {
    if (name) {
      const userName = name.split(' ');
      return `${userName[0].charAt(0).toString().toLocaleUpperCase()}  ${userName[1] ? userName[1].charAt(0).toString().toLocaleUpperCase() : userName[0].charAt(0).toString().toLocaleUpperCase()}`;
    }
    return "";
  }

}
