package here.sharpen.mobile;

import android.content.ContentProviderOperation;
import android.content.ContentProviderResult;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.OperationApplicationException;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.os.RemoteException;
import android.provider.CalendarContract;
import android.provider.CalendarContract.Events;
import android.provider.CalendarContract.Reminders;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.HockeyCalendars.Choice;
import here.sharpen.mobile.HockeyLink.Marker;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/** Reconcile only bound events in the selected calendar, never a title or start-time match. */
final class CalendarEntries {
    private final ContentResolver resolver;
    private final SharedPreferences prefs;
    private final HockeyLink link;
    private final Choice choice;
    private final String calendar;

    CalendarEntries(HockeyCalendars calendars, String scope, Choice choice) {
        this.resolver = calendars.resolver;
        this.prefs = calendars.preferences;
        this.link = calendars.link(scope);
        this.choice = choice;
        this.calendar = String.valueOf(choice.destination().id());
    }

    private record Event(long id, Marker marker, long start, long end, String zone, String title,
                         String place, boolean recurring) {}

    private record Bound(long event, long reminder, int minutes) {}

    /** The set of plans whose departure is handled by Calendar instead of an app notification. */
    record Result(boolean otherWriter, Set<String> departures) {}

    Result update(Snapshot snapshot, long now, boolean disconnect) {
        Map<String, Event> events = events();
        boolean other = false;
        Set<String> departures = new HashSet<>();
        for (Event event : events.values()) {
            if (event.end() > now && !event.marker().owned()) other = true;
        }
        if (other && !disconnect) return new Result(true, departures);
        for (Plan plan : snapshot.plans().values()) {
            String key = link.key(plan.id());
            Event event = events.remove(key);
            if (event != null && !owned(event)) continue;
            if (disconnect || plan.cancelled() || !plan.include()) {
                if (event != null && event.end() > now) remove(event);
                continue;
            }
            if (plan.end() <= now) continue;
            if (event == null && binding(key).event() != 0) {
                // A missing bound event might be an intentional deletion or a stripped marker.
                // Never recreate it, or follow its numeric ID into an unrelated personal event.
                continue;
            }
            if (write(event, plan, now)) departures.add(plan.id());
        }
        for (Event event : events.values()) {
            if (event.end() <= now || !owned(event)) continue;
            if (disconnect || snapshot.complete(event.marker().kind(), event.start())) remove(event);
        }
        return new Result(false, departures);
    }

    private Map<String, Event> events() {
        Map<String, Event> found = new HashMap<>();
        String[] projection = {Events._ID, Events.UID_2445, Events.CUSTOM_APP_URI, Events.CUSTOM_APP_PACKAGE,
                Events.DTSTART, Events.DTEND, Events.EVENT_TIMEZONE, Events.TITLE, Events.EVENT_LOCATION,
                Events.RRULE, Events.RDATE};
        String selection = Events.CALENDAR_ID + "=? AND " + Events.DELETED + "=0 AND ("
                + Events.UID_2445 + " LIKE ? OR " + Events.CUSTOM_APP_URI + " LIKE ?)";
        String[] args = {calendar, link.uidPrefix() + "%", "%?hockey=" + link.group + "&%"};
        try (Cursor rows = resolver.query(Events.CONTENT_URI, projection, selection, args, null)) {
            if (rows == null) throw new IllegalStateException("Calendar unavailable");
            while (rows.moveToNext()) {
                Marker marker = link.marker(rows.getString(1), rows.getString(2), rows.getString(3));
                if (marker == null) continue;
                Event event = new Event(rows.getLong(0), marker, rows.getLong(4), rows.getLong(5),
                        rows.getString(6), rows.getString(7), rows.getString(8),
                        !rows.isNull(9) || !rows.isNull(10));
                // Some calendar editors duplicate every metadata field when copying a game.
                Event existing = found.get(marker.key());
                if (existing == null || owned(event)) found.put(marker.key(), event);
            }
        }
        return found;
    }

    private String pref(String key) {
        return "event:" + choice.destination().key() + ":" + key;
    }

    private Bound binding(String key) {
        String[] fields = prefs.getString(pref(key), "0:0:0").split(":");
        return new Bound(Long.parseLong(fields[0]), Long.parseLong(fields[1]), Integer.parseInt(fields[2]));
    }

    private boolean owned(Event event) {
        return event.marker().owned() && !event.recurring()
                && event.id() == binding(event.marker().key()).event();
    }

    private void remove(Event event) {
        ArrayList<ContentProviderOperation> ops = new ArrayList<>();
        ops.add(check(event));
        ops.add(ContentProviderOperation.newDelete(ContentUris.withAppendedId(Events.CONTENT_URI,
                event.id())).withExpectedCount(1).build());
        commit(ops);
        persist(prefs.edit().remove(pref(event.marker().key())));
    }

    private ContentProviderOperation check(Event event) {
        // Recheck identity in the provider transaction, after any other calendar app could edit it.
        String where = Events._ID + "=? AND " + Events.CALENDAR_ID + "=? AND " + Events.DELETED
                + "=0 AND " + Events.CUSTOM_APP_PACKAGE + "=? AND " + Events.CUSTOM_APP_URI
                + "=? AND " + Events.RRULE + " IS NULL AND " + Events.RDATE + " IS NULL";
        String[] args = {String.valueOf(event.id()), calendar, BuildConfig.APPLICATION_ID,
                link.url(event.marker().key())};
        return ContentProviderOperation.newAssertQuery(Events.CONTENT_URI)
                .withSelection(where, args).withExpectedCount(1).build();
    }

    private boolean write(Event old, Plan plan, long now) {
        String key = link.key(plan.id());
        Bound binding = binding(key);
        int minutes = offset(plan, now);
        String title = plan.busy() ? "Busy" : choice.details() ? plan.title() : "Hockey";
        String place = !plan.busy() && choice.details() ? plan.place() : "";
        String zone = plan.zone().getId();
        ContentValues values = new ContentValues();
        if (old == null || old.start() != plan.start()) values.put(Events.DTSTART, plan.start());
        if (old == null || old.end() != plan.end()) values.put(Events.DTEND, plan.end());
        if (old == null || !zone.equals(old.zone())) values.put(Events.EVENT_TIMEZONE, zone);
        if (old == null || !title.equals(old.title())) values.put(Events.TITLE, title);
        if (old == null || !place.equals(Objects.toString(old.place(), ""))) {
            values.put(Events.EVENT_LOCATION, place);
        }
        if (values.size() == 0 && minutes == binding.minutes()) return minutes > 0;

        ArrayList<ContentProviderOperation> ops = new ArrayList<>();
        if (old == null) {
            ops.add(ContentProviderOperation.newAssertQuery(Events.CONTENT_URI)
                    .withSelection(Events.CALENDAR_ID + "=? AND " + Events.UID_2445 + "=? AND "
                            + Events.DELETED + "=0", new String[]{calendar, link.uid(plan)})
                    .withExpectedCount(0).build());
            values.put(Events.CALENDAR_ID, choice.destination().id());
            values.put(Events.UID_2445, link.uid(plan));
            values.put(Events.CUSTOM_APP_PACKAGE, BuildConfig.APPLICATION_ID);
            values.put(Events.CUSTOM_APP_URI, link.url(key));
            values.put(Events.ACCESS_LEVEL, Events.ACCESS_PRIVATE);
            values.put(Events.AVAILABILITY, Events.AVAILABILITY_BUSY);
            values.put(Events.HAS_ALARM, minutes > 0 ? 1 : 0);
            ops.add(ContentProviderOperation.newInsert(Events.CONTENT_URI).withValues(values).build());
        } else {
            ops.add(check(old));
            if (values.size() > 0) {
                ops.add(ContentProviderOperation.newUpdate(ContentUris.withAppendedId(Events.CONTENT_URI,
                        old.id())).withValues(values).withExpectedCount(1).build());
            }
        }

        long reminder = binding.reminder();
        int inserted = -1;
        if (minutes != binding.minutes()) {
            if (reminder != 0) {
                // Never delete extra alarms added by the owner or modify one they have edited.
                String where = Reminders._ID + "=? AND " + Reminders.EVENT_ID + "=? AND "
                        + Reminders.MINUTES + "=? AND " + Reminders.METHOD + "=?";
                String[] args = {String.valueOf(reminder), String.valueOf(binding.event()),
                        String.valueOf(binding.minutes()), String.valueOf(Reminders.METHOD_ALERT)};
                ops.add(ContentProviderOperation.newDelete(Reminders.CONTENT_URI).withSelection(where, args).build());
                reminder = 0;
            }
            if (minutes > 0) {
                ContentProviderOperation.Builder add = ContentProviderOperation.newInsert(Reminders.CONTENT_URI)
                        .withValue(Reminders.MINUTES, minutes).withValue(Reminders.METHOD, Reminders.METHOD_ALERT);
                if (old == null) add.withValueBackReference(Reminders.EVENT_ID, 1);
                else add.withValue(Reminders.EVENT_ID, old.id());
                inserted = ops.size();
                ops.add(add.build());
            }
        }
        ContentProviderResult[] result = commit(ops);
        long row = old == null ? ContentUris.parseId(result[1].uri) : old.id();
        if (inserted >= 0) reminder = ContentUris.parseId(result[inserted].uri);
        persist(prefs.edit().putString(pref(key), row + ":" + reminder + ":" + minutes));
        return minutes > 0;
    }

    // Keep each binding durable before processing the next event on the worker.
    private void persist(SharedPreferences.Editor changes) {
        if (!changes.commit()) throw new IllegalStateException("Could not retain calendar link");
    }

    private int offset(Plan plan, long now) {
        if (plan.busy() || !plan.confirmed() || choice.destination().reminders() <= 0
                || plan.leave() <= now || plan.leave() >= plan.start()) return 0;
        return (int) Math.min(2 * 1440, (plan.start() - plan.leave() + DeviceMessage.MINUTE - 1)
                / DeviceMessage.MINUTE);
    }

    private ContentProviderResult[] commit(ArrayList<ContentProviderOperation> ops) {
        try {
            return resolver.applyBatch(CalendarContract.AUTHORITY, ops);
        } catch (RemoteException | OperationApplicationException failed) {
            throw new IllegalStateException("Could not update calendar", failed);
        }
    }
}
