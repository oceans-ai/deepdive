package tech.oceansai.keycloak;

import java.nio.charset.StandardCharsets;
import java.util.List;
import org.jboss.logging.Logger;
import org.keycloak.Config;
import org.keycloak.authentication.Authenticator;
import org.keycloak.authentication.AuthenticatorFactory;
import org.keycloak.models.AuthenticationExecutionModel;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.KeycloakSessionFactory;
import org.keycloak.provider.ProviderConfigProperty;

/** "deepdive invitation link" (InvitationAuthenticator), placed first in the realm's browser sign-in. The secret it
 *  shares with the platform API: DD_INVITE_SECRET (from the secret store; made up locally). */
public class InvitationAuthenticatorFactory implements AuthenticatorFactory {
  public static final String ID = "deepdive-invitation";
  private static final Logger LOG = Logger.getLogger(InvitationAuthenticatorFactory.class);
  private byte[] secret;

  @Override public Authenticator create(KeycloakSession session) { return new InvitationAuthenticator(secret); }
  @Override public void init(Config.Scope config) {
    String s = System.getenv("DD_INVITE_SECRET");
    secret = s == null || s.isBlank() ? null : s.getBytes(StandardCharsets.UTF_8);
    if (secret == null) { LOG.warn("DD_INVITE_SECRET is not set: invitation links will need a normal sign-in"); }
  }
  @Override public void postInit(KeycloakSessionFactory factory) { }
  @Override public void close() { }
  @Override public String getId() { return ID; }
  @Override public String getDisplayType() { return "deepdive invitation link"; }
  @Override public String getReferenceCategory() { return null; }
  @Override public boolean isConfigurable() { return false; }
  @Override public AuthenticationExecutionModel.Requirement[] getRequirementChoices() {
    return new AuthenticationExecutionModel.Requirement[] { AuthenticationExecutionModel.Requirement.ALTERNATIVE, AuthenticationExecutionModel.Requirement.DISABLED };
  }
  @Override public boolean isUserSetupAllowed() { return false; }
  @Override public String getHelpText() { return "Signs in someone just invited, with the ticket from their invitation email, until they have a password."; }
  @Override public List<ProviderConfigProperty> getConfigProperties() { return List.of(); }
}
