package here.sharpen.mobile;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Test;

public class PlanRefreshTest {
    private static final String SCOPE = "0123456789abcdef0123456789abcdef";
    private static final String COOKIE = "__Secure-sharpen.session_token=test." + "A".repeat(43) + "=";
    private final Routes stride = new Routes("stride");

    private JSONObject data() throws JSONException {
        return new JSONObject().put("scope", SCOPE).put("guild", "42").put("at", 10_000)
                .put("expires", 20_000).put("from", 0).put("to", 200_000).put("plans", new JSONArray())
                .put("refresh", "{\"drive\":25}")
                .put("skates", new JSONArray().put(new JSONObject().put("id", "pair-1")
                        .put("name", "Personal skates").put("count", 5).put("interval", 5).put("dueKey", SCOPE)));
    }

    @Test public void onlyOneExactSessionCookieMayGoToTheOwnedProductEndpoint() {
        assertEquals(COOKIE, PlanRefreshService.session("x=private; " + COOKIE + "; another=secret"));
        assertNull(PlanRefreshService.session(COOKIE + "; " + COOKIE));
        assertNull(PlanRefreshService.session("x" + COOKIE));
        assertNull(PlanRefreshService.session("__Secure-sharpen_session=invalid"));
        assertNull(PlanRefreshService.session(COOKIE + "\nHeader: no"));
        assertNull(PlanRefreshService.session(null));
        Routes rally = new Routes("rally");
        assertEquals(Routes.publicUrl(stride.host, "/api/player/device"), PlanRefreshService.endpoint(stride));
        assertEquals(Routes.publicUrl(rally.host, "/api/gameday/device"), PlanRefreshService.endpoint(rally));
    }

    private static PlanRefreshService.Answer answer(int status, String body) {
        return PlanRefreshService.answer(status,
                body == null ? null : new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
    }

    @Test public void onlyAListedRefusalClearsThePlan() {
        for (int status : new int[]{403, 404}) {
            for (String code : new String[]{"not-member", "rally-seat", "not-yours"}) {
                assertEquals(PlanRefreshService.Answer.LOST, answer(status, "{\"code\":\"" + code + "\"}"));
            }
            for (String code : new String[]{"timed-out", "screening", "teams-off", "unheard-of"}) {
                assertEquals(PlanRefreshService.Answer.PAUSED,
                        answer(status, "{\"error\":\"No.\",\"code\":\"" + code + "\"}"));
            }
            for (String body : new String[]{"{\"error\":\"Calendar unavailable.\"}", "<html>not-member</html>",
                    "", null}) {
                assertEquals(PlanRefreshService.Answer.LATER, answer(status, body));
            }
        }
        String lost = "{\"code\":\"not-member\"}";
        assertEquals(PlanRefreshService.Answer.EXPIRED, answer(401, lost));
        for (int status : new int[]{302, 429, 500, 503}) {
            assertEquals(PlanRefreshService.Answer.LATER, answer(status, lost));
        }
        assertEquals(PlanRefreshService.Answer.READ, answer(200, null));
    }

    @Test public void onlyPlannerChoicesAreSubmittedAndAChangedReadFailsTheRaceCheck() throws Exception {
        var original = DeviceMessage.snapshot(data(), stride);
        JSONObject request = new JSONObject(new String(PlanRefreshService.body(original), StandardCharsets.UTF_8));
        assertEquals(2, request.length());
        assertEquals(original.scope(), request.getString("scope"));
        assertEquals(original.refresh(), request.getString("refresh"));
        assertTrue(PlanRefreshService.same(original, DeviceMessage.snapshot(data(), stride)));
        for (JSONObject changed : new JSONObject[]{data().put("guild", "43"), data().put("scope", "e".repeat(32)),
                data().put("at", 10_001), data().put("refresh", "{}")}) {
            assertFalse(PlanRefreshService.same(original, DeviceMessage.snapshot(changed, stride)));
        }
        assertThrows(IOException.class, () -> PlanRefreshService.readBody(
                new ByteArrayInputStream(new byte[DeviceMessage.MAX_BYTES + 1])));
    }

    @Test public void migrationAcceptsOneSignedCookieVerbatimAndRejectsAmbiguousSessions() {
        String name = "__Secure-sharpen.session_token=";
        String raw = name + "opaque-token." + "a".repeat(40) + "+/A=";
        String encoded = raw.replace("+/A=", "%2B%2FA%3D");
        String attributes = "; Path=/; Secure; HttpOnly; SameSite=Lax";
        for (String signed : List.of(raw, encoded)) {
            assertEquals(signed, PlanRefreshService.session("other=ignored; " + signed));
            assertEquals(signed, PlanRefreshService.checkedCookie(List.of(signed + attributes)));
            assertNull(PlanRefreshService.checkedCookie(List.of(signed + attributes, COOKIE + attributes)));
            assertNull(PlanRefreshService.checkedCookie(List.of(signed + "; Path=/; Secure")));
            assertNull(PlanRefreshService.checkedCookie(List.of(signed + "; Path=/api; Secure; HttpOnly")));
            assertNull(PlanRefreshService.session(signed + "; " + signed));
            assertNull(PlanRefreshService.session(COOKIE + "; " + signed));
            assertNull(PlanRefreshService.session(signed + "; " + COOKIE));
            assertNull(PlanRefreshService.session(signed + "\r\n"));
        }
        for (String invalid : List.of(encoded.replace("%2B", "%0A"), encoded.replace("%3D", "%253D"),
                raw.replace("opaque-token.", ""), raw.replace("opaque-token", "review.opaque-token"),
                raw.replace("a+/", "+/"), raw.replace("A=", "Z="), raw.replace("=", ""), raw + "=",
                raw.replace("token=", "token2="))) {
            assertNull(PlanRefreshService.session(invalid));
        }
    }

    @Test public void retiredSessionsCannotAuthorizeAnOrdinaryOrReviewerRefresh() {
        String attributes = "; Path=/; Secure; HttpOnly; SameSite=Lax";
        for (String name : new String[] { "__Secure-sharpen_session=", "sharpen_session=" }) {
            for (String prefix : new String[] { "test.", "review.test." }) {
                String old = name + prefix + "x".repeat(43);
                assertNull(PlanRefreshService.session(old));
                assertNull(PlanRefreshService.session(old + "; " + COOKIE));
                assertNull(PlanRefreshService.session(COOKIE + "; " + old));
                assertNull(PlanRefreshService.checkedCookie(List.of(old + attributes)));
                assertNull(PlanRefreshService.checkedCookie(List.of(COOKIE + attributes, old + attributes)));
            }
        }
        for (String unsafe : new String[]{"", "; Secure; HttpOnly", "; Path=/; Secure", "; Path=/; HttpOnly",
                "; Path=/api; Secure; HttpOnly"}) {
            assertNull(PlanRefreshService.checkedCookie(List.of(COOKIE + unsafe)));
        }
    }

    @Test public void onlyAnAuthorizedRulePageForThisClubCanBeIndexed() throws Exception {
        JSONObject rule = new JSONObject().put("id", SCOPE).put("title", "Rule 10")
                .put("path", stride.root + "/rules?guild=42&rule=" + SCOPE);
        var valid = data().put("rules", new JSONArray().put(rule));
        assertEquals(1, DeviceMessage.snapshot(valid, stride).rules().size());
        rule.put("path", stride.root + "/rules?guild=43&rule=" + SCOPE);
        assertThrows(JSONException.class, () -> DeviceMessage.snapshot(valid, stride));
        rule.put("path", stride.root + "/rules?guild=42&rule=" + SCOPE + "&answer=in");
        assertThrows(JSONException.class, () -> DeviceMessage.snapshot(valid, stride));
    }
}
