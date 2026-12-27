package here.sharpen.mobile;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Drawable;
import android.text.SpannableString;
import android.text.format.DateFormat;
import android.text.style.ImageSpan;
import android.text.style.RelativeSizeSpan;
import android.view.View;
import android.widget.TextView;
import android.widget.Toast;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/** An expiring, read-only fallback inside the existing recovery view. */
final class OfflineGame {
    private final Activity activity;
    private final PlanStore store;
    private final View recovery;
    private final Consumer<Plan> glance;
    private final SharedPreferences.OnSharedPreferenceChangeListener changed = (prefs, key) -> {
        if ("copy".equals(key)) load();
    };
    private int request;
    private String requested;
    private final Runnable expires = this::load;

    OfflineGame(MainActivity activity, View recovery) {
        this(activity, recovery, null);
    }

    OfflineGame(Activity activity, View recovery, Consumer<Plan> glance) {
        this.activity = activity;
        this.recovery = recovery;
        this.glance = glance;
        store = new PlanStore(activity);
    }

    void hide() {
        request++;
        store.watch(changed, false);
        if (glance != null) glance.accept(null);
        recovery.removeCallbacks(expires);
        recovery.findViewById(R.id.offline_game).setVisibility(View.GONE);
        recovery.findViewById(R.id.problem).setVisibility(View.VISIBLE);
        recovery.findViewById(R.id.recovery_mark).setVisibility(View.VISIBLE);
        recovery.findViewById(R.id.directions).setOnClickListener(null);
        for (int id : new int[]{R.id.game_title, R.id.game_start, R.id.game_place,
                R.id.game_details, R.id.game_updated}) text(id, "");
    }

    void load(String failed) {
        requested = failed;
        load();
    }

    void load() {
        hide();
        store.watch(changed, true);
        int pending = request;
        String target = requested;
        PlanStore.SERIAL.execute(() -> {
            Sample copy = store.shown();
            if (copy == null) return;
            Plan game = glance != null ? copy.snapshot().next(copy.now())
                    : GameTarget.resolve(new Routes(BuildConfig.PRODUCT), target, copy.snapshot(), copy.now());
            if (game == null) return;
            activity.runOnUiThread(() -> {
                if (pending != request || activity.isDestroyed() || activity.isFinishing()
                        || recovery.getVisibility() != View.VISIBLE || !copy.valid() || !game.active(copy.now())) return;
                render(copy, game);
            });
        });
    }

    private void render(Sample copy, Plan game) {
        if (glance != null) glance.accept(game);
        text(R.id.game_title, game.title());
        SpannableString start = new SpannableString(GameTime.day(game, game.start()) + "\n"
                + GameTime.clock(game, game.start(), DateFormat.is24HourFormat(activity)));
        start.setSpan(new RelativeSizeSpan(2.6f), start.toString().indexOf('\n') + 1, start.length(), 0);
        text(R.id.game_start, start);
        text(R.id.game_place, game.place());
        text(R.id.game_updated, activity.getString(glance == null ? R.string.game_offline : R.string.updated_at,
                GameTime.sameDay(game, copy.snapshot().at(), copy.now()) ? GameTime.noticeClock(game, copy.snapshot().at())
                        : GameTime.noticeWhen(game, copy.snapshot().at())));
        ((TextView) recovery.findViewById(R.id.game_updated)).setCompoundDrawablesRelativeWithIntrinsicBounds(
                glance == null ? R.drawable.no_signal : 0, 0, 0, 0);
        long until = Math.min(game.end(), copy.snapshot().expires());
        List<String> rows = new ArrayList<>();
        if (game.captain()) {
            long now = copy.now();
            TeamDay day = TeamDay.at(game, now, copy.snapshot().at());
            if (day != null && day.fresh()) {
                TeamCard card = TeamCard.render(activity, game, day, copy.snapshot().at(), now);
                rows.add(card.title());
                if (!card.detail().isEmpty()) rows.add(card.detail());
                until = Math.min(until, day.until());
            }
        } else if (game.roll() != null) {
            DeviceMessage.Roll roll = game.roll();
            rows.add(roll.active() ? activity.getString(R.string.roll_arrivals, roll.arrived(), roll.expected())
                    : activity.getString(R.string.expected, roll.expected()));
            rows.add(activity.getResources().getQuantityString(R.plurals.roll_goalies, roll.goalies(), roll.goalies()));
            if (roll.active() && roll.shortfall() > 0) rows.add(activity.getString(R.string.roll_short, roll.shortfall()));
            if (roll.missing() > 0) rows.add(activity.getString(R.string.missing_replies, roll.missing()));
        }
        if (GameLabels.hasPack(game)) rows.add(activity.getString(R.string.game_pack, GameTime.timeline(game, game.pack())));
        if (BuildConfig.PRODUCT.equals("stride")) {
            if (game.leave() > 0) rows.add(activity.getString(R.string.game_leave, GameTime.timeline(game, game.leave())));
            if (game.arrive() > 0) rows.add(activity.getString(R.string.game_arrive, GameTime.timeline(game, game.arrive())));
        }
        if (game.dress() > 0) rows.add(activity.getString(R.string.game_dress, GameTime.timeline(game, game.dress())));
        String room = GameLabels.room(activity, game.room());
        if (!room.isEmpty()) rows.add(room);
        String jersey = GameLabels.jersey(activity, game.jersey());
        if (!jersey.isEmpty()) rows.add(jersey);
        if (!game.spot().isEmpty()) rows.add(game.spot());
        if (!game.duties().isEmpty()) rows.add(GameLabels.duties(activity, game.duties()));
        if (!game.bench().isEmpty()) {
            rows.add(activity.getString(R.string.game_published, GameTime.noticeWhen(game, game.published())));
            rows.addAll(game.bench());
        }
        text(R.id.game_details, String.join("\n", rows));
        TextView map = recovery.findViewById(R.id.directions);
        SpannableString label = new SpannableString("\u00a0  " + activity.getString(R.string.directions));
        Drawable sign = activity.getDrawable(R.drawable.directions);
        int side = Math.round(map.getTextSize() * 1.15f);
        sign.setBounds(0, 0, side, side);
        label.setSpan(new ImageSpan(sign, ImageSpan.ALIGN_BASELINE), 0, 1, 0);
        map.setText(label);
        map.setContentDescription(activity.getString(R.string.directions));
        Intent directions = GameTime.directions(game);
        map.setVisibility(directions == null ? View.GONE : View.VISIBLE);
        map.setOnClickListener(view -> {
            if (copy.valid() && game.active(copy.now()) && directions != null) {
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
        recovery.postDelayed(expires, Math.max(1, until - copy.now()));
    }

    private void text(int id, CharSequence value) {
        TextView target = recovery.findViewById(id);
        target.setText(value);
        target.setVisibility(value.length() == 0 ? View.GONE : View.VISIBLE);
    }
}
