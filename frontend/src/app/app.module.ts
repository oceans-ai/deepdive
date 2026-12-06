import { AuthCallbackComponent } from './auth-callback/auth-callback.component';
import { JoinComponent } from './join/join.component';
import { SetupComponent } from './setup/setup.component';
import { InstallChecksComponent } from './setup/install-checks.component';
import { MailSettingsComponent } from './setup/mail-settings.component';
import { SetupGuideComponent } from './workspace/setup-guide.component';
import { TourComponent } from './shared/tour.component';
import { WorkPanelComponent } from './workspace/work-panel.component';
import { AssetInviteComponent } from './workspace/asset-invite.component';
import { AccountSecurityComponent } from './user-profile/account-security.component';
import { OperatorComponent } from './operator/operator.component';
import { ProcessingCardComponent } from './operator/processing-card.component';
import { LlmCardComponent } from './operator/llm-card.component';
import { PublishedStandardsCardComponent } from './operator/published-standards-card.component';
import { applyMapSettings } from './shared/location-picker';
import { BackendService } from './services/backend.service';
import { LegalCardComponent } from './operator/legal-card.component';
import { PersonalDataCardComponent } from './operator/personal-data-card.component';
import { MapsCardComponent } from './operator/maps-card.component';
import { LicenceCardComponent } from './operator/licence-card.component';
import { SupportCardComponent } from './operator/support-card.component';
import { UpsellComponent } from './shared/upsell.component';
import { DataLayersComponent } from './shared/data-layers.component';
import { ApiLimitsCardComponent } from './operator/api-limits-card.component';
import { OrgAccessComponent } from './workspace/org-access.component';
import { ClassModulesComponent } from './workspace/class-modules.component';
import { CrumbsComponent } from './shared/crumbs.component';
import { IndustryTabsComponent } from './shared/industry-tabs.component';
import { PacksPageComponent } from './workspace/packs-page.component';
import { AssetScheduleComponent } from './workspace/asset-schedule.component';
import { SchedulePageComponent } from './workspace/schedule-page.component';
import { AssetLifelineComponent } from './workspace/asset-lifeline.component';
import { AssetTrendsComponent } from './workspace/asset-trends.component';
import { LimitsPageComponent } from './workspace/limits-page.component';
import { PlantTrendCardComponent } from './workspace/plant-trend-card.component';
import { AssetPlantTrendsComponent } from './workspace/asset-plant-trends.component';
import { AssetTagTrendsComponent } from './workspace/asset-tag-trends.component';
import { ClientStandardsComponent } from './workspace/client-standards.component';
import { PlaceProfilesComponent } from './workspace/place-profiles.component';
import { PlacePickerComponent } from './shared/place-picker.component';
import { OrgEngagementsComponent, OrgManagedComponent } from './workspace/org-engagements.component';
import { OrgAccountabilityComponent } from './workspace/org-accountability.component';
import { OrgQualificationsComponent } from './workspace/org-qualifications.component';
import { OrgSsoComponent } from './workspace/org-sso.component';
import { OrgSecurityComponent } from './workspace/org-security.component';
import { OrgServiceAccountsComponent } from './workspace/org-service-accounts.component';
import { OrgWebhooksComponent } from './workspace/org-webhooks.component';
import { OrgNetworksComponent } from './workspace/org-networks.component';
import { OrgAuditComponent } from './workspace/org-audit.component';
import { OrgDataExportComponent } from './workspace/org-data-export.component';
import { TurbineModelComponent } from './workspace/turbine-model.component';
import { AssetStructureComponent } from './workspace/asset-structure.component';
import { BladePhotosComponent } from './workspace/blade-photos.component';
import { SchematicSurfaceComponent } from './workspace/schematic-surface.component';
import { AiAdminPageComponent } from './workspace/ai-admin-page.component';
import { ProgressionAlertsComponent } from './workspace/progression-alerts.component';
import { AiMethodsComponent } from './workspace/ai-methods.component';
import { OrgHandoversComponent } from './workspace/org-handovers.component';
import { InspectionSealComponent } from './workspace/inspection-seal.component';
import { APP_INITIALIZER, CUSTOM_ELEMENTS_SCHEMA, NgModule, NO_ERRORS_SCHEMA } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';
import { MAT_FORM_FIELD_DEFAULT_OPTIONS } from '@angular/material/form-field';
import { MAT_TABS_CONFIG } from '@angular/material/tabs';
import { MAT_BUTTON_TOGGLE_DEFAULT_OPTIONS } from '@angular/material/button-toggle';
import { MAT_SELECT_CONFIG } from '@angular/material/select';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { HTTP_INTERCEPTORS, provideHttpClient, withInterceptorsFromDi, withXhr } from '@angular/common/http';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatIconModule } from '@angular/material/icon';
import { MatDialogModule } from '@angular/material/dialog';
import { MatInputModule } from '@angular/material/input';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule  } from "@angular/material/core";
import { MatSelectModule } from '@angular/material/select';
import { MatTreeModule } from '@angular/material/tree';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatListModule } from '@angular/material/list';
import { MatBadgeModule } from '@angular/material/badge';
import { MatBottomSheetModule } from '@angular/material/bottom-sheet';
import { MatExpansionModule } from '@angular/material/expansion';
import { ProgressButtonComponent } from './shared/progress-button';
import { ConfirmDialogComponent } from './shared/confirm-dialog';
import { environment } from '../environments/environment';
import { BreadcrumbComponent } from './workspace/breadcrumb.component';
import { EntityCardsComponent } from './workspace/entity-cards.component';
import { HomeComponent } from './workspace/home.component';
import { HomeOverviewComponent } from './workspace/home-overview.component';
import { AssetConditionsComponent } from './workspace/asset-conditions.component';
import { OrgEnvironmentComponent } from './workspace/org-environment.component';
import { OrgWeatherProviderComponent } from './workspace/org-weather-provider.component';
import { EventAlertsComponent } from './workspace/event-alerts.component';
import { SensorAlarmsComponent } from './workspace/sensor-alarms.component';
import { SectionTabsComponent } from './shared/section-tabs.component';
import { WeatherWearComponent, WeatherWearPageComponent } from './workspace/weather-wear.component';
import { TagThicknessComponent } from './workspace/tag-thickness.component';
import { HelpPanelComponent } from './help/help-panel.component';
import { EmptyStateComponent } from './shared/empty-state.component';
import { FirstStepsComponent } from './workspace/first-steps.component';
import { SensorFeedsPageComponent } from './workspace/sensor-feeds-page.component';
import { AssetOperationsComponent } from './workspace/asset-operations.component';
import { AssetChannelsComponent } from './workspace/asset-channels.component';
import { ForecastWindowsComponent } from './workspace/forecast-windows.component';
import { AssetSensorsComponent } from './workspace/asset-sensors.component';
import { TagSensorsComponent } from './workspace/tag-sensors.component';
import { EnvironmentCardComponent } from './operator/environment-card.component';
import { ClientPageComponent } from './workspace/client-page.component';
import { SitePageComponent } from './workspace/site-page.component';
import { SiteFormPageComponent } from './workspace/site-form-page.component';
import { ProfilesPageComponent } from './workspace/profiles-page.component';
import { EquipmentPageComponent } from './workspace/equipment-page.component';
import { ReportTemplatesPageComponent } from './workspace/report-templates-page.component';
import { ContentBlocksPageComponent } from './workspace/content-blocks-page.component';
import { BrandKitsPageComponent } from './workspace/brand-kits-page.component';
import { InspectionTemplateComponent } from './reports/inspection-template.component';
import { FindingsExportDialogComponent } from './reports/findings-export-dialog.component';
import { TemplateEditorComponent } from './template-editor/template-editor.component';
import { HtmlReportPageComponent } from './reports/html-report-page.component';
import { ReportCoverComponent } from './reports/report-cover.component';
import { VerifyPageComponent } from './reports/verify-page.component';
import { BlockListComponent } from './template-editor/block-list.component';
import { BlockPropsComponent } from './template-editor/block-props.component';
import { EditorTourComponent } from './template-editor/editor-tour.component';
import { TemplateWizardComponent } from './workspace/template-wizard.component';
import { BrandPanelComponent } from './template-editor/brand-panel.component';
import { PlaceholderTargetDirective, RichTextComponent } from './template-editor/rich-text.component';
import { ProfilePageComponent } from './workspace/profile-page.component';
import { InspectionFormPageComponent } from './workspace/inspection-form-page.component';
import { OrganisationPageComponent } from './workspace/organisation-page.component';
import { AssetModelsComponent } from './workspace/asset-models.component';
import { PlantLayoutComponent } from './workspace/plant-layout.component';
import { PlantPlanComponent } from './workspace/plant-plan.component';
import { DeleteRecordComponent } from './workspace/delete-record.component';
import { BackgroundTasksComponent } from './shared/background-tasks.component';
import { AssetFormPageComponent } from './workspace/asset-form-page.component';
import { ClientFormPageComponent } from './workspace/client-form-page.component';
import { InviteDialogComponent } from './workspace/invite-dialog.component';
import { WelcomeComponent } from './workspace/welcome.component';
import { DataMapComponent } from './workspace/data-map.component';
import { AssetTagsComponent } from './workspace/asset-tags.component';
import { SeverityChartComponent } from './workspace/severity-chart.component';
import { PanelComponent } from './shared/panel.component';
import { TagPickerComponent } from './shared/tag-picker.component';
import { PortfolioComponent } from './workspace/portfolio.component';
import { Model3dComponent } from './workspace/model-3d.component';
import { AssessComponent } from './workspace/assess.component';
import { AssetTimelineComponent } from './workspace/asset-timeline.component';
import { AssetWorkspaceComponent } from './workspace/asset-workspace.component';
import { AdminShellComponent } from './workspace/admin-shell.component';
import { AssetOverviewComponent } from './workspace/asset-overview.component';
import { AssetActivitiesComponent } from './workspace/asset-activities.component';
import { InspectionWorkspaceComponent } from './workspace/inspection-workspace.component';

import { KonvaModule } from './konva/konva.module';
import { AppRoutingModule } from './app-routing.module';
import { AppComponent } from './app.component';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { DashboardComponent } from './dashboard/dashboard.component';
import { AuthInterceptor } from './auth.interceptor';
import { MembersComponent } from './members/members.component';
import { NgbModule } from '@ng-bootstrap/ng-bootstrap';
import { MemberAddDialogComponent } from './member-add-dialog/member-add-dialog.component';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { TagsComponent } from './tags/tags.component';
import { TagAddDialogComponent } from './tag-add-dialog/tag-add-dialog.component';
import { MatMenuModule } from '@angular/material/menu';
import { ReportsComponent } from './reports/reports.component';
import { MatSliderModule } from '@angular/material/slider';
import { TreeModule } from '@ali-hm/angular-tree-component';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { DragDropModule } from '@angular/cdk/drag-drop';
import { MatRadioModule } from '@angular/material/radio';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { MatTabsModule } from '@angular/material/tabs';
import { MatSort, MatSortModule} from '@angular/material/sort';
import { MatAutocompleteModule} from '@angular/material/autocomplete';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatFormFieldModule } from '@angular/material/form-field';
import { DragToSelectModule } from 'ngx-drag-to-select';
import { InfiniteScrollModule } from 'ngx-infinite-scroll';
import { NarrationBottomSheetComponent } from './tagging/narration-bottom-sheet/narration-bottom-sheet.component';
import { UserProfileComponent } from './user-profile/user-profile.component';
import { ToastrModule, ToastrService } from 'ngx-toastr';
import { DdToastComponent } from './shared/dd-toast.component';
import { DdToastrService } from './shared/dd-toastr.service';
import { AddEditScopeComponent } from './add-edit-scope/add-edit-scope.component';
import { PdfViewerModule } from 'ng2-pdf-viewer';
import { AssetSidebarComponent } from './shared/asset-sidebar/asset-sidebar.component';
import { NgxSkeletonLoaderModule } from 'ngx-skeleton-loader';
import { VideoModalComponent } from './video-modal/video-modal.component';
//import { StlModelViewerModule } from 'angular-stl-model-viewer';
import { ClipboardModule } from '@angular/cdk/clipboard';
import { LinkImagesComponent } from './link-images/link-images.component';
import { ImageModalComponent } from './image-modal/image-modal.component';
import { BaseModelComponent } from './base-model/base-model.component';
import { BaseImageModelComponent } from './base-image-model/base-image-model.component';
import { TermsComponent } from './terms/terms.component';
import { DragulaModule } from 'ng2-dragula';
//import { AssetSummaryComponent } from './asset-summary/asset-summary.component';
import { DxfLayersComponent } from './dxf-layers/dxf-layers.component';
import { CommonModule } from '@angular/common';
import { BoundingBoxComponent } from './bounding-box/bounding-box.component';
import { LogFileComponent } from './log-file/log-file.component';
//import { SeverityDetailComponent } from './shared/severity-detail/severity-detail.component';
import { CKEditorComponent } from './ckeditor/ckeditor.component';
import { DailyTabComponent } from './daily-reports/daily-tab.component';
import { DailyReportPageComponent } from './daily-reports/daily-report-page.component';
import { EvidencePanelComponent } from './shared/evidence-panel.component';
import { ReviewWorkspaceComponent } from './review/review-workspace.component';
import { ReviewNavigatorComponent } from './review/review-navigator.component';
import { ImageViewerComponent } from './review/image-viewer.component';
import { LayoutBarComponent } from './review/layout-bar.component';
import { UploadCheckDialogComponent } from './review/upload-check-dialog.component';
import { UploadSortDialogComponent } from './review/upload-sort-dialog.component';
import { PlantMapComponent } from './workspace/plant-map.component';
import { ModuleCardComponent } from './workspace/module-card.component';
import { PlantNamingComponent } from './workspace/plant-naming.component';
import { VideoPlayerComponent } from './review/video-player.component';
import { ScanSummaryDialogComponent } from './review/scan-summary-dialog.component';
import { ComparePageComponent } from './compare/compare-page.component';
import { AssetCompareComponent } from './compare/asset-compare.component';
import { DefectHistoryComponent } from './compare/defect-history.component';
import { FindingPanelComponent } from './review/finding-panel.component';
import { TagTimelineComponent } from './review/tag-timeline.component';
import { ReviewRedirectComponent } from './review/review-redirect.component';
import { CommentsComponent } from './activity/comments.component';
import { HistoryComponent } from './activity/history.component';
import { NotificationsBellComponent } from './activity/notifications-bell.component';
import { ActivityPageComponent } from './activity/activity-page.component';
import { DataSetActivityDialogComponent } from './activity/dataset-activity-dialog.component';
import { EmailTemplateComponent } from './daily-reports/email-template/email-template.component';
import { MatChipsModule } from '@angular/material/chips';

@NgModule({ declarations: [
        AdminShellComponent,
        AuthCallbackComponent,
        JoinComponent,
        SetupComponent,
        InstallChecksComponent,
        SetupGuideComponent,
        TourComponent,
        WorkPanelComponent,
        AssetInviteComponent,
        AccountSecurityComponent,
        OperatorComponent,
        ProcessingCardComponent,
        LlmCardComponent,
        PublishedStandardsCardComponent,
        LegalCardComponent,
        PersonalDataCardComponent,
        MapsCardComponent,
        LicenceCardComponent,
        SupportCardComponent,
        ApiLimitsCardComponent,
        OrgAccessComponent,
        ClassModulesComponent,
        CrumbsComponent,
        IndustryTabsComponent,
        PacksPageComponent,
        AssetScheduleComponent,
        SchedulePageComponent,
        AssetLifelineComponent,
        AssetTrendsComponent,
        LimitsPageComponent,
        PlantTrendCardComponent,
        AssetPlantTrendsComponent,
        AssetTagTrendsComponent,
        ClientStandardsComponent,
        PlaceProfilesComponent,
        PlacePickerComponent,
        OrgEngagementsComponent,
        OrgManagedComponent,
        OrgAccountabilityComponent,
        OrgQualificationsComponent,
        OrgSsoComponent,
        OrgSecurityComponent,
        OrgServiceAccountsComponent,
        OrgWebhooksComponent,
        OrgNetworksComponent,
        OrgAuditComponent,
        OrgDataExportComponent,
        TurbineModelComponent,
        AssetStructureComponent,
        BladePhotosComponent,
        SchematicSurfaceComponent,
        AiAdminPageComponent,
        ProgressionAlertsComponent,
        AiMethodsComponent,
        OrgHandoversComponent,
        InspectionSealComponent,
        BreadcrumbComponent,
        EntityCardsComponent,
        HomeComponent,
        HomeOverviewComponent,
        AssetConditionsComponent,
        OrgEnvironmentComponent,
        OrgWeatherProviderComponent,
        EventAlertsComponent,
        SensorAlarmsComponent,
        SectionTabsComponent,
        WeatherWearComponent,
        TagThicknessComponent,
        WeatherWearPageComponent,
        SensorFeedsPageComponent,
        AssetOperationsComponent,
        AssetChannelsComponent,
        ForecastWindowsComponent,
        AssetSensorsComponent,
        TagSensorsComponent,
        EnvironmentCardComponent,
        ClientPageComponent,
        SitePageComponent,
        SiteFormPageComponent,
        ProfilesPageComponent,
        EquipmentPageComponent,
        ReportTemplatesPageComponent,
        InspectionTemplateComponent,
        FindingsExportDialogComponent,
        ContentBlocksPageComponent,
        BrandKitsPageComponent,
        TemplateEditorComponent,
        HtmlReportPageComponent,
        ReportCoverComponent,
        VerifyPageComponent,
        BlockListComponent,
        BlockPropsComponent,
        EditorTourComponent,
        TemplateWizardComponent,
        BrandPanelComponent,
        RichTextComponent,
        PlaceholderTargetDirective,
        ProfilePageComponent,
        InspectionFormPageComponent,
        OrganisationPageComponent,
        AssetModelsComponent,
        PlantLayoutComponent,
        PlantPlanComponent,
        DeleteRecordComponent,
        BackgroundTasksComponent,
        AssetFormPageComponent,
        ClientFormPageComponent,
        InviteDialogComponent,
        WelcomeComponent,
        DataMapComponent,
        AssetTagsComponent,
        SeverityChartComponent,
        PanelComponent,
        AssetCompareComponent,
        PortfolioComponent,
        Model3dComponent,
        AssessComponent,
        AssetTimelineComponent,
        AssetWorkspaceComponent,
        AssetOverviewComponent,
        AssetActivitiesComponent,
        InspectionWorkspaceComponent,
        AppComponent,
        DashboardComponent,
        MembersComponent,
        MemberAddDialogComponent,
        TagsComponent,
        TagAddDialogComponent,
        ReportsComponent,
        NarrationBottomSheetComponent,
        UserProfileComponent,
        AddEditScopeComponent,
        AssetSidebarComponent,
        VideoModalComponent,
        LinkImagesComponent,
        ImageModalComponent,
        BaseModelComponent,
        BaseImageModelComponent,
        TermsComponent,
        // AssetSummaryComponent,
        DxfLayersComponent,
        BoundingBoxComponent,
        LogFileComponent,
        //SeverityDetailComponent,
        CKEditorComponent,
        DailyTabComponent,
        DailyReportPageComponent,
        EvidencePanelComponent,
        ReviewWorkspaceComponent,
        ReviewNavigatorComponent,
        ImageViewerComponent,
        LayoutBarComponent,
        UploadCheckDialogComponent,
        UploadSortDialogComponent,
        PlantMapComponent, ModuleCardComponent, PlantNamingComponent,
        VideoPlayerComponent,
        ScanSummaryDialogComponent,
        ComparePageComponent,
        DefectHistoryComponent,
        FindingPanelComponent,
        TagTimelineComponent,
        ReviewRedirectComponent,
        CommentsComponent,
        HistoryComponent,
        NotificationsBellComponent,
        ActivityPageComponent,
        DataSetActivityDialogComponent,
        EmailTemplateComponent,
        //  StlModelViewerModule
    ],
    schemas: [NO_ERRORS_SCHEMA, CUSTOM_ELEMENTS_SCHEMA],
    bootstrap: [AppComponent], imports: [UpsellComponent, DataLayersComponent, 
        MailSettingsComponent,
        TagPickerComponent,
        HelpPanelComponent,
        EmptyStateComponent,
        FirstStepsComponent,
        CommonModule,
        BrowserModule,
        FormsModule,
        AppRoutingModule,
        BrowserAnimationsModule,
        KonvaModule,
        MatDialogModule,
        MatButtonModule,
        MatCardModule,
        MatIconModule,
        MatProgressBarModule,
        MatInputModule,
        MatFormFieldModule,
        MatDatepickerModule,
        MatNativeDateModule,
        MatSelectModule,
        MatProgressSpinnerModule,
        ProgressButtonComponent,
        ConfirmDialogComponent,
        MatTreeModule,
        MatListModule,
        MatAutocompleteModule,
        MatBadgeModule,
        MatBottomSheetModule,
        MatCheckboxModule,
        MatMenuModule,
        MatTabsModule,
        MatSortModule,
        NgbModule,
        ReactiveFormsModule,
        MatSliderModule,
        MatSlideToggleModule,
        MatSnackBarModule,
        MatRadioModule,
        MatSidenavModule,
        MatButtonToggleModule,
        ScrollingModule,
        MatTooltipModule,
        MatExpansionModule,
        TreeModule,
        DragDropModule,
        DragToSelectModule.forRoot(),
        InfiniteScrollModule,
        // pop-up messages in the platform's look (shared/dd-toast.component.ts): bottom right, newest at the bottom, at most
        // four, a faint line showing time running out (paused under the pointer)
        ToastrModule.forRoot({ toastComponent: DdToastComponent, positionClass: 'toast-bottom-right', newestOnTop: false, maxOpened: 4,
                               autoDismiss: true, timeOut: 5000, extendedTimeOut: 2000, progressBar: true, closeButton: true, easeTime: 180 }),
        PdfViewerModule,
        NgxSkeletonLoaderModule.forRoot(),
        ClipboardModule,
        DragulaModule.forRoot(),
        MatChipsModule], providers: [
        { provide: ToastrService, useClass: DdToastrService },          // each kind of pop-up's timing (shared/dd-toastr.service.ts)
        // where maps come from on this installation (Operator › Installation › Maps), read before the first map shows;
        // never holds the app up for more than two seconds
        { provide: APP_INITIALIZER, multi: true, deps: [BackendService], useFactory: (b: BackendService) => () => Promise.race([
            b.platformApi.operator.maps().then(applyMapSettings).catch(() => null), new Promise(r => setTimeout(r, 2000))]) },
        {
            provide: HTTP_INTERCEPTORS,
            useClass: AuthInterceptor,
            multi: true,
        },
        MatSort,
        // Material's newer components keep the app's look: outlined form fields with no reserved hint space, tabs at
        // their own width
        { provide: MAT_FORM_FIELD_DEFAULT_OPTIONS, useValue: { appearance: 'outline', subscriptSizing: 'dynamic' } },
        { provide: MAT_TABS_CONFIG, useValue: { stretchTabs: false } },
        // no check marks on the chosen toggle or option (newer Material shows them)
        { provide: MAT_BUTTON_TOGGLE_DEFAULT_OPTIONS, useValue: { hideSingleSelectionIndicator: true, hideMultipleSelectionIndicator: true } },
        { provide: MAT_SELECT_CONFIG, useValue: { hideSingleSelectionIndicator: true } },
        provideHttpClient(withXhr(), withInterceptorsFromDi()),
    ] })
export class AppModule { }