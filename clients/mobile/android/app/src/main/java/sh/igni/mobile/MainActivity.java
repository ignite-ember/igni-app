package sh.igni.mobile;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Before the bridge starts, so the page has what the organization's
        // MDM set before any of its code runs (src/mobile/managed.ts).
        registerPlugin(IgniManagedPlugin.class);
        // Sign-in in a Custom Tab, kept under a Keystore key (src/mobile/session.ts).
        registerPlugin(IgniSignInPlugin.class);
        // Taps under the finger for key controls (src/mobile/haptics.ts).
        registerPlugin(IgniHapticsPlugin.class);
        // igni's lock: the fingerprint, face or screen lock (src/mobile/appLock.ts).
        registerPlugin(IgniLockPlugin.class);
        // The signing keys and their attestation (src/mobile/device.ts).
        registerPlugin(IgniKeysPlugin.class);
        // Pushes for the asks, and their actions (src/mobile/push.ts).
        registerPlugin(IgniPushPlugin.class);
        // What the Home Screen widget shows (src/mobile/statusWidgets.ts).
        registerPlugin(IgniWidgetsPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // igni's background, the launch screen's, behind the page and in
        // the web view until the page draws: not white.
        int background = ContextCompat.getColor(this, R.color.launch_background);
        getWindow().setBackgroundDrawableResource(R.color.launch_background);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setBackgroundColor(background);
        }
    }
}
