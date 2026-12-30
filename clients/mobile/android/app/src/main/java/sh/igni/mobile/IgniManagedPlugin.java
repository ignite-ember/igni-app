package sh.igni.mobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.RestrictionsManager;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import androidx.core.content.ContextCompat;
import androidx.enterprise.feedback.KeyedAppState;
import androidx.enterprise.feedback.KeyedAppStatesCallback;
import androidx.enterprise.feedback.KeyedAppStatesReporter;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;

/**
 * What the organization's MDM set for igni ({@code src/mobile/managed.ts},
 * schema v1 in {@code src/mobile/managedConfig.ts}): Android's managed
 * configurations, the app restrictions an MDM (Intune, Workspace ONE,
 * Google's Android Enterprise) sets through the device policy controller.
 * {@code res/xml/app_restrictions.xml} lists the keys for the MDM's console.
 *
 * <p>The page reads it before any of its code runs, through the
 * {@code IgniManagedNative} interface, so its first connection already goes
 * to the organization's gateway; each change the MDM makes is sent to the
 * page as {@code change}.
 *
 * <p>{@code blockScreenshots} is applied here, with {@code FLAG_SECURE}:
 * no screenshots, recordings or app-switcher picture.
 *
 * <p>{@code report} sends what the page made of the configuration back as
 * keyed app states ({@link ManagedFeedback}). androidx.enterprise hands them
 * to the device owner, a profile owner and Google Play, where one of them
 * has an exported receiver for them; with none, nothing goes anywhere.
 */
@CapacitorPlugin(name = "IgniManaged")
public class IgniManagedPlugin extends Plugin {

    private static final String TAG = "IgniManaged";
    private static final String APP_STATES = "androidx.enterprise.feedback.action.APP_STATES";

    private BroadcastReceiver receiver;
    private KeyedAppStatesReporter reporter;
    private String handed = "";

    /** The page's way in, read at its start, before any plugin call can be made. */
    public class Native {
        @JavascriptInterface
        public String config() {
            return current().toString();
        }
    }

    @Override
    public void load() {
        getBridge().getWebView().addJavascriptInterface(new Native(), "IgniManagedNative");
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                changed();
            }
        };
        ContextCompat.registerReceiver(
            getContext(),
            receiver,
            new IntentFilter(Intent.ACTION_APPLICATION_RESTRICTIONS_CHANGED),
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
        JSObject config = current();
        handed = config.toString();
        applySecure(config);
    }

    @Override
    protected void handleOnDestroy() {
        if (receiver != null) {
            getContext().unregisterReceiver(receiver);
            receiver = null;
        }
    }

    @Override
    protected void handleOnResume() {
        // A change made while igni was away is not always announced.
        changed();
    }

    /** What the MDM set now; only what it set, not the console's defaults. */
    private JSObject current() {
        return current(getContext());
    }

    /** The same, for a push that comes while igni isn't open (AskNotifications). */
    static JSObject current(Context context) {
        RestrictionsManager manager = (RestrictionsManager) context.getSystemService(Context.RESTRICTIONS_SERVICE);
        Bundle restrictions = manager != null ? manager.getApplicationRestrictions() : null;
        return restrictions != null ? toJson(restrictions) : new JSObject();
    }

    private static JSObject toJson(Bundle bundle) {
        JSObject out = new JSObject();
        for (String key : bundle.keySet()) {
            Object value = bundle.get(key);
            // Anything else is left out: the page reads the key as unset.
            if (value instanceof Bundle) {
                out.put(key, toJson((Bundle) value));
            } else if (value instanceof String[]) {
                JSONArray list = new JSONArray();
                for (String item : (String[]) value) list.put(item);
                out.put(key, list);
            } else if (value instanceof Boolean || value instanceof Integer || value instanceof Long || value instanceof String) {
                out.put(key, value);
            }
        }
        return out;
    }

    private void changed() {
        JSObject config = current();
        String text = config.toString();
        applySecure(config);
        if (text.equals(handed)) return;
        handed = text;
        JSObject data = new JSObject();
        data.put("config", config);
        notifyListeners("change", data);
    }

    static boolean flag(Object value) {
        if (value instanceof Boolean) return (Boolean) value;
        if (value instanceof String) {
            String text = ((String) value).trim().toLowerCase();
            return text.equals("true") || text.equals("1") || text.equals("yes");
        }
        return value instanceof Integer && (Integer) value == 1;
    }

    private void applySecure(JSObject config) {
        boolean secure = flag(config.opt("blockScreenshots"));
        if (getActivity() == null) return;
        getActivity().runOnUiThread(() -> {
            if (secure) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        });
    }

    @PluginMethod
    public void read(PluginCall call) {
        JSObject config = current();
        applySecure(config);
        JSObject result = new JSObject();
        result.put("config", config);
        call.resolve(result);
    }

    @PluginMethod
    public void report(PluginCall call) {
        JSObject state = call.getObject("state", new JSObject());
        if (reporter == null) reporter = KeyedAppStatesReporter.create(getContext());
        List<KeyedAppState> states = ManagedFeedback.states(
            state.optString("status", "unmanaged"),
            state.optString("applied", ""),
            state.optString("ignored", ""),
            state.optString("configVersion", ""),
            state.optString("schemaVersion", "1"),
            appVersion()
        );
        // For adb logcat: the library calls it a success even with no one
        // to hand the states to, so say who could take them.
        List<String> takers = new ArrayList<>();
        for (ResolveInfo info : getContext().getPackageManager().queryIntentServices(new Intent(APP_STATES), 0)) {
            takers.add(info.serviceInfo.packageName);
        }
        reporter.setStates(states, (status, error) -> {
            if (status != KeyedAppStatesCallback.STATUS_SUCCESS) Log.w(TAG, "App states not sent (" + status + ")", error);
            else if (takers.isEmpty()) Log.i(TAG, "No app here takes app states; " + states.size() + " kept back");
            else Log.i(TAG, states.size() + " app states sent; receivers here: " + String.join(", ", takers));
        });
        call.resolve();
    }

    private String appVersion() {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? info.getLongVersionCode() : info.versionCode;
            return info.versionName + " (" + code + ")";
        } catch (PackageManager.NameNotFoundException e) {
            return "?";
        }
    }
}
