package tech.oceansai.keycloak;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;

/** The ticket as the platform API makes it (made-up secret and ids). */
class InvitationTicketTest {
  static final byte[] SECRET = "made-up invite secret".getBytes(StandardCharsets.UTF_8);

  static String ticket(String json, byte[] secret) throws Exception {
    String body = Base64.getUrlEncoder().withoutPadding().encodeToString(json.getBytes(StandardCharsets.UTF_8));
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(secret, "HmacSHA256"));
    return body + "." + Base64.getUrlEncoder().withoutPadding().encodeToString(mac.doFinal(body.getBytes(StandardCharsets.US_ASCII)));
  }

  @Test
  void valid() throws Exception {
    assertEquals("user-1", InvitationTicket.userOf(ticket("{\"u\":\"user-1\",\"x\":2000}", SECRET), SECRET, 1000));
  }

  @Test
  void refused() throws Exception {
    assertNull(InvitationTicket.userOf(ticket("{\"u\":\"user-1\",\"x\":999}", SECRET), SECRET, 1000), "expired");
    assertNull(InvitationTicket.userOf(ticket("{\"u\":\"user-1\",\"x\":2000}", "another".getBytes(StandardCharsets.UTF_8)), SECRET, 1000), "another secret");
    String t = ticket("{\"u\":\"user-1\",\"x\":2000}", SECRET);
    String forged = Base64.getUrlEncoder().withoutPadding().encodeToString("{\"u\":\"admin\",\"x\":2000}".getBytes(StandardCharsets.UTF_8)) + t.substring(t.indexOf('.'));
    assertNull(InvitationTicket.userOf(forged, SECRET, 1000), "changed");
    assertNull(InvitationTicket.userOf("nonsense", SECRET, 1000));
    assertNull(InvitationTicket.userOf(t, null, 1000), "no secret");
  }
}
