package sh.igni.mobile;

import android.app.Activity;
import android.app.RemoteInput;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import java.util.List;

/**
 * Where an ask's notification leads (APP-12): it hands the tap, or the
 * decision, to {@link IgniPushPlugin} and brings igni up, whose page opens
 * the ask or signs the decision with the quick key.
 *
 * <p>It is not exported, and that is its reason to be. {@link MainActivity}
 * is, since any launcher starts it, so a decision in an intent to it could
 * come from any app on the phone. Only igni's own notifications reach this
 * one, and it passes the decision on within the process, not in an intent.
 */
public class AskActionActivity extends Activity {

    static final String OPEN = "open";
    static final String APPROVE = "approve";
    static final String REJECT = "reject";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Uri data = getIntent().getData();
        List<String> path = data != null ? data.getPathSegments() : List.of();
        // Restored after igni was killed, the decision was handed over already.
        if (savedInstanceState == null && path.size() == 2) hand(getIntent(), path.get(0), path.get(1));
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish();
    }

    private void hand(Intent intent, String org, String slug) {
        String what = intent.getAction();
        if (APPROVE.equals(what)) {
            IgniPushPlugin.decide(getApplicationContext(), org, slug, APPROVE, "");
        } else if (REJECT.equals(what)) {
            Bundle typed = RemoteInput.getResultsFromIntent(intent);
            CharSequence reason = typed != null ? typed.getCharSequence(AskNotifications.REASON) : null;
            IgniPushPlugin.decide(getApplicationContext(), org, slug, REJECT, reason != null ? reason.toString() : "");
        } else {
            IgniPushPlugin.open(org, slug);
        }
    }
}
