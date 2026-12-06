import { Component, ChangeDetectionStrategy, Directive, ElementRef, EventEmitter, HostListener, Input, OnChanges, Output, ViewChild } from '@angular/core';
import { EditorService } from './editor.service';

/**
 * A text box placeholders go into (template editor): when it has the focus, clicking a placeholder puts it at the
 * cursor; placeholders can also be dragged in (they carry their text).
 */
@Directive({ selector: '[ddPlaceholderTarget]', standalone: false })
export class PlaceholderTargetDirective {
  constructor(private el: ElementRef<HTMLInputElement | HTMLTextAreaElement>, private ed: EditorService) { }

  @HostListener('focus') focus(): void {
    this.ed.setTarget({ insert: (s: string) => {
      const i = this.el.nativeElement;
      const a = i.selectionStart ?? i.value.length, z = i.selectionEnd ?? a;
      i.value = i.value.slice(0, a) + s + i.value.slice(z);
      i.setSelectionRange(a + s.length, a + s.length);
      i.dispatchEvent(new Event('input', { bubbles: true }));
      i.focus();
    } });
  }
}

/**
 * Rich text for a template's text block: paragraphs, bold, italic, underline, lists, links. What it keeps is cleaned
 * again by the API (functions/src/reports/sanitise.ts): no styles, scripts or images. Placeholders are typed, dragged
 * in, or clicked in from the list.
 */
@Component({
  selector: 'app-rich-text',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <div class="rx">
      <div class="rx__bar" role="toolbar" aria-label="Text formatting">
        <button type="button" (mousedown)="cmd($event, 'bold')" title="Bold" aria-label="Bold"><b>B</b></button>
        <button type="button" (mousedown)="cmd($event, 'italic')" title="Italic" aria-label="Italic"><i>I</i></button>
        <button type="button" (mousedown)="cmd($event, 'underline')" title="Underline" aria-label="Underline"><u>U</u></button>
        <span class="rx__sep"></span>
        <button type="button" (mousedown)="cmd($event, 'insertUnorderedList')" title="Bulleted list" aria-label="Bulleted list"><mat-icon>format_list_bulleted</mat-icon></button>
        <button type="button" (mousedown)="cmd($event, 'insertOrderedList')" title="Numbered list" aria-label="Numbered list"><mat-icon>format_list_numbered</mat-icon></button>
        <button type="button" (mousedown)="link($event)" title="Link" aria-label="Link"><mat-icon>link</mat-icon></button>
        <button type="button" (mousedown)="cmd($event, 'removeFormat')" title="Clear formatting" aria-label="Clear formatting"><mat-icon>format_clear</mat-icon></button>
      </div>
      <div #box class="rx__box" contenteditable="true" role="textbox" aria-multiline="true" [attr.aria-label]="label" data-part="rich-text"
           (input)="changed()" (focus)="focus()" (blur)="changed()" (paste)="paste($event)"></div>
    </div>`,
  styles: [`
    .rx { border: 1px solid var(--dd-line); border-radius: var(--dd-radius-sm); background: var(--dd-surface); }
    .rx__bar { display: flex; gap: 2px; padding: 3px; border-bottom: 1px solid var(--dd-line); align-items: center; }
    .rx__bar button { border: 0; background: transparent; color: var(--dd-ink); min-width: 28px; height: 28px; border-radius: 4px; cursor: pointer; display: inline-flex;
      align-items: center; justify-content: center; font: inherit; }
    .rx__bar button:hover { background: var(--dd-raised); }
    .rx__bar mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .rx__sep { width: 1px; height: 18px; background: var(--dd-line); margin: 0 4px; }
    .rx__box { min-height: 110px; max-height: 340px; overflow: auto; padding: 8px 10px; outline: none; font-size: 0.9rem; line-height: 1.45; }
    .rx__box:focus { box-shadow: inset 0 0 0 2px var(--dd-primary); border-radius: 0 0 var(--dd-radius-sm) var(--dd-radius-sm); }
    .rx__box p { margin: 0 0 6px; }
  `],
})
export class RichTextComponent implements OnChanges {
  @Input() html = '';
  @Input() label = 'Text';
  @Output() htmlChange = new EventEmitter<string>();
  @ViewChild('box', { static: true }) box: ElementRef<HTMLDivElement>;
  private lastOut = '';

  constructor(private ed: EditorService) { }

  ngOnChanges(): void {
    // only from outside (another block chosen, undo): never while typing
    if (this.html !== this.lastOut) { this.box.nativeElement.innerHTML = this.html || ''; this.lastOut = this.html; }
  }

  changed(): void {
    const v = this.box.nativeElement.innerHTML;
    if (v === this.lastOut) { return; }
    this.lastOut = v;
    this.htmlChange.emit(v);
  }

  focus(): void {
    this.ed.setTarget({ insert: (s: string) => { this.box.nativeElement.focus(); document.execCommand('insertText', false, s); this.changed(); } });
  }

  cmd(e: Event, name: string): void { e.preventDefault(); document.execCommand(name, false); this.changed(); }

  link(e: Event): void {
    e.preventDefault();
    const url = window.prompt('Link to (https://…)', 'https://');
    if (url && /^(https?:\/\/|mailto:)/.test(url)) { document.execCommand('createLink', false, url); this.changed(); }
  }

  /** Pasted text comes in as plain text (no styles from other documents). */
  paste(e: ClipboardEvent): void {
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData?.getData('text/plain') || '');
    this.changed();
  }
}
