import { Component, ChangeDetectionStrategy, ChangeDetectorRef, HostListener, Input, OnInit } from '@angular/core';

const SEEN = 'dd.editorTour.v1';
interface Step { sel: string, title: string, text: string }

/**
 * A short tour of the template editor (the reports plan, R7: guided template building): the first time someone opens
 * it, and again from "Show me around". Each step lights up one part of the editor and says what it is for.
 * Not started by itself under automated browsers (navigator.webdriver), so checks can drive the editor.
 */
@Component({
  selector: 'app-editor-tour',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (on && rect) {
      <div class="tour" data-part="tour" role="dialog" aria-modal="true" [attr.aria-label]="'Tour, step ' + (i + 1)">
        <div class="tour__hole" [style.top.px]="rect.top - 4" [style.left.px]="rect.left - 4" [style.width.px]="rect.width + 8" [style.height.px]="rect.height + 8"></div>
        <div class="tour__card" [style.top.px]="card.top" [style.left.px]="card.left">
          <div class="tour__n">{{ i + 1 }} of {{ steps.length }}</div>
          <h3>{{ steps[i].title }}</h3>
          <p>{{ steps[i].text }}</p>
          <div class="tour__acts">
            <button type="button" class="tour__skip" (click)="end()" data-act="tour-skip">{{ i === steps.length - 1 ? 'Close' : 'Skip the tour' }}</button>
            @if (i > 0) { <button type="button" (click)="go(i - 1)">Back</button> }
            @if (i < steps.length - 1) { <button type="button" class="tour__next" (click)="go(i + 1)" data-act="tour-next">Next</button> }
            @else { <button type="button" class="tour__next" (click)="end()" data-act="tour-done">Start building</button> }
          </div>
        </div>
      </div>
    }`,
  styles: [`
    /* out of the editor's layout (it is a grid): the tour covers the page only while it runs */
    :host { position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 1000; }
    .tour { position: fixed; inset: 0; z-index: 1000; }
    .tour__hole { position: fixed; border-radius: 8px; box-shadow: 0 0 0 9999px rgba(12, 10, 24, .55); outline: 2px solid var(--dd-primary); transition: all .2s ease; pointer-events: none; }
    .tour__card { position: fixed; width: 320px; background: var(--dd-surface); color: var(--dd-ink); border-radius: var(--dd-radius); padding: 14px 16px;
      box-shadow: 0 10px 30px rgba(0,0,0,.3); }
    .tour__n { font-size: 0.74rem; color: var(--dd-ink-2); text-transform: uppercase; letter-spacing: .05em; }
    h3 { margin: 4px 0 6px; font-size: 1rem; }
    p { margin: 0 0 12px; font-size: 0.88rem; line-height: 1.45; }
    .tour__acts { display: flex; gap: 6px; justify-content: flex-end; align-items: center; }
    .tour__acts button { border: 1px solid var(--dd-line); background: var(--dd-surface); color: var(--dd-ink); border-radius: var(--dd-radius-sm); padding: 5px 12px; font: inherit; font-size: 0.85rem; cursor: pointer; }
    .tour__acts .tour__next { background: var(--dd-primary); color: #fff; border-color: var(--dd-primary); }
    .tour__acts .tour__skip { margin-right: auto; border: 0; color: var(--dd-ink-2); padding-left: 0; }
  `],
})
export class EditorTourComponent implements OnInit {
  /** For a daily template (its Fields tab), or a standard block. */
  @Input() kind = 'inspection';
  on = false;
  i = 0;
  rect: DOMRect | null = null;
  card = { top: 0, left: 0 };

  constructor(private cd: ChangeDetectorRef) { }

  get steps(): Step[] {
    return [
      { sel: '[data-part=add-panel]', title: 'Add to the report', text: 'Single blocks (a heading, a text, a table…) or ready-made sections such as “Summary of findings”. Click one to add it after the block you chose, or drag it into the outline.' },
      { sel: '[data-part=outline]', title: 'Your report, top to bottom', text: 'Each row is a block. Drag rows to move them, click one to change it; the arrows and × beside it move and remove it.' },
      { sel: '.te__props', title: 'The chosen block', text: 'What it shows and how: a table\'s columns, a picture\'s size, when it shows. Changes go straight into the preview.' },
      { sel: '.te__left .mat-mdc-tab-labels', title: 'Brand and details', text: this.kind === 'daily'
        ? 'Fields: your own questions for the daily form. Brand: colours, fonts, logo, header. Placeholders: the details a report fills in, each with what it shows for your data.'
        : 'Brand: colours, fonts, logo, cover, header and footer. Placeholders: the details a report fills in, each with what it shows for your data.' },
      { sel: '.te__preview', title: 'The report as it will look', text: 'With made-up data, or one of your inspections. The checks above it say what to look at, with a button to fix most of them.' },
      { sel: '[data-act=publish], [data-act=save]', title: 'Save and publish', text: 'Save as you go. Publish when it\'s ready: reports then use it, and each publish is kept as a version.' },
    ];
  }

  ngOnInit(): void {
    let seen = true;
    try { seen = !!localStorage.getItem(SEEN); } catch { seen = true; }
    if (!seen && !(navigator as any).webdriver) { setTimeout(() => this.start(), 800); }
  }

  /** Started a moment later: the page may first be switching to what the tour shows (the Sections tab). */
  start(): void { setTimeout(() => { this.on = true; this.go(0); }, 80); }
  go(i: number): void {
    this.i = i;
    const el = document.querySelector(this.steps[i].sel) as HTMLElement | null;
    if (!el) { if (i < this.steps.length - 1) { this.go(i + 1); } else { this.end(); } return; }
    this.place(el);
  }
  private place(el: HTMLElement): void {
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    // only what is in view is lit up
    const top = Math.max(8, r.top), bottom = Math.min(vh - 8, r.bottom);
    this.rect = new DOMRect(r.left, top, r.width, Math.max(40, bottom - top));
    const right = r.right + 16 + 320 < vw;
    this.card = right ? { left: r.right + 16, top: Math.min(Math.max(16, top), vh - 240) }
      : r.left - 336 > 0 ? { left: r.left - 336, top: Math.min(Math.max(16, top), vh - 240) }
      : { left: Math.min(Math.max(16, r.left), vw - 336), top: Math.min(bottom + 12, vh - 240) };
    this.cd.markForCheck();
  }
  end(): void {
    this.on = false; this.rect = null;
    try { localStorage.setItem(SEEN, '1'); } catch { /* not kept: shown again next time */ }
  }
  @HostListener('window:resize') onResize(): void { if (this.on) { this.go(this.i); } }
  @HostListener('document:keydown.escape') onEsc(): void { if (this.on) { this.end(); } }
}
