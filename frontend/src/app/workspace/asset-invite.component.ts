import { Component, ChangeDetectionStrategy, Input, OnChanges } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { BackendService } from '../services/backend.service';
import { ASSET_CLASSES } from '../models/hierarchy';

/** The industry (people's profiles) each word set belongs to, as functions/src/api/setup-guide.ts. */
const INDUSTRY_OF: Record<string, string> = {
  solar: 'Renewable energy', 'offshore-wind': 'Renewable energy', 'offshore-oil-gas': 'Offshore oil and gas', maritime: 'Maritime',
  infrastructure: 'Infrastructure', 'process-plant': 'Oil and gas and process',
};

/**
 * Inviting someone to one asset, from its page (onboarding O3): a role on this asset only; the invitation puts the
 * asset and its industry on their profile, nothing of the rest of the organisation (functions/src/api/invitations.ts).
 * Shown to those who give roles at the asset.
 */
@Component({
  selector: 'app-asset-invite',
  standalone: false,
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (allowed) {
      <button mat-stroked-button (click)="open = !open" data-act="asset-invite"><mat-icon>person_add</mat-icon> Invite to this {{ word }}</button>
      @if (open) {
        <div class="ai" role="dialog" aria-label="Invite to this asset" data-panel="asset-invite">
          <h3>Invite someone to {{ asset.assetName }}</h3>
          <div class="ai__row">
            <mat-form-field appearance="outline" class="ai__email"><input matInput type="email" [(ngModel)]="email" name="aiEmail" placeholder="name@company.com" aria-label="Email" id="asset-invite-email"></mat-form-field>
            <mat-form-field appearance="outline"><mat-select [(ngModel)]="roleId" name="aiRole" aria-label="Role" placeholder="Role" id="asset-invite-role">
              @for (r of roles; track r.id) {<mat-option [value]="r.id">{{ r.name }}</mat-option>}</mat-select></mat-form-field>
            <mat-form-field appearance="outline"><mat-select [(ngModel)]="type" name="aiType" aria-label="As">
              <mat-option value="guest">Guest (this {{ word }} only)</mat-option><mat-option value="contractor">Contractor</mat-option><mat-option value="employee">Employee</mat-option>
            </mat-select></mat-form-field>
          </div>
          <p class="hint">Their role is for this {{ word }} only. On their profile: {{ asset.assetName }}{{ industry ? ' and ' + industry : '' }}.</p>
          <div class="ai__actions"><button mat-button (click)="open = false">Cancel</button>
            <button mat-flat-button color="primary" (click)="send()" [disabled]="busy || !email.trim() || !roleId" id="asset-invite-send">Send invitation</button></div>
        </div>
      }
    }`,
  styles: [`
    :host { position: relative; display: inline-block; }
    :host button mat-icon { font-size: 18px; width: 18px; height: 18px; vertical-align: -4px; margin-right: 2px; }
    .ai { position: absolute; right: 0; top: calc(100% + 6px); z-index: 20; width: min(620px, calc(100vw - 32px)); background: var(--dd-surface);
      border: 1px solid var(--dd-line); border-radius: var(--dd-radius); box-shadow: var(--dd-shadow); padding: 14px 16px; }
    h3 { margin: 0 0 8px; font-size: 1rem; }
    .ai__row { display: flex; gap: 8px; flex-wrap: wrap; } .ai__email { flex: 1 1 220px; }
    .hint { color: var(--dd-ink-2); font-size: 0.86rem; margin: 0 0 6px; }
    .ai__actions { display: flex; justify-content: flex-end; gap: 6px; }
  `],
})
export class AssetInviteComponent implements OnChanges {
  @Input() asset: any;
  @Input() word = 'asset';
  allowed = false;
  open = false;
  busy = false;
  roles: any[] = [];
  email = ''; roleId = ''; type = 'guest';

  constructor(private backend: BackendService, private toastr: ToastrService) { }

  get orgId(): string { return this.asset?.ownerOrg || this.asset?.domain; }
  get industry(): string {
    if (this.asset?.industry) { return this.asset.industry; }
    const c = ASSET_CLASSES.find(x => x.id === this.asset?.assetClass);
    return c ? INDUSTRY_OF[c.presetId] || '' : '';
  }

  ngOnChanges(): void {
    this.allowed = false;
    if (!this.asset?.id || !this.orgId) { return; }
    const api = this.backend.platformApi;
    api.identity.permissions({ asset: this.asset.id }).then(p => {
      if (!p.permissions.includes('manage-access')) { return; }
      return api.identity.roles(this.orgId).then(r => {
        this.roles = (r.roles || []).filter((x: any) => !x.retired && !(x.permissions || []).some((k: string) => k === 'administer'));
        this.roleId = this.roles.find(x => (x.permissions || []).includes('contribute'))?.id || this.roles[0]?.id || '';
        this.allowed = true;
      });
    }).catch(() => this.allowed = false);
  }

  send(): void {
    this.busy = true;
    const email = this.email.trim().toLowerCase();
    this.backend.platformApi.invitations.invite(this.orgId, { email, type: this.type, grants: [{ roleId: this.roleId, scope: { kind: 'asset', id: this.asset.id } }] })
      .then(() => { this.toastr.success('', `Invitation sent to ${email}`); this.open = false; this.email = ''; })
      .catch(e => this.toastr.error('', e.message))
      .finally(() => this.busy = false);
  }
}
