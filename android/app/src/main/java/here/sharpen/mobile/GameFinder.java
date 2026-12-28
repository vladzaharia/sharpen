package here.sharpen.mobile;

import android.content.Context;
import android.os.Build;
import here.sharpen.mobile.DeviceMessage.Plan;
import here.sharpen.mobile.DeviceMessage.Rule;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

/** The system receives only rink names, enabled rule titles and opaque links into the product. */
final class GameFinder {
    record Item(String key, String name, String path, boolean rink) {}

    static boolean enabled(Context context, String scope) {
        return context.getSharedPreferences("finder", Context.MODE_PRIVATE).getBoolean(scope, false);
    }

    static void forget(Context context, String scope) {
        PlanStore.forget(context.getSharedPreferences("finder", Context.MODE_PRIVATE), scope, "");
    }

    static CompletableFuture<Void> enable(Context context, Sample sample, boolean on) {
        context.getSharedPreferences("finder", Context.MODE_PRIVATE).edit()
                .putBoolean(sample.snapshot().scope(), on).apply();
        return update(context, sample);
    }

    static List<Item> available(Context context, Sample sample) {
        if (sample == null || !enabled(context, sample.snapshot().scope())) return Collections.emptyList();
        return items(sample);
    }

    static List<Item> items(Sample sample) {
        if (sample == null || !sample.valid()) return Collections.emptyList();
        String scope = sample.snapshot().scope();
        Map<String, Item> items = new LinkedHashMap<>();
        for (Plan plan : sample.snapshot().plans().values()) {
            if (!plan.active(sample.now()) || plan.place().trim().isEmpty()) continue;
            // A gathering or sharpening drop-off can be at a private address.
            if (!plan.kind().equals("game") && !plan.kind().equals("practice") && !plan.kind().equals("ice")) {
                continue;
            }
            String key = HockeyLink.hash(scope + ":rink:" + plan.place());
            items.putIfAbsent(key, new Item(key, RinkWords.place(plan.place()), plan.path(), true));
        }
        for (Rule rule : sample.snapshot().rules()) {
            String key = HockeyLink.hash(scope + ":rule:" + rule.id());
            items.putIfAbsent(key, new Item(key, rule.title(), rule.path(), false));
        }
        return new ArrayList<>(items.values());
    }

    static CompletableFuture<Void> update(Context context, Sample sample) {
        boolean search = sample != null && sample.valid() && enabled(context, sample.snapshot().scope());
        GameShortcuts.update(context, search);
        if (Build.VERSION.SDK_INT >= 31) {
            return GameIndex.replace(context.getApplicationContext(), search ? sample : null);
        }
        return CompletableFuture.completedFuture(null);
    }
}
