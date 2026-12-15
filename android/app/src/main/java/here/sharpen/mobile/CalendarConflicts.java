package here.sharpen.mobile;

import android.content.ContentUris;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract.Attendees;
import android.provider.CalendarContract.Events;
import android.provider.CalendarContract.Instances;
import here.sharpen.mobile.DeviceMessage.Range;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Only request occurrence intervals and flags. No event names, notes or locations are read. */
final class CalendarConflicts {
    private static final String[] PROJECTION = {Instances.BEGIN, Instances.END, Instances.ALL_DAY,
            Instances.AVAILABILITY, Instances.STATUS, Instances.SELF_ATTENDEE_STATUS,
            Instances.UID_2445, Instances.CUSTOM_APP_URI, Instances.CUSTOM_APP_PACKAGE};

    static Set<String> check(HockeyCalendars calendars, Snapshot snapshot, List<Range> intervals) {
        return check(calendars, snapshot, intervals, calendars.checks(snapshot.scope()));
    }

    static Set<String> check(HockeyCalendars calendars, Snapshot snapshot, List<Range> intervals,
                             Set<String> selected) {
        // A pre-picker opt-in follows visible calendars. Once the player chooses, never
        // broaden a stale selection or report "free" when a selected calendar disappeared.
        List<String> ids = new ArrayList<>();
        if (selected != null) {
            for (HockeyCalendars.Destination calendar : calendars.visibleCalendars()) {
                if (selected.contains(calendar.key())) ids.add(String.valueOf(calendar.id()));
            }
            if (ids.isEmpty() || ids.size() != selected.size()) {
                throw new IllegalStateException("Selected calendar unavailable");
            }
        }
        String selection = Instances.VISIBLE + "=1";
        if (!ids.isEmpty()) selection += " AND " + Instances.CALENDAR_ID + " IN ("
                + String.join(",", Collections.nCopies(ids.size(), "?")) + ")";
        HockeyLink link = calendars.link(snapshot.scope());
        List<Range> sorted = new ArrayList<>(intervals);
        sorted.sort(Comparator.comparingLong(Range::start));
        Set<String> busy = new HashSet<>();
        for (int i = 0; i < sorted.size();) {
            int first = i;
            long from = sorted.get(i).start(), to = sorted.get(i++).end();
            while (i < sorted.size() && sorted.get(i).start() <= to) {
                to = Math.max(to, sorted.get(i++).end());
            }
            if (from < snapshot.from() - 2 * DeviceMessage.DAY || to > snapshot.to() + 2 * DeviceMessage.DAY) {
                throw new IllegalArgumentException("Outside calendar window");
            }
            // Instances expands recurring events and respects the user's visible calendars.
            // All-day events use UTC date boundaries, which can fall on a different local day.
            Uri.Builder query = Instances.CONTENT_URI.buildUpon();
            ContentUris.appendId(query, from - DeviceMessage.DAY);
            ContentUris.appendId(query, to + DeviceMessage.DAY);
            try (Cursor rows = calendars.resolver.query(query.build(), PROJECTION, selection,
                    ids.toArray(new String[0]), null)) {
                if (rows == null) throw new IllegalStateException("Calendar unavailable");
                while (rows.moveToNext()) {
                    if (rows.getInt(3) == Events.AVAILABILITY_FREE || rows.getInt(4) == Events.STATUS_CANCELED
                            || rows.getInt(5) == Attendees.ATTENDEE_STATUS_DECLINED) continue;
                    HockeyLink.Marker marker = link.marker(rows.getString(6), rows.getString(7), rows.getString(8));
                    if (marker != null && marker.kind().equals("busy")) continue;
                    long start = rows.getLong(0), end = rows.getLong(1);
                    if (rows.getInt(2) != 0) {
                        start = localMidnight(start);
                        end = localMidnight(end);
                    }
                    for (int j = first; j < i; j++) {
                        Range range = sorted.get(j);
                        if (!range.overlaps(start, end)) continue;
                        if (marker != null && (marker.key().equals(link.key(range.id()))
                                || range.related().stream().map(link::key).anyMatch(marker.key()::equals))) continue;
                        busy.add(range.id());
                    }
                }
            }
        }
        return busy;
    }

    private static long localMidnight(long millis) {
        return Instant.ofEpochMilli(millis).atZone(ZoneOffset.UTC).toLocalDate()
                .atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli();
    }
}
