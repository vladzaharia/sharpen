package here.sharpen.mobile;

import android.content.Intent;
import android.net.Uri;
import android.provider.AlarmClock;
import here.sharpen.mobile.DeviceMessage.Plan;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.Locale;

final class GameTime {
    private GameTime() {}

    static String at(Plan plan, long millis) {
        return format(plan, millis, "h:mm a");
    }

    /** Compare civil dates at the rink, including on short and long daylight-saving days. */
    static String timeline(Plan plan, long millis) {
        return timeline(plan, millis, false);
    }

    static String timeline(Plan plan, long millis, boolean use24) {
        var day = Instant.ofEpochMilli(plan.start()).atZone(plan.zone()).toLocalDate();
        var step = Instant.ofEpochMilli(millis).atZone(plan.zone()).toLocalDate();
        return format(plan, millis, (day.equals(step) ? "" : "EEE ") + (use24 ? "H:mm" : "h:mm a"));
    }

    static String chip(Plan plan, long millis, boolean use24) {
        return format(plan, millis, use24 ? "H:mm" : "h:mm");
    }

    static String changeTime(Plan plan, long millis) {
        return format(plan, millis, "h:mm a z · MMM d");
    }

    static String when(Plan plan, long millis) {
        return format(plan, millis, "EEE, MMM d · h:mm a z");
    }

    /** A day as a widget writes it. The zone is named only where it is not the phone's. */
    static String day(Plan plan, long millis) {
        Instant at = Instant.ofEpochMilli(millis);
        boolean away = !plan.zone().getRules().getOffset(at).equals(ZoneId.systemDefault().getRules().getOffset(at));
        return format(plan, millis, away ? "EEE MMM d z" : "EEE MMM d");
    }

    static String format(Plan plan, long millis, String pattern) {
        return DateTimeFormatter.ofPattern(pattern, Locale.getDefault()).withZone(plan.zone())
                .format(Instant.ofEpochMilli(millis));
    }

    static Intent directions(Plan plan) {
        return directions(plan.place());
    }

    static Intent directions(String place) {
        if (place.trim().isEmpty()) return null;
        return new Intent(Intent.ACTION_VIEW, Uri.parse("geo:0,0?q=" + Uri.encode(place)));
    }

    /** ACTION_SET_ALARM can't express a one-off date. Never hand off the wrong day or a DST fold. */
    static boolean nextOccurrence(long time, long now, ZoneId phone) {
        Instant target = Instant.ofEpochMilli(time).truncatedTo(ChronoUnit.MINUTES);
        Instant current = Instant.ofEpochMilli(now);
        if (!target.isAfter(current)) return false;
        LocalDateTime wanted = LocalDateTime.ofInstant(target, phone);
        LocalDateTime local = LocalDateTime.ofInstant(current, phone);
        LocalDateTime next = local.toLocalDate().atTime(wanted.toLocalTime());
        if (!next.isAfter(local)) next = next.plusDays(1);
        return next.equals(wanted) && phone.getRules().getValidOffsets(next).size() == 1;
    }

    static Intent wake(Plan plan, long time, long now, String label) {
        ZoneId phone = ZoneId.systemDefault();
        if (time >= plan.start() || !nextOccurrence(time, now, phone)
                || !nextOccurrence(time, System.currentTimeMillis(), phone)) return null;
        LocalDateTime target = LocalDateTime.ofInstant(Instant.ofEpochMilli(time), phone);
        return new Intent(AlarmClock.ACTION_SET_ALARM)
                .putExtra(AlarmClock.EXTRA_HOUR, target.getHour())
                .putExtra(AlarmClock.EXTRA_MINUTES, target.getMinute())
                .putExtra(AlarmClock.EXTRA_MESSAGE, label)
                .putExtra(AlarmClock.EXTRA_SKIP_UI, false);
    }
}
