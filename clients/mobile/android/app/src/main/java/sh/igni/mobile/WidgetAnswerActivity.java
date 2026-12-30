package sh.igni.mobile;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import java.util.List;

/**
 * Allow once or Reject on the widget ({@link IgniStatusWidget}): it keeps the
 * answer and brings igni up, whose page takes it ({@code takeAnswer}), opens
 * the chat and answers there over its own connection. Not exported, so only
 * igni's own widget can leave an answer.
 */
public class WidgetAnswerActivity extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Uri data = getIntent().getData();
        List<String> path = data != null ? data.getPathSegments() : List.of();
        if (savedInstanceState == null && path.size() == 1) {
            WidgetStore.saveAnswer(this, path.get(0), data.getAuthority());
        }
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish();
    }
}
