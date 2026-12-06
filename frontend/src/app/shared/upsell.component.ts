import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Input, OnChanges } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { BackendService } from '../services/backend.service';
import { FeaturesService } from '../services/features.service';
import { OrgContextService } from '../services/org-context.service';

/**
 * A teaser where a next-edition feature sits (the edition plan, 2026-12-01; functions/src/features.ts; docs/EDITIONS.md):
 * one short line, "<edition> · <what it does>. Ask <support contact> about upgrading.", the contact being the
 * organisation's own support contact, else the installation's (Admin › Organisation; Operator › Installation), so
 * people ask whoever runs their deepdive, never Oceans.ai. Operators (who hold the licence) read "Contact Oceans.ai
 * to upgrade", with the licence card a click away. Shown only when this installation's edition lacks the feature;
 * never to a client of the organisation (they don't buy it); dismissed once per person and feature, for good, after
 * which a plain one-line status stays ("Professional: <feature>"), so the place never goes silently empty.
 *
 *   <dd-upsell feature="weather-alerts"></dd-upsell>
 */
@Component({
  selector: 'dd-upsell',
  standalone: true,
  imports: [RouterLink, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown && dismissed) {
      <p class="up up--plain" data-part="upsell-plain" [attr.data-feature]="feature"><span class="up__badge">{{ edition }}</span><span class="up__text">{{ info.label }}</span></p>
    } @else if (shown) {
      <p class="up" data-part="upsell" [attr.data-feature]="feature" [attr.data-needs]="info.needs" role="note">
        <span class="up__badge">{{ edition }}</span>
        <span class="up__text">{{ info.teaser }}
          @if (info.notInBuild && operator) { This build of deepdive doesn't include it: the official images from Oceans.ai do. }
          @else if (info.notInBuild) { This installation's build doesn't include it: ask your operator. }
          @else if (operator) { <a routerLink="/operator" fragment="installation" data-act="upsell-licence">Contact Oceans.ai to upgrade</a>. }
          @else if (contact) { Ask <a [href]="contactHref" data-act="upsell-contact" target="_blank" rel="noopener">{{ contact.name || contact.email }}</a> about upgrading. }
          @else { Ask your operator about upgrading. }
          <a [routerLink]="['/help', info.help]" class="up__more">More</a></span>
        <button type="button" class="up__x" (click)="dismiss()" aria-label="Don't show this again" title="Don't show this again" data-act="upsell-dismiss">
          <mat-icon>close</mat-icon></button>
      </p>
    }`,
  styles: [`
    .up { display: flex; align-items: flex-start; gap: 8px; margin: 8px 0; padding: 6px 8px; font-size: .85rem; color: var(--dd-ink-2);
          border: 1px dashed var(--dd-line-strong); border-radius: var(--dd-radius-sm); background: var(--dd-surface); }
    .up__badge { flex: none; font-family: var(--dd-font-display); font-size: .68rem; font-weight: 600; letter-spacing: .05em; text-transform: uppercase;
                 color: var(--dd-primary); border: 1px solid var(--dd-primary); border-radius: 3px; padding: 0 5px; margin-top: 1px; }
    .up__text { flex: 1; } .up__text a { color: var(--dd-primary); } .up__more { margin-left: 4px; }
    .up__x { flex: none; border: 0; background: transparent; cursor: pointer; color: var(--dd-ink-3); padding: 0; line-height: 0; }
    .up__x mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .up--plain { border-style: none; background: transparent; padding: 0; }
  `],
})
export class UpsellComponent implements OnChanges {
  @Input() feature = '';
  shown = false; dismissed = false; operator = false; info: any = {}; edition = '';
  contact: { email: string | null, name: string | null, url: string | null } | null = null; contactHref = '';
  constructor(private features: FeaturesService, private org: OrgContextService, private backend: BackendService, private cdr: ChangeDetectorRef) { }

  private get key(): string { return `dd.upsell.${this.backend.getCurrentUser()?.uid || ''}.${this.feature}`; }

  ngOnChanges(): void {
    this.shown = false; this.dismissed = false;
    if (!this.feature) { return; }
    try { this.dismissed = !!localStorage.getItem(this.key); } catch { /* no storage: show it */ }
    const orgId = this.org.organisation?.id || null;
    Promise.all([this.features.of(orgId), this.features.contact(orgId)]).then(([f, c]) => {
      const i = f.features?.[this.feature];
      this.contact = c;
      this.contactHref = c?.url || (c?.email ? `mailto:${c.email}?subject=${encodeURIComponent('deepdive upgrade: ' + (i?.label || this.feature))}` : '');
      this.shown = !!i && !i.allowed && !f.client;
      this.info = i || {}; this.operator = f.operator;
      this.edition = i?.needs === 'enterprise' ? 'Enterprise' : 'Professional';
      this.cdr.markForCheck();
    });
  }

  dismiss(): void {
    try { localStorage.setItem(this.key, String(Date.now())); } catch { /* fine: hidden for this visit */ }
    this.dismissed = true; this.cdr.markForCheck();
  }
}
