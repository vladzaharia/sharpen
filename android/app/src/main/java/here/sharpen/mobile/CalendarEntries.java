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
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/** Reconcile only bound events in the selected calendar, never a title or start-time match. */
final class CalendarEntries {
    private static final boolean STRIDE = BuildConfig.PRODUCT.equals("stride");
    private static final String MARKED = Events.DELETED + "=0 AND (" + Events.UID_2445
            + " LIKE ? OR " + Events.CUSTOM_APP_URI + " LIKE ?)";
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

    private record Bound(long event, long reminder, int minutes, String titleHash, String placeHash) {}
    private static final Bound EMPTY = new Bound(0, 0, 0, "", "");

    /** The set of plans whose departure is handled by Calendar instead of an app notification. */
    record Result(boolean otherWriter, Set<String> departures) {}

    /** An app upgrade can precede the next sync, even when the offline copy has expired.
     * Retire only unchanged departure alarms in calendars still connected to this install.
     * Never reconcile the schedule or edit the user's calendar choices from this path. */
    static void retireDepartures(HockeyCalendars calendars, long now) {
        if (STRIDE || !calendars.preferences.contains("writer")) return;
        for (String key : calendars.preferences.getAll().keySet()) {
            if (!key.startsWith("calendar:")) continue;
            String scope = key.substring("calendar:".length());
            if (!scope.matches("[a-f0-9]{32}")) continue;
            try {
                Choice selected = calendars.chosen(scope);
                if (selected != null) new CalendarEntries(calendars, scope, selected).retireDepartures(now);
            } catch (RuntimeException unavailable) {
                // No permission prompt during an upgrade. A normal sync retries the same guarded change.
            }
        }
    }

    private void retireDepartures(long now) {
        for (Event event : events(now, true).values()) {
            if (event.start() <= now || !owned(event)) continue;
            String key = event.marker().key();
            Bound old = binding(key);
            if (old.reminder() <= 0 || old.minutes() <= 0) continue;
            ArrayList<ContentProviderOperation> ops = new ArrayList<>();
            ops.add(check(event));
            ops.add(removeReminder(old));
            commit(ops);
            bind(key, old.event(), 0, 0, old.titleHash(), old.placeHash());
        }
    }

    Result update(Snapshot snapshot, long now, boolean disconnect) {
        return update(snapshot, now, disconnect, false);
    }

    /** Missing rows might be intentional deletions. Only offer repair on explicit reconnection. */
    boolean missing(Snapshot snapshot, long now) {
        Map<String, Event> events = events(now, false);
        if (events.values().stream().anyMatch(event -> !event.marker().owned())) return false;
        for (Plan plan : snapshot.plans().values()) {
            if (plan.cancelled() || !plan.include() || plan.end() <= now) continue;
            String key = link.key(plan.id());
            if (!events.containsKey(key) && absent(binding(key).event())) return true;
        }
        return false;
    }

    private boolean absent(long id) {
        if (id == 0) return false;
        try (Cursor rows = resolver.query(Events.CONTENT_URI, new String[]{Events._ID},
                Events._ID + "=? AND " + Events.DELETED + "=0", new String[]{String.valueOf(id)}, null)) {
            if (rows == null) throw new IllegalStateException("Calendar unavailable");
            return !rows.moveToFirst();
        }
    }

    Result update(Snapshot snapshot, long now, boolean disconnect, boolean restore) {
        Map<String, Event> events = events(now, disconnect);
        if (!disconnect && events.values().stream().anyMatch(event -> !event.marker().owned())) {
            return new Result(true, departures(resolver, link, snapshot, now));
        }
        // A retained copy in a second visible calendar may already own the departure.
        Set<String> elsewhere = disconnect || choice.destination().reminders() <= 0
                ? Collections.emptySet() : departures(resolver, link, snapshot, now, calendar);
        boolean first = events.values().stream().noneMatch(event -> event.end() > now);
        for (Plan plan : snapshot.plans().values()) {
            String key = link.key(plan.id());
            Event event = events.remove(key);
            if (event != null && !owned(event)) continue;
            if (disconnect || plan.cancelled() || !plan.include()) {
                if (event != null && event.end() > now) remove(event);
                continue;
            }
            if (plan.end() <= now) continue;
            if (event == null) {
                long prior = binding(key).event();
                // Never repurpose an existing ID, even if the owner requested a repair.
                if (prior != 0 && !(restore && absent(prior))) continue;
            }
            write(event, plan, now, first, elsewhere.contains(plan.id()));
            first = false;
        }
        for (Event event : events.values()) {
            if (event.end() <= now || !owned(event)) continue;
            if (disconnect || snapshot.complete(event.marker().kind(), event.start())) remove(event);
        }
        return new Result(false, disconnect ? Collections.emptySet() : departures(resolver, link, snapshot, now));
    }

    private Map<String, Event> events(long now, boolean disconnect) {
        Map<String, Event> found = new HashMap<>();
        String[] projection = {Events._ID, Events.UID_2445, Events.CUSTOM_APP_URI, Events.CUSTOM_APP_PACKAGE,
                Events.DTSTART, Events.DTEND, Events.EVENT_TIMEZONE, Events.TITLE, Events.EVENT_LOCATION,
                Events.RRULE, Events.RDATE};
        String selection = Events.CALENDAR_ID + "=? AND " + MARKED;
        String[] args = {calendar, link.uidPrefix() + "%", "%hockey=" + link.group + "%"};
        try (Cursor rows = resolver.query(Events.CONTENT_URI, projection, selection, args, null)) {
            if (rows == null) throw new IllegalStateException("Calendar unavailable");
            while (rows.moveToNext()) {
                Marker marker = link.marker(rows.getString(1), rows.getString(2), rows.getString(3));
                if (marker == null) continue;
                Event event = new Event(rows.getLong(0), marker, rows.getLong(4), rows.getLong(5),
                        rows.getString(6), rows.getString(7), rows.getString(8),
                        !rows.isNull(9) || !rows.isNull(10));
                // A past event from a former writer is history. A current foreign row must
                // still block a second writer, even if an editor copied a bound event too.
                if (!marker.owned()) {
                    if (disconnect || event.end() <= now) continue;
                    found.put(marker.key(), event);
                    return found;
                }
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
        String saved = prefs.getString(pref(key), null);
        if (saved == null) return EMPTY;
        String[] fields = saved.split(":");
        return new Bound(Long.parseLong(fields[0]), Long.parseLong(fields[1]), Integer.parseInt(fields[2]),
                fields.length > 3 ? fields[3] : "", fields.length > 4 ? fields[4] : "");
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

    private void write(Event old, Plan plan, long now, boolean first, boolean elsewhere) {
        String key = link.key(plan.id());
        Bound binding = old == null ? EMPTY : binding(key);
        int minutes = offset(plan, now);
        if (elsewhere && binding.minutes() != minutes) minutes = 0;
        if (STRIDE && old != null && plan.confirmed() && plan.leave() > 0 && plan.leave() <= now
                && old.start() == plan.start() && binding.minutes() == minutes(plan)) {
            minutes = binding.minutes();
        }
        String title = plan.busy() ? "Busy" : choice.details() ? plan.title() : "Hockey";
        String place = !plan.busy() && choice.details() ? plan.place() : "";
        // Track only fingerprints of the generated fields, never the owner's edits. A refresh
        // with the same opponent and rink must leave personal labels and entrances alone.
        String titleHash = HockeyLink.hash(key + ":" + title);
        String placeHash = HockeyLink.hash(key + ":" + place);
        String zone = plan.zone().getId();
        ContentValues values = new ContentValues();
        if (old == null || old.start() != plan.start()) values.put(Events.DTSTART, plan.start());
        if (old == null || old.end() != plan.end()) values.put(Events.DTEND, plan.end());
        if (old == null || !zone.equals(old.zone())) values.put(Events.EVENT_TIMEZONE, zone);
        if (old == null || !titleHash.equals(binding.titleHash()) && !title.equals(old.title())) {
            values.put(Events.TITLE, title);
        }
        if (old == null || !placeHash.equals(binding.placeHash()) && !place.equals(Objects.toString(old.place(), ""))) {
            values.put(Events.EVENT_LOCATION, place);
        }
        if (values.size() == 0 && minutes == binding.minutes()) {
            if (!titleHash.equals(binding.titleHash()) || !placeHash.equals(binding.placeHash())) {
                bind(key, binding.event(), binding.reminder(), minutes, titleHash, placeHash);
            }
            return;
        }

        ArrayList<ContentProviderOperation> ops = new ArrayList<>();
        if (old == null) {
            // Claim the first live row for the whole scope, even if Stride and Rally
            // simultaneously start with different team filters or different first games.
            String indicator = first ? MARKED : Events.DELETED + "=0 AND " + Events.UID_2445 + "=?";
            String[] args = first ? new String[]{calendar, link.uidPrefix() + "%",
                    "%hockey=" + link.group + "%", String.valueOf(now)}
                    : new String[]{calendar, link.uid(plan), String.valueOf(now)};
            ops.add(ContentProviderOperation.newAssertQuery(Events.CONTENT_URI)
                    .withSelection(Events.CALENDAR_ID + "=? AND " + indicator
                            + " AND (" + Events.DTEND + " IS NULL OR " + Events.DTEND + ">?)", args)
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
                ops.add(removeReminder(binding));
                reminder = 0;
            }
            if (minutes > 0 && (old == null || !hasAlert(old.id(), minutes))) {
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
        bind(key, row, reminder, minutes, titleHash, placeHash);
    }

    private void bind(String key, long row, long reminder, int minutes, String titleHash, String placeHash) {
        persist(prefs.edit().putString(pref(key), row + ":" + reminder + ":" + minutes + ":"
                + titleHash + ":" + placeHash));
    }

    private static ContentProviderOperation removeReminder(Bound binding) {
        // Never delete extra alarms added by the owner or modify one they have edited.
        String where = Reminders._ID + "=? AND " + Reminders.EVENT_ID + "=? AND "
                + Reminders.MINUTES + "=? AND " + Reminders.METHOD + "=?";
        String[] args = {String.valueOf(binding.reminder()), String.valueOf(binding.event()),
                String.valueOf(binding.minutes()), String.valueOf(Reminders.METHOD_ALERT)};
        return ContentProviderOperation.newDelete(Reminders.CONTENT_URI).withSelection(where, args).build();
    }

    private boolean hasAlert(long event, int minutes) {
        String where = Reminders.EVENT_ID + "=? AND " + Reminders.MINUTES + "=? AND " + Reminders.METHOD + "=?";
        String[] args = {String.valueOf(event), String.valueOf(minutes), String.valueOf(Reminders.METHOD_ALERT)};
        try (Cursor rows = resolver.query(Reminders.CONTENT_URI, new String[]{Reminders._ID}, where, args, null)) {
            if (rows == null) throw new IllegalStateException("Calendar unavailable");
            return rows.moveToFirst();
        }
    }

    static Set<String> departures(HockeyCalendars calendars, Snapshot snapshot, long now) {
        if (!STRIDE || !calendars.readable()) return Collections.emptySet();
        return departures(calendars.resolver, calendars.link(snapshot.scope()), snapshot, now);
    }

    // Check the provider, including the other product's visible calendars. A stored offset
    // records what we last wrote, not whether a user kept that alert or changed it.
    private static Set<String> departures(ContentResolver resolver, HockeyLink link, Snapshot snapshot, long now) {
        return departures(resolver, link, snapshot, now, null);
    }

    private static Set<String> departures(ContentResolver resolver, HockeyLink link, Snapshot snapshot, long now,
                                          String exceptCalendar) {
        if (!STRIDE) return Collections.emptySet();
        Map<String, Plan> plans = new HashMap<>();
        for (Plan plan : snapshot.plans().values()) {
            if (plan.active(now) && plan.confirmed() && plan.start() > now && plan.leave() > 0
                    && plan.leave() < plan.start()) plans.put(link.key(plan.id()), plan);
        }
        if (plans.isEmpty()) return Collections.emptySet();
        Map<String, Plan> rows = new HashMap<>();
        String[] projection = {Events._ID, Events.UID_2445, Events.CUSTOM_APP_URI, Events.CUSTOM_APP_PACKAGE,
                Events.DTSTART};
        String where = MARKED + " AND " + Events.VISIBLE + "=1 AND " + Events.DTSTART + ">? AND ("
                + Events.STATUS + " IS NULL OR " + Events.STATUS + "<>?)";
        String[] args = {link.uidPrefix() + "%", "%hockey=" + link.group + "%", String.valueOf(now),
                String.valueOf(Events.STATUS_CANCELED)};
        if (exceptCalendar != null) {
            where += " AND " + Events.CALENDAR_ID + "<>?";
            args = new String[]{args[0], args[1], args[2], args[3], exceptCalendar};
        }
        try (Cursor events = resolver.query(Events.CONTENT_URI, projection, where, args, null)) {
            if (events == null) throw new IllegalStateException("Calendar unavailable");
            while (events.moveToNext()) {
                Marker marker = link.marker(events.getString(1), events.getString(2), events.getString(3));
                Plan plan = marker == null ? null : plans.get(marker.key());
                if (plan != null && plan.start() == events.getLong(4)) rows.put(events.getString(0), plan);
            }
        }
        Set<String> found = new HashSet<>();
        ArrayList<String> ids = new ArrayList<>(rows.keySet());
        for (int index = 0; index < ids.size(); index += 128) {
            String[] batch = ids.subList(index, Math.min(index + 128, ids.size())).toArray(new String[0]);
            String reminders = Reminders.METHOD + "=" + Reminders.METHOD_ALERT + " AND " + Reminders.EVENT_ID
                    + " IN (" + String.join(",", Collections.nCopies(batch.length, "?")) + ")";
            String[] fields = {Reminders.EVENT_ID, Reminders.MINUTES};
            try (Cursor alarms = resolver.query(Reminders.CONTENT_URI, fields, reminders, batch, null)) {
                if (alarms == null) throw new IllegalStateException("Calendar unavailable");
                while (alarms.moveToNext()) {
                    Plan plan = rows.get(alarms.getString(0));
                    if (plan != null && alarms.getInt(1) == minutes(plan)) found.add(plan.id());
                }
            }
        }
        return found;
    }

    // Keep each binding durable before processing the next event on the worker.
    private void persist(SharedPreferences.Editor changes) {
        if (!changes.commit()) throw new IllegalStateException("Could not retain calendar link");
    }

    private int offset(Plan plan, long now) {
        if (!STRIDE || plan.busy() || !plan.confirmed() || choice.destination().reminders() <= 0
                || plan.leave() <= now || plan.leave() >= plan.start()) return 0;
        int offset = minutes(plan);
        return offset > 2 * 1440 ? 0 : offset;
    }

    private static int minutes(Plan plan) {
        return (int) ((plan.start() - plan.leave() + DeviceMessage.MINUTE - 1) / DeviceMessage.MINUTE);
    }

    private ContentProviderResult[] commit(ArrayList<ContentProviderOperation> ops) {
        try {
            return resolver.applyBatch(CalendarContract.AUTHORITY, ops);
        } catch (RemoteException | OperationApplicationException failed) {
            throw new IllegalStateException("Could not update calendar", failed);
        }
    }
}
