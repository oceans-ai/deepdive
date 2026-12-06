import { Component, ElementRef, Input, OnChanges, OnDestroy, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { ActivityService, ActivityTarget } from './activity.service';

/**
 * Comments on a finding, image, video, data set or the inspection: threads with replies, @mentions of the inspection's
 * and organisation's people (they are notified), resolving and reopening, editing and deleting one's own.
 */
@Component({
    selector: 'app-comments',
    template: `
    <div class="cm">
      @if (loaded && !threads.length) {
        <p class="muted">No comments yet.</p>
      }
      @if (resolvedCount) {
        <label class="show-resolved">
          <input type="checkbox" [(ngModel)]="showResolved"> Show {{ resolvedCount }} resolved
        </label>
      }
      @for (t of shownThreads; track t) {
        <div class="thread" [class.resolved]="t.root.resolved">
          <ng-container *ngTemplateOutlet="one; context: { c: t.root }"></ng-container>
          <div class="replies">
            @for (r of t.replies; track r) {
              <ng-container *ngTemplateOutlet="one; context: { c: r }"></ng-container>
            }
          </div>
          <div class="thread__actions">
            <button class="link" (click)="replyTo = t.root.id; draft = ''">Reply</button>
            <button class="link" (click)="resolve(t.root, !t.root.resolved)">{{ t.root.resolved ? 'Reopen' : 'Resolve' }}</button>
            @if (t.root.resolved && t.root.resolvedByName) {
              <span class="muted">Resolved by {{ t.root.resolvedByName }}</span>
            }
          </div>
          @if (replyTo === t.root.id) {
            <ng-container *ngTemplateOutlet="composer; context: { parent: t.root.id }"></ng-container>
          }
        </div>
      }
      @if (!replyTo && !editing) {
        <ng-container *ngTemplateOutlet="composer; context: { parent: null }"></ng-container>
      }
    </div>
    
    <ng-template #one let-c="c">
      <div class="c">
        <div class="c__head"><b>{{ c.authorName }}</b> <span class="muted">{{ c.createdAt?.toDate ? (c.createdAt.toDate() | date:'d MMM, HH:mm') : 'now' }}{{ c.editedAt ? ' · edited' : '' }}</span>
        <span class="spacer"></span>
        @if (c.authorId === uid && editing !== c.id) {
          <button class="link" (click)="startEdit(c)">Edit</button><button class="link" (click)="remove(c)">Delete</button>
        }
      </div>
      @if (editing !== c.id) {
        <div class="c__text" [innerHTML]="html(c)"></div>
      }
      @if (editing === c.id) {
        <ng-container *ngTemplateOutlet="composer; context: { parent: c.parentId, edit: c }"></ng-container>
      }
    </div>
    </ng-template>
    
    <ng-template #composer let-parent="parent" let-edit="edit">
      <div class="composer">
        <textarea #box class="form-control input-field" rows="2" [(ngModel)]="draft" (input)="typed(box)" (keydown)="keys($event, parent, edit)"
        [placeholder]="edit ? '' : parent ? 'Reply… (@ to mention someone)' : 'Comment… (@ to mention someone)'" aria-label="Comment"></textarea>
        @if (suggestions.length) {
          <div class="suggest">
            @for (p of suggestions; track p; let i = $index) {
              <button type="button" [class.on]="i === active" (mousedown)="$event.preventDefault(); pick(p, box)">{{ p.name }}</button>
            }
          </div>
        }
        <div class="composer__actions">
          @if (parent || edit) {
            <button mat-button (click)="cancel()">Cancel</button>
          }
          <button mat-flat-button class="send" [disabled]="!draft.trim() || sending" (click)="send(parent, edit)">{{ edit ? 'Save' : parent ? 'Reply' : 'Comment' }}</button>
        </div>
      </div>
    </ng-template>`,
    styles: [`
    .cm { font-size: 0.84rem; font-family: var(--dd-font); }
    .muted { color: var(--dd-ink-2); font-size: 0.78rem; margin: 0; }
    .show-resolved { display: flex; align-items: center; gap: 4px; font-size: 0.78rem; color: var(--dd-ink-2); margin: 0 0 6px; }
    .thread { border-top: 1px solid var(--dd-line); padding: 8px 0; } .thread.resolved { opacity: 0.65; }
    .replies { margin-left: 14px; border-left: 2px solid var(--dd-line); padding-left: 8px; }
    .c { padding: 2px 0 4px; } .c__head { display: flex; align-items: center; gap: 4px; } .spacer { flex: 1; }
    .c__text { white-space: pre-wrap; word-break: break-word; } ::ng-deep .mention { color: var(--dd-primary-hover); font-weight: 600; }
    .thread__actions { display: flex; align-items: center; gap: 8px; margin-top: 2px; }
    .link { border: none; background: none; color: var(--dd-primary); padding: 0 2px; font-size: 0.76rem; }
    .composer { position: relative; margin-top: 8px; } .composer textarea { width: 100%; }
    .composer__actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 4px; }
    .send { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); line-height: 30px; } .send[disabled] { background: var(--dd-raised); }
    .suggest { position: absolute; z-index: 5; left: 0; right: 0; background: var(--dd-surface); border: 1px solid var(--dd-line); border-radius: 4px; box-shadow: 0 4px 12px rgba(0,0,0,0.1); max-height: 180px; overflow: auto; }
    .suggest button { display: block; width: 100%; text-align: left; border: none; background: none; padding: 5px 10px; font-size: 0.82rem; }
    .suggest button.on, .suggest button:hover { background: var(--dd-primary-soft); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class CommentsComponent implements OnChanges, OnDestroy {
  @Input() project: any;
  @Input() projectId: string;
  @Input() target: ActivityTarget;

  threads: { root: any, replies: any[] }[] = [];
  loaded = false;
  showResolved = false;
  draft = '';
  replyTo: string = null;
  editing: string = null;
  sending = false;
  people: { uid: string, name: string }[] = [];
  /** The box last typed in (to suggest people once the list has loaded). */
  private lastBox: HTMLTextAreaElement | null = null;
  suggestions: { uid: string, name: string }[] = [];
  active = 0;
  private sub: Subscription;
  private peopleFor: string;

  constructor(private activity: ActivityService, private confirm: ConfirmDialog, private toastr: ToastrService) { }

  get uid(): string { return this.activity.uid; }
  get resolvedCount(): number { return this.threads.filter(t => t.root.resolved).length; }
  get shownThreads() { return this.threads.filter(t => this.showResolved || !t.root.resolved); }

  ngOnChanges(): void {
    if (!this.projectId || !this.target?.id) { return; }
    this.sub?.unsubscribe();
    this.loaded = false; this.replyTo = null; this.editing = null; this.draft = '';
    this.sub = this.activity.comments$(this.projectId, this.target.id).subscribe(list => {
      const roots = list.filter(c => !c.parentId || !list.some(p => p.id === c.parentId));
      this.threads = roots.map(r => ({ root: r, replies: list.filter(c => c.parentId === r.id) }));
      this.loaded = true;
    });
    if (this.project && this.peopleFor !== this.projectId) {
      this.peopleFor = this.projectId;
      // the @suggestions for what is already typed, when the list arrives after it (typed only runs on keystrokes)
      this.activity.people(this.project).then(p => { this.people = p; if (this.lastBox) { this.typed(this.lastBox); } });
    }
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  /** The text with @mentions highlighted (escaped first). */
  html(c: any): string {
    let s = String(c.text || '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[ch]);
    const named = this.people.filter(p => (c.mentions || []).includes(p.uid)).sort((a, b) => b.name.length - a.name.length);
    named.forEach(p => { s = s.split('@' + p.name).join(`<span class="mention">@${p.name}</span>`); });
    return s;
  }

  /** Suggest people while an @word is being typed. */
  typed(box: HTMLTextAreaElement): void {
    this.lastBox = box;
    const before = box.value.slice(0, box.selectionStart);
    const m = /(^|\s)@([^@\n]{0,30})$/.exec(before);
    const q = m ? m[2].toLowerCase() : null;
    this.suggestions = q !== null ? this.people.filter(p => p.name.toLowerCase().includes(q) && p.uid !== this.uid).slice(0, 8) : [];
    this.active = 0;
  }

  pick(p: { uid: string, name: string }, box: HTMLTextAreaElement): void {
    const pos = box.selectionStart, before = this.draft.slice(0, pos), after = this.draft.slice(pos);
    const start = before.lastIndexOf('@');
    this.draft = before.slice(0, start) + '@' + p.name + ' ' + after;
    this.suggestions = [];
    setTimeout(() => { const at = start + p.name.length + 2; box.focus(); box.setSelectionRange(at, at); });
  }

  keys(e: KeyboardEvent, parent: string, edit: any): void {
    if (this.suggestions.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
      e.preventDefault();
      if (e.key === 'ArrowDown') { this.active = (this.active + 1) % this.suggestions.length; }
      if (e.key === 'ArrowUp') { this.active = (this.active + this.suggestions.length - 1) % this.suggestions.length; }
      if (e.key === 'Enter' || e.key === 'Tab') { this.pick(this.suggestions[this.active], e.target as HTMLTextAreaElement); }
      if (e.key === 'Escape') { this.suggestions = []; }
      return;
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.send(parent, edit); }
  }

  /** People whose @Name is still in the text. */
  private mentions(text: string): string[] { return this.people.filter(p => text.includes('@' + p.name)).map(p => p.uid); }

  send(parent: string, edit: any): void {
    const text = this.draft.trim();
    if (!text || this.sending) { return; }
    this.sending = true;
    const done: Promise<any> = edit ? this.activity.editComment(edit, text, this.mentions(text))
      : this.activity.addComment(this.project, this.projectId, this.target, text, this.mentions(text), parent);
    done.then(() => this.cancel()).catch(e => this.toastr.error('', e?.message || 'Could not save the comment')).finally(() => this.sending = false);
  }

  cancel(): void { this.draft = ''; this.replyTo = null; this.editing = null; this.suggestions = []; }

  startEdit(c: any): void { this.editing = c.id; this.replyTo = null; this.draft = c.text; }

  resolve(c: any, v: boolean): void { this.activity.setResolved(c, v).catch(e => this.toastr.error('', e?.message || 'Could not change it')); }

  remove(c: any): void {
    this.confirm.open('Delete this comment?', { trueButtonTitle: 'Delete', falseButtonTitle: 'Cancel' }).afterClosed()
      .subscribe((yes: boolean) => { if (yes) { this.activity.deleteComment(c).catch(e => this.toastr.error('', e?.message || 'Could not delete')); } });
  }
}
