package here.sharpen.mobile;

import android.app.Activity;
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

public final class WidgetTeam extends Activity {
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
        if (kind == null) {
            finish();
            return;
        }
        setTitle(R.string.choose_team);
        PlanStore.SERIAL.execute(() -> {
            Sample sample = new PlanStore(this).read();
            runOnUiThread(() -> choose(id, kind, sample));
        });
    }

    private void choose(int id, WidgetKind kind, Sample sample) {
        if (isDestroyed() || isFinishing()) return;
        Map<String, String> options = new LinkedHashMap<>();
        String prefix = sample != null && sample.valid() ? sample.snapshot().scope() + ":" : "";
        options.put(prefix, getString(R.string.all_teams));
        if (sample != null && sample.valid()) {
            if (kind == WidgetKind.TRAINING) {
                for (var team : sample.snapshot().training()) options.put(prefix + team.teamId(), team.team());
            } else {
                for (Plan plan : sample.snapshot().plans().values()) {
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
                if (game != null) team.setValue(game.title() + " · " + GameTime.when(game, game.start()));
            }
        }
        List<String> keys = new ArrayList<>(options.keySet());
        if (keys.size() == 1) {
            selected(id, kind, sample, prefix, keys.get(0));
            return;
        }
        ListView list = new ListView(this);
        list.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_list_item_1,
                new ArrayList<>(options.values())));
        list.setOnItemClickListener((parent, view, position, row) -> selected(id, kind, sample, prefix, keys.get(position)));
        setContentView(list);
    }

    private void selected(int id, WidgetKind kind, Sample sample, String prefix, String team) {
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
        ListView list = new ListView(this);
        list.setAdapter(new ArrayAdapter<>(this, android.R.layout.simple_list_item_1, titles));
        list.setOnItemClickListener((parent, view, position, row) -> save(id, team, modes.get(position)));
        setContentView(list);
    }

    private void save(int id, String team, TrainingMode mode) {
        GameWidget.teams(this).edit().putString(String.valueOf(id), team)
                .putString("training:" + id, mode.key).apply();
        PlanStore.SERIAL.execute(() -> GameWidget.update(this, new PlanStore(this).read()));
        setResult(RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id));
        finish();
    }
}
