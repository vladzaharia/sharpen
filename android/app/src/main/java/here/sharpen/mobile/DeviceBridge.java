package here.sharpen.mobile;

import android.Manifest;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.os.Build;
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
import java.util.List;
import java.util.Map;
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
    private final GameAlerts alerts;
    private final HockeyCalendars calendars;
    private final ActivityResultLauncher<String[]> permissions;
    private Consumer<Boolean> awaiting;
    private AlertDialog dialog;
    private volatile int page;

    DeviceBridge(MainActivity activity) {
        this.activity = activity;
        routes = activity.routes;
        stride = routes.product.equals("stride");
        device = new HockeyDevice(activity);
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
                    int document = page;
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
        if (Routes.is(uri, Routes.AUTH, "/auth/logout") || Routes.is(uri, Routes.AUTH, "/signin")
                || Routes.is(uri, Routes.AUTH, "/")) PlanStore.SERIAL.execute(device::clear);
    }

    private void receive(int document, JavaScriptReplyProxy reply, String text) {
        if (document != page) return;
        String id = "";
        try {
            JSONObject object = DeviceMessage.read(text);
            id = DeviceMessage.requestId(object);
            DeviceMessage message = DeviceMessage.parse(object, routes);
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

        Call(int document, JavaScriptReplyProxy reply, DeviceMessage request) {
            this.document = document;
            this.reply = reply;
            this.request = request;
        }

        void finish(String error) {
            send(document, reply, request.id(), error, data);
        }

        void execute(Runnable task) {
            if (document != page) return;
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
            if (request.action().equals("clear")) {
                if (request.signedOut()) activity.signedOut();
                device.clear(request.signedOut(), request.revoked(), request.scope()).thenRun(() -> finish(null));
                return;
            }
            if (request.action().equals("sync")) {
                status(device.sync(request.snapshot()));
                return;
            }
            Sample current = current();
            if (current == null) return;
            switch (request.action()) {
                case "calendar" -> calendar(current);
                case "widget" -> show(() -> finish(GameWidget.pin(activity) ? null : "unavailable"));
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
                case "conflicts" -> {
                    if (!stride) finish("unsupported");
                    else if (!request.enabled() && !calendars.preferences.getBoolean("checks:" + request.scope(), false)) {
                        finish("denied");
                    } else if (!calendars.readable() && request.enabled()) requestAccess(Manifest.permission.READ_CALENDAR);
                    else if (!calendars.readable()) finish("denied");
                    else {
                        data.put("busy", CalendarConflicts.check(calendars, current.snapshot(), request.ranges()));
                        if (request.enabled()) {
                            calendars.preferences.edit().putBoolean("checks:" + request.scope(), true).apply();
                        }
                        finish(null);
                    }
                }
                case "directions", "save", "wake", "print" -> launch(current);
                default -> finish("unsupported");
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
                        activity.getString(R.string.wake_hockey, GameTime.when(plan, request.time()))) : null;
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
            data.put("calendar", status.calendar());
            data.put("alerts", alerts.enabled(request.scope()));
            data.put("background", PlanRefreshService.enabled(activity, status.snapshot()));
            data.put("search", GameFinder.enabled(activity, status.snapshot().scope()));
            if (!alerts.following().isEmpty()) data.put("following", alerts.following());
            List<String> features = new ArrayList<>(Arrays.asList("calendar", "directions", "save", "alerts",
                    "follow", "background", "search"));
            if (GameWidget.supported(activity)) features.add("widget");
            if (stride) Collections.addAll(features, "conflicts", "wake");
            else if (activity.getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_PRINTING)) {
                features.add("print");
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
            dialog = builder.setOnCancelListener(ignored -> finish("cancelled")).show();
        }

        void details(Destination destination) {
            present(new AlertDialog.Builder(activity).setTitle(R.string.calendar_details)
                    .setItems(new String[]{activity.getString(R.string.times_only),
                            activity.getString(R.string.team_place)}, (d, index) -> work(() -> {
                        Sample sample = current();
                        if (sample == null) return;
                        Destination selected = destination == null ? calendars.local() : destination;
                        if (!calendars.writableCalendars().contains(selected)) finish("stale");
                        else refresh(sample, new Choice(selected, index == 1));
                    })));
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
