import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { BackendService } from '../services/backend.service';
import { SignInService } from '../services/sign-in.service';

/**
 * An invitation's link (/join/<token>; functions/src/api/invitations.ts): signed in (the guard sends people to sign in
 * first, coming back here), the invitation as the person it is for sees it, to accept or decline. Someone signed in
 * with another email is told which one it is for.
 */
@Component({
    selector: 'app-join',
    template: `
    <div class="join">
      <mat-card appearance="outlined" class="join__card">
        @if (loading) {
          <p>Opening your invitation…</p>
        }
    
        @if (!loading && invitation && !done) {
          <h1>Join {{ invitation.orgName }}</h1>
          <p class="meta">{{ invitation.invitedByName || 'Someone' }} invited you to deepdive{{ invitation.type === 'guest' ? ' to work with them' : '' }} as:</p>
          <ul class="roles">
            @for (g of invitation.grants; track g) {
              <li>
                <b>{{ g.roleName }}</b>@if (g.scope?.kind !== 'org') {
                <span> on {{ g.scopeName }}</span>
              }
            </li>
          }
        </ul>
        @if (invitation.status !== 'pending') {
          <p class="meta">This invitation was {{ invitation.status }} already.</p>
        }
        @if (invitation.expired) {
          <p class="meta">This invitation has expired: ask {{ invitation.invitedByName || 'whoever invited you' }} for a new one.</p>
        }
        @if (invitation.status === 'pending' && !invitation.expired) {
          <div class="actions">
            <button mat-button (click)="respond(false)" [disabled]="busy">Decline</button>
            <button mat-flat-button color="primary" class="accept" (click)="respond(true)" [disabled]="busy">Accept</button>
          </div>
        }
      }
    
      @if (!loading && done) {
        <h1>{{ done }}</h1>
        @if (skipped.length) {
          <p class="meta">Not given (whoever invited you can't give them any more): {{ skipped.join(', ') }}</p>
        }
        <div class="actions"><button mat-flat-button color="primary" (click)="go()">Open deepdive</button></div>
      }
    
      @if (!loading && error) {
        <h1>Your invitation</h1>
        <p class="error">{{ error }}</p>
        <div class="actions">
          @if (wrongPerson) {
            <button mat-button (click)="signOut()">Sign in as someone else</button>
          }
          <button mat-flat-button color="primary" (click)="go()">Open deepdive</button>
        </div>
      }
    </mat-card>
    </div>`,
    styles: [`
    .join { min-height: 80vh; display: grid; place-items: center; padding: 24px 16px; }
    .join__card { width: 100%; max-width: 480px; padding: 28px; }
    h1 { margin: 0 0 12px; font-size: 1.5rem; }
    .meta { color: var(--dd-ink-2); margin: 8px 0; }
    .roles { margin: 8px 0 16px; padding-left: 20px; }
    .error { color: var(--dd-critical); }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; flex-wrap: wrap; }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class JoinComponent implements OnInit {
  invitation: any = null;
  loading = true;
  busy = false;
  error = '';
  wrongPerson = false;
  done = '';
  skipped: string[] = [];
  private token = '';

  constructor(private route: ActivatedRoute, private router: Router, private backend: BackendService, private signIn: SignInService) { }

  ngOnInit(): void {
    this.token = this.route.snapshot.paramMap.get('token') || '';
    // (already signed in, a newcomer's ticket in the link has no use: out of the address)
    if (this.route.snapshot.queryParamMap.get('t')) { this.router.navigate([], { queryParams: {}, replaceUrl: true }); }
    this.backend.platformApi.invitations.byToken(this.token)
      .then(i => this.invitation = i)
      .catch(e => this.fail(e))
      .finally(() => this.loading = false);
  }

  respond(accept: boolean): void {
    this.busy = true;
    this.backend.platformApi.invitations.respondByToken(this.token, accept)
      .then(r => {
        this.skipped = r?.skipped || [];
        this.done = accept ? `You joined ${this.invitation.orgName}` : 'Invitation declined';
      })
      .catch(e => this.fail(e))
      .finally(() => this.busy = false);
  }

  go(): void { this.router.navigate(['/dashboard/home']); }

  signOut(): void { this.signIn.signOut(); }

  private fail(e: any): void {
    const status = e?.status;
    this.error = e?.error?.message || e?.message || 'This invitation could not be opened';
    this.wrongPerson = status === 403 && /sign in with/i.test(this.error);
  }
}
