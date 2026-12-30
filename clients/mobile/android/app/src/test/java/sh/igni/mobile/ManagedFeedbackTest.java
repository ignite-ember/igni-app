package sh.igni.mobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import androidx.enterprise.feedback.KeyedAppState;
import java.util.List;
import org.junit.Test;

/** What igni tells the MDM on Android: the page's report as keyed app states. */
public class ManagedFeedbackTest {

    @Test
    public void eachValueLeftOutIsAnErrorUnderItsSetting() {
        // As stateFor sends it for a bad cache size and push mode.
        List<KeyedAppState> states = ManagedFeedback.states(
            "applied with errors",
            "gatewayUrl,blockScreenshots,allowCopyOut,offlineCacheMB,pushMode",
            "offlineCacheMB: is not a whole number; pushMode: is not relay or none",
            "3", "1", "1.0 (1)");

        assertEquals(6, states.size());
        assertEquals("status", states.get(0).getKey());
        assertEquals(KeyedAppState.SEVERITY_ERROR, states.get(0).getSeverity());
        assertEquals("Managed configuration applied with errors", states.get(0).getMessage());
        assertEquals("Applied: gatewayUrl, blockScreenshots, allowCopyOut, offlineCacheMB, pushMode", states.get(1).getMessage());
        assertEquals("Configuration version 3, read with schema v1", states.get(2).getMessage());
        assertEquals("igni 1.0 (1)", states.get(3).getMessage());

        KeyedAppState cache = states.get(4);
        assertEquals("offlineCacheMB", cache.getKey());
        assertEquals(KeyedAppState.SEVERITY_ERROR, cache.getSeverity());
        assertEquals("offlineCacheMB was not applied: the value is not a whole number.", cache.getMessage());
        assertEquals("is not a whole number", cache.getData());
        assertEquals("pushMode was not applied: the value is not relay or none.", states.get(5).getMessage());
    }

    @Test
    public void allAppliedIsInfoOnly() {
        List<KeyedAppState> states = ManagedFeedback.states("applied", "gatewayUrl", "", "1", "1", "1.0 (1)");

        assertEquals(4, states.size());
        for (KeyedAppState state : states) assertEquals(KeyedAppState.SEVERITY_INFO, state.getSeverity());
    }

    @Test
    public void unmanagedSaysNothingApplied() {
        List<KeyedAppState> states = ManagedFeedback.states("unmanaged", "", "", "1", "1", "1.0 (1)");

        assertEquals("Managed configuration unmanaged", states.get(0).getMessage());
        assertEquals("No setting applied", states.get(1).getMessage());
    }

    @Test
    public void longValuesAreClippedToTheLibrarysLimits() {
        String why = "x".repeat(2000);
        List<KeyedAppState> states = ManagedFeedback.states("applied with errors", "supportUrl", "supportUrl: " + why, "1", "1", "1.0 (1)");

        KeyedAppState left = states.get(4);
        assertTrue(left.getMessage().length() <= KeyedAppState.getMaxMessageLength());
        assertTrue(left.getData().length() <= KeyedAppState.getMaxDataLength());
    }
}
