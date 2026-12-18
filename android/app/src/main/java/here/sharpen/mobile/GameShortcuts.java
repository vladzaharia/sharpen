package here.sharpen.mobile;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.net.Uri;
import java.util.ArrayList;
import java.util.List;

/** Even if a launcher keeps a pinned copy, the shortcut contains no club, game or user data. */
final class GameShortcuts {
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
        add(choices, context, current, "game", R.string.next_game,
                new Intent(context, GameLookupActivity.class).setAction(Intent.ACTION_VIEW));
        if (search) add(choices, context, current, "search", R.string.search_rink_rules,
                new Intent(context, GameLookupActivity.class).setAction(Intent.ACTION_SEARCH));
        if (routes.product.equals("stride")) {
            add(choices, context, current, "kit", R.string.kit, link(context, routes, routes.root + "/schedule?kit=bag"));
            add(choices, context, current, "skates", R.string.log_skate,
                    link(context, routes, routes.root + "/sharpening?skates=log"));
        } else {
            add(choices, context, current, "calendar", R.string.calendar,
                    link(context, routes, routes.root + "/team/calendar"));
        }
        return choices;
    }

    static Intent link(Context context, Routes routes, String path) {
        return new Intent(Intent.ACTION_VIEW, Uri.parse(Routes.publicUrl(routes.host, path)), context, MainActivity.class);
    }

    private static void add(List<ShortcutInfo> choices, Context context, ActivityInfo current,
                            String id, int label, Intent intent) {
        choices.add(new ShortcutInfo.Builder(context, id).setRank(choices.size())
                .setActivity(new ComponentName(context, current.name))
                .setShortLabel(context.getString(label))
                .setIcon(Icon.createWithResource(context, current.getIconResource()))
                .setIntent(intent).build());
    }
}
