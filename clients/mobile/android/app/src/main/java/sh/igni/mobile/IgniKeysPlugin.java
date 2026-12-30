package sh.igni.mobile;

import android.app.AlertDialog;
import android.content.pm.PackageManager;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyInfo;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.security.keystore.StrongBoxUnavailableException;
import android.util.Base64;
import android.view.ContextThemeWrapper;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.math.BigInteger;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.concurrent.Executor;

/**
 * igni mobile's signing keys (src/mobile/device.ts): two P-256 keys in the
 * Android Keystore, in StrongBox where the phone has it, which never leave it.
 *
 * <ul>
 *   <li>The quick key signs without asking, so a notification's action can
 *       use it on a locked phone (APP-12).
 *   <li>The strong key asks for a strong biometric (a fingerprint, or a face
 *       that Android counts as strong) each time it signs, through Android's
 *       own BiometricPrompt with the signature as its crypto object, and stops
 *       working when the enrolled fingers or faces change.
 * </ul>
 *
 * <p>Each key's attestation certificate carries the challenge the page passes
 * ({@code SHA-256("igni-device-v1." + challenge)}), and its chain is what
 * {@code attest} answers: igni server checks it offline, down to Google's
 * root, along with igni's package and signing certificate. The emulator's
 * keys are in software, and so attested.
 *
 * <p>Try the strong key in the emulator: set a screen lock, enroll a
 * fingerprint, then {@code adb emu finger touch 1} at the prompt.
 */
@CapacitorPlugin(name = "IgniKeys")
public class IgniKeysPlugin extends Plugin {

    static final String QUICK = "sh.igni.mobile.device.quick";
    static final String STRONG = "sh.igni.mobile.device.strong";

    static KeyStore store() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }

    @PluginMethod
    public void status(PluginCall call) {
        String keys = "none";
        try {
            KeyStore store = store();
            boolean quick = store.containsAlias(QUICK);
            boolean strong = store.containsAlias(STRONG);
            if (quick && strong) keys = strongWorks(store) ? "ready" : "invalid";
            else if (quick || strong) keys = "invalid";
        } catch (Exception e) {
            keys = "none";
        }
        JSObject out = new JSObject();
        out.put("keys", keys);
        out.put("biometrics", biometrics());
        out.put("hardware", true);
        out.put("name", Build.MODEL);
        call.resolve(out);
    }

    /** Enrolling another finger or face ends the strong key: it then won't sign. */
    private static boolean strongWorks(KeyStore store) {
        try {
            Signature signature = Signature.getInstance("SHA256withECDSA");
            signature.initSign((PrivateKey) store.getKey(STRONG, null));
            return true;
        } catch (KeyPermanentlyInvalidatedException e) {
            return false;
        } catch (Exception e) {
            return true;
        }
    }

    /** A strong biometric enrolled, which the strong key needs: Android 10
     *  and later, whose BiometricPrompt says so (9's fingerprint API is gone
     *  from the SDK). */
    @SuppressWarnings("deprecation")
    private boolean biometrics() {
        if (Build.VERSION.SDK_INT >= 30) {
            BiometricManager manager = getContext().getSystemService(BiometricManager.class);
            return manager != null
                && manager.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS;
        }
        if (Build.VERSION.SDK_INT == 29) {
            BiometricManager manager = getContext().getSystemService(BiometricManager.class);
            return manager != null && manager.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS;
        }
        return false;
    }

    @PluginMethod
    public void create(PluginCall call) {
        if (!biometrics()) {
            call.reject("No fingerprint or face is enrolled.", "noBiometrics");
            return;
        }
        byte[] challenge = fromBase64url(call.getString("attestationChallenge", ""));
        forgetAll();
        try {
            KeyPair quick = make(QUICK, false, challenge);
            KeyPair strong = make(STRONG, true, challenge);
            JSObject out = new JSObject();
            out.put("quick", point((ECPublicKey) quick.getPublic()));
            out.put("strong", point((ECPublicKey) strong.getPublic()));
            out.put("hardware", level(strong.getPrivate()));
            call.resolve(out);
        } catch (Exception e) {
            forgetAll();
            call.reject("igni couldn't make its keys.", "failed", e);
        }
    }

    private KeyPair make(String alias, boolean strong, byte[] challenge) throws Exception {
        boolean strongBox = Build.VERSION.SDK_INT >= 28
            && getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE);
        if (strongBox) {
            try {
                return generate(alias, strong, challenge, true);
            } catch (StrongBoxUnavailableException e) {
                // StrongBox busy or full: the phone's TEE then.
            }
        }
        return generate(alias, strong, challenge, false);
    }

    @SuppressWarnings("deprecation")
    static KeyPair generate(String alias, boolean strong, byte[] challenge, boolean strongBox) throws Exception {
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256);
        if (challenge.length > 0) spec.setAttestationChallenge(challenge);
        if (strong) {
            spec.setUserAuthenticationRequired(true).setInvalidatedByBiometricEnrollment(true);
            if (Build.VERSION.SDK_INT >= 30) {
                spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
            } else {
                spec.setUserAuthenticationValidityDurationSeconds(-1);
            }
        }
        if (strongBox && Build.VERSION.SDK_INT >= 28) spec.setIsStrongBoxBacked(true);
        KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore");
        generator.initialize(spec.build());
        return generator.generateKeyPair();
    }

    /** Where the key lives: "strongBox", "tee" or "software" (the emulator). */
    @SuppressWarnings("deprecation")
    private static String level(PrivateKey key) {
        try {
            KeyInfo info = KeyFactory.getInstance(key.getAlgorithm(), "AndroidKeyStore").getKeySpec(key, KeyInfo.class);
            if (Build.VERSION.SDK_INT >= 31) {
                int level = info.getSecurityLevel();
                if (level == KeyProperties.SECURITY_LEVEL_STRONGBOX) return "strongBox";
                if (level == KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT) return "tee";
                return "software";
            }
            return info.isInsideSecureHardware() ? "tee" : "software";
        } catch (Exception e) {
            return "software";
        }
    }

    @PluginMethod
    public void attest(PluginCall call) {
        try {
            KeyStore store = store();
            JSObject out = new JSObject();
            out.put("format", "android-key");
            out.put("quick", chain(store, QUICK));
            out.put("strong", chain(store, STRONG));
            call.resolve(out);
        } catch (Exception e) {
            JSObject out = new JSObject();
            out.put("format", "none");
            out.put("why", "failed");
            call.resolve(out);
        }
    }

    static JSArray chain(KeyStore store, String alias) throws Exception {
        Certificate[] certificates = store.getCertificateChain(alias);
        if (certificates == null || certificates.length == 0) throw new IllegalStateException("No attestation.");
        JSArray out = new JSArray();
        for (Certificate certificate : certificates) out.put(base64url(certificate.getEncoded()));
        return out;
    }

    @PluginMethod
    public void sign(PluginCall call) {
        boolean strong = "strong".equals(call.getString("role"));
        byte[] data = fromBase64url(call.getString("data", ""));
        Signature signature;
        try {
            signature = Signature.getInstance("SHA256withECDSA");
            signature.initSign((PrivateKey) store().getKey(strong ? STRONG : QUICK, null));
        } catch (KeyPermanentlyInvalidatedException e) {
            call.reject("The fingerprints on this phone changed.", "invalid");
            return;
        } catch (Exception e) {
            call.reject("This phone has no key to sign with.", "noKey");
            return;
        }
        if (!strong) {
            finish(call, signature, data);
            return;
        }
        if (Build.VERSION.SDK_INT < 29) {
            call.reject("Android 9 and earlier can't sign with the strong key.", "unavailable");
            return;
        }
        String reason = call.getString("reason", "Approve");
        getActivity().runOnUiThread(() -> prompt(call, signature, data, reason));
    }

    private void prompt(PluginCall call, Signature signature, byte[] data, String reason) {
        Executor main = getContext().getMainExecutor();
        BiometricPrompt.Builder builder = new BiometricPrompt.Builder(getActivity())
            .setTitle(reason)
            .setNegativeButton("Cancel", main, (dialog, which) -> call.reject("Cancelled.", "cancelled"));
        if (Build.VERSION.SDK_INT >= 30) {
            builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        }
        builder.build().authenticate(
            new BiometricPrompt.CryptoObject(signature),
            new CancellationSignal(),
            main,
            new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                    finish(call, result.getCryptoObject().getSignature(), data);
                }

                @Override
                public void onAuthenticationError(int code, CharSequence message) {
                    boolean cancelled = code == BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED
                        || code == BiometricPrompt.BIOMETRIC_ERROR_CANCELED;
                    call.reject(message.toString(), cancelled ? "cancelled" : "failed");
                }
            }
        );
    }

    private static void finish(PluginCall call, Signature signature, byte[] data) {
        try {
            signature.update(data);
            JSObject out = new JSObject();
            out.put("signature", base64url(signature.sign()));
            call.resolve(out);
        } catch (Exception e) {
            call.reject("igni couldn't sign.", "failed", e);
        }
    }

    @PluginMethod
    public void forget(PluginCall call) {
        forgetAll();
        call.resolve();
    }

    private static void forgetAll() {
        try {
            KeyStore store = store();
            store.deleteEntry(QUICK);
            store.deleteEntry(STRONG);
        } catch (Exception e) {
            // Nothing kept.
        }
    }

    @PluginMethod
    public void ask(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            // Android's own dialog, as its Settings draws one, light or dark:
            // igni's app theme would give the old grey one.
            int theme = Build.VERSION.SDK_INT >= 29
                ? android.R.style.Theme_DeviceDefault_DayNight
                : android.R.style.Theme_DeviceDefault_Light;
            AlertDialog dialog = new AlertDialog.Builder(new ContextThemeWrapper(getActivity(), theme))
                .setTitle(call.getString("title"))
                .setMessage(call.getString("message"))
                .setPositiveButton(call.getString("confirm", "OK"), (d, w) -> answer(call, true))
                .setNegativeButton(call.getString("cancel", "Cancel"), (d, w) -> answer(call, false))
                .setOnCancelListener((d) -> answer(call, false))
                .create();
            dialog.show();
        });
    }

    private static void answer(PluginCall call, boolean confirmed) {
        JSObject out = new JSObject();
        out.put("confirmed", confirmed);
        call.resolve(out);
    }

    /** The public key as the X9.63 point {@code 04 || x || y}. */
    private static String point(ECPublicKey key) {
        byte[] out = new byte[65];
        out[0] = 4;
        put(key.getW().getAffineX(), out, 1);
        put(key.getW().getAffineY(), out, 33);
        return base64url(out);
    }

    private static void put(BigInteger value, byte[] out, int at) {
        byte[] bytes = value.toByteArray();
        int skip = bytes.length > 32 ? bytes.length - 32 : 0;
        int length = bytes.length - skip;
        System.arraycopy(bytes, skip, out, at + 32 - length, length);
    }

    private static String base64url(byte[] bytes) {
        return Base64.encodeToString(bytes, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    static byte[] fromBase64url(String text) {
        try {
            return Base64.decode(text, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        } catch (IllegalArgumentException e) {
            return new byte[0];
        }
    }
}
