package here.sharpen.mobile;

import static org.junit.Assert.*;

import android.content.Context;
import androidx.test.core.app.ApplicationProvider;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.io.File;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class InstallerTest {
    @Test public void evenTheCorrectlySignedCurrentApkCannotBeReinstalledOrRenamed() {
        Context app = ApplicationProvider.getApplicationContext();
        File apk = new File(app.getApplicationInfo().sourceDir);
        int code = BuildConfig.VERSION_CODE;
        for (Release release : new Release[] {
                new Release(app.getPackageName(), code, BuildConfig.VERSION_NAME, false, "", 1, ""),
                new Release(app.getPackageName(), code + 1, BuildConfig.VERSION_NAME, false, "", 1, ""),
                new Release("other.package", code, BuildConfig.VERSION_NAME, false, "", 1, ""),
                new Release(app.getPackageName(), code, "2.0.0", false, "", 1, "")
        }) {
            assertThrows(Release.Invalid.class, () -> Installer.verify(app, release, apk));
        }
    }
}
