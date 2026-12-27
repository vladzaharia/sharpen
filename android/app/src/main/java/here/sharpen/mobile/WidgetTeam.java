package here.sharpen.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Intent;
import android.os.Bundle;
import android.widget.ArrayAdapter;
import android.widget.ListView;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.IntConsumer;

public final class WidgetTeam extends Activity {
    private boolean lock;

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setResult(RESULT_CANCELED);
        int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        if (id == AppWidgetManager.INVALID_APPWIDGET_ID ||
                !AppWidgetManager.ACTION_APPWIDGET_CONFIGURE.equals(getIntent().getAction())) {
            finish();
            return;
        }
        AppWidgetProviderInfo info = AppWidgetManager.getInstance(this).getAppWidgetInfo(id);
        WidgetKind kind = info == null ? null : WidgetKind.forProvider(this, info.provider);
        lock = info != null && LockWidget.component(this).equals(info.provider);
        if (lock ? LockWidget.locked(this) : kind == null) {
            finish();
            return;
        }
        PlanStore.SERIAL.execute(() -> {
            Sample sample = new PlanStore(this).shown();
            runOnUiThread(() -> {
                if (isDestroyed() || isFinishing()) return;
                if (lock && sample != null && sample.valid()) chooseView(id, sample);
                else if (lock) {
                    LockWidget.clear(this, id);
                    complete(id);
                } else choose(id, kind, sample);
            });
        });
    }

    private void chooseView(int id, Sample sample) {
        setTitle(R.string.widget_lock_choose);
        List<String> titles = new ArrayList<>();
        for (WidgetKind kind : WidgetKind.values()) titles.add(getString(kind.label));
        offer(titles, -1, position -> choose(id, WidgetKind.values()[position], sample));
    }

    private void choose(int id, WidgetKind kind, Sample sample) {
        if (isDestroyed() || isFinishing()) return;
        setTitle(R.string.choose_team);
        Map<String, String> options = new LinkedHashMap<>();
        String prefix = sample != null && sample.valid() ? sample.snapshot().scope() + ":" : "";
        options.put(prefix, getString(R.string.all_teams));
        if (sample != null && sample.valid()) {
            if (kind == WidgetKind.TRAINING) {
                for (var team : sample.snapshot().training()) options.put(prefix + team.teamId(), team.team());
            } else {
                for (Plan plan : sample.snapshot().plans().values()) {
                    if (lock && !WidgetFeed.eligibleOnLock(plan, sample.now())) continue;
                    if (kind == WidgetKind.TEAM && BuildConfig.PRODUCT.equals("rally") && !plan.captain()) continue;
                    if (!plan.team().isEmpty() && plan.active(sample.now())
                            && (plan.kind().equals("game") || plan.kind().equals("practice"))) {
                        options.put(prefix + plan.group(), plan.team());
                    }
                }
            }
            List<String> names = new ArrayList<>(options.values());
            for (Map.Entry<String, String> team : options.entrySet()) {
                if (team.getKey().equals(prefix) || Collections.frequency(names, team.getValue()) < 2) continue;
                Plan game = sample.snapshot().next(sample.now(), team.getKey().substring(prefix.length()));
                if (game != null) team.setValue(game.title() + "\n" + GameTime.day(game, game.start()) + "  "
                        + GameTime.timeline(game, game.start(), android.text.format.DateFormat.is24HourFormat(this)));
            }
        }
        List<String> keys = new ArrayList<>(options.keySet());
        if (keys.size() == 1) {
            selected(id, kind, sample, prefix, keys.get(0));
            return;
        }
        offer(new ArrayList<>(options.values()), lock ? -1 : keys.indexOf(GameWidget.teams(this)
                .getString(String.valueOf(id), null)), position -> selected(id, kind, sample, prefix, keys.get(position)));
    }

    private void selected(int id, WidgetKind kind, Sample sample, String prefix, String team) {
        if (lock) {
            String title = getString(kind.label);
            new AlertDialog.Builder(this)
                    .setTitle(getString(R.string.widget_lock_confirm, title))
                    .setMessage(getString(LockWidget.disclosure(kind), title))
                    .setNegativeButton(android.R.string.cancel, (dialog, which) -> finish())
                    .setPositiveButton(R.string.widget_lock_show, (dialog, which) -> {
                        if (LockWidget.locked(this) || !sample.valid() || prefix.isEmpty()) finish();
                        else enableLock(id, kind, sample.snapshot().scope(), team.substring(prefix.length()));
                    })
                    .show();
            return;
        }
        if (kind != WidgetKind.TRAINING || sample == null || !sample.valid()) {
            save(id, team, TrainingMode.NEXT);
            return;
        }
        setTitle(R.string.widget_mode);
        String filter = team.substring(prefix.length());
        List<TrainingMode> modes = new ArrayList<>();
        List<String> titles = new ArrayList<>();
        for (TrainingMode mode : TrainingMode.values()) {
            if (!mode.offered(sample.snapshot().training(), filter)) continue;
            modes.add(mode);
            titles.add(getString(mode.label));
        }
        String chosen = GameWidget.teams(this).getString("training:" + id, null);
        int current = -1;
        for (int i = 0; i < modes.size(); i++) if (modes.get(i).key.equals(chosen)) current = i;
        offer(titles, current, position -> save(id, team, modes.get(position)));
    }

    /** One list to choose from, with what the widget shows now marked and a way out. */
    private void offer(List<String> names, int current, IntConsumer pick) {
        setContentView(R.layout.widget_choice);
        ListView list = findViewById(R.id.results);
        list.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_list_item_single_choice, names));
        if (current >= 0) list.setItemChecked(current, true);
        list.setOnItemClickListener((parent, view, position, row) -> pick.accept(position));
        findViewById(R.id.cancel).setOnClickListener(view -> finish());
    }

    private void enableLock(int id, WidgetKind kind, String scope, String team) {
        // A sign-out while the dialog is open must not restore the old opt-in.
        PlanStore.SERIAL.execute(() -> {
            Sample current = new PlanStore(this).shown();
            AppWidgetProviderInfo info = AppWidgetManager.getInstance(this).getAppWidgetInfo(id);
            if (current == null || !scope.equals(current.snapshot().scope()) || info == null
                    || !LockWidget.component(this).equals(info.provider)) {
                runOnUiThread(this::finish);
                return;
            }
            LockWidget.configure(this, id, scope, team, kind);
            GameWidget.update(this, current);
            runOnUiThread(() -> confirmed(id));
        });
    }

    private void save(int id, String team, TrainingMode mode) {
        GameWidget.teams(this).edit().putString(String.valueOf(id), team)
                .putString("training:" + id, mode.key).apply();
        complete(id);
    }

    private void complete(int id) {
        PlanStore.SERIAL.execute(() -> GameWidget.update(this, new PlanStore(this).shown()));
        confirmed(id);
    }

    private void confirmed(int id) {
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id));
        finish();
    }
}
