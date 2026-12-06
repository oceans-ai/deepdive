package tech.oceansai.keycloak;

import org.jboss.logging.Logger;
import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.authentication.Authenticator;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.RealmModel;
import org.keycloak.models.UserModel;
import org.keycloak.models.credential.PasswordCredentialModel;

/**
 * A sign-in step for someone just invited (platform plan, identity B2): the app's sign-in request carries the ticket
 * from their invitation email (the dd_invite parameter). For an account that has no password yet, the ticket signs
 * them in, their email counts as verified (the link came by email), and Keycloak's first steps follow in the same
 * sign-in (choose a password, accept the terms, give a name), so they arrive in the app signed in. Anything else (no
 * ticket, a bad or expired one, an account with a password: the ticket has been used) is left to the usual sign-in.
 */
public class InvitationAuthenticator implements Authenticator {
  static final String PARAM = "client_request_param_dd_invite";
  private static final Logger LOG = Logger.getLogger(InvitationAuthenticator.class);
  private final byte[] secret;

  InvitationAuthenticator(byte[] secret) { this.secret = secret; }

  @Override
  public void authenticate(AuthenticationFlowContext context) {
    String ticket = context.getAuthenticationSession().getClientNote(PARAM);
    if (ticket == null || ticket.isEmpty()) { context.attempted(); return; }
    String userId = InvitationTicket.userOf(ticket, secret, System.currentTimeMillis() / 1000);
    UserModel user = userId == null ? null : context.getSession().users().getUserById(context.getRealm(), userId);
    if (user == null || !user.isEnabled() || user.credentialManager().isConfiguredFor(PasswordCredentialModel.TYPE)) {
      if (userId == null) { LOG.debug("an invitation ticket that isn't valid"); }
      context.attempted();
      return;
    }
    user.setEmailVerified(true);
    if (user.getRequiredActionsStream().noneMatch(UserModel.RequiredAction.UPDATE_PASSWORD.name()::equals)) {
      user.addRequiredAction(UserModel.RequiredAction.UPDATE_PASSWORD);
    }
    context.setUser(user);
    context.success();
  }

  @Override
  public void action(AuthenticationFlowContext context) { context.attempted(); }

  @Override
  public boolean requiresUser() { return false; }

  @Override
  public boolean configuredFor(KeycloakSession session, RealmModel realm, UserModel user) { return true; }

  @Override
  public void setRequiredActions(KeycloakSession session, RealmModel realm, UserModel user) { }

  @Override
  public void close() { }
}
