import { Component, EventEmitter, Input, OnChanges, OnDestroy, Output, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { combineLatest, of, Subject, Subscription } from 'rxjs';
import { switchMap, takeUntil } from 'rxjs/operators';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';

/**
 * Tags and links of one image, snapshot, video frame or video (its evidence record, functions/src/evidence.ts):
 * which tags it is at (add, remove, open the tag on the asset's model or drawing), its narration, the findings
 * marked on it and their tags, what it was taken from and the snapshots or frames taken from it.
 */
@Component({
    selector: 'app-evidence-panel',
    template: `
    <aside class="ev" [class.ev--embedded]="embedded" aria-label="Tags and links">
      @if (!embedded) {
        <div class="ev__head">
          <h2>Tags and links</h2>
          <button mat-icon-button (click)="closed.emit()" aria-label="Close"><mat-icon>close</mat-icon></button>
        </div>
      }
      @if (loaded && !e) {
        <p class="ev__muted">Not available: this {{ collection === 'videos' ? 'video' : 'image' }}'s inspection isn't part of an asset, or it is still being processed.</p>
      }
      @if (e) {
        @if (!embedded) {
          <div class="ev__meta">
            <b>{{ kindLabel }}</b>
            @if (e.capturedAt?.toDate) {
              <span> · {{ e.capturedAt.toDate() | date:'d MMM yyyy, HH:mm' }}</span>
            }
            @if (e.device?.model) {
              <span> · {{ e.device.make }} {{ e.device.model }}</span>
            }
            @if (parent) {
              <div class="ev__parent">
                {{ e.kind === 'frame' ? 'Frame at ' + clock(e.frameTime) + ' of' : 'Snapshot of' }}
                @if (parent.source.collection === 'images') {
                  <a (click)="open(parent)">{{ parent.title }}</a>
                }
                @if (parent.source.collection !== 'images') {
                  <span>{{ parent.title }}</span>
                }
              </div>
            }
          </div>
        }
        <h3>Tags</h3>
        @if (!tagsOf(e).length) {
          <p class="ev__muted">Not at any tag yet.</p>
        }
        <div class="ev__chips">
          @for (t of tagsOf(e); track t) {
            <span class="chip">
              <a (click)="showTag(t)" [title]="'Open ' + t.name + ' on the ' + surfaceWord(t)">{{ t.name }}</a>
              @if (canEdit) {
                <button (click)="unlink(e, t)" [attr.aria-label]="'Remove ' + t.name" title="Remove"><mat-icon>close</mat-icon></button>
              }
            </span>
          }
        </div>
        @if (canEdit) {
          <div class="ev__add">
            <!-- the asset's tag tree, searchable; those it is at already greyed (shared/tag-picker) -->
            <app-tag-picker [tags]="tags" [action]="true" placeholder="Add a tag…" [exclude]="e.tagIds || []" (picked)="linkId(e, $event)" data-part="evidence-add-tag"></app-tag-picker>
          </div>
        }
        @if (canEdit && !tags.length) {
          <p class="ev__muted">This asset has no tags yet: add them on its Tags page.</p>
        }
        @if (e.tagIds?.length) {
          <!-- the UT readings at the CMLs this photo is at (the CML links step) -->
          <app-tag-thickness [assetId]="e.assetId" [tagIds]="e.tagIds" [projectId]="e.projectId" title="UT at this photo's place"></app-tag-thickness>
        }
        <h3>Narration</h3>
        @if (collection === 'images') {
          @if (e.narration?.text) {
            <p class="ev__text">{{ e.narration.text }}</p>
          }
          @if (e.narration?.byName) {
            <p class="ev__muted">By {{ e.narration.byName }}</p>
          }
          @if (!e.narration?.text) {
            <p class="ev__muted">None yet.</p>
          }
          <button mat-stroked-button color="primary" (click)="editNarration.emit()">{{ e.narration?.text ? 'Edit narration' : 'Add narration' }}</button>
        }
        @if (collection === 'videos') {
          <textarea class="form-control input-field" rows="4" [(ngModel)]="narration" [readonly]="!canEdit" aria-label="Narration"
          placeholder="What this video shows, for people reviewing it"></textarea>
          <div class="ev__row">
            @if (e.narration?.byName) {
              <span class="ev__muted">By {{ e.narration.byName }}</span>
            }
            @if (canEdit) {
              <button mat-stroked-button color="primary" [disabled]="narration === (e.narration?.text || '')" (click)="saveNarration(e)">Save</button>
            }
          </div>
        }
        @if (collection === 'images' && !embedded) {
          <h3>{{ org.terms.finding.plural }} on it</h3>
          @if (!findings.length) {
            <p class="ev__muted">None marked.</p>
          }
          @for (f of findings; track f) {
            <div class="ev__finding">
              <div><b>{{ f.defectClass }}</b> <span class="ev__muted">{{ f.severityLabel || 'Severity not set' }}</span></div>
              <div class="ev__chips">
                @for (t of findingTags(f); track t) {
                  <span class="chip chip--small">
                    <a (click)="showTag(t)">{{ t.name }}</a>
                    @if (canEdit) {
                      <button (click)="unlinkFinding(f, t)" [attr.aria-label]="'Remove ' + t.name + ' from ' + f.defectClass" title="Remove"><mat-icon>close</mat-icon></button>
                    }
                  </span>
                }
                @if (!findingTags(f).length) {
                  <span class="ev__muted">No tag</span>
                }
                @if (canEdit) {
                  <app-tag-picker class="ev__fpick" [tags]="tags" [action]="true" placeholder="+ tag" [exclude]="f.assetTagIds || []" (picked)="linkFinding(f, $event)"></app-tag-picker>
                }
              </div>
            </div>
          }
        }
        @if (children.length) {
          <h3>{{ collection === 'videos' ? 'Frames captured' : 'Snapshots' }}</h3>
          @for (c of children; track c) {
            <a class="ev__child" (click)="open(c)">
              @if (c.thumbUrl) {
                <img [src]="c.thumbUrl" alt="">
              }
              <span>{{ c.kind === 'frame' ? clock(c.frameTime) : c.title }}@if (tagsOf(c).length) {
                <span class="ev__muted"> · {{ names(tagsOf(c)) }}</span>
              }</span>
            </a>
          }
        }
      }
    </aside>`,
    styles: [`
    .ev { background: var(--dd-surface); border-left: 1px solid var(--dd-line); height: 100%; overflow: auto; padding: 8px 16px 24px; font-size: 0.86rem; font-family: var(--dd-font); }
    .ev--embedded { border-left: none; padding: 0; height: auto; overflow: visible; }
    .ev__head { display: flex; align-items: center; justify-content: space-between; }
    .ev__head h2 { font-size: 0.95rem; font-weight: 600; margin: 0; }
    h3 { font-size: 0.76rem; font-weight: 600; text-transform: uppercase; color: var(--dd-ink-2); margin: 16px 0 6px; }
    .ev__meta { color: var(--dd-ink); } .ev__parent { margin-top: 4px; }
    .ev__muted { color: var(--dd-ink-2); font-size: 0.8rem; margin: 0; }
    .ev__text { white-space: pre-wrap; margin: 0 0 4px; }
    .ev__chips { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .chip { display: inline-flex; align-items: center; gap: 2px; background: var(--dd-primary-soft); color: var(--dd-primary-hover); border-radius: 14px; padding: 2px 4px 2px 10px; }
    .chip a { color: var(--dd-primary-hover); cursor: pointer; } .chip a:hover { text-decoration: underline; }
    .chip button { border: none; background: none; padding: 0; line-height: 0; color: var(--dd-primary-hover); cursor: pointer; }
    .chip mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .chip--small { font-size: 0.78rem; }
    .ev__add { margin-top: 8px; } .ev__add input { width: 100%; }
    .ev__row { display: flex; align-items: center; justify-content: space-between; margin-top: 6px; }
    .ev__finding { border-top: 1px solid var(--dd-line); padding: 6px 0; display: flex; flex-direction: column; gap: 4px; }
    .ev__select { border: 1px dashed var(--dd-line); border-radius: 12px; color: var(--dd-primary); background: var(--dd-surface); font-size: 0.78rem; padding: 1px 4px; }
    .ev__child { display: flex; align-items: center; gap: 8px; padding: 4px 0; cursor: pointer; color: var(--dd-ink); }
    .ev__child img { width: 56px; height: 40px; object-fit: cover; border-radius: 3px; }
    a { cursor: pointer; color: var(--dd-primary); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class EvidencePanelComponent implements OnChanges, OnDestroy {
  @Input() collection: 'images' | 'videos' = 'images';
  @Input() sourceId: string;
  /** Inside the review workspace's panel: no header, details or findings (the workspace shows them). */
  @Input() embedded = false;
  @Output() closed = new EventEmitter<void>();
  @Output() editNarration = new EventEmitter<void>();
  /** The panel opened another page (a dialog around it may want to close). */
  @Output() navigated = new EventEmitter<void>();
  /** Embedded: open a related item (snapshot, frame, original) in the page instead of going to the classic canvas. */
  @Output() openItem = new EventEmitter<any>();

  e: any = null;
  parent: any = null;
  children: any[] = [];
  findings: any[] = [];
  tags: any[] = [];
  loaded = false;
  query = '';
  narration = '';
  private sub: Subscription;
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, public org: OrgContextService, private router: Router, private toastr: ToastrService) { }

  get canEdit(): boolean { return this.org.canEdit; }
  blank = () => '';

  ngOnChanges(): void {
    this.sub?.unsubscribe();
    this.loaded = false;
    if (!this.sourceId) { return; }
    this.sub = this.backend.getEvidence$(this.collection, this.sourceId).pipe(
      switchMap(e => !e ? of([null, null, [], [], []]) : combineLatest([
        of(e),
        e.parentId ? this.backend.getEvidence$(e.parentId.startsWith('videos_') ? 'videos' : 'images', e.parentId.split('_').slice(1).join('_')) : of(null),
        this.backend.getChildEvidence$(e.assetId, e.id),
        this.collection === 'images' ? this.backend.getImageFindings$(e.assetId, this.sourceId) : of([]),
        this.backend.getAssetTags(e.assetId),
      ])),
      takeUntil(this.destroy$),
    ).subscribe(([e, parent, children, findings, tags]: any) => {
      const narrationChanged = (e?.narration?.text || '') !== (this.e?.narration?.text || '');
      this.e = e; this.parent = parent; this.findings = findings || []; this.tags = tags || [];
      this.children = (children || []).sort((a, b) => (a.frameTime ?? 0) - (b.frameTime ?? 0) || String(a.title).localeCompare(String(b.title)));
      if (narrationChanged || !this.loaded) { this.narration = e?.narration?.text || ''; }
      this.loaded = true;
    });
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); this.destroy$.next(); this.destroy$.complete(); }

  get kindLabel(): string {
    return { image: 'Image', snapshot: 'Snapshot', frame: 'Video frame', video: 'Video' }[this.e?.kind] || 'Image';
  }

  private byId(ids: string[]): any[] {
    return (ids || []).map(id => this.tags.find(t => t.id === id)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  tagsOf(e: any): any[] { return this.byId(e?.tagIds); }
  /** A tag chosen in the tree (by its id). */
  linkId(e: any, id: string): void { const t = this.tags.find(x => x.id === id); if (t) { this.link(e, t); } }
  findingTags(f: any): any[] { return this.byId(f.assetTagIds); }
  names(tags: any[]): string { return tags.map(t => t.name).join(', '); }

  options(e: any, q: string): any[] {
    const s = String(q || '').trim().toLowerCase();
    return this.tags.filter(t => !(e.tagIds || []).includes(t.id) && (!s || t.name.toLowerCase().includes(s) || String(t.code || '').toLowerCase().includes(s)))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).slice(0, 50);
  }

  findingOptions(f: any): any[] {
    return this.tags.filter(t => !(f.assetTagIds || []).includes(t.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  link(e: any, t: any): void {
    if (!t?.id) { return; }
    this.backend.linkEvidenceToTag(e, t.id).catch(err => this.toastr.error('', err?.message || 'Could not add the tag'));
  }

  unlink(e: any, t: any): void {
    this.backend.unlinkEvidenceFromTag(e, t.id).catch(err => this.toastr.error('', err?.message || 'Could not remove the tag'));
  }

  linkFinding(f: any, tagId: string): void {
    if (tagId) { this.backend.linkFindingToTag(f, tagId).catch(err => this.toastr.error('', err?.message || 'Could not add the tag')); }
  }

  unlinkFinding(f: any, t: any): void {
    this.backend.unlinkFindingFromTag(f, t.id).catch(err => this.toastr.error('', err?.message || 'Could not remove the tag'));
  }

  saveNarration(e: any): void {
    this.backend.setVideoNarration(e, this.narration).then(() => this.toastr.success('', 'Narration saved'))
      .catch(err => this.toastr.error('', err?.message || 'Could not save'));
  }

  /** 3D model when the tag is placed on one, else the drawing. */
  surfaceWord(t: any): string { return (t.placements || []).some((p: any) => p.refType === 'model') ? '3D model' : 'drawing'; }

  showTag(t: any): void {
    const surface = (t.placements || []).some((p: any) => p.refType === 'model') ? '3d' : '2d';
    this.navigated.emit();
    this.router.navigate(['/dashboard/assets', this.e.assetId, 'tags'], { queryParams: { tag: t.id, surface } });
  }

  open(item: any): void {
    if (this.embedded) { this.openItem.emit(item); return; }
    if (item.source.collection !== 'images') { return; }
    this.navigated.emit();
    this.router.navigate(['/dashboard/projects', item.projectId, 'review'], { queryParams: { item: item.id } });
  }

  clock(s: number): string {
    const n = Math.max(0, Math.round(Number(s) || 0));
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
  }
}
