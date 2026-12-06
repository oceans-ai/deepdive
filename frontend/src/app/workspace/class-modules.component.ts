import { Component, ChangeDetectionStrategy, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { OrgContextService } from '../services/org-context.service';
import { ASSET_CLASSES } from '../models/hierarchy';

/**
 * Which tools each kind of asset has switched on (the industry packs plan, P5: functions/src/packs.ts MODULES): the
 * pack's choice, which the organisation's administrators can change per kind of asset. A change saves at once;
 * switching one off hides it and stops new work in it, and nothing already recorded is removed.
 */
@Component({
  selector: 'app-class-modules',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (rows.length) {
      <h3 class="cm__title">Modules for each kind of asset</h3>
      <p class="cm__lead">The tools each kind of asset has, as its pack sets them. Switching one off hides it and stops new work in it; nothing already recorded is removed.</p>
      <div class="cm__wrap">
        <table class="cm" data-part="class-modules">
          <thead><tr><th>Kind of asset</th>
            @for (m of modules; track m.key) { <th [title]="m.summary">{{ m.name }}</th> }
            <th></th></tr></thead>
          <tbody>
            @for (r of rows; track r.id) {
              <tr [attr.data-class]="r.id">
                <td><mat-icon>{{ r.icon }}</mat-icon> {{ r.word }} <span class="cm__pack">{{ r.pack }}</span></td>
                @for (m of modules; track m.key) {
                  <td class="cm__cell">
                    <input type="checkbox" [checked]="r.on.includes(m.key)" [disabled]="!mayChange || busy === r.id || (m.needs && !r.on.includes(m.needs))"
                      [attr.data-module]="m.key" [attr.aria-label]="m.name + ' for ' + r.word" (change)="toggle(r, m.key)"
                      [title]="m.needs && !r.on.includes(m.needs) ? 'Needs ' + nameOf(m.needs) : m.summary">
                  </td>
                }
                <td class="cm__own">
                  @if (r.own) {
                    <button mat-button type="button" (click)="reset(r)" [disabled]="!mayChange || busy === r.id" data-act="pack-modules"
                      title="Back to what its pack switches on">Pack's choice</button>
                  } @else { <span class="note">As its pack</span> }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }`,
  styles: [`
    .cm__title { font-size: 0.95rem; font-weight: 600; margin: 24px 0 4px; }
    .cm__lead { font-size: 0.84rem; color: var(--dd-ink-2); margin: 0 0 8px; }
    .cm__wrap { overflow-x: auto; }
    .cm { border-collapse: collapse; width: 100%; font-size: 0.86rem; }
    .cm th { text-align: left; font-weight: 600; color: var(--dd-ink-2); padding: 6px 8px; border-bottom: 1px solid var(--dd-line); white-space: nowrap; }
    .cm td { padding: 4px 8px; border-bottom: 1px solid var(--dd-line); }
    .cm td mat-icon { font-size: 18px; width: 18px; height: 18px; vertical-align: -4px; color: var(--dd-primary); }
    .cm__pack { color: var(--dd-ink-2); font-size: 0.78rem; margin-left: 4px; }
    .cm__cell { text-align: center; }
    .cm th:not(:first-child) { text-align: center; }
    .cm__own { text-align: right; white-space: nowrap; }
    .note { color: var(--dd-ink-2); font-size: 0.8rem; }
  `],
})
export class ClassModulesComponent implements OnChanges {
  /** The organisation's saved packs (changes once they are saved). */
  @Input() packs = '';
  modules: any[] = [];
  rows: { id: string, word: string, icon: string, pack: string, on: string[], own: boolean }[] = [];
  mayChange = false;
  busy = '';

  constructor(private backend: BackendService, public org: OrgContextService, private toastr: ToastrService) { }

  ngOnChanges(): void { this.load(); }

  nameOf(key: string): string { return this.modules.find(m => m.key === key)?.name || key; }

  private load(): void {
    const orgId = this.org.organisation?.id;
    if (!orgId) { return; }
    this.backend.platformApi.packs.ofOrg(orgId).then(r => {
      this.modules = r.modules || [];
      this.mayChange = !!r.mayChange;
      const cm = r.classModules || {};
      this.rows = Object.keys(cm).map(id => {
        const c = ASSET_CLASSES.find(x => x.id === id);
        return { id, word: c?.word.plural || id, icon: c?.icon || 'category', pack: this.org.packOfClass(id)?.name || '', on: cm[id].on, own: cm[id].own };
      });
    }).catch(() => this.rows = []);
  }

  toggle(r: any, key: string): void {
    const on = r.on.includes(key) ? r.on.filter((k: string) => k !== key && this.modules.find(m => m.key === k)?.needs !== key) : [...r.on, key];
    this.save(r, on);
  }
  reset(r: any): void { this.save(r, null); }

  private save(r: any, modules: string[] | null): void {
    this.busy = r.id;
    this.backend.platformApi.packs.setModules(this.org.organisation.id, r.id, modules).then(x => {
      r.on = x.modules; r.own = x.own;
      this.org.forgetModules();
      this.toastr.success('', `${r.word}: ${x.modules.length ? x.modules.map(k => this.nameOf(k)).join(', ') : 'no modules'}`);
    }).catch(e => this.toastr.error('', e?.message || 'Could not save')).finally(() => this.busy = '');
  }
}
