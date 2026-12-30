package sh.igni.mobile;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.SystemClock;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * igni mobile's lock (src/mobile/appLock.ts): the phone's fingerprint, face or
 * screen lock, through Android's own BiometricPrompt (Android 10 and later)
 * or its screen-lock check (8 and 9), with no library. The page decides when
 * igni is locked. This asks the phone's owner, and tells the page when igni
 * leaves and comes back, and for how long it was away (timed here, since the
 * page's timers stop in the background, by a clock that counts sleep too).
 *
 * <p>While the lock is on ({@code guard}), Android 13 and later show no
 * picture of igni in Recents. The page draws its own cover as igni leaves,
 * so igni comes back covered; {@code reveal} has nothing to take away here.
 *
 * <p>Try it in the emulator: set a screen lock, enroll a fingerprint, then
 * {@code adb emu finger touch 1} at the prompt.
 */
@CapacitorPlugin(name = "IgniLock")
public class IgniLockPlugin extends Plugin {

    /** When igni went to the background; -1 while it is in view. */
    private long awayAt = -1;

    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        out.put("biometry", biometry());
        call.resolve(out);
    }

    /** "none" with no screen lock; "biometrics" where one is enrolled. */
    private String biometry() {
        KeyguardManager keyguard = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        if (keyguard == null || !keyguard.isDeviceSecure()) return "none";
        if (Build.VERSION.SDK_INT >= 29) {
            BiometricManager biometrics = getContext().getSystemService(BiometricManager.class);
            int can = biometrics == null
                ? BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE
                : Build.VERSION.SDK_INT >= 30
                    ? biometrics.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK)
                    : biometrics.canAuthenticate();
            if (can == BiometricManager.BIOMETRIC_SUCCESS) return "biometrics";
        }
        return "passcode";
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        String reason = call.getString("reason", "Unlock igni");
        if ("none".equals(biometry())) {
            answer(call, false, "unavailable");
        } else if (Build.VERSION.SDK_INT >= 29) {
            getActivity().runOnUiThread(() -> prompt(call, reason));
        } else {
            confirm(call, reason);
        }
    }

    /** BiometricPrompt, with the screen lock to fall back on. */
    @SuppressWarnings("deprecation")
    private void prompt(PluginCall call, String reason) {
        Activity activity = getActivity();
        BiometricPrompt.Builder builder = new BiometricPrompt.Builder(activity).setTitle(reason);
        if (Build.VERSION.SDK_INT >= 30) {
            builder.setAllowedAuthenticators(
                BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL
            );
        } else {
            builder.setDeviceCredentialAllowed(true);
        }
        builder
            .build()
            .authenticate(
                new CancellationSignal(),
                activity.getMainExecutor(),
                new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        answer(call, true, null);
                    }

                    @Override
                    public void onAuthenticationError(int code, CharSequence message) {
                        answer(call, false, why(code));
                    }
                    // onAuthenticationFailed: a finger or face that isn't the
                    // owner's. The prompt stays up to try again.
                }
            );
    }

    /** Android 8 and 9: the screen lock's own check. */
    private void confirm(PluginCall call, String reason) {
        KeyguardManager keyguard = (KeyguardManager) getContext().getSystemService(Context.KEYGUARD_SERVICE);
        Intent intent = keyguard == null ? null : keyguard.createConfirmDeviceCredentialIntent(reason, null);
        if (intent == null) {
            answer(call, false, "unavailable");
            return;
        }
        startActivityForResult(call, intent, "confirmed");
    }

    @ActivityCallback
    private void confirmed(PluginCall call, ActivityResult result) {
        boolean unlocked = result.getResultCode() == Activity.RESULT_OK;
        answer(call, unlocked, unlocked ? null : "cancelled");
    }

    private static String why(int code) {
        switch (code) {
            case BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED:
            case BiometricPrompt.BIOMETRIC_ERROR_CANCELED:
                return "cancelled";
            case BiometricPrompt.BIOMETRIC_ERROR_NO_DEVICE_CREDENTIAL:
            case BiometricPrompt.BIOMETRIC_ERROR_HW_NOT_PRESENT:
            case BiometricPrompt.BIOMETRIC_ERROR_HW_UNAVAILABLE:
            case BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS:
                return "unavailable";
            default:
                return "failed";
        }
    }

    private static void answer(PluginCall call, boolean unlocked, String why) {
        JSObject out = new JSObject();
        out.put("unlocked", unlocked);
        if (why != null) out.put("why", why);
        call.resolve(out);
    }

    @PluginMethod
    public void guard(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        if (Build.VERSION.SDK_INT >= 33) {
            getActivity().runOnUiThread(() -> getActivity().setRecentsScreenshotEnabled(!on));
        }
        call.resolve();
    }

    @PluginMethod
    public void reveal(PluginCall call) {
        call.resolve();
    }

    @Override
    protected void handleOnStop() {
        super.handleOnStop();
        awayAt = SystemClock.elapsedRealtime();
        notifyListeners("away", new JSObject());
    }

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        // The first start is igni opening, which the page locks itself.
        if (awayAt < 0) return;
        JSObject out = new JSObject();
        out.put("awayMs", SystemClock.elapsedRealtime() - awayAt);
        awayAt = -1;
        notifyListeners("back", out);
    }
}
