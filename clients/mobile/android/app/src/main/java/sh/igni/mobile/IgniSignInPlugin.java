package sh.igni.mobile;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * igni mobile's sign-in ({@code src/mobile/session.ts}, APP-4).
 *
 * <p>{@code authenticate} opens igni server's sign-in in a Custom Tab: the
 * phone's browser, with the company's single sign-on and passkeys, over the
 * app, which cannot read into it. The tab is asked for with the Custom Tabs
 * intent extras themselves, as androidx.browser builds them; a browser
 * without Custom Tabs opens the page as a page. igni server's last step,
 * after the person taps Continue, sends the browser to
 * {@code sh.igni.mobile:/auth/callback}, which {@code MainActivity} takes
 * ({@code AndroidManifest.xml}); the page checks it is this run's. Back in
 * the app with no callback, the person closed the tab.
 *
 * <p>{@code attest} has the phone vouch that this is igni's own app, over a
 * digest the page makes from the sign-in's code and challenge: igni server
 * wants it before it trades the code. A key made for this alone carries the
 * digest in its attestation certificate, which names igni's package and
 * signing certificate, and is deleted once its chain is read.
 *
 * <p>{@code read}, {@code keep} and {@code forget} hold the session sealed
 * with AES-GCM under a key in the Android Keystore, which never leaves it:
 * the sealed text alone, should a backup carry it, opens nowhere else.
 */
@CapacitorPlugin(name = "IgniSignIn")
public class IgniSignInPlugin extends Plugin {

    private static final String PREFS = "igni_sign_in";
    private static final String SESSION = "session";
    private static final String KEY_ALIAS = "igni_session";
    private static final String ATTEST_ALIAS = "sh.igni.mobile.signin.attest";
    private static final String KEYSTORE = "AndroidKeyStore";
    /** How long a return to the app may wait for the browser's callback. */
    private static final long CLOSED_AFTER_MS = 800;

    private PluginCall pending;
    private String callbackScheme = "";

    @PluginMethod
    public void authenticate(PluginCall call) {
        String url = call.getString("url", "");
        String scheme = call.getString("callbackScheme", "");
        Uri uri = Uri.parse(url);
        if (!allowed(uri)) {
            call.reject("Sign-in needs an https address", "refused");
            return;
        }
        if (scheme.isEmpty()) {
            call.reject("Sign-in needs the app's scheme", "refused");
            return;
        }
        if (pending != null) {
            call.reject("A sign-in is already open", "busy");
            return;
        }
        Intent tab = new Intent(Intent.ACTION_VIEW, uri);
        tab.addCategory(Intent.CATEGORY_BROWSABLE);
        Bundle session = new Bundle();
        // A Custom Tab with no session of the app's (CustomTabsIntent.EXTRA_SESSION).
        session.putBinder("android.support.customtabs.extra.SESSION", null);
        tab.putExtras(session);
        // No Share button on the sign-in page (CustomTabsIntent.SHARE_STATE_OFF).
        tab.putExtra("androidx.browser.customtabs.extra.SHARE_STATE", 2);
        try {
            pending = call;
            callbackScheme = scheme;
            getActivity().startActivity(tab);
        } catch (ActivityNotFoundException e) {
            pending = null;
            call.reject("No browser on this phone can sign in", "failed");
        }
    }

    private boolean allowed(Uri uri) {
        if ("https".equals(uri.getScheme())) return true;
        // A lab server on this machine (`adb reverse`), in a debuggable build.
        boolean debuggable = (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        return debuggable
            && "http".equals(uri.getScheme())
            && ("localhost".equals(uri.getHost()) || "127.0.0.1".equals(uri.getHost()));
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri data = intent.getData();
        if (pending == null || data == null || !callbackScheme.equals(data.getScheme())) return;
        PluginCall call = pending;
        pending = null;
        JSObject back = new JSObject();
        back.put("url", data.toString());
        call.resolve(back);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        final PluginCall call = pending;
        if (call == null) return;
        // The callback arrives before the app resumes; a little longer for a
        // browser that hands it over late. Still none: the tab was closed.
        new Handler(Looper.getMainLooper())
            .postDelayed(
                () -> {
                    if (pending != call) return;
                    pending = null;
                    call.reject("Sign-in was closed", "cancelled");
                },
                CLOSED_AFTER_MS
            );
    }

    @PluginMethod
    public void attest(PluginCall call) {
        byte[] digest = IgniKeysPlugin.fromBase64url(call.getString("digest", ""));
        if (digest.length != 32) {
            call.reject("A digest is 32 bytes", "failed");
            return;
        }
        JSObject out = new JSObject();
        try {
            KeyStore store = IgniKeysPlugin.store();
            try {
                IgniKeysPlugin.generate(ATTEST_ALIAS, false, digest, false);
                out.put("chain", IgniKeysPlugin.chain(store, ATTEST_ALIAS));
                out.put("format", "android-key");
            } finally {
                store.deleteEntry(ATTEST_ALIAS);
            }
        } catch (Exception e) {
            out = new JSObject();
            out.put("format", "none");
            out.put("why", "failed");
        }
        call.resolve(out);
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        if (store.containsAlias(KEY_ALIAS)) {
            return ((KeyStore.SecretKeyEntry) store.getEntry(KEY_ALIAS, null)).getSecretKey();
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(
            new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }

    /** The kept session, or null; for a push too, which reads its ask with it (AskLookup). */
    static String session(Context context) throws Exception {
        String sealed = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(SESSION, null);
        if (sealed == null) return null;
        String[] parts = sealed.split(":", 2);
        byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
        byte[] text = Base64.decode(parts[1], Base64.NO_WRAP);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
        return new String(cipher.doFinal(text), StandardCharsets.UTF_8);
    }

    @PluginMethod
    public void read(PluginCall call) {
        try {
            String session = session(getContext());
            JSObject kept = new JSObject();
            if (session != null) kept.put("session", session);
            call.resolve(kept);
        } catch (Exception e) {
            // Sealed under a key this phone no longer has (a restored backup):
            // no session, and nothing left to try again.
            prefs().edit().remove(SESSION).commit();
            call.resolve();
        }
    }

    @PluginMethod
    public void keep(PluginCall call) {
        String session = call.getString("session");
        if (session == null) {
            call.reject("Nothing to keep", "refused");
            return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key());
            byte[] text = cipher.doFinal(session.getBytes(StandardCharsets.UTF_8));
            String sealed =
                Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(text, Base64.NO_WRAP);
            if (!prefs().edit().putString(SESSION, sealed).commit()) {
                call.reject("The sign-in couldn't be kept", "keystore");
                return;
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("The sign-in couldn't be kept: " + e.getMessage(), "keystore");
        }
    }

    @PluginMethod
    public void forget(PluginCall call) {
        prefs().edit().remove(SESSION).commit();
        call.resolve();
    }
}
