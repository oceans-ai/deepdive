import { Injectable, NgZone } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from './backend.service';
import { SignInService } from './sign-in.service';

const ACTIVE = 'deepdive.lastActive', VOLUNTARY = 'deepdive.mfa.askedFor';

/**
 * The sign-in policy that applies to the signed-in person (functions/src/api/security.ts; identity D4), in the browser:
 *
 *   idle     signed out after the strictest idle time of their organisations (12 h by default) without using the app:
 *            no key, click, touch or scroll in any of its tabs (the tabs share one Keycloak session)
 *   MFA      someone who has set up a second step is asked for it even where no organisation needs it (the API asks
 *            for it itself where one does, and the interceptor sends them back to Keycloak)
 *   notice   after being signed out for a reason (idle, too long), they are told why once they sign in again
 *
 * Keycloak sign-in only: Firebase sign-ins keep their own rules.
 */
@Injectable({ providedIn: 'root' })
export class SessionPolicyService {
  private timer: any = null;
  private idleMinutes = 0;
  private lastWrite = 0;
  private started = false;

  constructor(private signIn: SignInService, private backend: BackendService, private zone: NgZone, private toastr: ToastrService) { }

  start(): void {
    if (this.started) { return; }
    this.started = true;
    this.zone.runOutsideAngular(() => {
      const seen = () => this.active();
      ['keydown', 'mousedown', 'mousemove', 'touchstart', 'wheel', 'scroll'].forEach(e => document.addEventListener(e, seen, { passive: true, capture: true }));
    });
    this.signIn.user$.subscribe(u => {
      if (u === undefined) { return; }
      clearInterval(this.timer);
      if (!u) { return; }
      this.active();
      this.load().catch(e => console.warn('sign-in policy', e?.message || e));
    });
    // back from a second step: the same person (no new user$), a new sign-in
    this.signIn.signedIn$.subscribe(() => this.load().catch(e => console.warn('sign-in policy', e?.message || e)));
  }

  private active(): void {
    const now = Date.now();
    if (now - this.lastWrite < 15000) { return; }
    this.lastWrite = now;
    try { localStorage.setItem(ACTIVE, String(now)); } catch { }
  }

  private async load(): Promise<void> {
    const p = await this.backend.platformApi.account.session();
    // a second step set up but not given this time: asked for once per session
    const sid = this.signIn.sessionId();
    if (p?.mfa?.setUp && !p.mfa.done && !p.mfa.required && sid && sessionStorage.getItem(VOLUNTARY) !== sid) {
      sessionStorage.setItem(VOLUNTARY, sid);
      if (await this.signIn.stepUp()) { return; }
    }
    // why they were signed out last time: once they are in for good (not on the way to a second step, which leaves the page)
    const why = (() => { try { return localStorage.getItem('deepdive.signedOutBecause'); } catch { return null; } })();
    if (why && !(p?.mfa?.required && !p.mfa.done)) {
      try { localStorage.removeItem('deepdive.signedOutBecause'); } catch { }
      this.zone.run(() => this.toastr.info(why, 'You were signed out', { timeOut: 12000 }));
    }
    this.idleMinutes = Number(p?.idleMinutes) || 0;
    if (!this.idleMinutes) { return; }
    clearInterval(this.timer);
    this.zone.runOutsideAngular(() => {
      this.timer = setInterval(() => {
        let last = this.lastWrite;
        try { last = Math.max(last, Number(localStorage.getItem(ACTIVE) || 0)); } catch { }
        if (Date.now() - last > this.idleMinutes * 60000) {
          clearInterval(this.timer);
          const h = this.idleMinutes >= 60 ? `${Math.round(this.idleMinutes / 6) / 10} hours` : `${this.idleMinutes} minutes`;
          this.zone.run(() => this.signIn.expire(`You hadn't used deepdive for ${h}, the longest your organisation allows.`));
        }
      }, 20000);
    });
  }
}
