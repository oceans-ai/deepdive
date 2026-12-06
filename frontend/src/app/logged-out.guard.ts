import { Injectable } from '@angular/core';
import { SignInService } from './services/sign-in.service';
import { ActivatedRouteSnapshot, RouterStateSnapshot, Router, UrlTree } from '@angular/router';

/** Pages for people not signed in: a signed-in person goes to the dashboard; Keycloak's own page signs people in (and
 *  up, by invitation), so the old sign-in addresses go there. */
@Injectable({ providedIn: 'root' })
export class LoggedOutGuard  {
  constructor(private router: Router, private signIn: SignInService) {}

  canActivate(next: ActivatedRouteSnapshot, state: RouterStateSnapshot): Promise<boolean | UrlTree> {
    return this.signIn.whenKnown().then(user => {
      if (user) {
        return this.router.parseUrl('/dashboard');
      }
      if (['signin', 'signup', 'forgot-password', '', 'auth/restart'].includes(next.routeConfig?.path ?? '')) {
        this.signIn.signIn(next.queryParams.returnTo || this.signIn.pendingReturnTo() || '/dashboard');
        return false;
      }
      return true;
    });
  }
}
