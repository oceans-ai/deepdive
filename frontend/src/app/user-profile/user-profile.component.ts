import { ViewChild, Component, OnDestroy, AfterViewInit, NgZone, ChangeDetectionStrategy } from '@angular/core';
import { Appearance, ThemeService } from '../services/theme.service';
import { UntypedFormGroup, Validators, UntypedFormControl } from '@angular/forms';
import { BackendService } from '../services/backend.service';
import { ToastrService } from 'ngx-toastr';
import { MatDialog } from '@angular/material/dialog';
import { Overlay } from '@angular/cdk/overlay';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { take, takeUntil } from 'rxjs/operators';
import { UiService } from '../services/ui.service';

type SectionKey = 'about' | 'industries' | 'address' | 'preferences' | 'security';

/**
 * One page with a card per section; each card saves on its own.
 * Open a section directly with /dashboard/user-profile?section=industries.
 */
@Component({
    selector: 'app-user-profile',
    templateUrl: './user-profile.component.html',
    styleUrls: ['./user-profile.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class UserProfileComponent implements AfterViewInit, OnDestroy {
  @ViewChild('deleteIndustryDialog') deleteIndustryDialog: any;
  deleteIndustryDialogRef;
  projectIndustries = [];
  dashPanel: string;
  defaultView: string;
  userIndustries: string[] = [];
  /** Assets one was invited to (an invitation from an asset's page puts the asset here). */
  userAssetIds: string[] = [];
  get userAssets(): any[] { return this.userAssetIds.map(id => this.uiService.allAssets.find(a => a.id === id)).filter(Boolean); }
  isSameAsContact = false;
  saving = { about: false, address: false, password: false };
  activeSection: SectionKey = 'about';

  sections: { key: SectionKey, label: string, icon: string }[] = [
    { key: 'about', label: 'About you', icon: 'person' },
    { key: 'industries', label: 'Industries', icon: 'business' },
    { key: 'address', label: 'Address', icon: 'home' },
    { key: 'preferences', label: 'Preferences', icon: 'tune' },
    { key: 'security', label: 'Sign-in and security', icon: 'lock' },
  ];

  checklist = [
    { label: 'Your name', section: 'about' as SectionKey, done: () => !!(this.saved.firstName && this.saved.lastName) },
    { label: 'Phone number', section: 'about' as SectionKey, done: () => !!this.saved.contact },
    { label: 'An industry', section: 'industries' as SectionKey, done: () => this.userIndustries.length > 0 },
    { label: 'Address', section: 'address' as SectionKey, done: () => !!this.saved.contactAddress?.address },
  ];

  profileForm: UntypedFormGroup = new UntypedFormGroup({
    firstName: new UntypedFormControl('', [Validators.required]),
    lastName: new UntypedFormControl('', [Validators.required]),
    contact: new UntypedFormControl(''),
    email: new UntypedFormControl(''),
    photoURL: new UntypedFormControl('')
  });
  companyForm: UntypedFormGroup = new UntypedFormGroup({
    companyName: new UntypedFormControl(''),
    position: new UntypedFormControl('')
  });
  contactForm: UntypedFormGroup = this.addressForm();
  billingForm: UntypedFormGroup = this.addressForm();

  /** The user document as last loaded or saved; drives the checklist and "Discard changes". */
  private saved: any = {};
  private destroy$ = new Subject<void>();
  private onScroll = () => this.zone.run(() => this.trackSection());

  myDataBusy = false;
  /** One's own data as a file (GET /v1/me/export; security review G7). */
  downloadMyData(): void {
    this.myDataBusy = true;
    this.backendService.platformApi.account.myData().then((data: any) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = 'deepdive-my-data.json'; a.click(); URL.revokeObjectURL(a.href);
    }).catch((e: any) => this.toastr.error(e?.message || String(e))).finally(() => { this.myDataBusy = false; });
  }

  constructor(
    public router: Router,
    private route: ActivatedRoute,
    public uiService: UiService,
    private zone: NgZone,
    public overlay: Overlay, private dialog: MatDialog, private toastr: ToastrService, private backendService: BackendService,
    public theme: ThemeService) {
    this.backendService.valueChangesIndustries().pipe(takeUntil(this.destroy$)).subscribe(data => {
      this.userIndustries = data?.industries || [];
      this.userAssetIds = data?.assets || [];
      if (this.userIndustries.length) { this.uiService.profileNudge = false; }
    });
    this.getUser();
    this.getProjects();
  }

  ngAfterViewInit(): void {
    document.addEventListener('scroll', this.onScroll, true);
    const section = this.route.snapshot.queryParamMap.get('section') as SectionKey;
    if (section) { setTimeout(() => this.goTo(section), 300); }
  }

  ngOnDestroy(): void {
    document.removeEventListener('scroll', this.onScroll, true);
    this.destroy$.next();
    this.destroy$.complete();
  }

  get fullName(): string {
    return [this.saved.firstName, this.saved.lastName].filter(Boolean).join(' ').trim();
  }

  get initials(): string {
    const name = this.fullName || this.profileForm.value.email || '?';
    return name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  }

  get jobLine(): string {
    return [this.saved.position, this.saved.companyName].filter(Boolean).join(', ');
  }

  get completion(): number {
    return this.checklist.filter(i => i.done()).length;
  }

  get availableIndustries(): string[] {
    return (this.backendService.industries || []).filter(i => !this.userIndustries.includes(i));
  }

  get aboutDirty(): boolean { return this.profileForm.dirty || this.companyForm.dirty; }
  get addressDirty(): boolean { return this.contactForm.dirty || this.billingForm.dirty || this.isSameAsContact !== !!this.saved.billingAddress?.isSameAsContact; }


  goTo(section: SectionKey): void {
    this.activeSection = section;
    document.getElementById(`section-${section}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  private trackSection(): void {
    let current: SectionKey = this.sections[0].key;
    for (const s of this.sections) {
      const el = document.getElementById(`section-${s.key}`);
      if (el && el.getBoundingClientRect().top < 200) { current = s.key; }
    }
    this.activeSection = current;
  }

  private addressForm(): UntypedFormGroup {
    return new UntypedFormGroup({
      address: new UntypedFormControl(''),
      city: new UntypedFormControl(''),
      state: new UntypedFormControl(''),
      pincode: new UntypedFormControl(''),
      phone: new UntypedFormControl(''),
      country: new UntypedFormControl('')
    });
  }

  getUser(): void {
    this.backendService.getUser(this.backendService.getCurrentUser().uid).pipe(take(1)).subscribe(user => {
      this.saved = user.data() || {};
      this.resetAbout();
      this.resetAddress();
      this.dashPanel = this.saved.dashPanel || 'map';
      this.defaultView = this.saved.defaultView || 'assets';
    });
  }

  getProjects() {
    this.backendService.getProjects().pipe(take(1)).subscribe(projects => {
      this.projectIndustries = projects.map(o => o.industry);
    }, error => console.error(error));
  }

  resetAbout(): void {
    const d = this.saved;
    this.profileForm.reset({
      firstName: d.firstName || d.displayName || '',
      lastName: d.lastName || '',
      email: d.email || '',
      contact: d.contact || '',
      photoURL: d.photoURL || '',
    });
    this.companyForm.reset({ companyName: d.companyName || '', position: d.position || '' });
  }

  resetAddress(): void {
    this.contactForm.reset(this.saved.contactAddress || {});
    this.isSameAsContact = !!this.saved.billingAddress?.isSameAsContact;
    this.billingForm.reset(this.saved.billingAddress || {});
  }

  saveAbout(): void {
    if (this.profileForm.invalid) {
      this.profileForm.markAllAsTouched();
      return;
    }
    const firstName = this.profileForm.value.firstName.trim();
    const lastName = this.profileForm.value.lastName.trim();
    const changes = {
      firstName, lastName,
      displayName: `${firstName} ${lastName}`,
      contact: this.profileForm.value.contact || '',
      companyName: this.companyForm.value.companyName || '',
      position: this.companyForm.value.position || '',
    };
    this.saving.about = true;
    this.backendService.updateCurrentUserProfile({ displayName: changes.displayName })
      .then(() => this.backendService.updateUser(changes))
      // the sign-in's names too (Keycloak's pages and emails), where there is one
      .then(() => this.backendService.platformApi.account.setMyNames(firstName, lastName).catch(() => null))
      .then(() => {
        this.saved = { ...this.saved, ...changes };
        this.resetAbout();
        this.toastr.success('', 'Profile saved');
      })
      .catch(err => this.toastr.error('', err.message))
      .finally(() => this.saving.about = false);
  }

  saveAddress(): void {
    const contactAddress = this.contactForm.value;
    const billingAddress = { ...(this.isSameAsContact ? contactAddress : this.billingForm.value), isSameAsContact: this.isSameAsContact };
    this.saving.address = true;
    this.backendService.updateUser({ contactAddress, billingAddress })
      .then(() => {
        this.saved = { ...this.saved, contactAddress, billingAddress };
        this.resetAddress();
        this.toastr.success('', 'Address saved');
      })
      .catch(err => this.toastr.error('', err.message))
      .finally(() => this.saving.address = false);
  }

  sameAsContact(event): void {
    if (!event.checked) {
      this.billingForm.reset(this.saved.billingAddress?.isSameAsContact ? this.contactForm.value : (this.saved.billingAddress || {}));
    }
  }

  /** Light, dark or the system's: shown at once, and kept on the profile for the person's other devices. */
  saveAppearance(a: Appearance): void {
    this.theme.set(a);
    this.backendService.updateUser({ appearance: a })?.then(() => this.toastr.success('', 'Preference saved'))
      .catch(err => this.toastr.error('', err.message));
  }

  savePreferences(): void {
    this.backendService.updateUser({ dashPanel: this.dashPanel, defaultView: this.defaultView }).then(() => {
      this.uiService.defaultView = this.defaultView;
      if (this.uiService.selectedSideTab != 'projects') {
        this.uiService.selectedSideTab = this.defaultView;
      }
      this.toastr.success('', 'Preference saved');
    }).catch(err => this.toastr.error('', err.message));
  }

  updateProfilePic() {
    document.getElementById('fileInput').click();
  }

  fileChoosen(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) { return; }
    const reader = new FileReader();
    reader.onload = (e: any) => {
      this.profileForm.controls['photoURL'].setValue(e.target.result);
      this.uploadProfile({ link: e.target.result, file, name: file.name });
    };
    reader.readAsDataURL(file);
  }

  uploadProfile(photo) {
    this.backendService.updateProfilePic(photo).subscribe(response => {
      this.backendService.updateCurrentUserProfile({ photoURL: response.link })
        .then(() => this.backendService.updateUser({ photoURL: response.link }))
        .then(() => {
          // the profile keeps the stored file (a path off Firebase); the page shows its link
          this.saved.photoURL = response.previewUrl || response.link;
          this.profileForm.controls['photoURL'].setValue(response.previewUrl || response.link);
          this.toastr.success('', 'Photo updated');
        })
        .catch(err => this.toastr.error('', err.message));
    });
  }

  chooseIndustry(industry: string) {
    if (!industry) { return; }
    this.backendService.addIndustry(industry, this.userIndustries.length > 0)
      .catch(err => this.toastr.error('', err.message));
  }

  openDeleteIndustryDialog(industry): void {
    this.deleteIndustryDialogRef = this.dialog.open(this.deleteIndustryDialog, {
      scrollStrategy: this.overlay.scrollStrategies.noop(),
      width: '480px',
      data: { industries: this.projectIndustries.filter(o => o == industry), industry }
    });
  }

  closeDeleteDialog() {
    this.deleteIndustryDialogRef.close();
  }

  deleteIndustry(industry) {
    this.backendService.deleteIndustry(industry)
      .then(() => this.deleteIndustryDialogRef.close())
      .catch(err => this.toastr.error('', err.message));
  }

  close() {
    this.router.navigateByUrl('dashboard/home');
  }
}
