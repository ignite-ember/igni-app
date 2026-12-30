package sh.igni.mobile;

import androidx.enterprise.feedback.KeyedAppState;
import java.util.ArrayList;
import java.util.List;

/**
 * What igni made of its managed configuration, as keyed app states for the
 * MDM (androidx.enterprise): the device policy controller or Google Play
 * passes them on to the console. Plain Java, so it can be checked off the
 * device.
 *
 * <p>The page's report ({@code stateFor} in managedConfig.ts) becomes:
 * {@code status}, an error when something was left out; {@code applied};
 * {@code configVersion}; {@code appVersion}; and one error per value left
 * out, keyed by that setting's name so the console can show it beside the
 * setting.
 */
final class ManagedFeedback {

    private ManagedFeedback() {}

    /**
     * @param applied the managed keys, comma-joined
     * @param ignored "key: why; key: why", as stateFor joins them
     */
    static List<KeyedAppState> states(String status, String applied, String ignored, String configVersion, String schemaVersion, String appVersion) {
        List<KeyedAppState> states = new ArrayList<>();
        states.add(keyed("status", !ignored.isEmpty(), "Managed configuration " + status, status));
        states.add(keyed("applied", false, applied.isEmpty() ? "No setting applied" : "Applied: " + applied.replace(",", ", "), applied));
        states.add(keyed("configVersion", false, "Configuration version " + configVersion + ", read with schema v" + schemaVersion, configVersion));
        states.add(keyed("appVersion", false, "igni " + appVersion, appVersion));
        for (String one : ignored.split("; ")) {
            int colon = one.indexOf(": ");
            if (colon <= 0) continue;
            String key = one.substring(0, colon);
            String why = one.substring(colon + 2);
            states.add(keyed(key, true, key + " was not applied: the value " + why + ".", why));
        }
        return states;
    }

    private static KeyedAppState keyed(String key, boolean error, String message, String data) {
        return KeyedAppState.builder()
            .setKey(clip(key, KeyedAppState.getMaxKeyLength()))
            .setSeverity(error ? KeyedAppState.SEVERITY_ERROR : KeyedAppState.SEVERITY_INFO)
            .setMessage(clip(message, KeyedAppState.getMaxMessageLength()))
            .setData(clip(data, KeyedAppState.getMaxDataLength()))
            .build();
    }

    private static String clip(String text, int max) {
        return text.length() <= max ? text : text.substring(0, max);
    }
}
