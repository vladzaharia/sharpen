package here.sharpen.mobile;

import android.appwidget.AppWidgetManager;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.format.DateFormat;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.ListView;
import android.widget.SearchView;
import android.widget.TextView;
import androidx.activity.ComponentActivity;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.core.view.WindowCompat;
import here.sharpen.mobile.GameFinder.Item;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/** A launcher shortcut or a private AppSearch result. No WebView or network is needed for a glance. */
public final class GameLookupActivity extends ComponentActivity {
    private static final String DIRECTIONS = BuildConfig.APPLICATION_ID + ".DIRECTIONS";
    private static final String LOCK = BuildConfig.APPLICATION_ID + ".LOCK_WIDGET";
    private static final String CONTROL = BuildConfig.APPLICATION_ID + ".CONTROL";
    private static final String WIDGET = BuildConfig.APPLICATION_ID + ".WIDGET";
    private static final String WIDGET_RINK = BuildConfig.APPLICATION_ID + ".WIDGET_RINK";
    private static final String TRIP = BuildConfig.APPLICATION_ID + ".TRIP";
    private static final String TEAM = BuildConfig.APPLICATION_ID + ".TEAM";
    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private final SharedPreferences.OnSharedPreferenceChangeListener changed = (prefs, key) -> {
        if ("copy".equals(key) || key != null && key.matches("[0-9a-f]{32}")) load();
    };
    private final Runnable expire = this::load;
    private final List<Item> shown = new ArrayList<>();
    private List<Item> items = Collections.emptyList();
    private String requested;
    private int revision;
    private PlanStore store;
    private SafeFrame frame;
    private OfflineGame glance;
    private ArrayAdapter<String> results;
    private SearchView query;

    /** A launcher may keep an old PendingIntent. Never hand it a raw rink address. */
    static Intent directions(Context context, String key, DeviceMessage.Plan plan) {
        if (plan.place().trim().isEmpty()) return null;
        return new Intent(context, GameLookupActivity.class).setAction(DIRECTIONS)
                .setData(Uri.fromParts("hockey", key, null));
    }

    // The system gets only a local widget ID. Choose a destination after unlock.
    static Intent control(Context context, WidgetKind kind) {
        return new Intent(context, GameLookupActivity.class).setAction(CONTROL)
                .setData(Uri.fromParts("hockey", kind.action, null));
    }

    static Intent lock(Context context, int widgetId) {
        return new Intent(context, GameLookupActivity.class).setAction(LOCK)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
    }

    static Intent widget(Context context, String key, WidgetLink task) {
        return new Intent(context, GameLookupActivity.class).setAction(WIDGET)
                .setData(Uri.fromParts("hockey", key, task.name()));
    }

    static Intent widgetRink(Context context, String key) {
        return new Intent(context, GameLookupActivity.class).setAction(WIDGET_RINK)
                .setData(Uri.fromParts("hockey", key, null));
    }

    static Intent trip(Context context, String key, GameDay.Task task) {
        return new Intent(context, GameLookupActivity.class).setAction(TRIP)
                .setData(Uri.fromParts("hockey", key, task.name()));
    }

    static Intent team(Context context, String key) {
        return new Intent(context, GameLookupActivity.class).setAction(TEAM)
                .setData(Uri.fromParts("hockey", key, null));
    }

    private boolean hasRoute() {
        String action = getIntent().getAction();
        return LOCK.equals(action) || CONTROL.equals(action) || DIRECTIONS.equals(action) || WIDGET_RINK.equals(action) || WIDGET.equals(action)
                || TRIP.equals(action) || TEAM.equals(action);
    }

    private void route() {
        Uri data = getIntent().getData();
        String key = data == null ? null : data.getSchemeSpecificPart();
        String action = getIntent().getAction();
        boolean privateTap = LOCK.equals(action) || CONTROL.equals(action);
        if (privateTap && LockWidget.locked(this)) {
            finish();
            return;
        }
        int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        int current = ++revision;
        PlanStore.SERIAL.execute(() -> {
            Sample copy = store.shown();
            var destination = copy == null || (data == null && !LOCK.equals(action)) ? null : switch (action) {
                case LOCK -> LockWidget.destination(this, id, copy.snapshot(), copy.now());
                case CONTROL -> HockeyTile.destination(key, copy.snapshot(), copy.now());
                case TRIP -> GameTarget.trip(routes, copy.snapshot(), new GameAlerts(this).followedTrip(),
                        key, data.getFragment(), copy.now());
                case WIDGET -> WidgetLink.resolve(routes, copy.snapshot(), key, data.getFragment(), copy.now());
                case WIDGET_RINK -> GameTarget.widgetRink(routes, copy.snapshot(), key, copy.now());
                case TEAM -> GameTarget.widget(copy.snapshot(), key, copy.now());
                default -> GameTarget.directions(copy.snapshot(), key, copy.now());
            };
            runOnUiThread(() -> {
                if (current != revision || isFinishing() || isDestroyed()) return;
                if (privateTap && LockWidget.locked(this)) {
                    finish();
                    return;
                }
                if (destination == null || !copy.valid() || destination.until() <= copy.now()) {
                    open("/");
                    return;
                }
                Intent map = GameTime.directions(destination.place());
                if (map != null) {
                    try {
                        startActivity(map);
                        finish();
                        return;
                    } catch (ActivityNotFoundException | SecurityException unavailable) {
                        // The authenticated page still has the current rink address.
                    }
                }
                open(destination.path());
            });
        });
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
        SystemBarStyle dark = SystemBarStyle.dark(Color.TRANSPARENT);
        EdgeToEdge.enable(this, dark, dark);
        frame = new SafeFrame(this);
        setContentView(frame);
        store = new PlanStore(this);
        if (hasRoute()) return;
        if (Intent.ACTION_SEARCH.equals(getIntent().getAction())) {
            requested = getIntent().getStringExtra("finder");
            getLayoutInflater().inflate(R.layout.finder, frame, true);
            query = findViewById(R.id.search);
            ListView list = findViewById(R.id.results);
            list.setEmptyView(findViewById(R.id.no_matches));
            results = new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, new ArrayList<>());
            list.setAdapter(results);
            list.setOnItemClickListener((parent, view, position, id) -> choose(shown.get(position).key()));
            query.setOnQueryTextListener(new SearchView.OnQueryTextListener() {
                @Override public boolean onQueryTextSubmit(String text) {
                    if (shown.size() == 1) choose(shown.get(0).key());
                    return true;
                }

                @Override public boolean onQueryTextChange(String text) {
                    requested = null;
                    filter(text);
                    return true;
                }
            });
        } else {
            View view = getLayoutInflater().inflate(R.layout.recovery, frame, false);
            frame.addView(view);
            view.findViewById(R.id.home).setVisibility(View.GONE);
            TextView problem = view.findViewById(R.id.problem);
            WindowCompat.getInsetsController(getWindow(), frame).setAppearanceLightStatusBars(true);
            Button open = view.findViewById(R.id.retry);
            glance = new OfflineGame(this, view, game -> {
                problem.setText(game == null ? getString(R.string.no_game)
                        : GameTime.clock(game, game.start(), DateFormat.is24HourFormat(this)));
                open.setText(game == null ? getString(R.string.open_app, getString(R.string.app_name))
                        : getString(R.string.open_game));
                open.setOnClickListener(v -> open(game == null ? "/" : game.path()));
            });
        }
    }

    private void open(String path) {
        startActivity(GameShortcuts.link(this, routes, path));
        finish();
    }

    private void filter(String text) {
        String term = text.trim().toLowerCase(Locale.ROOT);
        shown.clear();
        results.setNotifyOnChange(false);
        results.clear();
        for (Item item : items) {
            if (requested != null && !requested.equals(item.key())) continue;
            if (!item.name().toLowerCase(Locale.ROOT).contains(term)) continue;
            shown.add(item);
            results.add(item.name());
        }
        results.notifyDataSetChanged();
    }

    private void reset() {
        revision++;
        frame.removeCallbacks(expire);
        items = Collections.emptyList();
        filter("");
    }

    private void load() {
        reset();
        int current = revision;
        PlanStore.SERIAL.execute(() -> {
            Sample copy = store.shown();
            List<Item> found = GameFinder.available(this, copy);
            runOnUiThread(() -> {
                if (current != revision || copy == null || !copy.valid()) return;
                items = found;
                filter(query.getQuery().toString());
                frame.postDelayed(expire, Math.max(1, copy.snapshot().expires() - copy.now()));
            });
        });
    }

    private void choose(String key) {
        // Re-read authorization and the exact result. A disabled book or a club switch invalidates an old tap.
        int current = revision;
        PlanStore.SERIAL.execute(() -> {
            Sample copy = store.shown();
            Item item = GameFinder.available(this, copy).stream().filter(row -> key.equals(row.key()))
                    .findFirst().orElse(null);
            runOnUiThread(() -> {
                if (current != revision) return;
                if (item == null || !copy.valid()) {
                    load();
                    return;
                }
                if (item.rink()) {
                    try {
                        startActivity(GameTime.directions(item.name()));
                        return;
                    } catch (ActivityNotFoundException | SecurityException unavailable) {
                        // No maps provider. Open the matching authenticated plan.
                    }
                }
                open(item.path());
            });
        });
    }

    @Override protected void onStart() {
        super.onStart();
        frame.start();
        if (hasRoute()) route();
        else if (glance != null) glance.load();
        else {
            store.watch(changed, true);
            getSharedPreferences("finder", MODE_PRIVATE).registerOnSharedPreferenceChangeListener(changed);
            load();
        }
    }

    @Override protected void onStop() {
        if (hasRoute()) revision++;
        else if (glance != null) glance.hide();
        else {
            store.watch(changed, false);
            getSharedPreferences("finder", MODE_PRIVATE).unregisterOnSharedPreferenceChangeListener(changed);
            reset();
        }
        frame.stop();
        super.onStop();
    }
}
