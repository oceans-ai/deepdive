import { Injectable } from '@angular/core';
import { SignInService } from './services/sign-in.service';
import { ActivatedRouteSnapshot, RouterStateSnapshot, UrlTree } from '@angular/router';

/** Pages for signed-in people: anyone else goes to Keycloak's sign-in page, coming back here (an invitation's link
 *  keeps its details). */
@Injectable({ providedIn: 'root' })
export class LoggedInGuard  {
  constructor(private signIn: SignInService) {}

  canActivate(next: ActivatedRouteSnapshot, state: RouterStateSnapshot): Promise<boolean | UrlTree> {
    return this.signIn.whenKnown().then(user => {
      if (!user) {
        // an invitation's link for a newcomer carries a ticket (t) that signs them in to set up their account: it goes
        // to Keycloak, and not on to the page (nor stays in the address)
        const ticket = next.queryParams.t;
        if (ticket && state.url.startsWith('/join/')) {
          this.signIn.signIn(state.url.split('?')[0], { dd_invite: String(ticket) });
        } else {
          this.signIn.signIn(state.url);
        }
        return false;
      }
      return true;
    });
  }
}
