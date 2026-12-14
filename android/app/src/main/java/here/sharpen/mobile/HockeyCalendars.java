package here.sharpen.mobile;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CalendarContract;
import android.provider.CalendarContract.Calendars;
import android.provider.CalendarContract.Events;
import android.provider.CalendarContract.Reminders;
import here.sharpen.mobile.DeviceMessage.Plan;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

/** Calendar names, account identifiers and provider row IDs never go to the WebView. */
final class HockeyCalendars {
    private static final String ACCOUNT = "Hockey";
    private static final String LOCAL = "here.sharpen.hockey";
    private final Context context;
    final ContentResolver resolver;
    final SharedPreferences preferences;

    HockeyCalendars(Context context) {
        this.context = context;
        resolver = context.getContentResolver();
        preferences = context.getSharedPreferences("calendar", Context.MODE_PRIVATE);
    }

    boolean readable() {
        return context.checkSelfPermission(Manifest.permission.READ_CALENDAR)
                == PackageManager.PERMISSION_GRANTED;
    }

    boolean writable() {
        return readable() && context.checkSelfPermission(Manifest.permission.WRITE_CALENDAR)
                == PackageManager.PERMISSION_GRANTED;
    }

    static Intent insert(Plan plan) {
        return new Intent(Intent.ACTION_INSERT, Events.CONTENT_URI)
                .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, plan.start())
                .putExtra(CalendarContract.EXTRA_EVENT_END_TIME, plan.end())
                .putExtra(Events.EVENT_TIMEZONE, plan.zone().getId())
                .putExtra(Events.TITLE, plan.title())
                .putExtra(Events.EVENT_LOCATION, plan.place());
    }

    record Destination(long id, String key, String label, int reminders, boolean local) {}

    record Choice(Destination destination, boolean details) {}

    List<Destination> writableCalendars() {
        List<Destination> result = new ArrayList<>();
        String[] projection = {Calendars._ID, Calendars.ACCOUNT_NAME, Calendars.ACCOUNT_TYPE,
                Calendars.NAME, Calendars.CALENDAR_DISPLAY_NAME, Calendars.ALLOWED_REMINDERS,
                Calendars.MAX_REMINDERS, Calendars.ALLOWED_AVAILABILITY};
        String selection = Calendars.CALENDAR_ACCESS_LEVEL + ">=? AND " + Calendars.SYNC_EVENTS
                + "=1 AND " + Calendars.DELETED + "=0";
        String[] args = {String.valueOf(Calendars.CAL_ACCESS_CONTRIBUTOR)};
        try (Cursor rows = resolver.query(Calendars.CONTENT_URI, projection, selection, args,
                Calendars.CALENDAR_DISPLAY_NAME)) {
            if (rows == null) throw new IllegalStateException("No calendar provider");
            while (rows.moveToNext()) {
                if (!allowed(rows.getString(7), Events.AVAILABILITY_BUSY)) continue;
                long id = rows.getLong(0);
                String account = rows.getString(1), type = rows.getString(2);
                String name = rows.getString(3), title = rows.getString(4);
                boolean local = CalendarContract.ACCOUNT_TYPE_LOCAL.equals(type)
                        && ACCOUNT.equals(account) && LOCAL.equals(name);
                String label = local ? context.getString(R.string.hockey_here) : title;
                if (!local && account != null && !account.equals(title)) label += " · " + account;
                int max = allowed(rows.getString(5), Reminders.METHOD_ALERT) ? rows.getInt(6) : 0;
                // A reused _ID after a provider reset must not select somebody else's calendar.
                String key = HockeyLink.hash(id + "\n" + type + "\n" + account + "\n" + name);
                result.add(new Destination(id, key, label, max, local));
            }
        }
        return result;
    }

    private static boolean allowed(String field, int value) {
        return field == null || field.isEmpty()
                || Arrays.asList(field.split(",")).contains(String.valueOf(value));
    }

    Destination local() {
        for (Destination known : writableCalendars()) if (known.local()) return known;
        ContentValues values = new ContentValues();
        values.put(Calendars.ACCOUNT_NAME, ACCOUNT);
        values.put(Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL);
        values.put(Calendars.NAME, LOCAL);
        values.put(Calendars.CALENDAR_DISPLAY_NAME, context.getString(R.string.hockey));
        values.put(Calendars.CALENDAR_COLOR, context.getColor(R.color.accent));
        values.put(Calendars.CALENDAR_TIME_ZONE, ZoneId.systemDefault().getId());
        values.put(Calendars.CALENDAR_ACCESS_LEVEL, Calendars.CAL_ACCESS_OWNER);
        values.put(Calendars.OWNER_ACCOUNT, ACCOUNT);
        values.put(Calendars.VISIBLE, 1);
        values.put(Calendars.SYNC_EVENTS, 1);
        values.put(Calendars.ALLOWED_AVAILABILITY, "0,1");
        values.put(Calendars.ALLOWED_REMINDERS, "0,1");
        values.put(Calendars.MAX_REMINDERS, 5);
        Uri uri = Calendars.CONTENT_URI.buildUpon()
                .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
                .appendQueryParameter(Calendars.ACCOUNT_NAME, ACCOUNT)
                .appendQueryParameter(Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL).build();
        Uri created = resolver.insert(uri, values);
        if (created != null) {
            long id = ContentUris.parseId(created);
            for (Destination calendar : writableCalendars()) if (calendar.id() == id) return calendar;
        }
        throw new IllegalStateException("Local calendar unavailable");
    }

    Choice chosen(String scope) {
        String key = preferences.getString("calendar:" + scope, null);
        if (key == null || !writable()) return null;
        for (Destination destination : writableCalendars()) {
            if (destination.key().equals(key)) {
                return new Choice(destination, preferences.getBoolean("details:" + scope, false));
            }
        }
        return null;
    }

    void choose(String scope, Choice choice) {
        if (choice == null) {
            preferences.edit().remove("calendar:" + scope).remove("details:" + scope).apply();
        } else {
            preferences.edit().putString("calendar:" + scope, choice.destination().key())
                    .putBoolean("details:" + scope, choice.details()).apply();
        }
    }

    @SuppressLint("ApplySharedPref")
    HockeyLink link(String scope) {
        String writer = preferences.getString("writer", null);
        if (writer == null) {
            writer = UUID.randomUUID().toString();
            if (!preferences.edit().putString("writer", writer).commit()) {
                throw new IllegalStateException("Failed to save calendar identity");
            }
        }
        return new HockeyLink(new Routes(BuildConfig.PRODUCT), scope, writer);
    }
}
