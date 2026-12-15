package here.sharpen.mobile;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.provider.Settings;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Base64;
import java.util.concurrent.Executor;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Short-lived PKCE state survives the OS reclaiming the app behind the browser. */
final class SignInStore implements SignIn.Store {
    static final Executor SERIAL = Executors.newSingleThreadExecutor();
    private static final String PROVIDER = "AndroidKeyStore";
    private static final String KEY = "browser-return-v1";
    private static final String ALGORITHM = "AES/GCM/NoPadding";
    private static final byte[] APP = BuildConfig.APPLICATION_ID.getBytes(StandardCharsets.US_ASCII);
    private static final int IV = 12;
    private final SharedPreferences prefs;
    private final int boot;

    SignInStore(Context context) {
        prefs = context.getSharedPreferences("browser-return", Context.MODE_PRIVATE);
        boot = Settings.Global.getInt(context.getContentResolver(), Settings.Global.BOOT_COUNT, -1);
    }

    private static SecretKey key(boolean create) throws GeneralSecurityException, IOException {
        KeyStore keys = KeyStore.getInstance(PROVIDER);
        keys.load(null);
        SecretKey key = (SecretKey) keys.getKey(KEY, null);
        if (key != null || !create) return key;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER);
        generator.init(new KeyGenParameterSpec.Builder(KEY,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    @Override public SignIn.Pending read() {
        try {
            String encoded = prefs.getString("sealed", null);
            if (encoded == null && prefs.getAll().isEmpty()) return null;
            if (encoded != null && encoded.length() <= 512) {
                byte[] stored = Base64.getDecoder().decode(encoded);
                Cipher cipher = Cipher.getInstance(ALGORITHM);
                cipher.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, stored, 0, IV));
                cipher.updateAAD(APP);
                ByteBuffer data = ByteBuffer.wrap(cipher.doFinal(stored, IV, stored.length - IV));
                long age = SystemClock.elapsedRealtime() - data.getLong();
                if (age >= 0 && age < SignIn.LIFETIME && data.getInt() == boot) {
                    long created = data.getLong();
                    byte[] state = new byte[43], verifier = new byte[43];
                    data.get(state).get(verifier);
                    return new SignIn.Pending(new String(state, StandardCharsets.US_ASCII),
                            new String(verifier, StandardCharsets.US_ASCII), created);
                }
            }
        } catch (GeneralSecurityException | IOException | RuntimeException unavailable) {
            // Replaced key, corrupt data, or an unavailable Keystore. Never log a pending proof.
        }
        clear();
        return null;
    }

    @SuppressLint("ApplySharedPref")
    @Override public boolean save(SignIn.Pending value) {
        try {
            byte[] data = ByteBuffer.allocate(8 + 4 + 8 + 43 + 43)
                    .putLong(SystemClock.elapsedRealtime()).putInt(boot).putLong(value.created())
                    .put(value.state().getBytes(StandardCharsets.US_ASCII))
                    .put(value.verifier().getBytes(StandardCharsets.US_ASCII)).array();
            Cipher cipher = Cipher.getInstance(ALGORITHM);
            cipher.init(Cipher.ENCRYPT_MODE, key(true));
            cipher.updateAAD(APP);
            byte[] encrypted = cipher.doFinal(data);
            if (cipher.getIV().length != IV) return false;
            byte[] sealed = ByteBuffer.allocate(IV + encrypted.length).put(cipher.getIV()).put(encrypted).array();
            return prefs.edit().clear().putString("sealed", Base64.getEncoder().encodeToString(sealed)).commit();
        } catch (GeneralSecurityException | IOException | RuntimeException unavailable) {
            return false;
        }
    }

    @SuppressLint("ApplySharedPref")
    @Override public boolean clear() {
        return prefs.edit().clear().commit();
    }
}
