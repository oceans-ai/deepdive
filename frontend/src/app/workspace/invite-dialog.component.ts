import { Component, Inject, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { BackendService } from '../services/backend.service';
import { UiService } from '../services/ui.service';
import { OrgContextService } from '../services/org-context.service';

export const ROLE_INFO = [
  { id: 'admin', label: 'Admin', text: 'Manages people, clients and settings, and works on everything.' },
  { id: 'engineer', label: 'Engineer', text: 'Works on every site, asset and inspection.' },
  { id: 'viewer', label: 'Viewer', text: 'Sees everything but can\'t change anything.' },
  { id: 'client', label: 'Client', text: 'Sees only the chosen clients\' sites, assets and inspections.' },
  { id: 'owner', label: 'Owner', text: 'Like an admin, and can manage other owners.' },
];

/** Invite someone to the organisation. Data: { role?, clientIds? } to preset the choice. */
@Component({
    selector: 'app-invite-dialog',
    template: `
    <h2 mat-dialog-title>Invite someone</h2>
    <form (ngSubmit)="send()" #f="ngForm">
      <mat-dialog-content>
        <label class="dlg-label">Email</label>
        <mat-form-field appearance="outline" class="w-100">
          <input matInput type="email" id="invite-email" name="email" [(ngModel)]="email" required email maxlength="254" cdkFocusInitial>
        </mat-form-field>
        <label class="dlg-label">Role</label>
        <mat-form-field appearance="outline" class="w-100">
          <mat-select id="invite-role" name="role" [(ngModel)]="role" required>
            @for (r of roles; track r) {
              <mat-option [value]="r.id">{{ r.id === 'client' ? org.label('client') : r.label }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <p class="note role-note">{{ roleText }}</p>
        @if (role === 'client') {
          <label class="dlg-label">{{ org.label('client', true) }} they can see</label>
          <mat-form-field appearance="outline" class="w-100">
            <mat-select id="invite-clients" name="clientIds" [(ngModel)]="clientIds" multiple required>
              @for (c of clients; track c) {
                <mat-option [value]="c.id">{{ c.companyName }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <p class="note">We'll email them. They accept by signing in with this address.</p>
        @if (error) {
          <p class="text-danger">{{ error }}</p>
        }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" mat-dialog-close>Cancel</button>
        <button mat-raised-button color="primary" type="submit" [disabled]="!f.valid || sending">{{ sending ? 'Sending…' : 'Send invitation' }}</button>
      </mat-dialog-actions>
    </form>`,
    styles: [`.note { font-size: 0.82rem; color: var(--dd-ink-2); margin: 12px 0 0; }
    .role-note { margin: -8px 0 8px; }`],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class InviteDialogComponent {
  email = '';
  role = this.data?.role || 'engineer';
  clientIds: string[] = this.data?.clientIds || [];
  sending = false;
  error = '';

  constructor(@Inject(MAT_DIALOG_DATA) public data: any, private ref: MatDialogRef<InviteDialogComponent>,
              private backend: BackendService, private ui: UiService, public org: OrgContextService) { }

  /** Only owners can invite owners. */
  readonly roles = ROLE_INFO.filter(r => r.id !== 'owner' || this.org.role === 'owner');

  get roleText(): string {
    return ROLE_INFO.find(r => r.id === this.role)?.text || '';
  }

  /** Clients of this organisation. */
  readonly clients = this.ui.allCompanies.filter(c => c.domain === this.org.organisation?.id);

  send(): void {
    this.sending = true;
    this.error = '';
    this.backend.inviteToOrganisation({
      orgId: this.org.organisation.id, email: this.email.trim(), role: this.role,
      clientIds: this.role === 'client' ? this.clientIds : [],
    }).then(() => this.ref.close(true))
      .catch(e => { this.sending = false; this.error = e.message; });
  }
}
