package sh.igni.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONException;
import org.json.JSONObject;

/** What the page last told the widget, and the answer last given on it; the
 *  iPhone keeps both in its app group ({@code StatusStore}, {@code AnswerStore}). */
final class WidgetStore {

    private static final String PREFS = "igni.widgets";
    private static final String STATUS = "igni.status.v1";
    private static final String ANSWER = "igni.answer.v1";

    private WidgetStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** True when it says something new. */
    static boolean saveStatus(Context context, String status) {
        if (status.equals(prefs(context).getString(STATUS, null))) return false;
        prefs(context).edit().putString(STATUS, status).apply();
        return true;
    }

    static JSONObject status(Context context) {
        String kept = prefs(context).getString(STATUS, null);
        try {
            return kept != null ? new JSONObject(kept) : null;
        } catch (JSONException e) {
            return null;
        }
    }

    /** {@code choice}: allow or reject. */
    static void saveAnswer(Context context, String chat, String choice) {
        try {
            JSONObject answer = new JSONObject().put("chat", chat).put("choice", choice).put("at", System.currentTimeMillis());
            prefs(context).edit().putString(ANSWER, answer.toString()).apply();
        } catch (JSONException e) {
            // Three plain values always make an object.
        }
    }

    /** The answer waiting, or "": taken, so it is applied once. */
    static String takeAnswer(Context context) {
        String answer = prefs(context).getString(ANSWER, "");
        if (!answer.isEmpty()) prefs(context).edit().remove(ANSWER).apply();
        return answer;
    }
}
