import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { merge, Subject } from 'rxjs';
import { filter, takeUntil } from 'rxjs/operators';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';

interface Crumb { label: string; link?: any[]; }

/** Shows where the user is: Home › (Client) › (Site) › Asset › Inspection › Image. Built from the URL. */
@Component({
    selector: 'app-breadcrumb',
    template: `
    @if (crumbs.length > 1) {
      <nav class="ws-crumbs" aria-label="Breadcrumb">
        @for (c of crumbs; track c; let last = $last) {
          @if (!last && c.link) {
            <a [routerLink]="c.link">{{ c.label }}</a>
          } @else {
            <span [class.current]="last">{{ c.label }}</span>
          }
          @if (!last) {
            <mat-icon class="sep" aria-hidden="true">chevron_right</mat-icon>
          }
        }
      </nav>
    }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class BreadcrumbComponent implements OnInit, OnDestroy {
  crumbs: Crumb[] = [];
  private destroy$ = new Subject<void>();

  constructor(private router: Router, private ui: UiService, private org: OrgContextService) { }

  ngOnInit(): void {
    merge(this.router.events.pipe(filter(e => e instanceof NavigationEnd)), this.ui.changeAssetOrProjectData$)
      .pipe(takeUntil(this.destroy$)).subscribe(() => this.build());
    this.build();
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  private build(): void {
    const parts = this.router.url.split('?')[0].split('/').filter(Boolean);
    const i = parts.indexOf('dashboard');
    const [section, id, sub, subId] = parts.slice(i + 1);
    const crumbs: Crumb[] = [{ label: 'Home', link: ['/dashboard/home'] }];

    const addAssetPath = (asset: any) => {
      if (!asset) { return; }
      const client = this.org.clientOf(asset);
      const site = this.org.siteOf(asset);
      if (this.org.isServiceProvider && client) {
        crumbs.push({ label: client.companyName, link: ['/dashboard/clients', client.id] });
      }
      if (site) { crumbs.push({ label: site.name, link: ['/dashboard/sites', site.id] }); }
      crumbs.push({ label: asset.assetName, link: ['/dashboard/assets', asset.id] });
    };

    switch (section) {
      case 'clients': {
        const client = this.ui.allCompanies.find(c => c.id === id);
        crumbs.push({ label: client?.companyName || this.org.label('client') });
        break;
      }
      case 'sites': {
        const site = this.ui.allSites.find(s => s.id === id);
        const client = this.ui.allCompanies.find(c => c.id === site?.clientId);
        if (this.org.isServiceProvider && client) {
          crumbs.push({ label: client.companyName, link: ['/dashboard/clients', client.id] });
        }
        crumbs.push({ label: site?.name || this.org.label('site') });
        break;
      }
      case 'assets': {
        if (!id) { crumbs.push({ label: `${this.org.label('asset')} details` }); break; }
        addAssetPath(this.ui.allAssets.find(a => a.id === id));
        break;
      }
      case 'projects': {
        if (!id) { break; }
        const project = this.ui.allProjects.find(p => p.id === id);
        addAssetPath(this.ui.allAssets.find(a => a.id === project?.assetId));
        crumbs.push({ label: project?.name || this.org.terms.inspection.singular, link: ['/dashboard/projects', id] });
        if (sub === 'images' && subId) { crumbs.push({ label: 'Image' }); }
        break;
      }
      case 'library': crumbs.push({ label: 'Library' }); break;
      case 'organisation': crumbs.push({ label: this.org.terms.organisation }); break;
      case 'user-profile': crumbs.push({ label: 'Profile' }); break;
    }
    // the last crumb is the current page: no link
    if (crumbs.length > 1) { delete crumbs[crumbs.length - 1].link; }
    this.crumbs = crumbs;
  }
}
