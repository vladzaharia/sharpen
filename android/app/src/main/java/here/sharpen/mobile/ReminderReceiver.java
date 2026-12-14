package here.sharpen.mobile;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Local reminders and their private actions cannot mark a team duty done or record attendance. */
public final class ReminderReceiver extends BroadcastReceiver {
    static final String DONE = "done", SNOOZE = "snooze", UNPIN = "unpin", TICK = "tick";

    static PendingIntent tap(Context context, String action, String key, String ticket) {
        Intent intent = new Intent(context, ReminderReceiver.class).setAction(action)
                .putExtra("key", key).putExtra("ticket", ticket);
        return PendingIntent.getBroadcast(context, (key + ticket).hashCode(), intent, PendingIntent.FLAG_IMMUTABLE);
    }

    @Override public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (action == null) return;
        switch (action) {
            case TICK, DONE, SNOOZE, UNPIN, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
                    Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED -> { }
            default -> { return; }
        }
        PendingResult result = goAsync();
        PlanStore.SERIAL.execute(() -> {
            try {
                new GameAlerts(context).receive(new PlanStore(context).read(), intent);
            } finally {
                result.finish();
            }
        });
    }
}
