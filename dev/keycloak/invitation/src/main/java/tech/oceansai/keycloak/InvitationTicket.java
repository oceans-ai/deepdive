package tech.oceansai.keycloak;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.keycloak.util.JsonSerialization;

/**
 * The ticket an invitation's email carries for a newly set-up account (made by the platform API,
 * functions/src/identity/keycloak-admin.ts inviteTicket): base64url(JSON { u: Keycloak user id, x: expiry, seconds })
 * "." base64url(HMAC-SHA256(secret, the first part)). The secret is shared by the API and Keycloak (DD_INVITE_SECRET).
 */
public final class InvitationTicket {
  private InvitationTicket() { }

  /** The user id the ticket is for, or null when it isn't valid (signature, expiry, shape). */
  public static String userOf(String ticket, byte[] secret, long nowSeconds) {
    if (ticket == null || secret == null || secret.length == 0) { return null; }
    int dot = ticket.indexOf('.');
    if (dot <= 0 || dot == ticket.length() - 1 || ticket.length() > 2000) { return null; }
    String body = ticket.substring(0, dot);
    try {
      Mac mac = Mac.getInstance("HmacSHA256");
      mac.init(new SecretKeySpec(secret, "HmacSHA256"));
      byte[] want = mac.doFinal(body.getBytes(StandardCharsets.US_ASCII));
      byte[] got = Base64.getUrlDecoder().decode(ticket.substring(dot + 1));
      if (!MessageDigest.isEqual(want, got)) { return null; }
      Map<?, ?> claims = JsonSerialization.readValue(Base64.getUrlDecoder().decode(body), Map.class);
      Object u = claims.get("u"), x = claims.get("x");
      if (!(u instanceof String) || !(x instanceof Number) || ((Number) x).longValue() < nowSeconds) { return null; }
      return (String) u;
    } catch (Exception e) {
      return null;
    }
  }
}
