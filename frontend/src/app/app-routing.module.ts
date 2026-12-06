import { HelpPageComponent } from './help/help-page.component';
import { AboutPageComponent } from './about/about-page.component';
import { WeatherWearPageComponent } from './workspace/weather-wear.component';
import { NgModule } from '@angular/core';
import { ReportImportComponent } from './workspace/report-import.component';
import { ThicknessComponent } from './workspace/thickness.component';
import { AssessComponent } from './workspace/assess.component';
import { Routes, RouterModule, Router, ActivatedRouteSnapshot } from '@angular/router';
import { inject } from '@angular/core';
import { LoggedOutGuard } from './logged-out.guard';
import { AdminShellComponent } from './workspace/admin-shell.component';

import { DashboardComponent } from './dashboard/dashboard.component';
import { MembersComponent } from './members/members.component';
import { TagsComponent } from './tags/tags.component';
import { LoggedInGuard } from './logged-in.guard';
import { HomeComponent } from './workspace/home.component';
import { SetupGuideComponent } from './workspace/setup-guide.component';
import { OrganisationPageComponent } from './workspace/organisation-page.component';
import { AssetModelsComponent } from './workspace/asset-models.component';
import { AssetFormPageComponent } from './workspace/asset-form-page.component';
import { AiAdminPageComponent } from './workspace/ai-admin-page.component';
import { WelcomeComponent } from './workspace/welcome.component';
import { AssetTagsComponent } from './workspace/asset-tags.component';
import { AssetTimelineComponent } from './workspace/asset-timeline.component';
import { ClientPageComponent } from './workspace/client-page.component';
import { InspectionFormPageComponent } from './workspace/inspection-form-page.component';
import { ProfilesPageComponent } from './workspace/profiles-page.component';
import { PacksPageComponent } from './workspace/packs-page.component';
import { SchedulePageComponent } from './workspace/schedule-page.component';
import { LimitsPageComponent } from './workspace/limits-page.component';
import { SensorFeedsPageComponent } from './workspace/sensor-feeds-page.component';
import { StandardsValuesPageComponent } from './workspace/standards-values-page.component';
import { StandardDocumentsPageComponent } from './workspace/standard-documents-page.component';
import { EquipmentPageComponent } from './workspace/equipment-page.component';
import { ReportTemplatesPageComponent } from './workspace/report-templates-page.component';
import { ContentBlocksPageComponent } from './workspace/content-blocks-page.component';
import { BrandKitsPageComponent } from './workspace/brand-kits-page.component';
import { TemplateEditorComponent } from './template-editor/template-editor.component';
import { HtmlReportPageComponent } from './reports/html-report-page.component';
import { VerifyPageComponent } from './reports/verify-page.component';
import { ProfilePageComponent } from './workspace/profile-page.component';
import { SiteFormPageComponent } from './workspace/site-form-page.component';
import { ClientFormPageComponent } from './workspace/client-form-page.component';
import { SitePageComponent } from './workspace/site-page.component';
import { AssetWorkspaceComponent } from './workspace/asset-workspace.component';
import { AssetOverviewComponent } from './workspace/asset-overview.component';
import { AssetActivitiesComponent } from './workspace/asset-activities.component';
import { InspectionWorkspaceComponent } from './workspace/inspection-workspace.component';
import { DailyTabComponent } from './daily-reports/daily-tab.component';
import { DailyReportPageComponent } from './daily-reports/daily-report-page.component';
import { ReviewWorkspaceComponent } from './review/review-workspace.component';
import { ReviewRedirectComponent } from './review/review-redirect.component';
import { ActivityPageComponent } from './activity/activity-page.component';
import { PlantMapComponent } from './workspace/plant-map.component';
import { ComparePageComponent } from './compare/compare-page.component';
import { AssetCompareComponent } from './compare/asset-compare.component';
import { ReportsComponent } from './reports/reports.component';
import { UserProfileComponent } from './user-profile/user-profile.component';
import { BaseModelComponent } from './base-model/base-model.component';
import { TermsComponent } from './terms/terms.component';
import { AuthCallbackComponent } from './auth-callback/auth-callback.component';
import { JoinComponent } from './join/join.component';
import { SetupComponent } from './setup/setup.component';
import { OperatorComponent } from './operator/operator.component';
//import { AssetSummaryComponent } from './asset-summary/asset-summary.component';
const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
  {
    // a sign-in page left open too long starts afresh here (keycloak theme js/fresh.js): a new sign-in, going where the
    // unfinished one was (or the dashboard); someone signed in already goes to the dashboard
    path: 'auth/restart', canActivate: [LoggedOutGuard], component: AuthCallbackComponent
  },
  {
    // back from the organisation's sign-in page (Keycloak: services/sign-in.service.ts)
    path: 'auth/callback',
    component: AuthCallbackComponent
  },
  {
    // the first run of an installation (no sign-in: its setup code), then its operators' page
    path: 'setup',
    component: SetupComponent,
  },
  {
    path: 'operator',
    component: OperatorComponent,
    canActivate: [LoggedInGuard],
  },
  {
    // an invitation's link (functions/src/api/invitations.ts): signed in first, then accept or decline
    path: 'join/:token',
    component: JoinComponent,
    canActivate: [LoggedInGuard],
  },
  {
    path: 'terms',
    component: TermsComponent,
  },
  {
    path: 'privacy',
    component: TermsComponent,
    data: { which: 'privacy' },
  },
  // Oceans.ai's own terms: the Community terms, the licence's (with access to the official images), shared training's
  {
    path: 'oceans-terms/:which',
    component: TermsComponent,
    data: { oceans: true },
  },
  {
    // the help centre (help/README.md): open before sign-in for its public articles (getting started, installing)
    path: 'help',
    component: HelpPageComponent,
  },
  { path: 'help/:id', component: HelpPageComponent },
  // About deepdive: its version, edition, maker, licences and source (no sign-in)
  { path: 'about', component: AboutPageComponent },
  {
    // a report's verification page (its QR code): no sign-in (functions/src/api/html-reports.ts verify)
    path: 'verify/:code',
    component: VerifyPageComponent,
  },
  {
    path: 'dashboard',
    component: DashboardComponent,
    canActivate: [LoggedInGuard],
    children: [
      {
        path: '',
        redirectTo: 'home',
        pathMatch: 'full',
      },
      // Organisation › Client › Site › Asset structure
      { path: 'home', component: HomeComponent },
      // a new organisation's guided setup (onboarding O2)
      { path: 'setup', component: SetupGuideComponent },
      // what the organisation's defects go with in its own history (E6; Enterprise)
      { path: 'weather-and-wear', component: WeatherWearPageComponent },
      // Administration (set up once, changed rarely), apart from the day-to-day work: workspace/admin-shell.component.ts
      {
        path: 'admin',
        component: AdminShellComponent,
        children: [
          { path: '', redirectTo: 'organisation', pathMatch: 'full' },
          { path: 'organisation', component: OrganisationPageComponent, data: { section: 'organisation' } },
          { path: 'people', component: OrganisationPageComponent, data: { section: 'people' } },
          { path: 'security', component: OrganisationPageComponent, data: { section: 'security' } },
          { path: 'clients', component: OrganisationPageComponent, data: { section: 'clients' } },
          // the organisation's packs, modules per kind of asset, and its own additions (industry packs P5, P7)
          { path: 'packs', component: PacksPageComponent },
          // how often each kind of asset is inspected and maintained (the timeline plan, B1)
          { path: 'schedule', component: SchedulePageComponent },
          // condition measurements' limits and warnings (the timeline plan, B3)
          { path: 'limits', component: LimitsPageComponent },
          { path: 'sensor-feeds', component: SensorFeedsPageComponent },
          // where the values judging findings come from: free defaults, or entered from licensed copies (editions plan)
          { path: 'standards-values', component: StandardsValuesPageComponent },
          { path: 'standard-documents', component: StandardDocumentsPageComponent },
          // AI engines, shared training, the catalogue mapping (the AI plan, F1)
          { path: 'ai', component: AiAdminPageComponent },
          { path: 'profiles', component: ProfilesPageComponent },
          // one profile, inside the admin area (its side menu and the way back stay in view)
          { path: 'profiles/:key', component: ProfilePageComponent },
          { path: 'equipment', component: EquipmentPageComponent },
          { path: 'templates', component: ReportTemplatesPageComponent },
          { path: 'blocks', component: ContentBlocksPageComponent },
          { path: 'brand-kits', component: BrandKitsPageComponent },
          // the Library page is retired (packs plan, P4): its standards are the profiles' and the packs'
          { path: 'library', redirectTo: 'profiles', pathMatch: 'full' },
        ],
      },
      // the addresses these pages had before the split
      { path: 'library', redirectTo: 'admin/library', pathMatch: 'full' },
      { path: 'organisation', redirectTo: 'admin/organisation', pathMatch: 'full' },
      { path: 'organisation/profiles', redirectTo: 'admin/profiles', pathMatch: 'full' },
      { path: 'organisation/equipment', redirectTo: 'admin/equipment', pathMatch: 'full' },
      { path: 'profiles/:key', redirectTo: 'admin/profiles/:key' },
      // the report template editor (the reports plan, R3)
      { path: 'templates/:templateId/edit', component: TemplateEditorComponent },
      // a formal report from an HTML template (the reports plan, R4)
      { path: 'reports/:reportId', component: HtmlReportPageComponent },
      { path: 'daily-reports/:projectId/:reportId', component: DailyReportPageComponent },
      { path: 'welcome', component: WelcomeComponent },
      { path: 'clients/new', component: ClientFormPageComponent },
      { path: 'clients/:clientId/edit', component: ClientFormPageComponent },
      { path: 'clients/:clientId', component: ClientPageComponent },
      { path: 'sites/new', component: SiteFormPageComponent },
      { path: 'sites/:siteId/edit', component: SiteFormPageComponent },
      { path: 'sites/:siteId', component: SitePageComponent },
      { path: 'assets/new', component: AssetFormPageComponent },
      {
        path: 'assets/:assetId',
        component: AssetWorkspaceComponent,
        children: [
          { path: '', redirectTo: 'overview', pathMatch: 'full' },
          { path: 'overview', component: AssetOverviewComponent },
          { path: 'activities', component: AssetActivitiesComponent },
          // the turbine and jacket maps moved to the Tags & data map (2026-11-20): old links (?view=blades|jacket) open it
          { path: 'models', component: AssetModelsComponent, canActivate: [(r: ActivatedRouteSnapshot) =>
              ['blades', 'jacket'].includes(r.queryParamMap.get('view')) ? inject(Router).createUrlTree(['/dashboard/assets', r.parent.paramMap.get('assetId'), 'tags']) : true] },
          { path: 'tags', component: AssetTagsComponent },
          { path: 'timeline', component: AssetTimelineComponent },
          // a solar block's plant trends are on its Timeline now (the timeline plan, B3b)
          { path: 'plant-trends', redirectTo: 'timeline', pathMatch: 'full' },
          // any two dates (the timeline plan, B5); the classic side-by-side viewer one link away
          { path: 'compare', component: AssetCompareComponent },
          // the classic side-by-side viewer was retired before 1.0: its address opens Compare
          { path: 'compare-classic', redirectTo: 'compare', pathMatch: 'full' },
          // UT readings and the assessment (the Thickness module)
          { path: 'thickness', component: ThicknessComponent },
          { path: 'assess', component: AssessComponent },
          // an old report read into readings or findings (report import; one page for every entry point)
          { path: 'import-report', component: ReportImportComponent },
          { path: 'details', component: AssetFormPageComponent },
          { path: 'inspections/new', component: InspectionFormPageComponent },
        ],
      },
      // {
      //   path: 'summary',
      //   component: AssetSummaryComponent,
      //   pathMatch: 'full',
      // },

      {
        // Inspection page (the URL keeps 'projects' so existing links work)
        path: 'projects/:projectId',
        component: InspectionWorkspaceComponent,
        children: [
          { path: 'review', component: ReviewWorkspaceComponent },
          { path: 'classes', component: TagsComponent },
          { path: 'reports', component: ReportsComponent },
          { path: 'team', component: MembersComponent },
          { path: 'daily-reports', component: DailyTabComponent },
          { path: 'activity', component: ActivityPageComponent },
          { path: 'compare', component: ComparePageComponent },
          { path: 'plant-map', component: PlantMapComponent },
          { path: 'thickness', component: ThicknessComponent },
          { path: 'details', component: InspectionFormPageComponent },
          // the classic image screens are retired: the inspection opens on Review, image links open there
          { path: '', pathMatch: 'full', redirectTo: 'review' },
          { path: 'images/:imageId', component: ReviewRedirectComponent },
          // the classic image list, kept for one more cycle (not in the tabs)
          ],
      },
      {
        path: 'user-profile',
        component: UserProfileComponent,
      },
      ],
  },
];

@NgModule({
  imports: [
    RouterModule.forRoot(routes, {
    initialNavigation: 'enabledBlocking',
    // child pages (e.g. tabs of an inspection) see the parent's :projectId / :assetId
    paramsInheritanceStrategy: 'always',
    // a new page starts at the top (otherwise the breadcrumb can be scrolled out of view)
    scrollPositionRestoration: 'top'
}),
  ],
  exports: [RouterModule],
})
export class AppRoutingModule {}
