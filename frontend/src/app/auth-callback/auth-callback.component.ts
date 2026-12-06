import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { SignInService } from '../services/sign-in.service';
import { BackendService } from '../services/backend.service';

/** Back from the organisation's sign-in page (Keycloak): the sign-in completed, then on to where the person was going. */
@Component({
    selector: 'app-auth-callback',
    template: `
    <div class="cb">
      @if (!error) {
        <p>Signing you in…</p>
      }
      @if (error) {
        <p>{{ error }}</p>
        <button mat-flat-button color="primary" (click)="again()">Sign in again</button>
      }
    </div>`,
    styles: [`.cb { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; min-height: 60vh; }`],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class AuthCallbackComponent implements OnInit {
  error = '';

  constructor(private signIn: SignInService, private router: Router, private backend: BackendService) { }

  ngOnInit(): void {
    this.signIn.completeSignIn(new URLSearchParams(window.location.search))
      // a first sign-in through one's company's sign-in: a profile, then its organisation joined (no role yet)
      .then(async to => {
        const api = this.backend.platformApi;
        await api.account.ensureProfile().catch(() => null);
        await api.account.ssoJoin().catch(() => null);
        return to;
      })
      .then(to => this.router.navigateByUrl(to, { replaceUrl: true }))
      .catch(e => this.error = e?.message || 'Could not sign in');
  }

  again(): void { this.signIn.signIn(); }
}
