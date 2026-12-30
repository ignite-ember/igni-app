package sh.igni.mobile;

import android.os.Build;
import android.view.HapticFeedbackConstants;
import android.view.View;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * igni mobile's taps under the finger (src/mobile/haptics.ts): the page
 * says what happened, and the web view plays Android's own feedback for it.
 * performHapticFeedback needs no VIBRATE permission and follows the phone's
 * Touch feedback setting.
 */
@CapacitorPlugin(name = "IgniHaptics")
public class IgniHapticsPlugin extends Plugin {

    @PluginMethod
    public void play(PluginCall call) {
        int feedback = feedbackFor(call.getString("kind", "tap"));
        View view = getBridge().getWebView();
        view.post(() -> view.performHapticFeedback(feedback));
        call.resolve();
    }

    /** Android's constant for what happened, the newer ones where the phone has them. */
    static int feedbackFor(String kind) {
        int sdk = Build.VERSION.SDK_INT;
        switch (kind) {
            case "select":
                return sdk >= 34 ? HapticFeedbackConstants.SEGMENT_TICK : HapticFeedbackConstants.CLOCK_TICK;
            case "on":
                return sdk >= 34 ? HapticFeedbackConstants.TOGGLE_ON : HapticFeedbackConstants.CLOCK_TICK;
            case "off":
                return sdk >= 34 ? HapticFeedbackConstants.TOGGLE_OFF : HapticFeedbackConstants.CLOCK_TICK;
            case "allow":
                return sdk >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY;
            case "reject":
                return sdk >= 30 ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS;
            case "stop":
            case "press":
                return HapticFeedbackConstants.LONG_PRESS;
            default:
                return HapticFeedbackConstants.VIRTUAL_KEY;
        }
    }
}
