import { Component, Input, OnDestroy, OnInit, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { MatMenuTrigger } from '@angular/material/menu';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { BackendService } from '../services/backend.service';
import { ActivityService } from './activity.service';

/**
 * The bell in the header: mentions, replies, changes to findings people follow and assignments (notifications,
 * functions/src/activity.ts), with the older 3D model notices; opening one marks it read and goes to it. Also how
 * much email to get.
 */
@Component({
    selector: 'app-notifications-bell',
    template: `
    <button class="bell" #trigger="matMenuTrigger" [matMenuTriggerFor]="menu" aria-label="Notifications" matTooltip="Notifications">
      <mat-icon [matBadge]="unread ? (unread > 99 ? '99+' : unread) : null" matBadgeColor="warn" matBadgeSize="small">notifications</mat-icon>
    </button>
    <mat-menu #menu="matMenu" class="nb-menu" xPosition="before">
      <div class="nb" (click)="$event.stopPropagation()">
        <div class="nb__head"><b>Notifications</b><span class="spacer"></span>
        @if (unread) {
          <button class="link" (click)="markAll()">Mark all read</button>
        }</div>
        @if (!items.length && !legacy?.length) {
          <p class="muted">Nothing yet. You're told here when someone mentions you, replies to you,
          changes a finding you follow or assigns one to you.</p>
        }
        @for (n of items; track n) {
          <button class="nb__item" [class.unread]="!n.read" (click)="go(n)">
            <span class="nb__title">{{ n.title }}</span>
            <span class="nb__body">{{ n.body }}</span>
            <span class="muted">{{ n.createdAt?.toDate ? (n.createdAt.toDate() | date:'d MMM, HH:mm') : 'now' }}</span>
          </button>
        }
        @for (n of legacy; track n) {
          <div class="nb__item legacy" [class.unread]="!n.isRead">
            <span class="nb__body">{{ n.message }}</span>
            <span class="muted">{{ n.createdTime?.toDate ? (n.createdTime.toDate() | date:'d MMM, HH:mm') : '' }}</span>
          </div>
        }
        <div class="nb__prefs">Email me
          <select [ngModel]="pref" (ngModelChange)="setPref($event)" aria-label="Email me">
            <option value="each">for each one</option><option value="daily">a daily summary</option><option value="off">never</option>
          </select>
        </div>
      </div>
    </mat-menu>`,
    styles: [`
    .bell { border: none; background: transparent; margin: 12px 0 0 8px; color: var(--dd-ink); }
    .nb { width: 340px; max-height: 70vh; overflow: auto; font-size: 0.82rem; font-family: var(--dd-font); }
    .nb__head { display: flex; align-items: center; padding: 8px 12px; border-bottom: 1px solid var(--dd-line); } .spacer { flex: 1; }
    .link { border: none; background: none; color: var(--dd-primary); font-size: 0.78rem; }
    .muted { color: var(--dd-ink-2); font-size: 0.74rem; padding: 0; margin: 0; }
    p.muted { padding: 12px; }
    .nb__item { display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left; border: none; background: none; padding: 8px 12px; border-bottom: 1px solid var(--dd-line); }
    .nb__item:hover { background: var(--dd-primary-soft); } .nb__item.unread { background: var(--dd-primary-soft); } .nb__item.unread .nb__title { font-weight: 600; }
    .nb__body { color: var(--dd-ink); overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    .nb__prefs { display: flex; align-items: center; gap: 6px; padding: 8px 12px; color: var(--dd-ink-2); }
    .nb__prefs select { border: 1px solid var(--dd-line); border-radius: 4px; font-size: 0.8rem; padding: 2px; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class NotificationsBellComponent implements OnInit, OnDestroy {
  /** The older 3D model notices (3D_notification), still shown here. */
  @Input() legacy: any[] = [];

  @ViewChild('trigger') trigger: MatMenuTrigger;
  items: any[] = [];
  pref = 'daily';
  private subs: Subscription[] = [];

  constructor(private activity: ActivityService, private backend: BackendService, private router: Router) { }

  get unread(): number { return this.items.filter(n => !n.read).length + (this.legacy || []).filter(n => !n.isRead).length; }

  ngOnInit(): void {
    this.subs.push(this.activity.notifications$().subscribe(l => this.items = l));
    this.subs.push(this.activity.emailPreference$().subscribe(p => this.pref = p));
  }

  ngOnDestroy(): void { this.subs.forEach(s => s.unsubscribe()); }

  go(n: any): void {
    this.trigger?.closeMenu();   // clicks inside the menu don't close it (so the email choice can be changed)
    if (!n.read) { this.activity.markRead(n).catch(() => { }); }
    const r = this.activity.route(n.link);
    this.router.navigate(r.path, { queryParams: r.query });
  }

  markAll(): void {
    this.activity.markAllRead(this.items).catch(() => { });
    (this.legacy || []).filter(n => !n.isRead).forEach(n => this.backend.readNotification(n.id).catch(() => { }));
  }

  setPref(v: any): void { this.activity.setEmailPreference(v).catch(() => { }); }
}
