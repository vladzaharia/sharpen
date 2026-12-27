package here.sharpen.mobile;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class DeviceShareTest {
    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private final String page = Routes.publicUrl(routes.host, routes.root + "/rink-guides");

    private static JSONObject ask(String url) throws Exception {
        return new JSONObject().put("v", 1).put("id", "request-1").put("action", "share").put("url", url);
    }

    private String shared(String url) throws Exception {
        return DeviceMessage.share(ask(url).toString(), routes);
    }

    @Test public void aPageOfThisAppIsShared() throws Exception {
        for (String url : new String[] {routes.home, page, page + "/iceplex",
                page + "?guild=123456789012345678&view=map&day=2026-12-26"}) assertEquals(url, shared(url));
    }

    @Test public void nothingElseLeavesThePage() throws Exception {
        for (String url : new String[] {
            "https://evil.test/", Routes.publicUrl(Routes.AUTH, "/"), "http://" + routes.host + "/",
            "https://" + routes.host + ":8443/", "https://me@" + routes.host + "/", "intent://" + routes.host,
            routes.home + "api/profile", page + "#words", page + "?q=my+words", page + "?team=my%20words",
            page + "?my%20words=1", page + "?guild=123456789012345678&sig=0123456789abcdefghijkl",
            page + "?view=" + "a".repeat(101), page + "?team=a&team=b", "", "words"
        }) assertNull(url, shared(url));
        assertNull(DeviceMessage.share(ask(page).put("title", "words").toString(), routes));
        assertNull(DeviceMessage.share(ask(page).put("v", 2).toString(), routes));
        assertNull(DeviceMessage.share(ask(page).put("action", "sync").toString(), routes));
        assertNull(DeviceMessage.share("words", routes));
    }
}
