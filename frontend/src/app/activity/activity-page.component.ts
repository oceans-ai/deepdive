import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { distinctUntilChanged, filter, map, switchMap, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { ActivityService, ActivityTarget } from './activity.service';

/**
 * An inspection's activity (/dashboard/projects/:projectId/activity): open comment threads (each opens what it is
 * about), comments on the inspection itself, and the history of every change.
 */
@Component({
    selector: 'app-activity-page',
    template: `
    @if (project) {
      <div class="ws-body act">
        <section class="ws-form__section">
          <h2>Open comments ({{ open.length }})</h2>
          @if (!open.length) {
            <p class="hint">No open comment threads.</p>
          }
          @for (c of open; track c) {
            <button type="button" class="open-row" (click)="go(c.target)">
              <span class="what">{{ word($safeNavigationMigration(c.target?.type)) }} {{ c.target?.label }}</span>
              <span class="txt"><b>{{ c.authorName }}:</b> {{ c.text }}</span>
              <span class="muted">{{ c.replies }} {{ c.replies === 1 ? 'reply' : 'replies' }} · {{ c.createdAt?.toDate ? (c.createdAt.toDate() | date:'d MMM, HH:mm') : 'now' }}</span>
            </button>
          }
        </section>
        <section class="ws-form__section">
          <h2>About this {{ word('inspection').toLowerCase() || 'inspection' }}</h2>
          <app-comments [project]="project" [projectId]="projectId" [target]="inspectionTarget"></app-comments>
        </section>
        <section class="ws-form__section">
          <h2>History</h2>
          <p class="hint">Every change to findings, images, data sets, classes and the inspection, recorded by the server.</p>
          <app-history [projectId]="projectId" (open)="go($event)"></app-history>
        </section>
      </div>
    }`,
    styles: [`
    .act { max-width: 980px; }
    .hint { font-size: 0.8rem; color: var(--dd-ink-2); margin: 0 0 10px; }
    .open-row { display: flex; flex-direction: column; gap: 2px; width: 100%; text-align: left; border: none; background: none; padding: 8px 4px; border-top: 1px solid var(--dd-line); font-size: 0.84rem; }
    .open-row:hover { background: var(--dd-primary-soft); } .what { color: var(--dd-primary); font-weight: 600; } .txt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .muted { color: var(--dd-ink-2); font-size: 0.76rem; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class ActivityPageComponent implements OnInit, OnDestroy {
  projectId: string;
  project: any;
  open: any[] = [];
  inspectionTarget: ActivityTarget;
  private destroy$ = new Subject<void>();

  constructor(private route: ActivatedRoute, private router: Router, private backend: BackendService, private activity: ActivityService) { }

  ngOnInit(): void {
    const id$ = this.route.parent.paramMap.pipe(map(p => p.get('projectId')), distinctUntilChanged());
    id$.pipe(switchMap(id => { this.projectId = id; return this.backend.getProjectById(id); }), filter(Boolean), takeUntil(this.destroy$))
      .subscribe((p: any) => {
        this.project = p;
        this.inspectionTarget = { type: 'inspection', id: this.projectId, label: p.name || 'Inspection' };
      });
    id$.pipe(switchMap(id => this.activity.comments$(id)), takeUntil(this.destroy$)).subscribe(list => {
      this.open = list.filter(c => !c.parentId && !c.resolved && c.target?.type !== 'inspection')
        .map(c => ({ ...c, replies: list.filter(r => r.parentId === c.id).length }))
        .sort((a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now()));
    });
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  word(t: string): string { return ({ finding: 'Finding', image: 'Image', video: 'Video', dataset: 'Data set', inspection: 'Inspection' } as any)[t] || ''; }

  /** Open what a comment or change is about in Review (a finding, image or video), or its data set's list. */
  go(t: any): void {
    if (!t) { return; }
    if (t.type === 'finding' || t.item) {
      this.router.navigate(['/dashboard/projects', this.projectId, 'review'], { queryParams: { item: t.item || null, finding: t.type === 'finding' ? t.id : null } });
    }
  }
}
