package here.sharpen.mobile;

import static org.junit.Assert.*;

import android.app.job.JobScheduler;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.AdaptiveIconDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.provider.AlarmClock;
import android.view.View;
import android.view.ViewTreeObserver;
import android.webkit.CookieManager;
import android.webkit.WebView;
import android.widget.TextView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import here.sharpen.mobile.OfflineRunner.Shell;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DeviceBridgeTest {
    private static final String SCOPE = "0123456789abcdef0123456789abcdef";
    private static final long NOW = 1_800_000_000_000L;
    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private ActivityScenario<MainActivity> scenario;
    private Shell shell;
    private int sequence;

    @Before public void start() throws Exception {
        scenario = ActivityScenario.launch(MainActivity.class);
        AtomicReference<Shell> active = new AtomicReference<>();
        scenario.onActivity(activity -> active.set((Shell) activity));
        shell = active.get();
        assertEquals(routes.home, shell.loaded.poll(15, TimeUnit.SECONDS));
        new PlanStore(shell).clear();
    }

    @After public void close() {
        if (scenario != null) scenario.close();
        if (shell != null) new PlanStore(shell).clear();
    }

    private JSONObject send(JSONObject request) throws Exception {
        String id = "request-" + (++sequence);
        request.put("v", 1).put("id", id);
        String script = "window.sharpenDevice.onmessage = function(e){document.title=e.data};"
                + "window.sharpenDevice.postMessage(" + JSONObject.quote(request.toString()) + ")";
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            web.evaluateJavascript(script, null);
        });
        String json = shell.answers.poll(15, TimeUnit.SECONDS);
        assertNotNull("The trusted document should receive a device reply", json);
        JSONObject reply = new JSONObject(json);
        assertEquals(id, reply.getString("id"));
        assertEquals(1, reply.getInt("v"));
        return reply;
    }

    private ActivityInfo launcher(String name) {
        Intent open = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
                .setPackage(shell.getPackageName());
        List<ResolveInfo> choices = shell.getPackageManager().queryIntentActivities(open, 0);
        assertEquals(1, choices.size());
        ActivityInfo entry = choices.get(0).activityInfo;
        assertEquals("here.sharpen.mobile.Launcher" + name, entry.name);
        assertEquals(MainActivity.class.getName(), entry.targetActivity);
        assertEquals(entry.name, LauncherIcons.current(shell).name);
        assertNotNull(shell.getDrawable(entry.getIconResource()));
        assertTrue(GameShortcuts.choices(shell, true).stream()
                .allMatch(shortcut -> entry.name.equals(shortcut.getActivity().getClassName())));
        assertEquals(MainActivity.class.getName(), GameShortcuts.link(shell, routes, "/").resolveActivity(
                shell.getPackageManager()).getClassName());
        return entry;
    }

    private int rendering(Drawable icon) {
        assertNotNull(icon);
        int side = 96;
        Bitmap bitmap = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888);
        icon.setBounds(0, 0, side, side);
        icon.draw(new Canvas(bitmap));
        int[] colors = new int[side * side];
        bitmap.getPixels(colors, 0, side, 0, 0, side, side);
        bitmap.recycle();
        assertTrue(Arrays.stream(colors).anyMatch(value -> (value >>> 24) > 128));
        return Arrays.hashCode(colors);
    }

    @Test public void launcherChangesIndependentlyOfSchedulesAndOnlyForBundledIcons() throws Exception {
        JSONObject request = new JSONObject().put("action", "icon");
        assertTrue(send(request).getBoolean("ok"));
        int original = launcher("AppIcon").getIconResource();
        try {
            assertFalse(send(request.put("icon", "MainActivity")).getBoolean("ok"));
            assertFalse(send(request.put("icon", "../icon")).getBoolean("ok"));
            assertEquals(original, launcher("AppIcon").getIconResource());
            assertTrue(send(request.put("icon", "LightTeal")).getBoolean("ok"));
            int light = launcher("LightTeal").getIconResource();
            assertNotEquals(original, light);
            assertTrue(send(request).getBoolean("ok"));
            assertEquals(light, launcher("LightTeal").getIconResource());
            assertTrue(send(request.put("icon", "DarkLime")).getBoolean("ok"));
            assertNotEquals(light, launcher("DarkLime").getIconResource());
            assertTrue(send(request.put("icon", "Pride")).getBoolean("ok"));
            assertNotEquals(original, launcher("Pride").getIconResource());
            String[] names = shell.getResources().getStringArray(R.array.launcher_icons);
            String[] releases = shell.getResources().getStringArray(R.array.launcher_opens);
            assertEquals(names.length, releases.length);
            Set<Integer> images = new HashSet<>();
            Set<Integer> editions = new HashSet<>();
            images.add(rendering(shell.getDrawable(original)));
            for (int i = 1; i < names.length; i++) {
                long release = Long.parseLong(releases[i]);
                if (release > 0) assertFalse(LauncherIcons.select(shell, names[i], release - 1));
                assertTrue(LauncherIcons.select(shell, names[i], release));
                AdaptiveIconDrawable image = (AdaptiveIconDrawable) shell.getDrawable(launcher(names[i]).getIconResource());
                assertTrue(names[i], images.add(rendering(image)));
                if (Build.VERSION.SDK_INT >= 33 && (release > 0 || names[i].equals("Pride"))) {
                    assertTrue(names[i], editions.add(rendering(image.getMonochrome())));
                }
            }
            assertNull(new PlanStore(shell).read());
        } finally {
            assertTrue(send(request.put("icon", "AppIcon")).getBoolean("ok"));
            assertEquals(original, launcher("AppIcon").getIconResource());
        }
    }

    private JSONObject snapshot(String scope, long at) throws JSONException {
        JSONObject game = new JSONObject().put("id", "game-34").put("kind", "game")
                .put("place", "West arena · North entrance").put("title", "Owls at Blue")
                .put("start", at + 120 * DeviceMessage.MINUTE).put("end", at + 180 * DeviceMessage.MINUTE)
                .put("pack", at + 40 * DeviceMessage.MINUTE)
                .put("leave", at + 55 * DeviceMessage.MINUTE).put("arrive", at + 90 * DeviceMessage.MINUTE)
                .put("dress", at + 110 * DeviceMessage.MINUTE).put("zone", "America/Los_Angeles")
                .put("path", routes.root + "?guild=42").put("confirmed", true)
                .put("include", true).put("cancelled", false).put("room", "3");
        if (routes.product.equals("stride")) {
            game.put("jersey", "dark").put("spot", "Left wing").put("duties", new JSONArray().put("Pucks"));
        } else {
            game.put("published", at).put("bench", new JSONArray().put("Line 1 · Hall 6, Jo 9, Reed 27")
                    .put("Pair 1 · Pat 3, Kelly 18").put("Goal · Dana 31"));
        }
        return new JSONObject().put("action", "sync").put("snapshot", new JSONObject()
                .put("scope", scope).put("guild", "42").put("from", at).put("to", at + 56 * DeviceMessage.DAY)
                .put("at", at).put("expires", at + DeviceMessage.DAY).put("plans", new JSONArray().put(game)));
    }

    private void drain() throws Exception {
        CountDownLatch saved = new CountDownLatch(1);
        PlanStore.SERIAL.execute(saved::countDown);
        assertTrue(saved.await(15, TimeUnit.SECONDS));
        InstrumentationRegistry.getInstrumentation().waitForIdleSync();
    }

    @Test public void documentCanSaveOnlyItsOwnCurrentClubAndNeverGetsPersonalFieldsBack() throws Exception {
        JSONObject sync = send(snapshot(SCOPE, NOW));
        assertTrue(sync.toString(), sync.getBoolean("ok"));
        assertFalse(sync.has("accepted"));
        assertFalse(sync.getBoolean("calendar"));
        assertFalse(sync.getBoolean("alerts"));
        assertTrue(sync.getJSONArray("features").toString().contains("\"gameDay\""));
        assertEquals(routes.product.equals("rally"), sync.getJSONArray("features").toString().contains("\"teamFollow\""));
        if (routes.product.equals("rally")) {
            assertFalse(sync.getJSONArray("features").toString().contains("\"workout\""));
            assertFalse(sync.getJSONArray("features").toString().contains("\"wake\""));
            JSONObject wake = new JSONObject().put("action", "wake").put("scope", SCOPE)
                    .put("plan", "game-34").put("time", NOW + DeviceMessage.MINUTE);
            assertFalse(send(wake).getBoolean("ok"));
            assertTrue(shell.clocks.isEmpty());
            JSONObject old = new JSONObject().put("id", "8960cfb1-abcd-48c9-a123-0123456789ab")
                    .put("kind", "hockey").put("start", NOW - 90000).put("end", NOW).put("pauses", new JSONArray());
            JSONObject blocked = send(new JSONObject().put("action", "workout").put("scope", SCOPE).put("workout", old));
            assertFalse(blocked.getBoolean("ok"));
            assertFalse(blocked.toString().contains(old.getString("id")));
        }
        assertFalse(sync.toString().contains("Blue"));
        JSONObject stale = send(snapshot(SCOPE, NOW - 1));
        assertEquals("stale", stale.getString("error"));
        assertFalse(stale.has("accepted"));
        JSONObject invalid = snapshot(SCOPE, NOW + 1);
        invalid.getJSONObject("snapshot").getJSONArray("plans").getJSONObject(0)
                .put("path", routes.root + "?guild=42&sig=private");
        assertFalse(send(invalid).getBoolean("ok"));
        String next = "11111111111111111111111111111111";
        assertTrue(send(snapshot(next, NOW + 2)).getBoolean("ok"));
        assertEquals("stale", send(snapshot(SCOPE, NOW + 1)).getString("error"));
        assertEquals("stale", send(new JSONObject().put("action", "save").put("scope", SCOPE)
                .put("plan", "game-34")).getString("error"));
        assertEquals(next, new PlanStore(shell).read().snapshot().scope());
        assertTrue(send(new JSONObject().put("action", "clear")).getBoolean("ok"));
        assertNull(new PlanStore(shell).read());
    }

    @Test public void anUnavailableCalendarCannotDisableTheSavedCardOrOtherActions() throws Exception {
        SharedPreferences calendars = shell.getSharedPreferences("calendar", Context.MODE_PRIVATE);
        String selection = "calendar:" + SCOPE;
        calendars.edit().putString(selection, "vanished").apply();
        try {
            JSONObject partial = send(snapshot(SCOPE, NOW));
            assertFalse(partial.getBoolean("ok"));
            assertTrue(partial.getBoolean("accepted"));
            assertFalse(partial.getBoolean("calendar"));
            assertTrue(partial.has("features"));
            assertEquals("vanished", calendars.getString(selection, ""));
            assertEquals(SCOPE, new PlanStore(shell).read().snapshot().scope());
            JSONObject unavailable = send(new JSONObject().put("action", "save").put("scope", SCOPE)
                    .put("plan", "unknown"));
            assertFalse(unavailable.has("accepted"));
        } finally {
            calendars.edit().remove(selection).apply();
        }
    }

    @Test public void calendarConsentCanBeWithdrawnWithoutReadingAnyCalendar() throws Exception {
        if (!routes.product.equals("stride")) return;
        assertTrue(send(snapshot(SCOPE, NOW)).getBoolean("ok"));
        HockeyCalendars calendars = new HockeyCalendars(shell);
        calendars.checks(SCOPE, java.util.Collections.singleton("calendar-key"));
        JSONObject off = new JSONObject().put("scope", SCOPE).put("action", "conflicts")
                .put("enabled", false).put("ranges", new JSONArray());
        assertTrue(send(off).getBoolean("ok"));
        assertFalse(calendars.preferences.contains("checks:" + SCOPE));
        assertNull(calendars.checks(SCOPE));
        off.getJSONArray("ranges").put(new JSONObject().put("id", "game-34").put("start", NOW)
                .put("end", NOW + DeviceMessage.MINUTE));
        assertEquals("denied", send(off).getString("error"));
    }

    @Test public void clockHandoffOnlyShowsTheDeviceAlarmListInStride() throws Exception {
        JSONObject status = send(snapshot(SCOPE, NOW));
        boolean stride = routes.product.equals("stride");
        boolean clock = stride && new Intent(AlarmClock.ACTION_SHOW_ALARMS)
                .resolveActivity(shell.getPackageManager()) != null;
        assertEquals(clock, status.getJSONArray("features").toString().contains("\"clock\""));
        JSONObject request = new JSONObject().put("scope", SCOPE).put("action", "clock");
        if (!stride) {
            assertEquals("unsupported", send(request).getString("error"));
            assertTrue(shell.clocks.isEmpty());
        } else if (clock) {
            assertTrue(send(request).getBoolean("ok"));
            Intent handoff = shell.clocks.poll();
            assertNotNull(handoff);
            assertEquals(AlarmClock.ACTION_SHOW_ALARMS, handoff.getAction());
            assertNull(handoff.getExtras());
            assertNull(handoff.getData());
        }
    }

    @Test public void recoveryShowsALastConfirmedReadOnlyCardAfterRelaunch() throws Exception {
        assertTrue(send(snapshot(SCOPE, NOW)).getBoolean("ok"));
        SharedPreferences cache = shell.getSharedPreferences("hockey", Context.MODE_PRIVATE);
        // Reopen a copy written before Rally stopped saving personal trip times.
        String legacy = snapshot(SCOPE, NOW).getJSONObject("snapshot").toString();
        long elapsed = cache.getLong("elapsed", -1);
        assertTrue(cache.edit().putString("copy", legacy).commit());
        scenario.close();
        scenario = ActivityScenario.launch(MainActivity.class);
        scenario.onActivity(activity -> shell = (Shell) activity);
        assertEquals(routes.home, shell.loaded.poll(15, TimeUnit.SECONDS));
        // Rally updates the legacy copy on its first read. The change listener
        // can schedule a second read after drain's marker, so wait for the card.
        CountDownLatch rendered = new CountDownLatch(1);
        scenario.onActivity(activity -> {
            View card = activity.findViewById(R.id.offline_game);
            card.getViewTreeObserver().addOnGlobalLayoutListener(new ViewTreeObserver.OnGlobalLayoutListener() {
                @Override public void onGlobalLayout() {
                    if (!card.isShown()) return;
                    card.getViewTreeObserver().removeOnGlobalLayoutListener(this);
                    rendered.countDown();
                }
            });
            activity.rendererGone(activity.findViewById(R.id.web));
        });
        assertTrue(rendered.await(15, TimeUnit.SECONDS));
        scenario.onActivity(activity -> {
            assertTrue(activity.findViewById(R.id.offline_game).isShown());
            assertTrue(activity.findViewById(R.id.problem).isShown());
            TextView title = activity.findViewById(R.id.game_title);
            TextView details = activity.findViewById(R.id.game_details);
            assertEquals("Owls at Blue", title.getText().toString());
            String rows = GameSurfacesTest.trip(activity.findViewById(R.id.recovery));
            assertTrue(rows.contains("Locker room 3"));
            assertTrue(rows.contains("Dressed by "));
            assertEquals(elapsed, cache.getLong("elapsed", -1));
            assertEquals(routes.product.equals("stride"), cache.getString("copy", "").contains("\"leave\""));
            if (routes.product.equals("stride")) {
                assertTrue(rows.startsWith("Pack "));
                assertTrue(rows.indexOf("\nLeave ") > 0);
                assertTrue(rows.contains("Dark jersey"));
                assertTrue(rows.contains("Duty: Pucks"));
            } else {
                assertFalse(rows.contains("Pack "));
                assertFalse(rows.contains("Leave "));
                assertFalse(rows.contains("Arrive "));
                assertTrue(rows.contains("Kelly 18"));
            }
            View retry = activity.findViewById(R.id.retry);
            assertTrue(retry.isShown());
            retry.performClick();
            assertTrue(activity.findViewById(R.id.offline_game).isShown());
            assertFalse(retry.isEnabled());
        });
        assertEquals(routes.home, shell.loaded.poll(15, TimeUnit.SECONDS));
    }

    @Test public void signInNeverReceivesTheBridgeAndClearsThePreviousCopy() throws Exception {
        assertTrue(send(snapshot(SCOPE, NOW)).getBoolean("ok"));
        String auth = Routes.publicUrl(Routes.AUTH, "/signin");
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            web.loadUrl(auth);
        });
        assertEquals(auth, shell.loaded.poll(15, TimeUnit.SECONDS));
        LinkedBlockingQueue<String> answer = new LinkedBlockingQueue<>();
        scenario.onActivity(activity -> {
            WebView web = activity.findViewById(R.id.web);
            assertFalse(web.canGoBack());
            web.evaluateJavascript("typeof window.sharpenDevice", answer::add);
        });
        assertEquals("\"undefined\"", answer.poll(15, TimeUnit.SECONDS));
        drain();
        assertNull(new PlanStore(shell).read());
    }

    @Test public void failedGameLinksNeverShowADifferentGameClubOrTeam() throws Exception {
        JSONObject data = snapshot(SCOPE, NOW);
        JSONArray plans = data.getJSONObject("snapshot").getJSONArray("plans");
        String prefix = routes.root + (routes.product.equals("stride") ? "/games/" : "/");
        JSONObject first = plans.getJSONObject(0).put("path", prefix + "34?guild=42&team=a");
        plans.put(new JSONObject(first.toString()).put("id", "sharpening-4").put("kind", "sharpening")
                .put("start", NOW + DeviceMessage.MINUTE).put("title", "Sharpening"));
        plans.put(new JSONObject(first.toString()).put("id", "game-35").put("kind", "practice")
                .put("path", prefix + "35?guild=42&team=b").put("title", "Team B practice")
                .put("start", NOW + 150 * DeviceMessage.MINUTE));
        assertTrue(send(data).getBoolean("ok"));
        failed(routes.home, "Owls at Blue");
        String game = Routes.publicUrl(routes.host, prefix + "35");
        failed(game + "?team=b&guild=42&tab=roll", "Team B practice");
        failed(game + "?guild=43", "");
        failed(game + "?guild=42&team=a", "");
        failed(game + "?guild=42&guild=42", "");
        failed(game + "0?guild=42", "");
        failed(Routes.publicUrl(Routes.AUTH, "/signin"), "");
        HockeyLink marker = new HockeyLink(routes, SCOPE, "E877F30D-271F-44CF-B0DD-FEED4534B619");
        String url = marker.url(marker.key("game-35"));
        failed(url, "Team B practice");
        failed(url + "&extra=1", "");
        failed(url.replace(marker.group, SCOPE), "");
        scenario.onActivity(activity -> activity.onNewIntent(new android.content.Intent(
                android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url))));
        assertEquals(game + "?guild=42&team=b", shell.loaded.poll(15, TimeUnit.SECONDS));
    }

    private void failed(String url, String expected) throws Exception {
        scenario.onActivity(activity -> activity.problem(R.string.cant_open, url));
        drain();
        scenario.onActivity(activity -> {
            TextView title = activity.findViewById(R.id.game_title);
            assertEquals(url, expected, title.getText().toString());
            assertEquals(url, !expected.isEmpty(), activity.findViewById(R.id.offline_game).isShown());
        });
    }

    @Test public void onlyExplicitSignOutRequestsAnAccountSwitch() throws Exception {
        shell.getSharedPreferences("browser-mode", android.content.Context.MODE_PRIVATE).edit().clear().apply();
        assertTrue(send(new JSONObject().put("action", "clear")).getBoolean("ok"));
        assertFalse(shell.switchingAccount());
        assertTrue(send(new JSONObject().put("action", "clear").put("signedOut", true)).getBoolean("ok"));
        assertTrue(shell.switchingAccount());
        shell.getSharedPreferences("browser-mode", android.content.Context.MODE_PRIVATE).edit().clear().apply();
    }

    @Test public void backgroundWorkSuspendsAcrossTimeoutAndResumesOnlyForTheVerifiedClub() throws Exception {
        JSONObject message = snapshot(SCOPE, NOW);
        message.getJSONObject("snapshot").put("refresh", "{}");
        PlanRefreshService.forget(shell, SCOPE);
        assertFalse(send(message).getBoolean("background"));
        JSONObject command = new JSONObject().put("scope", SCOPE).put("action", "background").put("enabled", true);
        assertTrue(send(command).getBoolean("background"));
        assertTrue(send(new JSONObject().put("action", "clear")).getBoolean("ok"));
        assertTrue(shell.getSystemService(JobScheduler.class).getAllPendingJobs().stream()
                .noneMatch(job -> job.getService().getClassName().equals(PlanRefreshService.class.getName())));
        assertTrue(send(message).getBoolean("background"));
        assertTrue(send(new JSONObject().put("action", "clear").put("revoked", true)).getBoolean("ok"));
        assertFalse(send(message).getBoolean("background"));
    }

    @Test public void revocationTargetsOneClubAndExplicitSignOutStopsEveryAutomaticWrite() throws Exception {
        String other = "44444444444444444444444444444444";
        SharedPreferences calendar = shell.getSharedPreferences("calendar", Context.MODE_PRIVATE);
        SharedPreferences alerts = shell.getSharedPreferences("alert-options", Context.MODE_PRIVATE);
        SharedPreferences finder = shell.getSharedPreferences("finder", Context.MODE_PRIVATE);
        SharedPreferences refresh = shell.getSharedPreferences("refresh", Context.MODE_PRIVATE);
        assertTrue(send(snapshot(SCOPE, NOW)).getBoolean("ok"));
        for (String owner : new String[]{SCOPE, other}) {
            calendar.edit().putString("calendar:" + owner, "target")
                    .putBoolean("details:" + owner, true).putBoolean("checks:" + owner, true)
                    .putStringSet("checked:" + owner, java.util.Collections.singleton("first")).apply();
            alerts.edit().putBoolean(owner, true).apply();
            finder.edit().putBoolean(owner, true).apply();
            refresh.edit().putBoolean(owner, true).apply();
        }
        String writer = new HockeyCalendars(shell).link(SCOPE).url("reference");
        JSONObject timeout = new JSONObject().put("action", "clear").put("revoked", false).put("scope", other);
        assertTrue(send(timeout).getBoolean("ok"));
        assertEquals(SCOPE, new PlanStore(shell).read().snapshot().scope());
        assertTrue(alerts.contains(other));
        JSONObject lost = new JSONObject().put("action", "clear").put("revoked", true).put("scope", other);
        assertTrue(send(lost).getBoolean("ok"));
        assertEquals(SCOPE, new PlanStore(shell).read().snapshot().scope());
        for (SharedPreferences options : new SharedPreferences[]{alerts, finder, refresh}) {
            assertTrue(options.contains(SCOPE));
            assertFalse(options.contains(other));
        }
        assertTrue(calendar.contains("calendar:" + SCOPE));
        assertFalse(calendar.contains("calendar:" + other));
        assertFalse(calendar.contains("checked:" + other));
        assertTrue(send(new JSONObject().put("action", "clear").put("signedOut", true)).getBoolean("ok"));
        assertNull(new PlanStore(shell).read());
        for (SharedPreferences options : new SharedPreferences[]{alerts, finder, refresh}) {
            assertFalse(options.contains(SCOPE));
        }
        for (String feature : new String[]{"calendar:", "details:", "checks:", "checked:"}) {
            assertFalse(calendar.contains(feature + SCOPE));
        }
        assertEquals(writer, new HockeyCalendars(shell).link(SCOPE).url("reference"));
        shell.getSharedPreferences("browser-mode", Context.MODE_PRIVATE).edit().clear().apply();
    }

    @Test public void aPausedPlanIsHiddenAndKeptUntilItsOwnExpiry() throws Exception {
        PlanStore store = new PlanStore(shell);
        assertTrue(send(snapshot(SCOPE, NOW)).getBoolean("ok"));
        new HockeyDevice(shell).pause();
        assertNull(store.shown());
        assertEquals(SCOPE, store.read().snapshot().scope());
        assertTrue(send(snapshot(SCOPE, NOW)).getBoolean("ok"));
        assertNull(store.shown());
        assertTrue(send(snapshot(SCOPE, NOW + 1)).getBoolean("ok"));
        assertEquals(SCOPE, store.shown().snapshot().scope());
        new HockeyDevice(shell).pause();
        shell.getSharedPreferences("hockey", Context.MODE_PRIVATE).edit().putInt("boot", -2)
                .putLong("wall", System.currentTimeMillis() - DeviceMessage.DAY).commit();
        assertNull(store.read());
    }

    @Test public void repeatedWebMessagesNeverRestartTheOfflineLifetime() throws Exception {
        JSONObject message = snapshot(SCOPE, NOW);
        assertTrue(send(message).getBoolean("ok"));
        PlanStore.Sample first = new PlanStore(shell).read();
        message.getJSONObject("snapshot").put("refresh", "{}");
        assertTrue(send(message).getBoolean("ok"));
        PlanStore.Sample second = new PlanStore(shell).read();
        assertEquals(first.elapsed(), second.elapsed());
        assertEquals(first.wall(), second.wall());
        assertEquals("{}", second.snapshot().refresh());
    }

    @Test public void theWebViewOnlyLendsItsOwnSecureSessionCookieForTheRightAudience() {
        org.junit.Assume.assumeTrue(android.os.Build.PRODUCT.startsWith("sdk_")
                || android.os.Build.MODEL.contains("Emulator"));
        String url = PlanRefreshService.endpoint(routes);
        CookieManager cookies = CookieManager.getInstance();
        String key = "__Secure-sharpen_session=";
        String migrated = "__Secure-sharpen.session_token=";
        String signed = migrated + "fixture.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa%2B%2FA%3D";
        String token = "fixture.aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        String attributes = "; Path=/; Secure; HttpOnly; SameSite=Lax";
        try {
            cookies.setCookie(url, key + token + attributes);
            assertNull(PlanRefreshService.browserCookie(url));
            cookies.setCookie(url, key + "review." + token + attributes);
            assertNull(PlanRefreshService.browserCookie(url));
            cookies.setCookie(url, signed + attributes);
            assertNull(PlanRefreshService.browserCookie(url));
            cookies.setCookie(url, key + "; Max-Age=0" + attributes);
            assertEquals(signed, PlanRefreshService.browserCookie(url));
            assertNull(PlanRefreshService.browserCookie(url + "?next=wrong"));
            assertNull(PlanRefreshService.browserCookie(Routes.publicUrl(routes.host, "/")));
            assertNull(PlanRefreshService.browserCookie(PlanRefreshService.endpoint(
                    new Routes(routes.product.equals("stride") ? "rally" : "stride"))));
        } finally {
            cookies.setCookie(url, migrated + "; Max-Age=0" + attributes);
            cookies.setCookie(url, key + "; Max-Age=0" + attributes);
        }
    }

    @Test public void aNewReviewerSessionCannotInheritSearchOrRefresh() throws Exception {
        String sample = "90000000000000000001";
        String first = "22222222222222222222222222222222";
        String second = "33333333333333333333333333333333";
        android.content.SharedPreferences search = shell.getSharedPreferences(
                "finder", android.content.Context.MODE_PRIVATE);
        search.edit().remove(first).remove(second).apply();
        JSONObject testClub = snapshot(first, NOW);
        JSONObject copy = testClub.getJSONObject("snapshot").put("guild", sample).put("refresh", "{}");
        copy.getJSONArray("plans").getJSONObject(0).put("path", routes.root + "?guild=" + sample);
        JSONObject saved = send(testClub);
        assertFalse(saved.toString(), saved.getBoolean("search"));
        assertEquals(NOW + DeviceMessage.DAY / 2, new PlanStore(shell).read().snapshot().expires());
        JSONObject command = new JSONObject().put("scope", first).put("enabled", true);
        assertTrue(send(command.put("action", "search")).getBoolean("search"));
        assertTrue(send(command.put("action", "background")).getBoolean("background"));
        assertTrue(send(new JSONObject().put("action", "clear").put("signedOut", true)).getBoolean("ok"));
        assertNull(new PlanStore(shell).read());
        copy.put("scope", second);
        JSONObject reset = send(testClub);
        assertFalse(reset.getBoolean("background"));
        assertFalse(reset.getBoolean("search"));
        assertFalse(reset.getBoolean("alerts"));
        assertFalse(reset.getBoolean("calendar"));
        assertEquals("stale", send(command).getString("error"));
        assertTrue(send(new JSONObject().put("action", "clear")).getBoolean("ok"));
        search.edit().remove(first).remove(second).apply();
        shell.getSharedPreferences("browser-mode", android.content.Context.MODE_PRIVATE).edit().clear().apply();
    }
}
