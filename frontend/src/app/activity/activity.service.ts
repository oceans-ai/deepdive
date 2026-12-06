import { Injectable } from '@angular/core';
import { platformApiUrl } from '../services/sign-in-config';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { HttpClient } from '@angular/common/http';
import { BackendService } from '../services/backend.service';
import { PlatformApi } from '../services/platform-api';
import { environment } from '../../environments/environment';

/** What a comment or history entry is about (functions/src/activity.ts). item: the evidence to open in Review. */
export interface ActivityTarget { type: 'finding' | 'image' | 'video' | 'dataset' | 'inspection'; id: string; label: string; item?: string | null; }

/**
 * Comments, the history of changes and notifications (functions/src/activity.ts writes history and notifications).
 */
@Injectable({ providedIn: 'root' })
export class ActivityService {
  private api: PlatformApi;

  constructor(private backend: BackendService, http: HttpClient) {
    this.api = new PlatformApi(http);
  }

  get uid(): string { return this.backend.getCurrentUser()?.uid; }
  get userName(): string {
    const u: any = this.backend.currentUserData || {};
    return u.displayName || [u.firstName || u.fistName, u.lastName].filter(Boolean).join(' ') || u.email || '';
  }

  private byTime = (field: string, desc = false) => (a: any, b: any) =>
    ((a[field]?.toMillis?.() ?? Date.now()) - (b[field]?.toMillis?.() ?? Date.now())) * (desc ? -1 : 1);

  // ---------- comments ----------

  comments$(projectId: string, targetId?: string): Observable<any[]> {
    return this.backend.inspectionSet$(projectId, 'comments').pipe(
      map(l => l.filter(c => !targetId || c.target?.id === targetId).sort(this.byTime('createdAt'))), catchError(() => of([])));
  }

  /** A comment or a reply (through the platform API, functions/src/api/comments.ts); its id. */
  addComment(project: any, projectId: string, target: ActivityTarget, text: string, mentions: string[], parentId: string | null): Promise<string> {
    return this.api.comments.add({ projectId, target: JSON.parse(JSON.stringify(target)), text: text.trim(), mentions, parentId: parentId || null });
  }

  editComment(c: any, text: string, mentions: string[]): Promise<void> {
    return this.api.comments.edit(c.id, text.trim(), mentions);
  }

  setResolved(c: any, resolved: boolean): Promise<void> {
    return this.api.comments.resolve(c.id, resolved);
  }

  deleteComment(c: any): Promise<void> { return this.api.comments.remove(c.id); }

  /** People who can be mentioned or assigned: the inspection's members and the organisation's staff (not its clients). */
  async people(project: any): Promise<{ uid: string, name: string }[]> {
    // through the platform API (functions/src/api/datasets.ts)
    return project?.id ? this.api.dataSets.inspectionPeople(project.id).catch(() => []) : [];
  }

  // ---------- history ----------

  history$(projectId: string, targetId?: string): Observable<any[]> {
    return this.backend.inspectionSet$(projectId, 'audit').pipe(
      map(l => l.filter(a => !targetId || a.target?.id === targetId).sort(this.byTime('at', true))), catchError(() => of([])));
  }

  // ---------- notifications ----------

  notifications$(): Observable<any[]> {
    const uid = this.uid;
    if (!uid) { return of([]); }
    return this.backend.mineSet$('activityNotifications').pipe(map(l => [...l].sort(this.byTime('createdAt', true)).slice(0, 50)), catchError(() => of([])));
  }

  markRead(n: any): Promise<void> {
    return this.api.register.activityRead(n.id);
  }

  async markAllRead(list: any[]): Promise<void> {
    return this.api.register.activityReadAll();
  }

  emailPreference$(): Observable<string> {
    return this.backend.getUser$(this.uid).pipe(map((u: any) => u?.notifyEmail || 'daily'), catchError(() => of('daily')));
  }

  setEmailPreference(v: 'each' | 'daily' | 'off'): Promise<void> {
    return this.api.account.updateMe({ notifyEmail: v }).then(() => undefined);
  }

  /** The address in the app for a notification's link. */
  route(link: any): { path: any[], query: any } {
    if (link?.assetId && !link?.projectId) { return { path: ['/dashboard/assets', link.assetId, link.tab || 'overview'], query: {} }; }   // an asset's (after-event alerts)
    if (!link?.projectId) { return { path: ['/dashboard/home'], query: {} }; }
    return { path: ['/dashboard/projects', link.projectId, link.tab || 'review'],
             query: { ...(link.item ? { item: link.item } : {}), ...(link.finding ? { finding: link.finding } : {}) } };
  }
}
