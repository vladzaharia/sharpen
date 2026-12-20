package here.sharpen.mobile;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import android.Manifest;
import android.app.UiAutomation;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.CalendarContract;
import android.provider.CalendarContract.Calendars;
import android.provider.CalendarContract.Events;
import android.provider.CalendarContract.Reminders;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.filters.SdkSuppress;
import androidx.test.platform.app.InstrumentationRegistry;
import here.sharpen.mobile.DeviceMessage.Range;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import java.time.Instant;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
@SdkSuppress(minSdkVersion = 28)
public class CalendarProviderTest {
    private static final String SCOPE = "0123456789abcdef0123456789abcdef";
    private static final long START = Instant.parse("2027-01-08T05:30:00Z").toEpochMilli();
    private static final long NOW = START - 300 * DeviceMessage.MINUTE;
    private static final long HOUR = 60 * DeviceMessage.MINUTE;
    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private final boolean stride = routes.product.equals("stride");
    private Context context;
    private ContentResolver resolver;
    private HockeyCalendars calendars;
    private HockeyCalendars.Destination destination;
    private HockeyCalendars.Choice choice;

    @Before public void create() throws java.io.IOException {
        // Never touch, or request access to, calendars on physical devices.
        assumeTrue(Build.PRODUCT.startsWith("sdk_") || Build.MODEL.contains("Emulator"));
        context = new ContextWrapper(ApplicationProvider.getApplicationContext()) {
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return super.getSharedPreferences("provider-test-" + name, mode);
            }
        };
        UiAutomation ui = InstrumentationRegistry.getInstrumentation().getUiAutomation();
        ui.grantRuntimePermission(context.getPackageName(), Manifest.permission.READ_CALENDAR);
        ui.grantRuntimePermission(context.getPackageName(), Manifest.permission.WRITE_CALENDAR);
        // Runtime grants can return while the UID's calendar operations are still
        // blocked. Set both before the first provider query on the test emulator.
        calendarMode("READ_CALENDAR", "allow");
        calendarMode("WRITE_CALENDAR", "allow");
        resolver = context.getContentResolver();
        calendars = new HockeyCalendars(context);
        assertTrue(calendars.preferences.edit().clear().commit());
        assumeTrue(calendars.writableCalendars().stream().noneMatch(HockeyCalendars.Destination::local));
        destination = calendars.local();
        choice = new HockeyCalendars.Choice(destination, true);
    }

    @After public void cleanup() {
        if (destination == null) return;
        assertEquals(1, resolver.delete(localUri(destination.id()), null, null));
        // Instrumentation can kill its process before an asynchronous SharedPreferences write.
        assertTrue(calendars.preferences.edit().clear().commit());
    }

    // The fixture grants the debug app access on an emulator. Change only
    // that app's operation and restore it before cleaning up the test calendar.
    private void calendarMode(String operation, String mode) throws java.io.IOException {
        String command = "cmd appops set --uid " + context.getPackageName() + " " + operation + " " + mode;
        UiAutomation ui = InstrumentationRegistry.getInstrumentation().getUiAutomation();
        try (var output = new android.os.ParcelFileDescriptor.AutoCloseInputStream(ui.executeShellCommand(command))) {
            assertEquals(-1, output.read());
        }
    }

    @Test public void calendarOperationsCanBeDeniedEvenWithPermission() throws Exception {
        assertTrue(calendars.writable());
        try {
            calendarMode("WRITE_CALENDAR", "ignore");
            assertEquals(android.content.pm.PackageManager.PERMISSION_GRANTED,
                    context.checkSelfPermission(Manifest.permission.WRITE_CALENDAR));
            assertTrue(calendars.readable());
            assertFalse(calendars.writable());
            assertThrows(SecurityException.class, calendars::local);
        } finally {
            calendarMode("WRITE_CALENDAR", "allow");
        }
        assertTrue(calendars.writable());
        try {
            calendarMode("READ_CALENDAR", "ignore");
            assertEquals(android.content.pm.PackageManager.PERMISSION_GRANTED,
                    context.checkSelfPermission(Manifest.permission.READ_CALENDAR));
            assertFalse(calendars.readable());
            assertFalse(calendars.writable());
            assertThrows(SecurityException.class, calendars::visibleCalendars);
        } finally {
            calendarMode("READ_CALENDAR", "allow");
        }
        assertTrue(calendars.writable());
        assertTrue(calendars.writableCalendars().contains(destination));
    }

    private Uri localUri(long id) {
        Uri uri = id > 0 ? ContentUris.withAppendedId(Calendars.CONTENT_URI, id) : Calendars.CONTENT_URI;
        return uri.buildUpon().appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
                .appendQueryParameter(Calendars.ACCOUNT_NAME, "Hockey")
                .appendQueryParameter(Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL).build();
    }

    private HockeyCalendars.Destination secondCalendar() {
        ContentValues values = new ContentValues();
        values.put(Calendars.ACCOUNT_NAME, "Hockey");
        values.put(Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL);
        values.put(Calendars.NAME, "second-test");
        values.put(Calendars.CALENDAR_DISPLAY_NAME, "Other test");
        values.put(Calendars.OWNER_ACCOUNT, "Hockey");
        values.put(Calendars.VISIBLE, 1);
        values.put(Calendars.SYNC_EVENTS, 1);
        values.put(Calendars.CALENDAR_ACCESS_LEVEL, Calendars.CAL_ACCESS_OWNER);
        values.put(Calendars.ALLOWED_REMINDERS, "0,1");
        values.put(Calendars.MAX_REMINDERS, 5);
        long id = ContentUris.parseId(resolver.insert(localUri(0), values));
        return calendars.writableCalendars().stream().filter(item -> item.id() == id)
                .findFirst().orElseThrow(AssertionError::new);
    }

    private JSONObject game(long at) throws JSONException {
        return new JSONObject().put("id", "owls-4").put("title", "Owls at Blue").put("place", "North gate")
                .put("kind", "game").put("start", at).put("end", at + HOUR).put("zone", "America/Los_Angeles")
                .put("leave", at - 65 * DeviceMessage.MINUTE).put("path", routes.root + "?guild=123")
                .put("confirmed", true).put("include", true).put("cancelled", false);
    }

    private Snapshot snapshot(JSONArray plans, String... missing) throws JSONException {
        return DeviceMessage.snapshot(new JSONObject().put("scope", SCOPE).put("at", NOW)
                .put("expires", NOW + HOUR).put("from", NOW - HOUR).put("to", NOW + 3 * DeviceMessage.DAY)
                .put("plans", plans).put("incomplete", new JSONArray(Arrays.asList(missing))), routes);
    }

    private CalendarEntries.Result apply(JSONObject... plans) throws JSONException {
        HockeyCalendars reloaded = new HockeyCalendars(context);
        return new CalendarEntries(reloaded, SCOPE, choice)
                .update(snapshot(new JSONArray(Arrays.asList(plans))), NOW, false);
    }

    private Uri personal(int availability, boolean repeats) {
        ContentValues values = new ContentValues();
        values.put(Events.CALENDAR_ID, destination.id());
        values.put(Events.TITLE, "Owls at Blue");
        values.put(Events.DTSTART, START);
        if (repeats) {
            values.put(Events.DURATION, "PT3600S");
            values.put(Events.RRULE, "FREQ=DAILY;COUNT=2");
        } else values.put(Events.DTEND, START + HOUR);
        values.put(Events.EVENT_TIMEZONE, "America/Los_Angeles");
        values.put(Events.AVAILABILITY, availability);
        return resolver.insert(Events.CONTENT_URI, values);
    }

    private Cursor rows() {
        return resolver.query(Events.CONTENT_URI,
                new String[]{Events._ID, Events.DTSTART, Events.DESCRIPTION, Events.TITLE, Events.EVENT_LOCATION},
                Events.CALENDAR_ID + "=? AND " + Events.DELETED + "=0",
                new String[]{String.valueOf(destination.id())}, Events._ID);
    }

    private void reminders(long id, Integer... expected) {
        try (Cursor alarms = resolver.query(Reminders.CONTENT_URI, new String[]{Reminders.MINUTES},
                Reminders.EVENT_ID + "=?", new String[]{String.valueOf(id)}, Reminders.MINUTES)) {
            assertEquals(expected.length, alarms.getCount());
            for (int n : expected) {
                assertTrue(alarms.moveToNext());
                assertEquals(n, alarms.getInt(0));
            }
        }
    }

    private void departureReminder(long event) {
        if (stride) reminders(event, 65);
        else reminders(event);
    }

    private long addAlarm(long event, int minutes) {
        ContentValues alarm = new ContentValues();
        alarm.put(Reminders.EVENT_ID, event);
        alarm.put(Reminders.METHOD, Reminders.METHOD_ALERT);
        alarm.put(Reminders.MINUTES, minutes);
        return ContentUris.parseId(resolver.insert(Reminders.CONTENT_URI, alarm));
    }

    private void legacyAlarm(long event, int minutes) {
        // Install the binding an older Rally version left on this exact row.
        String key = "event:" + destination.key() + ":" + calendars.link(SCOPE).key("owls-4");
        String[] fields = calendars.preferences.getString(key, "").split(":");
        assertEquals(String.valueOf(event), fields[0]);
        fields[1] = String.valueOf(addAlarm(event, minutes));
        fields[2] = "65";
        calendars.preferences.edit().putString(key, String.join(":", fields)).apply();
    }

    @Test public void upgradeRetiresOnlyTheOldRallyAlarmAndKeepsTheConnectedCalendar() throws Exception {
        apply(game(START));
        long id;
        try (Cursor events = rows()) {
            assertTrue(events.moveToFirst());
            id = events.getLong(0);
        }
        if (!stride) legacyAlarm(id, 65);
        addAlarm(id, 10);
        CalendarEntries.retireDepartures(calendars, NOW); // Never write to a disconnected calendar.
        reminders(id, 10, 65);
        calendars.choose(SCOPE, choice);
        CalendarEntries.retireDepartures(calendars, NOW);
        CalendarEntries.retireDepartures(calendars, NOW);
        assertEquals(choice, calendars.chosen(SCOPE));
        if (stride) reminders(id, 10, 65);
        else reminders(id, 10);
        try (Cursor events = rows()) {
            assertEquals(1, events.getCount());
            assertTrue(events.moveToFirst());
            assertEquals(id, events.getLong(0));
            assertEquals(START, events.getLong(1));
        }
    }

    @Test public void rallyRespectsEditedAlarmsAndRetriesAfterCalendarAccessReturns() throws Exception {
        if (stride) return;
        calendars.choose(SCOPE, choice);
        apply(game(START));
        long id;
        try (Cursor events = rows()) {
            assertTrue(events.moveToFirst());
            id = events.getLong(0);
        }
        legacyAlarm(id, 45); // The owner edited the 65-minute alarm.
        CalendarEntries.retireDepartures(calendars, NOW);
        reminders(id, 45);
        legacyAlarm(id, 65);
        try {
            calendarMode("WRITE_CALENDAR", "ignore");
            CalendarEntries.retireDepartures(calendars, NOW);
            reminders(id, 45, 65);
        } finally {
            calendarMode("WRITE_CALENDAR", "allow");
        }
        assertEquals(choice, calendars.chosen(SCOPE));
        assertTrue(apply(game(START)).departures().isEmpty());
        reminders(id, 45);
    }

    @Test public void moveThenCancelPreservesOtherEventsNotesAndAlarms() throws Exception {
        calendars.choose(SCOPE, choice);
        assertEquals(choice, new HockeyCalendars(context).chosen(SCOPE));
        Uri other = personal(Events.AVAILABILITY_BUSY, false);
        assertEquals(stride, apply(game(START)).departures().contains("owls-4"));
        long id;
        try (Cursor events = rows()) {
            assertEquals(2, events.getCount());
            assertTrue(events.moveToLast());
            id = events.getLong(0);
        }
        departureReminder(id);
        ContentValues note = new ContentValues();
        note.put(Events.DESCRIPTION, "Bring a spare");
        resolver.update(ContentUris.withAppendedId(Events.CONTENT_URI, id), note, null, null);
        ContentValues extra = new ContentValues();
        extra.put(Reminders.EVENT_ID, id);
        extra.put(Reminders.MINUTES, 10);
        extra.put(Reminders.METHOD, Reminders.METHOD_ALERT);
        assertNotNull(resolver.insert(Reminders.CONTENT_URI, extra));
        JSONObject moved = game(START + HOUR).put("leave", START - 20 * DeviceMessage.MINUTE);
        apply(moved);
        apply(moved);
        try (Cursor events = rows()) {
            assertEquals(2, events.getCount());
            assertTrue(events.moveToLast());
            assertEquals(id, events.getLong(0));
            assertEquals(START + HOUR, events.getLong(1));
            assertEquals("Bring a spare", events.getString(2));
        }
        if (stride) reminders(id, 10, 80);
        else reminders(id, 10);
        apply(moved.put("cancelled", true));
        try (Cursor events = rows()) {
            assertEquals(1, events.getCount());
            assertTrue(events.moveToFirst());
            assertEquals(ContentUris.parseId(other), events.getLong(0));
            assertEquals(START, events.getLong(1));
        }
    }

    @Test public void failedSourcesAndDifferentWritersLeaveManagedRowsAlone() throws Exception {
        choice = new HockeyCalendars.Choice(destination, false);
        apply(game(START));
        new CalendarEntries(calendars, SCOPE, choice).update(snapshot(new JSONArray(), "game"), NOW, false);
        calendars.preferences.edit().putString("writer", "another-installation").apply();
        assertTrue(apply(game(START + HOUR)).otherWriter());
        apply();
        try (Cursor events = rows()) {
            assertEquals(1, events.getCount());
            assertTrue(events.moveToFirst());
            assertEquals(START, events.getLong(1));
            assertEquals("Hockey", events.getString(3));
            assertTrue(events.isNull(4) || events.getString(4).isEmpty());
        }
    }

    @Test public void unchangedFieldsKeepPersonalLabelsWhileARinkMoveUpdatesDirections() throws Exception {
        apply(game(START));
        long id;
        try (Cursor events = rows()) {
            assertTrue(events.moveToFirst());
            id = events.getLong(0);
        }
        ContentValues edits = new ContentValues();
        edits.put(Events.TITLE, "My league");
        edits.put(Events.EVENT_LOCATION, "Use side gate");
        resolver.update(ContentUris.withAppendedId(Events.CONTENT_URI, id), edits, null, null);
        apply(game(START + HOUR));
        try (Cursor events = rows()) {
            assertTrue(events.moveToFirst());
            assertEquals("My league", events.getString(3));
            assertEquals("Use side gate", events.getString(4));
            assertEquals(START + HOUR, events.getLong(1));
        }
        apply(game(START + HOUR).put("place", "West arena"));
        try (Cursor events = rows()) {
            assertTrue(events.moveToFirst());
            assertEquals("My league", events.getString(3));
            assertEquals("West arena", events.getString(4));
        }
    }

    @Test public void aDeletedBindingIsRestoredOnceOnlyAfterExplicitConsent() throws Exception {
        apply(game(START));
        long id;
        try (Cursor events = rows()) {
            assertTrue(events.moveToFirst());
            id = events.getLong(0);
        }
        resolver.delete(ContentUris.withAppendedId(Events.CONTENT_URI, id), null, null);
        apply(game(START));
        try (Cursor events = rows()) {
            assertEquals(0, events.getCount());
        }
        Snapshot stored = snapshot(new JSONArray().put(game(START)));
        CalendarEntries entries = new CalendarEntries(calendars, SCOPE, choice);
        assertTrue(entries.missing(stored, NOW));
        entries.update(stored, NOW, false, true);
        assertFalse(entries.missing(stored, NOW));
        apply(game(START + HOUR));
        try (Cursor events = rows()) {
            assertEquals(1, events.getCount());
            assertTrue(events.moveToFirst());
            assertEquals(START + HOUR, events.getLong(1));
            departureReminder(events.getLong(0));
        }
    }

    @Test public void aResetLocalCalendarWithAReusedIdGetsANewBinding() throws Exception {
        calendars.choose(SCOPE, choice);
        apply(game(START));
        resolver.delete(Events.CONTENT_URI, Events.CALENDAR_ID + "=?", new String[]{String.valueOf(destination.id())});
        // Simulate a fresh provider reusing exactly the same calendar ID, name and account.
        ContentValues reset = new ContentValues();
        reset.put(Calendars.CAL_SYNC1, "fresh");
        assertEquals(1, resolver.update(localUri(destination.id()), reset, null, null));
        assertNull(calendars.chosen(SCOPE));
        HockeyCalendars.Destination replacement = calendars.local();
        assertEquals(destination.id(), replacement.id());
        assertNotEquals(destination.key(), replacement.key());
        choice = new HockeyCalendars.Choice(replacement, false);
        apply(game(START));
        apply(game(START));
        try (Cursor events = rows()) {
            assertEquals(1, events.getCount());
            assertTrue(events.moveToFirst());
            departureReminder(events.getLong(0));
        }
    }

    @Test public void aSecondCalendarHasNoDuplicateDepartureUntilTheFirstAlarmIsGone() throws Exception {
        HockeyCalendars.Destination second = secondCalendar();
        try {
            apply(game(START));
            assertTrue(second.reminders() > 0);
            Snapshot stored = snapshot(new JSONArray().put(game(START)));
            CalendarEntries other = new CalendarEntries(calendars, SCOPE, new HockeyCalendars.Choice(second, true));
            assertEquals(stride, other.update(stored, NOW, false).departures().contains("owls-4"));
            long id;
            try (Cursor rows = resolver.query(Events.CONTENT_URI, new String[]{Events._ID},
                    Events.CALENDAR_ID + "=? AND " + Events.DELETED + "=0",
                    new String[]{String.valueOf(second.id())}, null)) {
                assertTrue(rows.moveToFirst());
                id = rows.getLong(0);
            }
            reminders(id);
            apply();
            assertEquals(stride, other.update(stored, NOW, false).departures().contains("owls-4"));
            departureReminder(id);
        } finally {
            assertEquals(1, resolver.delete(localUri(second.id()), null, null));
        }
    }

    @Test public void conflictChecksStayInTheSelectedCalendarsAndRejectRemovedOnes() throws Exception {
        HockeyCalendars.Destination second = secondCalendar();
        Snapshot stored = snapshot(new JSONArray().put(game(START)));
        List<Range> ranges = Collections.singletonList(new Range("range", START, START + HOUR));
        try {
            personal(Events.AVAILABILITY_BUSY, false);
            calendars.checks(SCOPE, Collections.singleton(destination.key()));
            assertTrue(CalendarConflicts.check(calendars, stored, ranges).contains("range"));
            calendars.checks(SCOPE, Collections.singleton(second.key()));
            assertTrue(CalendarConflicts.check(calendars, stored, ranges).isEmpty());
        } finally {
            assertEquals(1, resolver.delete(localUri(second.id()), null, null));
        }
        assertThrows(IllegalStateException.class, () -> CalendarConflicts.check(calendars, stored, ranges));
    }

    @Test public void deletedAndEditedAlarmsAreNotRecreatedOrMistakenForDeparture() throws Exception {
        assertEquals(stride, apply(game(START)).departures().contains("owls-4"));
        long id;
        try (Cursor events = rows()) {
            assertTrue(events.moveToFirst());
            id = events.getLong(0);
        }
        String[] args = {String.valueOf(id)};
        assertEquals(stride ? 1 : 0, resolver.delete(Reminders.CONTENT_URI, Reminders.EVENT_ID + "=?", args));
        assertTrue(apply(game(START)).departures().isEmpty());
        reminders(id);
        ContentValues alarm = new ContentValues();
        alarm.put(Reminders.EVENT_ID, id);
        alarm.put(Reminders.METHOD, Reminders.METHOD_ALERT);
        alarm.put(Reminders.MINUTES, 20);
        assertNotNull(resolver.insert(Reminders.CONTENT_URI, alarm));
        assertTrue(apply(game(START)).departures().isEmpty());
        JSONObject updated = game(START).put("leave", START - 20 * DeviceMessage.MINUTE);
        assertEquals(stride, apply(updated).departures().contains("owls-4"));
        reminders(id, 20);
        assertEquals(stride, apply(game(START)).departures().contains("owls-4"));
        if (stride) reminders(id, 20, 65);
        else reminders(id, 20);
    }

    @Test public void calendarCanReturnOnlyAnOwnedProductMarker() {
        HockeyLink link = calendars.link(SCOPE);
        String url = link.url(link.key("game-34"));
        Intent intent = new Intent(CalendarContract.ACTION_HANDLE_CUSTOM_EVENT)
                .setPackage(context.getPackageName())
                .setDataAndType(ContentUris.withAppendedId(Events.CONTENT_URI, 14), "vnd.android.cursor.item/event")
                .putExtra(CalendarContract.EXTRA_CUSTOM_APP_URI, url);
        assertNotNull(intent.resolveActivity(context.getPackageManager()));
        assertEquals(url, CalendarEventActivity.target(routes, intent));
        assertNull(CalendarEventActivity.target(new Routes(routes.product.equals("stride")
                ? "rally" : "stride"), intent));
        intent.putExtra(CalendarContract.EXTRA_CUSTOM_APP_URI, Routes.publicUrl(routes.host, Routes.CALLBACK));
        assertNull(CalendarEventActivity.target(routes, intent));
        intent.putExtra(CalendarContract.EXTRA_CUSTOM_APP_URI, url).setData(Uri.parse("content://elsewhere/events/14"));
        assertNull(CalendarEventActivity.target(routes, intent));
    }

    @Test public void anotherWriterHandsOffOnlyAfterItsLastEventAndOnlyMatchingAlertsCount() throws Exception {
        apply(game(START));
        assertTrue(calendars.preferences.edit().clear().commit()); // Simulate an independent installation.
        Snapshot original = snapshot(new JSONArray().put(game(START)));
        assertNull(calendars.chosen(SCOPE));
        assertEquals(stride, CalendarEntries.departures(calendars, original, NOW).contains("owls-4"));
        CalendarEntries.Result blocked = apply(game(START));
        assertTrue(blocked.otherWriter());
        assertEquals(stride, blocked.departures().contains("owls-4"));
        assertTrue(apply(game(START + HOUR)).departures().isEmpty());
        assertTrue(apply(game(START).put("leave", START - HOUR)).departures().isEmpty());
        long tomorrow = START + DeviceMessage.DAY;
        Snapshot changed = snapshot(new JSONArray().put(game(tomorrow)));
        CalendarEntries entries = new CalendarEntries(calendars, SCOPE, choice);
        assertTrue(entries.update(changed, START + HOUR - 1, false).otherWriter());
        assertFalse(entries.update(changed, START + HOUR, false).otherWriter());
        assertEquals(stride, entries.update(changed, START + HOUR, false).departures().contains("owls-4"));
        try (Cursor events = rows()) {
            assertEquals(2, events.getCount());
            assertTrue(events.moveToFirst());
            assertEquals(START, events.getLong(1));
            assertTrue(events.moveToNext());
            assertEquals(tomorrow, events.getLong(1));
        }
    }

    @Test public void privateConflictsIgnoreOwnGameFreeTimeAndTravelButExpandRecurrences() throws Exception {
        JSONObject trip = game(START - HOUR).put("kind", "busy").put("id", "travel");
        apply(game(START), trip);
        Snapshot copy = snapshot(new JSONArray().put(game(START)));
        List<Range> ranges = Arrays.asList(new Range("owls-4", START - HOUR, START + HOUR),
                new Range("tomorrow", START + DeviceMessage.DAY, START + DeviceMessage.DAY + HOUR),
                new Range("edge", START + HOUR, START + HOUR * 2));
        personal(Events.AVAILABILITY_FREE, false);
        assertEquals(Collections.emptySet(), CalendarConflicts.check(calendars, copy, ranges));
        personal(Events.AVAILABILITY_BUSY, true);
        Set<String> busy = CalendarConflicts.check(calendars, copy, ranges);
        assertEquals(2, busy.size());
        assertTrue(busy.containsAll(Arrays.asList("owls-4", "tomorrow")));
    }
}
