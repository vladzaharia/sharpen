package here.sharpen.mobile;

import android.app.appsearch.AppSearchBatchResult;
import android.app.appsearch.AppSearchManager;
import android.app.appsearch.AppSearchSchema;
import android.app.appsearch.AppSearchSchema.PropertyConfig;
import android.app.appsearch.AppSearchSchema.StringPropertyConfig;
import android.app.appsearch.AppSearchSession;
import android.app.appsearch.BatchResultCallback;
import android.app.appsearch.GenericDocument;
import android.app.appsearch.PutDocumentsRequest;
import android.app.appsearch.SearchSpec;
import android.app.appsearch.SetSchemaRequest;
import android.content.Context;
import android.content.SharedPreferences;
import androidx.annotation.RequiresApi;
import here.sharpen.mobile.GameFinder.Item;
import here.sharpen.mobile.PlanStore.Sample;
import java.util.List;
import java.util.concurrent.CompletableFuture;

/**
 * Android 12+. Serialize database replacements, including sign-out, on the plan worker.
 * No package is granted access. The user opts in to OS search for this club.
 */
@RequiresApi(31)
final class GameIndex {
    private static final String TYPE = "HockeyReference";
    private static GameIndex queued;
    private static boolean busy;
    private final CompletableFuture<Void> finished = new CompletableFuture<>();
    private final AppSearchManager manager;
    private final Sample sample;
    private final SharedPreferences state;
    private AppSearchSession session;

    private GameIndex(Context context, Sample sample) {
        manager = context.getSystemService(AppSearchManager.class);
        this.sample = sample;
        state = context.getSharedPreferences("finder", Context.MODE_PRIVATE);
    }

    static CompletableFuture<Void> replace(Context context, Sample sample) {
        GameIndex requested = new GameIndex(context, sample);
        GameIndex previous = queued;
        queued = requested;
        if (previous != null) previous.finished.complete(null);
        if (!busy) next();
        return requested.finished;
    }

    private static void next() {
        GameIndex active = queued;
        queued = null;
        busy = active != null;
        if (active == null) return;
        if (active.sample == null && !active.state.getBoolean("indexed", false)) {
            active.done();
            return;
        }
        try {
            if (active.manager == null) {
                active.done();
                return;
            }
            var database = new AppSearchManager.SearchContext.Builder("references").build();
            active.manager.createSearchSession(database, PlanStore.SERIAL, result -> {
                if (!result.isSuccess()) active.done();
                else active.attempt(() -> active.schema(result.getResultValue()));
            });
        } catch (RuntimeException unavailable) {
            // Vendors can ship without the platform index. The private search shortcut still works.
            active.done();
        }
    }

    private void schema(AppSearchSession opened) {
        session = opened;
        SetSchemaRequest.Builder request = new SetSchemaRequest.Builder().setForceOverride(true);
        boolean publish = sample != null && sample.valid();
        if (publish) {
            var name = new StringPropertyConfig.Builder("name")
                    .setCardinality(PropertyConfig.CARDINALITY_REQUIRED)
                    .setIndexingType(StringPropertyConfig.INDEXING_TYPE_PREFIXES)
                    .setTokenizerType(StringPropertyConfig.TOKENIZER_TYPE_PLAIN).build();
            var url = new StringPropertyConfig.Builder("url")
                    .setCardinality(PropertyConfig.CARDINALITY_REQUIRED).build();
            request.addSchemas(new AppSearchSchema.Builder(TYPE).addProperty(name).addProperty(url).build())
                    .setSchemaTypeDisplayedBySystem(TYPE, true);
        }
        session.setSchema(request.build(), PlanStore.SERIAL, PlanStore.SERIAL, result -> {
            if (!result.isSuccess()) {
                done();
                return;
            }
            state.edit().putBoolean("indexed", publish).apply();
            if (!publish || queued != null) done();
            else attempt(() -> session.remove("", new SearchSpec.Builder().build(), PlanStore.SERIAL, removed -> {
                if (removed.isSuccess()) attempt(() -> put(GameFinder.items(sample), 0));
                else done();
            }));
        });
    }

    private void put(List<Item> items, int first) {
        long ttl = sample.snapshot().expires() - sample.now();
        if (queued != null || first >= items.size() || ttl <= 0) {
            done();
            return;
        }
        Routes routes = new Routes(BuildConfig.PRODUCT);
        PutDocumentsRequest.Builder documents = new PutDocumentsRequest.Builder();
        int next = Math.min(items.size(), first + 64);
        for (Item item : items.subList(first, next)) {
            String url = Routes.publicUrl(routes.host, routes.root + "?finder=" + item.key());
            documents.addGenericDocuments(new GenericDocument.Builder<>("hockey", item.key(), TYPE)
                    .setPropertyString("name", item.name()).setPropertyString("url", url)
                    .setTtlMillis(ttl).build());
        }
        session.put(documents.build(), PlanStore.SERIAL, new BatchResultCallback<>() {
            @Override public void onResult(AppSearchBatchResult<String, Void> result) {
                if (result.isSuccess()) attempt(() -> put(items, next));
                else done();
            }

            @Override public void onSystemError(Throwable failure) {
                done();
            }
        });
    }

    private void attempt(Runnable operation) {
        try {
            operation.run();
        } catch (RuntimeException unavailable) {
            done();
        }
    }

    private void done() {
        try {
            if (session != null) session.close();
        } finally {
            finished.complete(null);
            next();
        }
    }
}
