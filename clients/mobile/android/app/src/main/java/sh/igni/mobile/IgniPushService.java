package sh.igni.mobile;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/**
 * igni mobile's pushes on Android (APP-12), through Firebase Cloud Messaging.
 *
 * <p>The organization's relay (SRV-9) sends a data message, {@code org} and {@code slug}
 * and nothing else, which Android hands to igni rather than showing it
 * itself. So igni reads the ask on the phone ({@link AskLookup}) and names
 * its tool, as the iPhone's notification service does. The relay and Google
 * see only the two ids.
 */
public class IgniPushService extends FirebaseMessagingService {

    /** On a worker thread of Firebase's, with about 20 seconds. */
    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        String org = data.getOrDefault("org", "");
        String slug = data.getOrDefault("slug", "");
        if (slug == null || slug.isEmpty()) return;
        if (org == null) org = "";
        AskNotifications.show(getApplicationContext(), org, slug, AskLookup.read(getApplicationContext(), org, slug));
        IgniPushPlugin.arrived(org, slug);
    }

    @Override
    public void onNewToken(String token) {
        IgniPushPlugin.newToken();
    }
}
