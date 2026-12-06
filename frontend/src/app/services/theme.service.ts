/**
 * Light or dark: each person's choice (Preferences), else the system's setting. The choice sets data-theme on <html>
 * (styles/settings/_tokens.scss and generic/_material.scss read it); "system" leaves it unset so the system decides.
 * It is kept on the person's profile (appearance) and in this browser, so the page opens in it before the profile
 * arrives.
 *
 * Whatever paints outside CSS (3D and drawing canvases) reads the tokens with cssToken() and listens for the
 * THEME_CHANGE event on window, sent whenever the page's light or dark changes (the choice, or the system's setting).
 */
import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

export type Appearance = 'system' | 'light' | 'dark';
const KEY = 'deepdive.appearance';
export const THEME_CHANGE = 'dd-theme';

/** A token's current value (e.g. cssToken('--dd-viewer')), or the fallback when it isn't set. */
export function cssToken(name: string, fallback = ''): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  } catch { return fallback; }
}

@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly appearance$ = new BehaviorSubject<Appearance>(ThemeService.stored());

  constructor() {
    this.apply(this.appearance$.value);
    window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
      if (this.appearance === 'system') { ThemeService.announce(); }
    });
  }

  private static stored(): Appearance {
    try {
      const v = localStorage.getItem(KEY);
      return v === 'light' || v === 'dark' ? v : 'system';
    } catch { return 'system'; }
  }

  private static announce(): void { window.dispatchEvent(new CustomEvent(THEME_CHANGE)); }

  get appearance(): Appearance { return this.appearance$.value; }

  /** Whether the page shows dark now (the choice, or the system's when there is none). */
  get isDark(): boolean {
    const a = this.appearance;
    return a === 'dark' || (a === 'system' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  }

  set(a: Appearance): void {
    if (a !== 'light' && a !== 'dark') { a = 'system'; }
    try { a === 'system' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, a); } catch { /* the page still follows */ }
    this.apply(a);
    this.appearance$.next(a);
  }

  private apply(a: Appearance): void {
    const root = document.documentElement;
    if (a === 'system') { root.removeAttribute('data-theme'); } else { root.setAttribute('data-theme', a); }
    ThemeService.announce();
  }
}
