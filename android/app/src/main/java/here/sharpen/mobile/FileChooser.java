package here.sharpen.mobile;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import java.net.URI;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** Opens the phone's file chooser for the file fields of the product's own pages. */
final class FileChooser extends WebChromeClient {
    private final MainActivity activity;
    private final ActivityResultLauncher<Intent> chooser;
    private ValueCallback<Uri[]> waiting;
    private WebView asking;
    private String origin;
    /** A chooser whose result has not come back, even when its field is already answered. */
    private boolean open;

    FileChooser(MainActivity activity) {
        this.activity = activity;
        chooser = activity.registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            open = false;
            // The page may have moved on while the chooser was in front.
            if (waiting != null) {
                answer(origin.equals(origin(asking)) ? chosen(result.getResultCode(), result.getData()) : null);
            }
        });
    }

    @Override public boolean onShowFileChooser(
            WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
        String page = origin(view);
        if (open || page == null) {
            callback.onReceiveValue(null);
            return true;
        }
        waiting = callback;
        asking = view;
        origin = page;
        open = true;
        try {
            chooser.launch(request(params));
        } catch (ActivityNotFoundException | SecurityException unavailable) {
            open = false;
            answer(null);
        }
        return true;
    }

    /** The origin of the page a view shows, when it is one of the product's own. */
    private String origin(WebView view) {
        URI page = Routes.https(view.getUrl());
        return activity.routes.page(page) ? page.getAuthority() : null;
    }

    /** The page that asked is going away. */
    void abandon() {
        answer(null);
    }

    private void answer(Uri[] files) {
        ValueCallback<Uri[]> callback = waiting;
        waiting = null;
        asking = null;
        if (callback != null) callback.onReceiveValue(files);
    }

    /** The WebView's own intent names only the first accepted type, and takes an extension for a type. */
    private static Intent request(FileChooserParams params) {
        Set<String> types = new LinkedHashSet<>();
        for (String accept : params.getAcceptTypes()) {
            for (String part : accept.split(",")) {
                String type = part.trim().toLowerCase(Locale.ROOT);
                if (type.startsWith(".")) {
                    type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(type.substring(1));
                    if (type == null) type = "*/*";
                }
                if (type.isEmpty()) continue;
                types.add(type);
                // Phones file a list under either name.
                if (type.equals("text/csv") || type.equals("text/comma-separated-values")) {
                    types.add("text/csv");
                    types.add("text/comma-separated-values");
                }
            }
        }
        Intent intent = params.createIntent();
        intent.removeExtra(Intent.EXTRA_MIME_TYPES);
        if (types.size() == 1) {
            intent.setType(types.iterator().next());
        } else {
            intent.setType("*/*");
            if (!types.isEmpty() && !types.contains("*/*")) {
                intent.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
            }
        }
        return intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
    }

    /** The chooser is another app: take only content that a provider outside this app hands out. */
    private Uri[] chosen(int code, Intent data) {
        if (code != Activity.RESULT_OK || data == null) return null;
        List<Uri> files = new ArrayList<>();
        ClipData several = data.getClipData();
        if (several == null) files.add(data.getData());
        else for (int i = 0; i < several.getItemCount(); i++) files.add(several.getItemAt(i).getUri());
        String own = activity.getPackageName();
        // One address of another kind, or of this app's own, refuses the whole choice.
        for (Uri file : files) {
            String host = file == null || !"content".equals(file.getScheme()) ? null : file.getHost();
            if (host == null || host.equals(own) || host.startsWith(own + ".")) return null;
        }
        return files.toArray(new Uri[0]);
    }

    // Without a WebChromeClient the WebView refuses a page's own dialogs. Keep refusing them.
    @Override public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
        result.cancel();
        return true;
    }

    @Override public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
        result.cancel();
        return true;
    }

    @Override public boolean onJsPrompt(
            WebView view, String url, String message, String value, JsPromptResult result) {
        result.cancel();
        return true;
    }

    @Override public boolean onJsBeforeUnload(WebView view, String url, String message, JsResult result) {
        result.cancel();
        return true;
    }
}
