package here.sharpen.mobile;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.ListView;
import android.widget.SearchView;
import android.widget.TextView;
import androidx.activity.ComponentActivity;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import here.sharpen.mobile.GameFinder.Item;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/** A launcher shortcut or a private AppSearch result. No WebView or network is needed for a glance. */
public final class GameLookupActivity extends ComponentActivity {
    private final Routes routes = new Routes(BuildConfig.PRODUCT);
    private final SharedPreferences.OnSharedPreferenceChangeListener changed = (prefs, key) -> {
        if ("copy".equals(key)) load();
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

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
        SystemBarStyle dark = SystemBarStyle.dark(Color.TRANSPARENT);
        EdgeToEdge.enable(this, dark, dark);
        frame = new SafeFrame(this);
        setContentView(frame);
        store = new PlanStore(this);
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
            problem.setText(R.string.no_game);
            Button open = view.findViewById(R.id.retry);
            glance = new OfflineGame(this, view, game -> {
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
            Sample copy = store.read();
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
            Sample copy = store.read();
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
        if (glance != null) glance.load();
        else {
            store.watch(changed, true);
            load();
        }
    }

    @Override protected void onStop() {
        if (glance != null) glance.hide();
        else {
            store.watch(changed, false);
            reset();
        }
        frame.stop();
        super.onStop();
    }
}
