package sh.igni.mobile;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.widget.Toast;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.json.JSONException;

/**
 * igni mobile's pushes on Android ({@code src/mobile/push.ts}, APP-12): the
 * iPhone's {@code IgniPushPlugin}, call for call.
 *
 * <p>{@link IgniPushService} shows an ask's notification. A tap opens the ask
 * in igni. Allow once and Reject bring igni up, whose page signs the decision
 * with the quick key and sends it; igni then steps back behind whatever the
 * person was doing, and a line says what became of it. Where it can't, the
 * notification says why, and a tap opens the ask. (iOS lets igni do this
 * without coming to the front; Android runs no web page behind another app.)
 *
 * <p>Without a Firebase project in the build ({@code google-services.json})
 * the phone has no push token, and igni says so to the page and nothing else.
 */
@CapacitorPlugin(
    name = "IgniPush",
    permissions = @Permission(alias = IgniPushPlugin.NOTIFY, strings = { Manifest.permission.POST_NOTIFICATIONS })
)
public class IgniPushPlugin extends Plugin {

    static final String NOTIFY = "notify";
    private static final long ACT_TIMEOUT_MS = 25_000;
    /** igni in front as an action was picked: paused only just now, by the action itself. */
    private static final long JUST_NOW_MS = 1_500;
    private static final String UNFINISHED = "igni couldn’t finish this from the notification. Open it to decide.";

    private static final class Job {
        final String org;
        final String slug;
        final boolean stepBack;

        Job(String org, String slug, boolean stepBack) {
            this.org = org;
            this.slug = slug;
            this.stepBack = stepBack;
        }
    }

    // Main thread only.
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final List<Told> WAITING = new ArrayList<>();
    private static final Map<String, Job> JOBS = new HashMap<>();
    private static IgniPushPlugin plugin;
    private static boolean inFront;
    private static long pausedAt = -JUST_NOW_MS;

    private static final class Told {
        final String event;
        final JSObject data;

        Told(String event, JSObject data) {
            this.event = event;
            this.data = data;
        }
    }

    @Override
    public void load() {
        MAIN.post(() -> {
            plugin = this;
            List<Told> queued = new ArrayList<>(WAITING);
            WAITING.clear();
            for (Told told : queued) notifyListeners(told.event, told.data, true);
        });
    }

    @Override
    protected void handleOnResume() {
        inFront = true;
    }

    @Override
    protected void handleOnPause() {
        inFront = false;
        pausedAt = SystemClock.elapsedRealtime();
    }

    @Override
    protected void handleOnDestroy() {
        if (plugin == this) plugin = null;
    }

    /** Kept until the page listens: a notification may be what started igni. */
    private static void tell(String event, JSObject data) {
        MAIN.post(() -> {
            if (plugin != null) plugin.notifyListeners(event, data, true);
            else WAITING.add(new Told(event, data));
        });
    }

    private static JSObject ask(String org, String slug) {
        JSObject data = new JSObject();
        data.put("org", org);
        data.put("slug", slug);
        return data;
    }

    // ---- From the notifications ----

    static void open(String org, String slug) {
        tell("open", ask(org, slug));
    }

    /** igni reads its asks again, if it runs; if not, there is nobody to tell. */
    static void arrived(String org, String slug) {
        MAIN.post(() -> {
            if (plugin != null) plugin.notifyListeners("arrived", ask(org, slug));
        });
    }

    static void newToken() {
        MAIN.post(() -> {
            if (plugin != null) plugin.notifyListeners("token", new JSObject());
        });
    }

    /** From {@link AskActionActivity}, on the main thread. */
    static void decide(Context app, String org, String slug, String decision, String reason) {
        String id = UUID.randomUUID().toString();
        boolean wasInFront = inFront || SystemClock.elapsedRealtime() - pausedAt < JUST_NOW_MS;
        JOBS.put(id, new Job(org, slug, !wasInFront));
        JSObject act = ask(org, slug);
        act.put("id", id);
        act.put("decision", decision);
        act.put("reason", reason);
        tell("act", act);
        MAIN.postDelayed(() -> done(app, id, false, UNFINISHED), ACT_TIMEOUT_MS);
    }

    private static void done(Context app, String id, boolean ok, String text) {
        Job job = JOBS.remove(id);
        if (job == null) return;
        if (ok) {
            AskNotifications.drop(app, job.slug);
            if (!text.isEmpty()) Toast.makeText(app, text, Toast.LENGTH_SHORT).show();
        } else {
            AskNotifications.note(app, job.org, job.slug, text.isEmpty() ? UNFINISHED : text);
        }
        if (job.stepBack && plugin != null && plugin.getActivity() != null) plugin.getActivity().moveTaskToBack(true);
    }

    // ---- From the page ----

    @PluginMethod
    public void register(PluginCall call) {
        PermissionState state = Build.VERSION.SDK_INT >= 33 ? getPermissionState(NOTIFY) : PermissionState.GRANTED;
        // Asked once: a person who said no is not asked again at the next launch.
        if (state == PermissionState.PROMPT) requestPermissionForAlias(NOTIFY, call, "asked");
        else answer(call, state == PermissionState.GRANTED);
    }

    @PermissionCallback
    private void asked(PluginCall call) {
        answer(call, getPermissionState(NOTIFY) == PermissionState.GRANTED);
    }

    private void answer(PluginCall call, boolean granted) {
        NotificationManager manager = getContext().getSystemService(NotificationManager.class);
        JSObject out = new JSObject();
        if (!granted || !manager.areNotificationsEnabled()) {
            out.put("state", "denied");
            call.resolve(out);
            return;
        }
        out.put("state", "granted");
        out.put("provider", "fcm");
        if (FirebaseApp.getApps(getContext()).isEmpty()) {
            out.put("error", "This build of igni has no Firebase project.");
            call.resolve(out);
            return;
        }
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
            if (task.isSuccessful()) out.put("token", task.getResult());
            else out.put("error", String.valueOf(task.getException()));
            call.resolve(out);
        });
    }

    /** What became of an Allow once or a Reject ({@code act}). */
    @PluginMethod
    public void finish(PluginCall call) {
        String id = call.getString("id", "");
        boolean ok = Boolean.TRUE.equals(call.getBoolean("ok", false));
        String text = call.getString("text", "");
        Context app = getContext().getApplicationContext();
        MAIN.post(() -> done(app, id, ok, text));
        call.resolve();
    }

    /** Take away the notifications of asks decided anywhere, where the page's
     *  list is {@code known}. Android has no Live Activity to cover any. */
    @PluginMethod
    public void settle(PluginCall call) {
        if (Boolean.TRUE.equals(call.getBoolean("known", false))) {
            Set<String> waiting = new HashSet<>();
            try {
                List<String> slugs = call.getArray("waiting", new JSArray()).toList();
                waiting.addAll(slugs);
            } catch (JSONException e) {
                call.reject("The waiting asks don't read.", "failed");
                return;
            }
            AskNotifications.keepOnly(getContext(), waiting);
        }
        call.resolve();
    }
}
