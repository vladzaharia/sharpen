package here.sharpen.mobile;

import android.content.Context;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.HockeyCalendars.Choice;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.CompletableFuture;

/** Both foreground and opted-in background reads pass through the same ownership and revision checks. */
final class HockeyDevice {
    private final Context context;
    final PlanStore store;
    final HockeyCalendars calendars;
    final GameAlerts alerts;

    HockeyDevice(Context context) {
        this.context = context.getApplicationContext();
        store = new PlanStore(this.context);
        calendars = new HockeyCalendars(this.context);
        alerts = new GameAlerts(this.context);
    }

    CompletableFuture<Void> clear() {
        store.clear();
        alerts.clear();
        PlanRefreshService.disable(context);
        GameWidget.update(context, null);
        return GameFinder.update(context, null);
    }

    record Status(Snapshot snapshot, boolean calendar, String error) {}

    Status sync(Snapshot snapshot) {
        Sample previous = store.read();
        Sample current = store.accept(snapshot);
        if (current == null) return new Status(snapshot, false, "stale");
        GameWidget.update(context, current);
        GameFinder.update(context, current);
        if (!PlanRefreshService.enabled(context, snapshot)) PlanRefreshService.disable(context);
        Choice choice;
        try {
            choice = calendars.chosen(snapshot.scope());
        } catch (RuntimeException unavailable) {
            alerts.refresh(current, previous == null ? null : previous.snapshot(), null);
            return new Status(snapshot, false, "failed");
        }
        return refresh(current, choice, previous == null ? null : previous.snapshot());
    }

    Status refresh(Sample current, Choice choice, Snapshot previous) {
        String scope = current.snapshot().scope();
        Set<String> departures = Collections.emptySet();
        String error = null;
        if (choice != null) {
            CalendarEntries.Result result;
            try {
                result = new CalendarEntries(calendars, scope, choice).update(current.snapshot(), current.now(), false);
            } catch (RuntimeException unavailable) {
                // A calendar outage must never swallow a last-minute cancellation or send duplicate alarms.
                alerts.refresh(current, previous, null);
                return new Status(current.snapshot(), false, "failed");
            }
            departures = result.departures();
            if (result.otherWriter()) {
                choice = null;
                error = "managed";
            }
        }
        calendars.choose(scope, choice);
        alerts.refresh(current, previous, departures);
        return new Status(current.snapshot(), choice != null, error);
    }
}
