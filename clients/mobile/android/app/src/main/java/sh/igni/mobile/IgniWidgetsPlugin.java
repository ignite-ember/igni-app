package sh.igni.mobile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;

/**
 * Hands the page's status to igni's Home Screen widget
 * ({@code src/mobile/statusWidgets.ts}): the iPhone's {@code IgniWidgetsPlugin},
 * call for call. Android has no Live Activity, so {@code showRun} shows none.
 */
@CapacitorPlugin(name = "IgniWidgets")
public class IgniWidgetsPlugin extends Plugin {

    /** A status lists a few items per lane; anything bigger is a mistake. */
    private static final int MAX_BYTES = 64 * 1024;

    @PluginMethod
    public void publish(PluginCall call) {
        String status = call.getString("status", "");
        if (status.isEmpty() || status.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
            call.reject("publish needs a status of at most " + MAX_BYTES + " bytes");
            return;
        }
        if (WidgetStore.saveStatus(getContext(), status)) IgniStatusWidget.redraw(getContext());
        call.resolve();
    }

    @PluginMethod
    public void showRun(PluginCall call) {
        call.resolve(new JSObject().put("shown", false));
    }

    @PluginMethod
    public void shownRun(PluginCall call) {
        call.resolve(new JSObject().put("run", ""));
    }

    @PluginMethod
    public void takeAnswer(PluginCall call) {
        call.resolve(new JSObject().put("answer", WidgetStore.takeAnswer(getContext())));
    }
}
