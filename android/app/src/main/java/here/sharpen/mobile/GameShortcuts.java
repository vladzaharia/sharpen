package here.sharpen.mobile;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.PersistableBundle;
import java.util.ArrayList;
import java.util.List;

/** Even if a launcher keeps a pinned copy, the shortcut contains no club, game or user data. */
final class GameShortcuts {
    /** Raised when a sign changes, so an updated app gives its launcher the new ones. */
    private static final int SIGNS = 1;

    private GameShortcuts() {}

    static void update(Context context, boolean search) {
        try {
            ShortcutManager manager = context.getSystemService(ShortcutManager.class);
            if (manager == null) return;
            List<ShortcutInfo> choices = choices(context, search);
            choices = choices.subList(0, Math.min(choices.size(), manager.getMaxShortcutCountPerActivity()));
            List<ShortcutInfo> previous = manager.getDynamicShortcuts();
            if (previous.size() == choices.size() && choices.stream().allMatch(next -> previous.stream()
                    .anyMatch(old -> old.getId().equals(next.getId()) && old.getRank() == next.getRank()
                            && old.getExtras() != null && old.getExtras().getInt("signs") == SIGNS
                            && old.getActivity() != null && old.getActivity().equals(next.getActivity())
                            && old.getIntent() != null && old.getIntent().filterEquals(next.getIntent())))) return;
            manager.setDynamicShortcuts(choices);
        } catch (IllegalStateException | IllegalArgumentException | SecurityException unavailable) {
            // Launchers may be temporarily unavailable, e.g. before the user has unlocked.
        }
    }

    static List<ShortcutInfo> choices(Context context, boolean search) {
        Routes routes = new Routes(BuildConfig.PRODUCT);
        List<ShortcutInfo> choices = new ArrayList<>();
        ActivityInfo current = LauncherIcons.current(context);
        if (current == null) return choices;
        add(choices, context, current, "game", R.string.next_game, R.drawable.shortcut_game,
                new Intent(context, GameLookupActivity.class).setAction(Intent.ACTION_VIEW));
        if (routes.product.equals("stride")) {
            add(choices, context, current, "kit", R.string.kit, R.drawable.shortcut_kit,
                    link(context, routes, routes.root + "/schedule?kit=bag"));
            add(choices, context, current, "skates", R.string.log_skate, R.drawable.shortcut_skates,
                    link(context, routes, routes.root + "/sharpening?skates=log"));
        } else {
            add(choices, context, current, "calendar", R.string.calendar, R.drawable.shortcut_calendar,
                    link(context, routes, routes.root + "/team/calendar"));
        }
        if (search) add(choices, context, current, "search", R.string.search_rink_rules, R.drawable.shortcut_search,
                new Intent(context, GameLookupActivity.class).setAction(Intent.ACTION_SEARCH));
        else if (routes.product.equals("stride")) add(choices, context, current, "rinks", R.string.rink_guides,
                R.drawable.shortcut_search, link(context, routes, routes.root + "/rink-guides"));
        return choices;
    }

    static Intent link(Context context, Routes routes, String path) {
        return new Intent(Intent.ACTION_VIEW, Uri.parse(Routes.publicUrl(routes.host, path)), context, MainActivity.class);
    }

    private static void add(List<ShortcutInfo> choices, Context context, ActivityInfo current,
                            String id, int label, int sign, Intent intent) {
        PersistableBundle extras = new PersistableBundle();
        extras.putInt("signs", SIGNS);
        choices.add(new ShortcutInfo.Builder(context, id).setRank(choices.size())
                .setActivity(new ComponentName(context, current.name))
                .setShortLabel(context.getString(label))
                .setIcon(Icon.createWithResource(context, sign)).setExtras(extras)
                .setIntent(intent).build());
    }
}
