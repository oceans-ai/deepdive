import { AfterViewInit, Component, NgZone, OnInit, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { SessionPolicyService } from './services/session-policy.service';
import { SignInService } from './services/sign-in.service';
import { Router } from '@angular/router';
import { UiService } from './services/ui.service';
import { fromEvent, merge, of } from 'rxjs';
import { map } from 'rxjs/operators';
import { BackendService } from './services/backend.service';
import { Subject, Subscription } from 'rxjs';
@Component({
    selector: 'app-root',
    templateUrl: './app.component.html',
    styleUrls: ['./app.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AppComponent {
  title = 'dive';
  isUserLoggedIn: boolean = false;
  user: any;
  interval: any;
  noInternetConnection: boolean = false;
  userSubsription: Subscription;

  constructor(
    private backend: BackendService, private uiService: UiService, private signIn: SignInService, private router: Router,
    zone: NgZone, sessionPolicy: SessionPolicyService) {
    sessionPolicy.start();          // idle sign-out, second step (identity D4)
    // text cut short with "…" anywhere on the platform shows in full on hover (outside Angular: no change detection per move)
    zone.runOutsideAngular(() => document.addEventListener('mouseover', e => fullTextTitle(e.target as Element), { passive: true }));

    // the browser's own online / offline events (in place of ng-connection-service)
    merge(of(navigator.onLine), fromEvent(window, 'online').pipe(map(() => true)), fromEvent(window, 'offline').pipe(map(() => false))).subscribe(isConnected => {
      if (isConnected) {
        this.noInternetConnection = false;
      }
      else {
        this.noInternetConnection = true;
      }
    })
  }

  logout() {
    this.backend.tokenUpdate(this.user.uid, null).then(user => {
      this.signIn.signOut().then(res => {
        document.location.reload();
      })
    })

  }
}
/** The element (the one under the pointer or one of its parents) whose text is cut short with an ellipsis, given its full
 *  text as its title; one titled by the page itself is left as it is, and one no longer cut short loses the title. */
function fullTextTitle(target: Element | null): void {
  let el = target as HTMLElement | null;
  for (let depth = 0; el && depth < 4; depth++, el = el.parentElement) {
    if (!(el instanceof HTMLElement)) { return; }
    const css = getComputedStyle(el);
    const clamped = css.textOverflow === 'ellipsis' || (css as any).webkitLineClamp && (css as any).webkitLineClamp !== 'none';
    if (!clamped) { continue; }
    const auto = el.hasAttribute('data-full-title');
    if (el.title && !auto) { return; }
    const cut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    if (cut && text) { el.title = text; el.setAttribute('data-full-title', ''); } else if (auto) { el.removeAttribute('title'); el.removeAttribute('data-full-title'); }
    return;
  }
}
