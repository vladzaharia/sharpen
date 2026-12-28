package here.sharpen.mobile;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.drawable.Drawable;
import android.text.SpannableString;
import android.text.format.DateFormat;
import android.text.style.ForegroundColorSpan;
import android.text.style.ImageSpan;
import android.text.style.RelativeSizeSpan;
import android.view.View;
import android.widget.GridLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/** An expiring, read-only game under the words of the recovery view. */
final class OfflineGame {
    /** Above this text size two things no longer fit beside each other. */
    private static final float LARGE = 1.3f;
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
        for (int id : new int[] {R.id.retry, R.id.home, R.id.directions}) type(id, 700);
        for (int id : new int[] {R.id.game_start, R.id.game_place, R.id.game_details, R.id.game_updated}) type(id, 500);
        type(R.id.game_title, 800);
    }

    void hide() {
        request++;
        store.watch(changed, false);
        recovery.removeCallbacks(expires);
        clear();
    }

    private void clear() {
        if (glance != null) glance.accept(null);
        SignalField.of(recovery).low(false);
        recovery.findViewById(R.id.offline_game).setVisibility(View.GONE);
        View map = recovery.findViewById(R.id.directions);
        map.setVisibility(View.GONE);
        map.setOnClickListener(null);
        ((GridLayout) recovery.findViewById(R.id.game_times)).removeAllViews();
        for (int id : new int[] {R.id.game_title, R.id.game_start, R.id.game_place,
                R.id.game_details, R.id.game_updated}) text(id, "");
    }

    void load(String failed) {
        requested = failed;
        load();
    }

    void load() {
        // A game that already stands stays while its copy is read again.
        if (recovery.findViewById(R.id.offline_game).getVisibility() != View.VISIBLE) clear();
        recovery.removeCallbacks(expires);
        store.watch(changed, true);
        int pending = ++request;
        String target = requested;
        PlanStore.SERIAL.execute(() -> {
            Sample copy = store.shown();
            Plan game = copy == null ? null : glance != null ? copy.snapshot().next(copy.now())
                    : GameTarget.resolve(new Routes(BuildConfig.PRODUCT), target, copy.snapshot(), copy.now());
            activity.runOnUiThread(() -> {
                if (pending != request || activity.isDestroyed() || activity.isFinishing()) return;
                if (recovery.getVisibility() == View.VISIBLE && game != null && copy.valid() && game.active(copy.now()))
                    render(copy, game);
                else clear();
            });
        });
    }

    private void render(Sample copy, Plan game) {
        if (glance != null) glance.accept(game);
        text(R.id.game_title, game.title());
        text(R.id.game_start, GameTime.day(game, game.start()));
        text(R.id.game_place, RinkWords.place(game.place()));
        text(R.id.game_updated, activity.getString(R.string.game_saved,
                GameTime.sameDay(game, copy.snapshot().at(), copy.now()) ? GameTime.noticeClock(game, copy.snapshot().at())
                        : GameTime.noticeWhen(game, copy.snapshot().at())));
        times(game);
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
        String room = GameLabels.room(activity, game.room());
        if (!room.isEmpty()) rows.add(room);
        String jersey = GameLabels.jersey(activity, game.jersey());
        if (!jersey.isEmpty()) rows.add(jersey);
        if (!game.spot().isEmpty()) rows.add(game.spot());
        if (!game.duties().isEmpty()) rows.add(GameLabels.duties(activity, game.duties()));
        if (!game.bench().isEmpty()) {
            rows.add(activity.getString(R.string.game_published, GameTime.noticeWhen(game, game.published())));
            for (String line : game.bench()) rows.add(line.replace(" · ", ", "));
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
        arrange();
        map.setOnClickListener(view -> {
            if (copy.valid() && game.active(copy.now()) && directions != null) {
                try {
                    activity.startActivity(directions);
                } catch (ActivityNotFoundException | SecurityException unavailable) {
                    Toast.makeText(activity, R.string.no_handler, Toast.LENGTH_SHORT).show();
                }
            }
        });
        SignalField.of(recovery).low(true);
        recovery.findViewById(R.id.offline_game).setVisibility(View.VISIBLE);
        recovery.postDelayed(expires, Math.max(1, until - copy.now()));
    }

    /** The times one leaves and dresses by, the next one first and in the app's colour. */
    private void times(Plan game) {
        GridLayout grid = recovery.findViewById(R.id.game_times);
        grid.removeAllViews();
        Configuration now = activity.getResources().getConfiguration();
        grid.setColumnCount(now.fontScale > LARGE ? 1 : now.screenWidthDp >= 600 ? 3 : 2);
        if (GameLabels.hasPack(game)) time(grid, game, R.string.game_pack, game.pack());
        if (BuildConfig.PRODUCT.equals("stride")) {
            if (game.leave() > 0) time(grid, game, R.string.game_leave, game.leave());
            if (game.arrive() > 0) time(grid, game, R.string.game_arrive, game.arrive());
        }
        if (game.dress() > 0) time(grid, game, R.string.game_dress, game.dress());
        // A glance already has the start in the largest letters.
        if (glance == null) time(grid, game, game.kind().equals("game") ? R.string.puck_drop : R.string.game_starts, game.start());
    }

    private void time(GridLayout grid, Plan game, int label, long at) {
        String clock = GameTime.timeline(game, at, DateFormat.is24HourFormat(activity));
        String name = activity.getString(label, "").trim();
        SpannableString words = new SpannableString(name + "\n" + clock);
        words.setSpan(new RelativeSizeSpan(0.52f), 0, name.length(), 0);
        words.setSpan(new ForegroundColorSpan(activity.getColor(R.color.muted)), 0, name.length(), 0);
        TextView cell = new TextView(activity);
        cell.setText(words);
        cell.setContentDescription(activity.getString(label, clock));
        cell.setTypeface(SignalField.face(activity, 800, 82));
        cell.setTextSize(27);
        cell.setTextColor(activity.getColor(grid.getChildCount() == 0 ? R.color.accent : R.color.snow));
        GridLayout.LayoutParams place = new GridLayout.LayoutParams();
        place.width = 0;
        place.columnSpec = GridLayout.spec(GridLayout.UNDEFINED, 1f);
        place.topMargin = Math.round(12 * activity.getResources().getDisplayMetrics().density);
        grid.addView(cell, place);
    }

    /** Two buttons beside each other, or one under the other when their words are large. */
    private void arrange() {
        LinearLayout buttons = recovery.findViewById(R.id.recovery_buttons);
        boolean tall = activity.getResources().getConfiguration().fontScale > LARGE;
        int gap = Math.round(12 * activity.getResources().getDisplayMetrics().density);
        buttons.setOrientation(tall ? LinearLayout.VERTICAL : LinearLayout.HORIZONTAL);
        for (int index = 0; index < buttons.getChildCount(); index++) {
            View button = buttons.getChildAt(index);
            LinearLayout.LayoutParams place = (LinearLayout.LayoutParams) button.getLayoutParams();
            place.width = tall ? LinearLayout.LayoutParams.MATCH_PARENT : 0;
            place.height = tall ? LinearLayout.LayoutParams.WRAP_CONTENT : LinearLayout.LayoutParams.MATCH_PARENT;
            place.weight = tall ? 0 : 1;
            boolean first = button.getId() == R.id.directions;
            place.setMarginEnd(first && !tall ? gap : 0);
            place.bottomMargin = first && tall ? gap : 0;
            button.setLayoutParams(place);
        }
    }

    private void type(int id, int weight) {
        ((TextView) recovery.findViewById(id)).setTypeface(SignalField.face(activity, weight, 88));
    }

    private void text(int id, CharSequence value) {
        TextView target = recovery.findViewById(id);
        target.setText(value);
        target.setVisibility(value.length() == 0 ? View.GONE : View.VISIBLE);
    }
}
