package here.sharpen.mobile;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.ArrayList;
import java.util.List;

/** An expiring, read-only fallback inside the existing recovery view. */
final class OfflineGame {
    private final MainActivity activity;
    private final PlanStore store;
    private final View recovery;
    private int request;
    private final Runnable expires = this::load;

    OfflineGame(MainActivity activity, View recovery) {
        this.activity = activity;
        this.recovery = recovery;
        store = new PlanStore(activity);
    }

    void hide() {
        request++;
        recovery.removeCallbacks(expires);
        recovery.findViewById(R.id.offline_game).setVisibility(View.GONE);
        recovery.findViewById(R.id.problem).setVisibility(View.VISIBLE);
        recovery.findViewById(R.id.recovery_mark).setVisibility(View.VISIBLE);
        recovery.findViewById(R.id.directions).setOnClickListener(null);
        for (int id : new int[]{R.id.game_title, R.id.game_start, R.id.game_place,
                R.id.game_details, R.id.game_updated}) text(id, "");
    }

    void load() {
        hide();
        int pending = request;
        PlanStore.SERIAL.execute(() -> {
            Sample copy = store.read();
            if (copy == null) return;
            activity.runOnUiThread(() -> {
                if (pending != request || !recovery.isShown() || !copy.valid()) return;
                Plan game = copy.snapshot().next(copy.now());
                if (game == null) return;
                render(copy, game);
            });
        });
    }

    private void render(Sample copy, Plan game) {
        text(R.id.game_title, game.title());
        text(R.id.game_start, GameTime.when(game, game.start()));
        text(R.id.game_place, game.place());
        text(R.id.game_updated, activity.getString(R.string.game_offline, GameTime.when(game, copy.snapshot().at())));
        List<String> rows = new ArrayList<>();
        if (game.leave() > 0) rows.add(activity.getString(R.string.game_leave, GameTime.at(game, game.leave())));
        if (game.arrive() > 0) rows.add(activity.getString(R.string.game_arrive, GameTime.at(game, game.arrive())));
        if (game.dress() > 0) rows.add(activity.getString(R.string.game_dress, GameTime.at(game, game.dress())));
        if (!game.room().isEmpty()) rows.add(activity.getString(R.string.game_room, game.room()));
        if (!game.jersey().isEmpty()) rows.add(activity.getString(R.string.game_jersey, game.jersey()));
        if (!game.spot().isEmpty()) rows.add(game.spot());
        rows.addAll(game.duties());
        if (!game.bench().isEmpty()) {
            rows.add(activity.getString(R.string.game_published, GameTime.when(game, game.published())));
            rows.addAll(game.bench());
        }
        text(R.id.game_details, String.join("\n", rows));
        View map = recovery.findViewById(R.id.directions);
        Intent directions = GameTime.directions(game);
        map.setVisibility(directions == null ? View.GONE : View.VISIBLE);
        map.setOnClickListener(view -> {
            if (copy.valid() && directions != null) {
                try {
                    activity.startActivity(directions);
                } catch (ActivityNotFoundException | SecurityException unavailable) {
                    Toast.makeText(activity, R.string.no_handler, Toast.LENGTH_SHORT).show();
                }
            }
        });
        recovery.findViewById(R.id.recovery_mark).setVisibility(View.GONE);
        recovery.findViewById(R.id.problem).setVisibility(View.GONE);
        recovery.findViewById(R.id.offline_game).setVisibility(View.VISIBLE);
        long until = Math.min(game.end(), copy.snapshot().expires());
        recovery.postDelayed(expires, Math.max(1, until - copy.now()));
    }

    private void text(int id, String value) {
        TextView target = recovery.findViewById(id);
        target.setText(value);
        target.setVisibility(value.isEmpty() ? View.GONE : View.VISIBLE);
    }
}
