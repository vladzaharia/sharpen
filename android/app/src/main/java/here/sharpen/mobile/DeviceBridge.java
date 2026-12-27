package here.sharpen.mobile;

import android.Manifest;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.os.Build;
import android.provider.AlarmClock;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import here.sharpen.mobile.DeviceMessage.Plan;
import androidx.lifecycle.Lifecycle;
import here.sharpen.mobile.HockeyCalendars.Choice;
import here.sharpen.mobile.HockeyCalendars.Destination;
import here.sharpen.mobile.PlanStore.Sample;
import java.net.URI;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * A reply goes only to the exact document that sent the request. A new navigation retires
 * pending permission requests and pickers. A club switch retires their scoped data too.
 */
final class DeviceBridge {
    private final MainActivity activity;
    private final Routes routes;
    private final boolean stride;
    private final HockeyDevice device;
    private final Haptics haptics = new Haptics();
    interface WorkoutWriter {
        boolean available();
        AlertDialog.Builder confirm(DeviceMessage.Workout log, BooleanSupplier current, Consumer<String> done);
    }

    private final WorkoutWriter health;
    private final GameAlerts alerts;
    private final HockeyCalendars calendars;
    private final ActivityResultLauncher<String[]> permissions;
    private Consumer<Boolean> awaiting;
    private AlertDialog dialog;
    private String dialogScope;
    private volatile int page;

    DeviceBridge(MainActivity activity) {
        this.activity = activity;
        routes = activity.routes;
        stride = routes.product.equals("stride");
        device = new HockeyDevice(activity);
        health = TrainingExtras.writer(activity);
        alerts = device.alerts;
        calendars = device.calendars;
        permissions = activity.registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(),
                result -> {
                    Consumer<Boolean> pending = awaiting;
                    awaiting = null;
                    if (pending != null) pending.accept(!result.isEmpty() && !result.containsValue(false));
                });
    }

    void bind(WebView view) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        String origin = Routes.publicUrl(routes.host, "");
        WebViewCompat.addWebMessageListener(view, "sharpenDevice", Collections.singleton(origin),
                (web, message, source, main, reply) -> {
                    if (!main || !origin.equals(source.toString()) || !routes.app(Routes.https(web.getUrl()))
                            || message.getType() != WebMessageCompat.TYPE_STRING) return;
                    String text = message.getData();
                    if (text == null || text.length() > DeviceMessage.MAX_BYTES) return;
                    // Answered on the spot: a touch that waits behind a save is no use.
                    String feel = DeviceMessage.feel(text);
                    if (feel != null) {
                        haptics.play(web, feel);
                        return;
                    }
                    int document = page;
                    String link = DeviceMessage.share(text, routes);
                    if (link != null) {
                        share(document, reply, text, link);
                        return;
                    }
                    PlanStore.SERIAL.execute(() -> receive(document, reply, text));
                });
    }

    void retire() {
        page++;
        if (dialog != null) dialog.dismiss();
    }

    void started(String url) {
        retire();
        URI uri = Routes.https(url);
        if (Routes.logout(uri) || Routes.is(uri, Routes.AUTH, "/signin") || Routes.is(uri, Routes.AUTH, "/")) {
            boolean account = routes.linkDestination(uri) != null;
            PlanStore.SERIAL.execute(() -> {
                if (account) {
                    try {
                        if (PlanRefreshService.browserCookie(PlanRefreshService.endpoint(routes)) != null) return;
                    } catch (RuntimeException unavailable) {
                        // An unavailable WebView cookie store cannot establish a current session.
                    }
                }
                device.clear();
            });
        }
    }

    void signedOut() {
        SiteData.clear(activity);
        PlanStore.SERIAL.execute(() -> device.clear(true, false, ""));
    }

    /** The sheet names the app over the address. The page gives no words of its own. */
    private void share(int document, JavaScriptReplyProxy reply, String text, String link) {
        String error = "failed", id = "";
        try {
            id = DeviceMessage.requestId(DeviceMessage.read(text));
            if (activity.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED)) {
                Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
                        .putExtra(Intent.EXTRA_TITLE, activity.getString(R.string.app_name));
                activity.startActivity(Intent.createChooser(send, null));
                error = null;
            }
        } catch (JSONException | RuntimeException unavailable) {
            // The page copies its address instead.
        }
        send(document, reply, id, error, new HashMap<>());
    }

    private void receive(int document, JavaScriptReplyProxy reply, String text) {
        String id = "";
        try {
            JSONObject object = DeviceMessage.read(text);
            id = DeviceMessage.requestId(object);
            DeviceMessage message = DeviceMessage.parse(object, routes);
            // A page that has moved on still gets its clear; anything else is dropped.
            if (document != page && !message.action().equals("clear")) return;
            Call call = new Call(document, reply, message);
            call.execute(call::handle);
        } catch (JSONException | RuntimeException invalid) {
            send(document, reply, id, "failed", new HashMap<>());
        }
    }

    private void send(int document, JavaScriptReplyProxy reply, String id, String error, Map<String, Object> data) {
        data.put("v", 1);
        data.put("id", id);
        data.put("ok", error == null);
        if (error != null) data.put("error", error);
        String json = new JSONObject(data).toString();
        activity.runOnUiThread(() -> {
            if (page == document && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                reply.postMessage(json);
            }
        });
    }

    private final class Call {
        final int document;
        final JavaScriptReplyProxy reply;
        final DeviceMessage request;
        final Map<String, Object> data = new HashMap<>();
        boolean requestedAccess;

        Call(int document, JavaScriptReplyProxy reply, DeviceMessage request) {
            this.document = document;
            this.reply = reply;
            this.request = request;
        }

        void finish(String error) {
            send(document, reply, request.id(), error, data);
        }

        void execute(Runnable task) {
            if (document != page && !request.action().equals("clear")) return;
            try {
                task.run();
            } catch (SecurityException denied) {
                finish("denied");
            } catch (ActivityNotFoundException missing) {
                finish("unavailable");
            } catch (RuntimeException failed) {
                // Providers may disappear or revoke access between the permission check and a query.
                // Never return provider diagnostics, row values or account identifiers to the page.
                finish("failed");
            }
        }

        void work(Runnable task) { PlanStore.SERIAL.execute(() -> execute(task)); }

        void show(Runnable task) {
            activity.runOnUiThread(() -> execute(() -> {
                if (activity.isFinishing() || activity.isDestroyed()) return;
                if (!activity.getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED)) {
                    finish("cancelled");
                    return;
                }
                task.run();
            }));
        }

        void requestAccess(String... names) {
            // Android may report a runtime grant while still denying the operation.
            // Rechecking the action after the prompt must not start another prompt.
            if (requestedAccess) {
                finish("denied");
                return;
            }
            requestedAccess = true;
            show(() -> {
                if (awaiting != null) {
                    finish("cancelled");
                    return;
                }
                awaiting = granted -> {
                    if (granted) work(this::handle);
                    else finish("denied");
                };
                permissions.launch(names);
            });
        }

        void handle() {
            if (request.action().equals("icon")) {
                // An unnamed request checks support without touching the launcher.
                if (request.icon().isEmpty()) finish(null);
                else show(() -> work(() -> {
                    if (!LauncherIcons.select(activity, request.icon())) {
                        finish("unsupported");
                        return;
                    }
                    Sample sample = device.store.read();
                    GameShortcuts.update(activity, sample != null && sample.valid()
                            && GameFinder.enabled(activity, sample.snapshot().scope()));
                    finish(null);
                }));
                return;
            }
            if (request.action().equals("clear")) {
                if (request.signedOut()) activity.signedOut();
                // The reply waits for the site's data, so it cannot take what the page writes next.
                CompletableFuture<Void> site = request.signedOut() || request.otherPerson()
                        ? SiteData.clear(activity) : CompletableFuture.completedFuture(null);
                activity.runOnUiThread(() -> {
                    if (dialog != null && dialog.isShowing() && (request.signedOut() || request.scope().isEmpty()
                            || request.scope().equals(dialogScope))) dialog.cancel();
                });
                device.clear(request.signedOut(), request.revoked(), request.scope())
                        .thenCombine(site, (cleared, removed) -> removed)
                        .whenComplete((removed, failed) -> finish(failed == null ? null : "failed"));
                return;
            }
            if (request.action().equals("confirmed")) {
                // The server confirmed somebody and the page removed the rest, with or without a plan.
                activity.runOnUiThread(() -> {
                    if (document == page) activity.verifiedSession();
                    finish(null);
                });
                return;
            }
            if (request.action().equals("sync")) {
                HockeyDevice.Status result = device.sync(request.snapshot());
                if (!"stale".equals(result.error())) activity.runOnUiThread(() -> {
                    if (document == page) activity.verifiedSession();
                    if (dialog != null && dialog.isShowing() && !request.scope().equals(dialogScope)) dialog.cancel();
                });
                status(result);
                return;
            }
            Sample current = current();
            if (current == null) return;
            switch (request.action()) {
                case "workout" -> workout(current);
                case "calendar" -> calendar(current);
                case "clock" -> {
                    if (!stride) finish("unsupported");
                    else show(() -> {
                        activity.startActivity(new Intent(AlarmClock.ACTION_SHOW_ALARMS));
                        finish(null);
                    });
                }
                case "widget", "widgetSchedule", "widgetTraining", "widgetKit", "widgetRoll" -> {
                    WidgetKind kind = WidgetKind.forAction(request.action());
                    if (kind == null) finish("unsupported");
                    else show(() -> finish(GameWidget.pin(activity, kind) ? null : "unavailable"));
                }
                case "search" -> GameFinder.enable(activity, current, request.enabled()).thenRun(() -> work(() -> {
                    Sample sample = current();
                    if (sample != null) status(sample);
                }));
                case "background" -> {
                    if (!request.enabled()) {
                        PlanRefreshService.forget(activity, request.scope());
                        PlanRefreshService.disable(activity);
                    } else if (!PlanRefreshService.schedule(activity, current.snapshot())) {
                        finish("unavailable");
                        return;
                    }
                    status(current);
                }
                case "alerts", "follow" -> {
                    if (request.enabled() && Build.VERSION.SDK_INT >= 33 && activity.checkSelfPermission(
                            Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                        requestAccess(Manifest.permission.POST_NOTIFICATIONS);
                    } else if (request.action().equals("alerts")
                            ? alerts.enable(request.scope(), request.enabled())
                            : alerts.follow(current, request.plan(), request.enabled())) {
                        alerts.refresh(current, null, null);
                        status(current);
                    } else finish(request.action().equals("alerts") ? "denied" : "unavailable");
                }
                case "conflicts" -> conflicts(current);
                case "directions", "save", "wake", "print" -> launch(current);
                default -> finish("unsupported");
            }
        }

        boolean mayWriteWorkout(Sample current) {
            return document == page && current != null && current.valid()
                    && request.scope().equals(current.snapshot().scope())
                    && request.workout().end() <= current.now() + 5 * DeviceMessage.MINUTE;
        }

        void workout(Sample sample) {
            if (!mayWriteWorkout(sample)) {
                finish("stale");
                return;
            }
            if (health == null || !health.available()) {
                finish("unsupported");
                return;
            }
            show(() -> {
                if (dialog != null && dialog.isShowing()) {
                    finish("cancelled");
                    return;
                }
                present(health.confirm(request.workout(), () -> mayWriteWorkout(device.store.read()), this::finish));
            });
        }

        void conflicts(Sample current) {
            String scope = request.scope();
            if (!stride) finish("unsupported");
            else if (request.stopChecks()) {
                calendars.checks(scope, null);
                finish(null);
            } else if (!request.enabled()) {
                if (!calendars.preferences.getBoolean("checks:" + scope, false) || !calendars.readable()) {
                    finish("denied");
                    return;
                }
                data.put("busy", CalendarConflicts.check(calendars, current.snapshot(), request.ranges()));
                finish(null);
            } else if (!calendars.readable()) requestAccess(Manifest.permission.READ_CALENDAR);
            else {
                List<Destination> choices = calendars.visibleCalendars();
                if (choices.isEmpty()) {
                    finish("unavailable");
                    return;
                }
                Set<String> previous = calendars.checks(scope);
                boolean[] checked = new boolean[choices.size()];
                String[] labels = new String[choices.size()];
                Set<String> selected = new HashSet<>();
                for (int i = 0; i < choices.size(); i++) {
                    Destination choice = choices.get(i);
                    labels[i] = choice.label();
                    checked[i] = previous == null || previous.contains(choice.key());
                    if (checked[i]) selected.add(choice.key());
                }
                show(() -> {
                    present(new AlertDialog.Builder(activity).setTitle(R.string.check_calendars)
                            .setMultiChoiceItems(labels, checked, (d, index, on) -> {
                                String key = choices.get(index).key();
                                if (on) selected.add(key);
                                else selected.remove(key);
                                ((AlertDialog) d).getButton(AlertDialog.BUTTON_POSITIVE)
                                        .setEnabled(!selected.isEmpty());
                            })
                            .setNegativeButton(android.R.string.cancel, (d, index) -> finish("cancelled"))
                            .setPositiveButton(android.R.string.ok, (d, index) -> work(() -> {
                                Sample active = current();
                                if (active == null) return;
                                data.put("busy", CalendarConflicts.check(calendars, active.snapshot(),
                                        request.ranges(), selected));
                                calendars.checks(scope, selected);
                                finish(null);
                            })));
                    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(!selected.isEmpty());
                });
            }
        }

        Sample current() {
            Sample sample = device.store.read();
            if (sample != null && sample.snapshot().scope().equals(request.scope())) return sample;
            finish("stale");
            return null;
        }

        void launch(Sample current) {
            Plan plan = current.snapshot().plans().get(request.plan());
            if (plan == null || !plan.active(current.now())) {
                finish("stale");
                return;
            }
            if (request.action().equals("print")) {
                if (stride) finish("unsupported");
                else show(() -> finish(BenchSheet.print(activity, request.scope(), plan) ? null : "unavailable"));
                return;
            }
            Intent intent = switch (request.action()) {
                case "directions" -> GameTime.directions(plan);
                case "save" -> HockeyCalendars.insert(plan);
                case "wake" -> stride ? GameTime.wake(plan, request.time(), current.now(),
                        activity.getString(R.string.wake_hockey, GameTime.noticeWhen(plan, plan.start()))) : null;
                default -> null;
            };
            if (intent == null) finish("unavailable");
            else show(() -> {
                activity.startActivity(intent);
                finish(null);
            });
        }

        void refresh(Sample current, Choice choice) {
            status(device.refresh(current, choice, null));
        }

        void status(Sample current) {
            status(new HockeyDevice.Status(current.snapshot(), calendars.chosen(request.scope()) != null, null));
        }

        void status(HockeyDevice.Status status) {
            if ("stale".equals(status.error())) {
                finish("stale");
                return;
            }
            // Calendar failures run after the validated private copy has already been saved.
            // The page may still offer directions, the widget and other independent actions.
            if (request.action().equals("sync") && status.error() != null) data.put("accepted", true);
            data.put("calendar", status.calendar());
            data.put("alerts", alerts.enabled(request.scope()));
            data.put("background", PlanRefreshService.enabled(activity, status.snapshot()));
            data.put("search", GameFinder.enabled(activity, status.snapshot().scope()));
            if (!alerts.following().isEmpty()) data.put("following", alerts.following());
            List<String> features = new ArrayList<>(Arrays.asList("calendar", "directions", "save", "alerts",
                    "follow", "gameDay", "background", "search", "feel"));
            if (health != null && health.available()) features.add("workout");
            if (GameWidget.supported(activity)) {
                for (WidgetKind kind : WidgetKind.values()) features.add(kind.action);
            }
            if (stride) {
                features.add("conflicts");
                if (new Intent(AlarmClock.ACTION_SET_ALARM).resolveActivity(activity.getPackageManager()) != null) {
                    features.add("wake");
                }
                if (new Intent(AlarmClock.ACTION_SHOW_ALARMS).resolveActivity(activity.getPackageManager()) != null) {
                    features.add("clock");
                }
            } else {
                features.add("teamFollow");
                if (activity.getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_PRINTING)) {
                    features.add("print");
                }
            }
            data.put("features", features);
            finish(status.error());
        }

        void calendar(Sample current) {
            if (!request.enabled()) {
                Choice chosen = calendars.chosen(request.scope());
                if (chosen == null) refresh(current, null);
                else show(() -> present(new AlertDialog.Builder(activity)
                        .setTitle(R.string.keep_calendar)
                        .setNegativeButton(android.R.string.cancel, (d, i) -> finish("cancelled"))
                        .setNeutralButton(R.string.keep, (d, i) -> work(() -> disconnect(chosen, false)))
                        .setPositiveButton(R.string.remove, (d, i) -> work(() -> disconnect(chosen, true)))));
                return;
            }
            if (!calendars.writable()) {
                requestAccess(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR);
                return;
            }
            List<Destination> choices = calendars.writableCalendars();
            if (choices.stream().noneMatch(Destination::local)) choices.add(0, null);
            String[] labels = new String[choices.size()];
            for (int i = 0; i < labels.length; i++) {
                Destination option = choices.get(i);
                labels[i] = option == null ? activity.getString(R.string.hockey_here) : option.label();
            }
            show(() -> present(new AlertDialog.Builder(activity).setTitle(R.string.select_calendar)
                    .setItems(labels, (d, index) -> details(choices.get(index)))));
        }

        void present(AlertDialog.Builder builder) {
            dialogScope = request.scope();
            dialog = builder.setOnCancelListener(ignored -> finish("cancelled")).show();
        }

        void details(Destination destination) {
            present(new AlertDialog.Builder(activity).setTitle(R.string.calendar_details)
                    .setItems(new String[]{activity.getString(R.string.times_only),
                            activity.getString(R.string.team_place)}, (d, index) -> work(() -> {
                        Sample sample = current();
                        if (sample == null) return;
                        Destination selected = destination == null ? calendars.local() : destination;
                        Choice choice = new Choice(selected, index == 1);
                        if (!calendars.writableCalendars().contains(selected)) {
                            finish("stale");
                            return;
                        }
                        CalendarEntries entries = new CalendarEntries(calendars, request.scope(), choice);
                        if (!entries.missing(sample.snapshot(), sample.now())) refresh(sample, choice);
                        else show(() -> present(new AlertDialog.Builder(activity)
                                .setTitle(R.string.restore_calendar)
                                .setNegativeButton(R.string.skip_missing, (prompt, i) -> work(() -> reconnect(choice, false)))
                                .setPositiveButton(R.string.restore, (prompt, i) -> work(() -> reconnect(choice, true)))));
                    })));
        }

        void reconnect(Choice choice, boolean restore) {
            Sample active = current();
            if (active == null) return;
            if (!calendars.writableCalendars().contains(choice.destination())) finish("stale");
            else status(device.refresh(active, choice, null, restore));
        }

        void disconnect(Choice selected, boolean remove) {
            Sample sample = current();
            if (sample == null) return;
            if (remove && selected.equals(calendars.chosen(request.scope()))) {
                new CalendarEntries(calendars, request.scope(), selected).update(sample.snapshot(), sample.now(), true);
            }
            refresh(sample, null);
        }
    }
}
