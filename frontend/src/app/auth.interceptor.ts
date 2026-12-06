import { Injectable } from '@angular/core';
import { HttpEvent, HttpHandler, HttpInterceptor, HttpRequest } from '@angular/common/http';
import { from, Observable, throwError } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { environment } from '../environments/environment';
import { SignInService } from './services/sign-in.service';
import { apiBaseUrl } from './services/platform-api';

/**
 * The signed-in person's token on requests to our own servers only: the platform API and the services named in the
 * environment. Not on anything else (signed file links carry their own signature, and an Authorization
 * header can break it; other sites have no business with the token).
 *
 * A request the API refuses under an organisation's sign-in policy (functions/src/api/security.ts: 401 with code
 * mfa-required or session-expired) sends the person to Keycloak for a second step, or signs them out.
 */
@Injectable({
  providedIn: 'root'
})
export class AuthInterceptor implements HttpInterceptor {
  private ours: string[] | null = null;

  constructor(private signIn: SignInService) { }

  private isOurs(url: string): boolean {
    if (!this.ours) {
      const env: any = environment;
      const urls = [apiBaseUrl()];
      Object.keys(env).forEach(k => { if (typeof env[k] === 'string' && /^https?:\/\//.test(env[k])) { urls.push(env[k]); } });
      this.ours = Array.from(new Set(urls.filter(Boolean).map(u => {
        try { return new URL(u).origin; } catch { return null; }
      }).filter(o => o && !/googleapis\.com/.test(o))));
    }
    try { return this.ours.includes(new URL(url, window.location.href).origin); } catch { return false; }
  }

  intercept(request: HttpRequest<any>, next: HttpHandler): Observable<HttpEvent<any>> {
    if (!this.isOurs(request.url) || request.headers.has('Authorization')) { return next.handle(request); }
    return from(this.signIn.idToken()).pipe(switchMap(token => next.handle(token
      ? request.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : request)),
      catchError(e => {
        if (e?.status === 401 && ['mfa-required', 'session-expired'].includes(e?.error?.code)) { this.signIn.refused(e.error.code, e.error.message); }
        if (e?.status === 403 && e?.error?.code === 'ip-not-allowed') { this.signIn.networkRefused(e.error.message); }   // functions/src/ip-allow.ts
        return throwError(e);
      }));
  }
}
