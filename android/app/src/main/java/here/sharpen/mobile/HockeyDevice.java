package here.sharpen.mobile;

import android.content.Context;
import here.sharpen.mobile.DeviceMessage.Snapshot;
import here.sharpen.mobile.HockeyCalendars.Choice;
import here.sharpen.mobile.PlanStore.Sample;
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
        return clear(false, false, "");
    }

    CompletableFuture<Void> clear(boolean signedOut, boolean revoked, String scope) {
        String active = store.lastScope();
        String target = signedOut ? null : scope.isEmpty() ? active : scope;
        if (signedOut || revoked && !target.isEmpty()) {
            PlanStore.forget(calendars.preferences, target, "calendar:", "details:", "checks:", "checked:");
            alerts.forget(target);
            LockWidget.forget(context, target);
            GameFinder.forget(context, target);
            PlanRefreshService.forget(context, target);
        }
        // A delayed 401 or denial for a prior club cannot invalidate a newly verified one.
        if (!signedOut && !active.isEmpty() && !active.equals(target)) {
            return CompletableFuture.completedFuture(null);
        }
        store.clear(signedOut || revoked);
        alerts.clear();
        PlanRefreshService.disable(context);
        GameWidget.update(context, null);
        return GameFinder.update(context, null);
    }

    record Status(Snapshot snapshot, boolean calendar, String error) {}

    /** Shows nothing of the plan until it is read again, and deletes none of it. */
    void pause() {
        store.pause();
        GameWidget.update(context, null);
        GameFinder.update(context, null);
    }

    Status sync(Snapshot snapshot) {
        Sample previous = store.read();
        Sample current = store.accept(snapshot, previous);
        if (current == null) return new Status(snapshot, false, "stale");
        GameWidget.update(context, current);
        GameFinder.update(context, current);
        PlanRefreshService.resume(context, snapshot);
        Choice choice;
        try {
            choice = calendars.chosen(snapshot.scope());
            if (choice == null && calendars.configured(snapshot.scope())) {
                // A missing provider or a revoked permission cannot silently disconnect
                // the calendar or look like a successful write to the device.
                alerts.refresh(current, previous == null ? null : previous.snapshot(), null);
                return new Status(snapshot, false, calendars.writable() ? "unavailable" : "denied");
            }
        } catch (RuntimeException unavailable) {
            alerts.refresh(current, previous == null ? null : previous.snapshot(), null);
            return new Status(snapshot, false, "failed");
        }
        return refresh(current, choice, previous == null ? null : previous.snapshot());
    }

    Status refresh(Sample current, Choice choice, Snapshot previous) {
        return refresh(current, choice, previous, false);
    }

    Status refresh(Sample current, Choice choice, Snapshot previous, boolean restore) {
        String scope = current.snapshot().scope();
        Set<String> departures = null;
        String error = null;
        if (choice != null) {
            CalendarEntries.Result result;
            try {
                result = new CalendarEntries(calendars, scope, choice)
                        .update(current.snapshot(), current.now(), false, restore);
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
