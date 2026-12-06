import { Injectable } from '@angular/core';
import { BackendService } from './backend.service';

export interface FeatureInfo { needs: 'professional' | 'enterprise'; allowed: boolean; label: string; teaser: string; help: string; notInBuild?: boolean; }
export interface Features { tier: string; operator: boolean; client: boolean; features: Record<string, FeatureInfo>; roomForOrganisation?: boolean; }
export interface Contact { email: string | null; name: string | null; url: string | null; }

/**
 * What each feature needs on this installation (functions/src/features.ts, GET /v1/features): read once per
 * organisation, for the teasers (shared/upsell.component.ts) and the screens that adapt to the edition.
 */
@Injectable({ providedIn: 'root' })
export class FeaturesService {
  private byOrg = new Map<string, Promise<Features>>();
  private contacts = new Map<string, Promise<Contact | null>>();
  constructor(private backend: BackendService) { }
  /** For the organisation in use (its clients see no teasers). */
  of(orgId: string | null | undefined): Promise<Features> {
    const k = orgId || '';
    if (!this.byOrg.has(k)) {
      this.byOrg.set(k, this.backend.platformApi.account.features(orgId || null)
        .catch(() => ({ tier: 'community', operator: false, client: true, features: {} } as Features)));
    }
    return this.byOrg.get(k)!;
  }
  /** Whether this installation's edition has the feature (a screen hides its controls when not: docs/EDITIONS.md). */
  allowed(orgId: string | null | undefined, key: string): Promise<boolean> {
    return this.of(orgId).then(f => f.features?.[key]?.allowed !== false);
  }
  /** Whom someone asks about upgrading: the organisation's support contact, else the installation's (never Oceans.ai). */
  contact(orgId: string | null | undefined): Promise<Contact | null> {
    const k = orgId || '';
    if (!this.contacts.has(k)) {
      this.contacts.set(k, this.backend.platformApi.account.support(orgId || null)
        .then(c => c?.email ? { email: c.email, name: c.name, url: c.url } : null).catch(() => null));
    }
    return this.contacts.get(k)!;
  }
  /** Read again (after a licence was added or removed). */
  forget(): void { this.byOrg.clear(); this.contacts.clear(); }
}
