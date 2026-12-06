import { Component, Input, ChangeDetectionStrategy } from '@angular/core';

export interface EntityCard {
  kicker?: string;
  title: string;
  meta: string[];
  link: any[];
}

/** A grid of cards linking to clients, sites, assets or inspections. */
@Component({
    selector: 'app-entity-cards',
    template: `
    @if (items?.length) {
      <div class="ws-cards">
        @for (item of items; track item) {
          <a class="ws-card" [routerLink]="item.link">
            @if (item.kicker) {
              <span class="ws-card__kicker">{{ item.kicker }}</span>
            }
            <span class="ws-card__title">{{ item.title }}</span>
            <span class="ws-card__meta">@for (m of item.meta; track m) {
              <span>{{ m }}</span>
            }</span>
          </a>
        }
      </div>
    }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class EntityCardsComponent {
  @Input() items: EntityCard[] = [];
}
