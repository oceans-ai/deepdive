import { Component, ChangeDetectionStrategy, Inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';

/**
 * A report template from a few questions (the reports plan, R7: guided template building): what it is for, who reads
 * it, which sections, how it looks. The organisation's new draft opens in the editor, previewed with one of its own
 * inspections (functions/src/reports/recipes.ts templateFromAnswers).
 */
@Component({
  selector: 'app-template-wizard',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <div class="tw" data-part="wizard">
      <div class="tw__head">
        <h2>New template, step by step</h2>
        <ol class="tw__steps">@for (s of stepNames; track s; let i = $index) { <li [class.on]="step === i" [class.done]="step > i">{{ s }}</li> }</ol>
      </div>
      <div class="tw__body">
        @switch (step) {
          @case (0) {
            <h3>What is it for?</h3>
            <div class="tw__cards">
              <button type="button" class="tw__card" [class.on]="a.kind === 'inspection'" (click)="setKind('inspection')" data-wizard="kind-inspection">
                <mat-icon>description</mat-icon><b>Inspection reports</b><span>The findings of an inspection, with their pictures, for a client or the team</span></button>
              <button type="button" class="tw__card" [class.on]="a.kind === 'daily'" (click)="setKind('daily')" data-wizard="kind-daily">
                <mat-icon>today</mat-icon><b>Daily reports</b><span>What the team did each day: work, crew, safety, and where the day's findings are</span></button>
            </div>
            <h3>Who reads it?</h3>
            <div class="tw__cards">
              <button type="button" class="tw__card" [class.on]="a.audience === 'client'" (click)="setAudience('client')" data-wizard="audience-client">
                <mat-icon>business</mat-icon><b>A client</b><span>Formal: contents, the client's details, sign-off</span></button>
              <button type="button" class="tw__card" [class.on]="a.audience === 'internal'" (click)="setAudience('internal')" data-wizard="audience-internal">
                <mat-icon>groups</mat-icon><b>Our team</b><span>Shorter: the findings and the work</span></button>
            </div>
          }
          @case (1) {
            <h3>Which sections?</h3>
            <p class="hint">Chosen for {{ a.audience === 'client' ? 'a client' : 'your team' }}. You can add, move and remove any of them later in the editor.</p>
            <div class="tw__list">
              @for (r of recipes; track r.key) {
                <label class="tw__sec" [attr.data-section]="r.key">
                  <input type="checkbox" [checked]="chosen.has(r.key)" (change)="toggle(r.key)">
                  <span><b>{{ r.title }}</b><em>{{ r.description }}</em></span></label>
              }
            </div>
          }
          @case (2) {
            @if (a.kind === 'inspection') {
              <h3>The cover</h3>
              <div class="tw__cards tw__cards--4">
                @for (c of covers; track c.key) {
                  <button type="button" class="tw__card" [class.on]="a.cover === c.key" (click)="a.cover = c.key" [attr.data-wizard]="'cover-' + c.key">
                    <b>{{ c.title }}</b><span>{{ c.description }}</span></button>
                }
              </div>
            }
            <h3>Your colour</h3>
            <div class="tw__row">
              <input type="color" [(ngModel)]="a.primary" aria-label="Main colour" data-wizard="colour">
              <span class="hint">Headings, bands and table headings use it. Your logo and fonts are set in the editor's Brand tab.</span>
            </div>
            <h3>Its name</h3>
            <input class="tw__name" [(ngModel)]="a.title" placeholder="e.g. Client inspection report" aria-label="Template name" data-wizard="title">
          }
        }
      </div>
      <div class="tw__foot">
        <button mat-button (click)="ref.close()">Cancel</button>
        <span class="tw__sp"></span>
        @if (step > 0) { <button mat-button (click)="step = step - 1" data-act="wizard-back">Back</button> }
        @if (step < 2) { <button mat-flat-button color="primary" (click)="step = step + 1" [disabled]="step === 1 && !chosen.size" data-act="wizard-next">Next</button> }
        @else { <button mat-flat-button color="primary" (click)="make()" [disabled]="busy || !a.title.trim()" data-act="wizard-make"><mat-icon>auto_awesome</mat-icon> Make the template</button> }
      </div>
    </div>`,
  styles: [`
    .tw { width: min(720px, 92vw); display: flex; flex-direction: column; max-height: 86vh; }
    .tw__head { padding: 16px 20px 8px; border-bottom: 1px solid var(--dd-line); }
    .tw__head h2 { margin: 0 0 8px; font-size: 1.1rem; }
    .tw__steps { display: flex; gap: 16px; margin: 0; padding: 0; list-style: none; font-size: 0.82rem; color: var(--dd-ink-2); counter-reset: s; }
    .tw__steps li { counter-increment: s; }
    .tw__steps li::before { content: counter(s) '. '; }
    .tw__steps li.on { color: var(--dd-primary); font-weight: 600; }
    .tw__steps li.done { color: var(--dd-ink); }
    .tw__body { padding: 8px 20px 16px; overflow-y: auto; }
    h3 { font-size: 0.92rem; margin: 14px 0 8px; }
    .tw__cards { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .tw__cards--4 { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
    .tw__card { display: grid; gap: 4px; text-align: left; padding: 10px 12px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm);
      background: var(--dd-surface); color: var(--dd-ink); font: inherit; cursor: pointer; }
    .tw__card.on { border-color: var(--dd-primary); box-shadow: 0 0 0 1px var(--dd-primary) inset; background: var(--dd-raised); }
    .tw__card mat-icon { color: var(--dd-primary); }
    .tw__card span { font-size: 0.8rem; color: var(--dd-ink-2); }
    .tw__list { display: grid; gap: 4px; }
    .tw__sec { display: flex; gap: 10px; align-items: flex-start; padding: 6px 8px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); cursor: pointer; }
    .tw__sec span { display: grid; } .tw__sec em { font-style: normal; font-size: 0.8rem; color: var(--dd-ink-2); }
    .tw__row { display: flex; gap: 10px; align-items: center; }
    .tw__row input[type=color] { width: 48px; height: 32px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); padding: 2px; background: var(--dd-surface); }
    .tw__name { width: 100%; height: 34px; border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); padding: 0 10px; font: inherit; background: var(--dd-surface); color: var(--dd-ink); box-sizing: border-box; }
    .tw__foot { display: flex; gap: 6px; padding: 10px 16px; border-top: 1px solid var(--dd-line); }
    .tw__sp { flex: 1; }
    .hint { color: var(--dd-ink-2); font-size: 0.82rem; margin: 0 0 6px; }
  `],
})
export class TemplateWizardComponent {
  readonly stepNames = ['What and who', 'Sections', 'Look and name'];
  step = 0;
  busy = false;
  a = { kind: 'inspection', audience: 'client', cover: 'classic', primary: '#3b2a6e', title: 'Client inspection report' };
  chosen = new Set<string>();

  constructor(public ref: MatDialogRef<TemplateWizardComponent>, @Inject(MAT_DIALOG_DATA) public data: { orgId: string, catalogue: any, kind?: string },
              private backend: BackendService, private router: Router, private toastr: ToastrService) {
    if (data.kind === 'daily') { this.a.kind = 'daily'; }
    this.a.primary = '#3b2a6e';
    this.defaults();
  }

  /** The general sections and those of the organisation's industry packs (packs plan, P3). */
  get recipes(): any[] {
    const packs: string[] = this.backend.ORG_SETTINGS?.packs || ['generic'];
    return (this.data.catalogue?.recipes || []).filter((r: any) => r.kind === this.a.kind && (!r.pack || packs.includes(r.pack)));
  }
  get covers(): any[] {
    return [...(this.data.catalogue?.covers || []).map((c: any) => ({ key: c.key, title: c.title, description: c.description })),
            { key: 'none', title: 'No cover', description: 'The report starts on its first page' }];
  }
  setKind(k: string): void { this.a.kind = k; this.defaults(); }
  setAudience(x: string): void { this.a.audience = x; this.defaults(); }
  private defaults(): void {
    this.chosen = new Set(this.recipes.filter(r => r.defaultFor.includes(this.a.audience)).map(r => r.key));
    this.a.title = `${this.a.audience === 'client' ? 'Client' : 'Team'} ${this.a.kind === 'daily' ? 'daily report' : 'inspection report'}`;
    if (this.a.kind === 'inspection') { this.a.cover = this.a.audience === 'client' ? 'classic' : 'none'; }
  }
  toggle(k: string): void { if (this.chosen.has(k)) { this.chosen.delete(k); } else { this.chosen.add(k); } }

  make(): void {
    this.busy = true;
    const wizard = { ...this.a, sections: this.recipes.map(r => r.key).filter(k => this.chosen.has(k)) };
    this.backend.platformApi.templates.create(this.data.orgId, { wizard }).then(r => {
      this.ref.close(r.id);
      this.router.navigate(['/dashboard/templates', r.id, 'edit'], { queryParams: { preview: 'inspection', back: '/dashboard/admin/templates' } });
    }).catch(e => this.toastr.error('', e.message)).finally(() => this.busy = false);
  }
}
