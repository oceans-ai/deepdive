import { Component, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { DeploymentMode, INDUSTRY_PRESETS } from '../models/hierarchy';
import { ROLE_INFO } from './invite-dialog.component';

/** For someone not yet in an organisation: answer invitations, or create an organisation. */
@Component({
    selector: 'app-welcome',
    template: `
    <div class="ws-page">
      <div class="ws-bar"><div><h1>Welcome to deepdive</h1><div class="ws-bar__sub">Join or create an organisation to get started</div></div></div>
      <div class="ws-body welcome">
        @if (invites.length) {
          <mat-card appearance="outlined" class="w-card">
            <h2>Invitations</h2>
            @for (i of invites; track i) {
              <div class="invite">
                <div>
                  <div class="invite__org">{{ i.orgName }}</div>
                  <div class="invite__meta">{{ i.invitedByName || 'Someone' }} invited you as {{ i.roleLabel || roleText(i.role) }}</div>
                </div>
                <div class="invite__actions">
                  <button mat-button (click)="respond(i, false)" [disabled]="busy">Decline</button>
                  <button mat-flat-button class="save-button" (click)="respond(i, true)" [disabled]="busy">Accept</button>
                </div>
              </div>
            }
          </mat-card>
        }
    
        @if (!hasHomeOrg) {
          <mat-card appearance="outlined" class="w-card">
            <h2>{{ invites.length ? 'Or create your own organisation' : 'Create your organisation' }}</h2>
            <p class="lead">You'll be its owner and can invite colleagues and clients.</p>
            <form (ngSubmit)="create()" #f="ngForm">
              <label class="dlg-label">Organisation name</label>
              <mat-form-field appearance="outline" class="w-100">
                <input matInput id="org-name" name="name" [(ngModel)]="name" required maxlength="120">
              </mat-form-field>
              <div class="choice-row" role="radiogroup" aria-label="How you work">
                <button type="button" class="choice" role="radio" [attr.aria-checked]="mode === 'asset-owner'" [class.selected]="mode === 'asset-owner'" (click)="mode = 'asset-owner'">
                  <mat-icon>location_city</mat-icon><span class="choice__title">We own or operate assets</span></button>
                  <button type="button" class="choice" role="radio" [attr.aria-checked]="mode === 'service-provider'" [class.selected]="mode === 'service-provider'" (click)="mode = 'service-provider'">
                    <mat-icon>engineering</mat-icon><span class="choice__title">We provide services to clients</span></button>
                  </div>
                  <label class="dlg-label mt-3">Main industry</label>
                  <mat-form-field appearance="outline" class="w-100">
                    <mat-select id="org-preset" name="preset" [(ngModel)]="presetId">
                      @for (p of presets; track p) {
                        <mat-option [value]="p.id">{{ p.name }}</mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                  <p class="lead">Sets the words used for sites and assets. You can change it later.</p>
                  <div class="actions">
                    <button mat-flat-button class="save-button" type="submit" [disabled]="!f.valid || busy">{{ busy ? 'Creating…' : 'Create organisation' }}</button>
                  </div>
                </form>
              </mat-card>
            }
    
            @if (hasHomeOrg && !invites.length) {
              <mat-card appearance="outlined" class="w-card">
                <h2>You're all set</h2>
                <p class="lead">You already belong to an organisation.</p>
                <button mat-flat-button class="save-button" routerLink="/dashboard/home">Go to Home</button>
              </mat-card>
            }
          </div>
        </div>`,
    styles: [`
    .welcome { max-width: 720px; display: flex; flex-direction: column; gap: 20px; }
    .w-card { padding: 24px 28px; }
    .w-card h2 { font-size: 1.05rem; font-weight: 600; margin: 0 0 4px; color: var(--dd-ink); }
    .lead { font-size: 0.85rem; color: var(--dd-ink-2); margin: 0 0 16px; }
    .invite { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 0; border-top: 1px solid var(--dd-line); flex-wrap: wrap; }
    .invite:first-of-type { border-top: 0; }
    .invite__org { font-weight: 600; color: var(--dd-ink); }
    .invite__meta { font-size: 0.82rem; color: var(--dd-ink-2); }
    .invite__actions, .actions { display: flex; gap: 8px; justify-content: flex-end; }
    .actions { margin-top: 20px; }
    .choice-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
    .choice { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border: 1px solid var(--dd-line); border-radius: 6px; background: var(--dd-surface); cursor: pointer; font-family: inherit; text-align: left; }
    .choice.selected { border: 2px solid var(--dd-primary); padding: 11px 13px; background: var(--dd-primary-soft); }
    .choice mat-icon { color: var(--dd-primary); }
    .choice__title { font-weight: 600; font-size: 0.9rem; color: var(--dd-ink); }
    .save-button { background: var(--dd-primary); color: var(--dd-on-primary); border-radius: var(--dd-radius-sm); min-width: 110px; }
    .save-button[disabled] { background: var(--dd-raised); color: var(--dd-ink-3); }
  `],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class WelcomeComponent implements OnInit, OnDestroy {
  readonly presets = INDUSTRY_PRESETS;
  invites: any[] = [];
  name = '';
  mode: DeploymentMode = 'asset-owner';
  presetId = 'generic';
  busy = false;
  private destroy$ = new Subject<void>();

  constructor(private backend: BackendService, private ui: UiService, private router: Router, private toastr: ToastrService) { }

  get hasHomeOrg(): boolean {
    return !!this.backend.currentUserData?.domain;
  }

  ngOnInit(): void {
    this.backend.getMyInvites().pipe(takeUntil(this.destroy$)).subscribe(invites => this.invites = invites);
  }

  ngOnDestroy(): void { this.destroy$.next(); this.destroy$.complete(); }

  roleText(role: string): string {
    const label = ROLE_INFO.find(r => r.id === role)?.label || role;
    return /^[aeiou]/i.test(label) ? `an ${label.toLowerCase()}` : `a ${label.toLowerCase()}`;
  }

  respond(invite: any, accept: boolean): void {
    this.busy = true;
    this.backend.respondToInvite(invite.id, accept)
      .then(() => {
        this.toastr.success('', accept ? `You joined ${invite.orgName}` : 'Invitation declined');
        this.ui.orgNudge = null;
        if (accept) { this.router.navigate(['/dashboard/home']); }
      })
      .catch(e => this.toastr.error('', e.message))
      .finally(() => this.busy = false);
  }

  create(): void {
    this.busy = true;
    this.backend.createOrganisation({ name: this.name.trim(), deploymentMode: this.mode, industryPreset: this.presetId })
      .then(() => {
        this.toastr.success('', `${this.name.trim()} created`);
        this.ui.orgNudge = null;
        this.router.navigate(['/dashboard/home']);
      })
      .catch(e => this.toastr.error('', e.message))
      .finally(() => this.busy = false);
  }
}
