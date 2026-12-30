package sh.igni.mobile;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import java.util.Set;

/**
 * The asks' notifications (APP-12): one for each ask, tagged with its slug,
 * so a push sent again, or igni's own word on it, takes the older one's place.
 *
 * <p>Where the organisation allows it ({@code allowNotificationApprovals}),
 * a tier 1 ask has Allow once and Reject, and a tier 2 one Reject alone:
 * allowing that needs the strong key's fingerprint, in igni. Each needs the
 * phone unlocked. A tap or an action goes to {@link AskActionActivity}.
 */
final class AskNotifications {

    static final String CHANNEL = "igni.asks";
    static final String REASON = "reason";
    private static final int ID = 1;
    private static final String WAITING = "An agent is waiting on you";

    private AskNotifications() {}

    private static NotificationManager manager(Context context) {
        return context.getSystemService(NotificationManager.class);
    }

    private static void channel(Context context) {
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Approvals", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Asks from your AI agents that wait on you");
        manager(context).createNotificationChannel(channel);
    }

    /** The ask as its page in igni words it, or, unread, that an agent waits. */
    static void show(Context context, String org, String slug, AskLookup.Ask ask) {
        String title = ask == null ? "igni" : "Allow " + clip(ask.tool, 60) + "?";
        StringBuilder text = new StringBuilder(ask == null ? WAITING : clip(ask.summary, 240));
        if (ask != null && ask.tier > 1) {
            if (text.length() > 0) text.append('\n');
            text.append("Allowing it needs your fingerprint.");
        }
        Notification.Builder builder = builder(context, org, slug, title, text.toString());
        if (IgniManagedPlugin.flag(IgniManagedPlugin.current(context).opt("allowNotificationApprovals"))) {
            // An ask that couldn't be read may be a tier 1 one: igni checks before it signs.
            if (ask == null || ask.tier == 1) builder.addAction(action(context, org, slug, AskActionActivity.APPROVE));
            builder.addAction(action(context, org, slug, AskActionActivity.REJECT));
        }
        post(context, slug, builder);
    }

    /** Why a decision from a notification didn't go; a tap opens the ask. */
    static void note(Context context, String org, String slug, String text) {
        post(context, slug, builder(context, org, slug, "igni", text));
    }

    static void drop(Context context, String slug) {
        manager(context).cancel(slug, ID);
    }

    /** Take away the asks no longer waiting. */
    static void keepOnly(Context context, Set<String> waiting) {
        for (StatusBarNotification shown : manager(context).getActiveNotifications()) {
            if (shown.getId() == ID && shown.getTag() != null && !waiting.contains(shown.getTag())) drop(context, shown.getTag());
        }
    }

    private static void post(Context context, String slug, Notification.Builder builder) {
        channel(context);
        manager(context).notify(slug, ID, builder.build());
    }

    private static Notification.Builder builder(Context context, String org, String slug, String title, String text) {
        // The Lock Screen, where the person hides sensitive content, says only this.
        Notification hidden = new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher_monochrome)
            .setContentTitle("igni")
            .setContentText(WAITING)
            .build();
        return new Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.mipmap.ic_launcher_monochrome)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(new Notification.BigTextStyle().bigText(text))
            .setCategory(Notification.CATEGORY_REMINDER)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(hidden)
            .setAutoCancel(true)
            .setContentIntent(intent(context, org, slug, AskActionActivity.OPEN, PendingIntent.FLAG_IMMUTABLE));
    }

    private static Notification.Action action(Context context, String org, String slug, String decision) {
        boolean reject = AskActionActivity.REJECT.equals(decision);
        // Android writes the typed reason into the intent, so that one alone is mutable;
        // it names its activity, so it goes nowhere else.
        int mutable = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
        PendingIntent intent = intent(context, org, slug, decision, reject ? mutable : PendingIntent.FLAG_IMMUTABLE);
        Notification.Action.Builder action = new Notification.Action.Builder(
            Icon.createWithResource(context, R.mipmap.ic_launcher_monochrome),
            reject ? "Reject" : "Allow once",
            intent
        );
        // Reject asks why in the notification: DocChain keeps a reason with each rejection.
        if (reject) action.addRemoteInput(new RemoteInput.Builder(REASON).setLabel("Why reject it?").build());
        if (Build.VERSION.SDK_INT >= 31) action.setAuthenticationRequired(true);
        return action.build();
    }

    private static PendingIntent intent(Context context, String org, String slug, String what, int flags) {
        Intent intent = new Intent(context, AskActionActivity.class)
            .setAction(what)
            // Two intents that differ in extras alone would be one PendingIntent.
            .setData(new Uri.Builder().scheme("igni-ask").authority(what).appendPath(org).appendPath(slug).build())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, 0, intent, flags | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static String clip(String text, int most) {
        return text.length() <= most ? text : text.substring(0, most - 1) + "…";
    }
}
