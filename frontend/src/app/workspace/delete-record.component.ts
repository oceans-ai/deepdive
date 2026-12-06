import { Component, EventEmitter, Input, OnChanges, Output, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { ConfirmDialog } from '../shared/confirm-dialog';
import { BackendService } from '../services/backend.service';

/**
 * Deleting an asset or an inspection (functions/src/deletion.ts): shown to its creator and the organisation's owners
 * and admins (the function says who may), possible only while nothing has been added to it; otherwise it says, under
 * the button, what data is in the way and where it is. Afterwards it goes to `afterRoute` itself: the
 * record leaves the live lists before the reply arrives, so the page may already have removed this component.
 */
@Component({
    selector: 'app-delete-record',
    template: `
    @if (check?.mayDelete) {
      <section class="ws-form__section del">
        <h2>Delete this {{ word.toLowerCase() }}</h2>
        @if (check.canDelete) {
          <p>Nothing has been added to it yet@if (kind === 'asset' && check.inspections) {
            , and its
            {{ check.inspections }} {{ check.inspections === 1 ? inspectionWord.toLowerCase() + ' is' : inspectionWords.toLowerCase() + ' are' }} empty
            (deleted with it)
          }. {{ check.isCreator ? 'As its creator' : 'As an owner or admin of the organisation' }} you can delete it.</p>
        }
        @if (!check.canDelete) {
          <p>A {{ word.toLowerCase() }} can be deleted by its creator or an organisation owner or admin, but only while nothing has been added to it.</p>
        }
        <button mat-stroked-button type="button" class="del-btn" [disabled]="!check.canDelete || busy" (click)="remove()">
          <mat-icon>delete_outline</mat-icon> {{ busy ? 'Deleting…' : 'Delete ' + word.toLowerCase() }}</button>
          @if (!check.canDelete) {
            <div class="why">
              <p><mat-icon>info_outline</mat-icon> Disabled because this {{ word.toLowerCase() }} still holds data. Remove it first, or keep the {{ word.toLowerCase() }}:</p>
              <ul>
                @for (b of check.blockers; track b) {
                  <li>
                    <b>{{ b.text }}</b>
                    @if (b.where) {
                      <span class="where"> — {{ b.where }}</span>
                    }
                    @if (b.projectId) {
                      <a [routerLink]="['/dashboard/projects', b.projectId, 'details']"> Open it</a>
                    }
                  </li>
                }
              </ul>
            </div>
          }
        </section>
      }`,
    styles: [`
    .del p { font-size: 0.86rem; margin: 0 0 8px; }
    .del-btn { color: var(--dd-critical); border-color: #e8b4b0; } .del-btn[disabled] { color: var(--dd-ink-3); border-color: var(--dd-line); }
    .why { margin-top: 10px; background: var(--dd-raised); border-radius: 6px; padding: 8px 12px; }
    .why p { display: flex; gap: 6px; align-items: center; color: var(--dd-ink); margin: 0 0 4px; }
    .why mat-icon { font-size: 18px; width: 18px; height: 18px; color: var(--dd-ink-2); }
    .why ul { font-size: 0.84rem; margin: 0; padding-left: 20px; } .why li { margin: 3px 0; } .where { color: var(--dd-ink-2); }
    .why a { color: var(--dd-primary); margin-left: 4px; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class DeleteRecordComponent implements OnChanges {
  @Input() kind: 'asset' | 'inspection';
  @Input() id: string;
  @Input() name = '';
  @Input() word = 'Asset';
  @Input() inspectionWord = 'Inspection';
  @Input() inspectionWords = 'Inspections';
  @Input() afterRoute: any[] = ['/dashboard'];
  @Output() deleted = new EventEmitter<void>();

  check: { mayDelete: boolean, isCreator: boolean, canDelete: boolean, blockers: { text: string, where?: string, projectId?: string }[], inspections?: number } = null;
  busy = false;
  private checked = '';

  constructor(private backend: BackendService, private confirm: ConfirmDialog, private toastr: ToastrService, private router: Router) { }

  ngOnChanges(): void {
    if (!this.id || this.checked === `${this.kind}:${this.id}`) { return; }
    this.checked = `${this.kind}:${this.id}`;
    this.check = null;
    this.backend.deletionCheck(this.kind, this.id)
      .then(c => this.check = c)
      .catch(() => this.check = null);
  }

  remove(): void {
    const also = this.kind === 'asset' && this.check?.inspections ? ` Its ${this.check.inspections} empty ${this.check.inspections === 1 ? this.inspectionWord.toLowerCase() : this.inspectionWords.toLowerCase()} will be deleted too.` : '';
    this.confirm.open(`Delete the ${this.word.toLowerCase()} "${this.name}"?${also}`, { trueButtonTitle: 'Delete', falseButtonTitle: 'Cancel' })
      .afterClosed().subscribe((ok: boolean) => {
        if (!ok) { return; }
        this.busy = true;
        const done = this.kind === 'asset' ? this.backend.deleteAsset(this.id).toPromise() : this.backend.deleteInspection(this.id);
        done.then(() => { this.busy = false; this.toastr.success('', `${this.word} "${this.name}" deleted`); this.deleted.emit(); this.router.navigate(this.afterRoute); })
          .catch(e => { this.busy = false; this.toastr.error('', e?.error?.message || e?.message || 'Could not delete it'); this.checked = ''; this.ngOnChanges(); });
      });
  }
}
