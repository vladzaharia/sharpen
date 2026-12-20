package here.sharpen.mobile;

import android.content.Intent;
import android.net.Uri;

/** Arrival is an explicit private lookup. Opening this never records attendance. */
public class RinkTile extends HockeyTile {
    final Routes routes = new Routes(BuildConfig.PRODUCT);

    String destination() {
        return routes.root + "/schedule?kit=rink";
    }

    @Override Intent target() {
        Uri url = Uri.parse(Routes.publicUrl(routes.host, destination()));
        return new Intent(Intent.ACTION_VIEW, url, this, MainActivity.class);
    }
}
