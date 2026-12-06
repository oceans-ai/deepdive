/**
 * Administration: what an organisation sets up once and changes rarely, apart from the day-to-day work (platform plan,
 * step 4: the admin/operations split). Owners, admins and standards reviewers see it in the top bar; the pages keep
 * their own checks of who may change what, so a link to one still works for anyone who may read it.
 */
import { Component, ChangeDetectionStrategy, OnDestroy } from '@angular/core';
import { Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, switchMap, takeUntil } from 'rxjs/operators';
import { OrgContextService } from '../services/org-context.service';
import { BackendService } from '../services/backend.service';
import { EquipmentService } from '../services/equipment.service';
import { calibrationState } from '../models/equipment';

/** A link; `group`: the heading it starts (the menu in groups, the user's ask 2026-11-18). */
interface AdminLink { path: string; label: string; icon: string; hint: string; group?: string; }

@Component({
  selector: 'app-admin-shell',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <div class="admin">
      <nav class="admin__nav" aria-label="Administration">
        <div class="admin__title">
          <span class="admin__eyebrow">Admin</span>
          <span class="admin__org">{{ org.organisation?.name || 'Your organisation' }}</span>
        </div>
        @for (l of links; track l.path) {
          @if (l.group) { <span class="admin__group" [attr.data-group]="l.group">{{ l.group }}</span> }
          <a class="admin__link" [routerLink]="l.path" routerLinkActive="is-active" [title]="l.hint">
            <mat-icon>{{ l.icon }}</mat-icon><span>{{ l.label }}</span>
            @if (badge(l.path); as n) {
              <span class="admin__badge" [attr.data-badge]="l.path" [title]="badgeHint(l.path, n)">{{ n }}</span>
            }
          </a>
        }
      </nav>
      <div class="admin__main"><router-outlet></router-outlet></div>
    </div>`,
  styles: [`
    .admin { display: grid; grid-template-columns: 232px minmax(0, 1fr); min-height: 100%; }
    .admin__nav { background: var(--dd-surface); border-right: 1px solid var(--dd-line); padding: 18px 10px; display: flex;
      flex-direction: column; gap: 2px; position: sticky; top: 0; align-self: start; min-height: calc(100vh - var(--dd-top-height)); }
    .admin__title { display: grid; gap: 2px; padding: 0 10px 14px; margin-bottom: 6px; border-bottom: 1px solid var(--dd-line); }
    .admin__eyebrow { font-family: var(--dd-font-display); font-size: 11.5px; font-weight: 700; letter-spacing: .12em;
      text-transform: uppercase; color: var(--dd-ink-2); }
    .admin__org { font-family: var(--dd-font-display); font-size: 17px; font-weight: 600; color: var(--dd-ink); line-height: 1.2; }
    .admin__group { font-family: var(--dd-font-display); font-size: 11px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase;
      color: var(--dd-ink-2, var(--dd-ink)); opacity: .75; padding: 14px 10px 4px; }
    .admin__group:first-of-type { padding-top: 2px; }
    .admin__link { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: var(--dd-radius-sm);
      color: var(--dd-ink); text-decoration: none; font-weight: 500; font-size: 14.5px; }
    .admin__link mat-icon { font-size: 20px; width: 20px; height: 20px; color: var(--dd-ink-2); }
    .admin__link:hover { background: var(--dd-raised); color: var(--dd-ink); }
    .admin__link.is-active { background: var(--dd-primary-soft); color: var(--dd-primary); font-weight: 600; }
    .admin__link.is-active mat-icon { color: var(--dd-primary); }
    .admin__badge { margin-left: auto; min-width: 20px; padding: 0 6px; border-radius: 10px; font-family: var(--dd-font-mono);
      font-size: 11.5px; line-height: 20px; text-align: center; background: var(--dd-watch-soft); color: var(--dd-watch); font-weight: 500; }
    .admin__main { min-width: 0; }
    @media (max-width: 900px) {
      .admin { grid-template-columns: minmax(0, 1fr); }
      .admin__nav { position: static; min-height: 0; flex-direction: row; flex-wrap: wrap; border-right: none;
        border-bottom: 1px solid var(--dd-line); padding: 10px; }
      .admin__title { display: none; }
      .admin__group { display: none; }
    }
  `],
})
export class AdminShellComponent implements OnDestroy {
  /** changes proposed from inspections, waiting for the organisation's standards reviewers */
  openProposals = 0;
  private destroy$ = new Subject<void>();
  readonly links: AdminLink[] = [
    { group: 'Organisation', path: 'organisation', label: 'Organisation', icon: 'apartment', hint: 'How you work and the kinds of assets you work with' },
    { path: 'people', label: 'People and roles', icon: 'group', hint: 'Members, roles, accountability, handovers, qualifications and engagements' },
    { path: 'security', label: 'Sign-in and security', icon: 'shield', hint: 'Company sign-in, multi-factor, sessions and service accounts' },
    { path: 'clients', label: 'Clients and sites', icon: 'domain', hint: 'The organisations and places you work for' },
    { group: 'Industry setup', path: 'packs', label: 'Industry packs', icon: 'category', hint: 'Your packs, the tools each kind of asset has, and your own measurements, standards, equipment and data sources' },
    { path: 'profiles', label: 'Standards and profiles', icon: 'rule', hint: 'How each kind of asset is inspected and reported' },
    { path: 'standard-documents', label: 'Standards documents', icon: 'menu_book', hint: 'Your procedures and clients\' specifications, read into clauses for the standards assistant' },
    { path: 'standards-values', label: 'Standards values', icon: 'verified', hint: 'Where the values judging findings come from: free defaults, or entered from your licensed copies' },
    { path: 'schedule', label: 'Inspection schedule', icon: 'event_repeat', hint: 'How often each kind of asset is inspected and maintained' },
    { path: 'limits', label: 'Measurement limits', icon: 'straighten', hint: 'The value each condition measurement must not pass, and an earlier warning' },
    { path: 'sensor-feeds', label: 'Sensors and data feeds', icon: 'sensors', hint: 'Readings from your historian, SCADA and condition monitoring: many sensors at once, mapping templates for a fleet' },
    { path: 'equipment', label: 'Equipment', icon: 'handyman', hint: 'Drones, cameras and meters, with their calibration' },
    { group: 'Reports', path: 'templates', label: 'Report templates', icon: 'article', hint: 'How reports look: cover, header and footer, sections and placeholders' },
    { path: 'blocks', label: 'Standard blocks', icon: 'library_books', hint: 'Sections written once and put into reports, for the organisation, a site or an asset' },
    { path: 'brand-kits', label: 'Brand kits', icon: 'palette', hint: 'Clients\' logos, colours and fonts, for reports made in their brand' },
    { group: 'AI', path: 'ai', label: 'AI', icon: 'auto_awesome', hint: 'Engines, your models and their training, rules and alerts, sharing' },
  ];
  constructor(public org: OrgContextService, private backend: BackendService, private equipment: EquipmentService) {
    this.backend.orgSettings$.pipe(map(o => o?.id), filter(Boolean), distinctUntilChanged(),
                                   switchMap((id: string) => this.backend.getOpenProposals$(id)), takeUntil(this.destroy$))
      .subscribe(p => this.openProposals = p.length);
  }

  /** Items in use whose calibration is out of date or due within 30 days. */
  get calibrationDue(): number {
    return this.equipment.active.filter(e => ['due-soon', 'overdue'].includes(calibrationState(e.calibration))).length;
  }

  /** What needs looking at in a section: a count, or 0 for nothing. */
  badge(path: string): number {
    return path === 'profiles' ? this.openProposals : path === 'equipment' ? this.calibrationDue : 0;
  }

  badgeHint(path: string, n: number): string {
    return path === 'profiles' ? `${n} change${n === 1 ? '' : 's'} proposed from inspections waiting for review`
      : `${n} ${n === 1 ? 'item needs' : 'items need'} calibration soon or now`;
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }
}
