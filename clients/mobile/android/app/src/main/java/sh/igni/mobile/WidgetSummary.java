package sh.igni.mobile;

import android.net.Uri;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What the widget says about a status, at a moment: the iPhone's
 * {@code IgniStatus} and {@code StatusSummary} (IgniStatus.swift), word for
 * word. The page builds the status ({@code src/mobile/widgetStatus.ts}); it
 * is read leniently, so a newer page's still shows.
 */
final class WidgetSummary {

    /** After this long without word from the page, its "running" is a guess. */
    static final long STALE_AFTER_MS = 2 * 60 * 60 * 1000;
    private static final String CHAT = "igni://chat/";
    static final String HOME = "igni://";

    enum Mood { NEEDS_YOU, WORKING, FAILED, DONE, QUIET, STALE, UNKNOWN }

    static final class Item {
        final String kind;
        final String title;
        final String link;
        final long since;
        final long due;
        final boolean failed;
        final String ask;
        final boolean approve;
        /** A running chat's to-dos; {@code total} 0 for none. */
        final int done;
        final int total;
        final String now;

        Item(JSONObject json) {
            kind = json.optString("kind", "chat");
            title = json.optString("title");
            link = json.optString("link", HOME);
            since = json.optLong("since");
            due = json.optLong("due");
            failed = json.has("ok") && !json.optBoolean("ok", true);
            ask = json.optString("ask");
            approve = json.optBoolean("approve");
            JSONObject steps = json.optJSONObject("steps");
            total = steps != null ? Math.max(0, steps.optInt("total")) : 0;
            done = steps != null ? Math.min(total, Math.max(0, steps.optInt("done"))) : 0;
            now = steps != null ? steps.optString("now") : "";
        }

        /** "3 of 7", or "3 of 7 · Running the tests". */
        String stepsLine() {
            return done + " of " + total + (now.isEmpty() ? "" : " · " + now);
        }

        /** The chat it is, from its {@code igni://chat/<id>} link, or "". */
        String chat() {
            return link.startsWith(CHAT) ? Uri.decode(link.substring(CHAT.length())) : "";
        }
    }

    Mood mood = Mood.UNKNOWN;
    String headline = "Say hi";
    String quip = "Open igni once to wake me up";
    /** The first thing worth a look, or "". */
    String detail = "";
    String link = HOME;
    /** What the first chat that needs the person asks: the cat's bubble. */
    String ask = "";
    /** The chat whose tool approval Allow once and Reject answer, or "". */
    String answering = "";
    /** The first running chat, when it is through some of its to-dos. */
    Item stepping;
    final List<Boolean> today = new ArrayList<>();
    final List<Item> needs = new ArrayList<>();
    final List<Item> running = new ArrayList<>();
    final List<Item> next = new ArrayList<>();
    final List<Item> done = new ArrayList<>();
    int needsCount;
    int runningCount;
    int nextCount;
    int doneCount;
    int failedCount;
    /** When the page built it; 0 where it never has. */
    long updated;

    WidgetSummary(JSONObject status, long now) {
        if (status == null) return;
        updated = status.optLong("at");
        read(status, "needs", needs);
        read(status, "running", running);
        read(status, "next", next);
        read(status, "done", done);
        JSONObject counts = status.optJSONObject("counts");
        if (counts != null) {
            needsCount = counts.optInt("needs");
            runningCount = counts.optInt("running");
            nextCount = counts.optInt("next");
            doneCount = counts.optInt("done");
            failedCount = counts.optInt("failed");
        }
        JSONArray finished = status.optJSONArray("today");
        for (int i = 0; finished != null && sameDay(updated, now) && i < finished.length(); i++) today.add(finished.optBoolean(i));
        if (now - updated > STALE_AFTER_MS) {
            // An old question may have been answered, an old run may be over.
            say(Mood.STALE, "Been a while", "Open igni to catch up", null);
            return;
        }
        if (needsCount > 0) {
            Item first = needs.isEmpty() ? null : needs.get(0);
            say(Mood.NEEDS_YOU, needsCount == 1 ? "Needs you" : needsCount + " need you", "Paw up, your call", first);
            if (first == null) return;
            ask = first.ask;
            if (first.approve && !first.chat().isEmpty()) {
                answering = first.chat();
                if (ask.isEmpty()) ask = "Waiting for your OK";
            }
        } else if (runningCount > 0) {
            Item first = running.isEmpty() ? null : running.get(0);
            say(Mood.WORKING, runningCount + " running", runningCount == 1 ? "On it" : "Juggling " + runningCount + " things", first);
            if (first != null && first.total > 0) stepping = first;
        } else if (failedCount > 0) {
            Item failed = null;
            for (Item item : done) if (failed == null && item.failed) failed = item;
            say(Mood.FAILED, failedCount + " failed", "Something tripped", failed);
        } else if (doneCount > 0) {
            say(Mood.DONE, doneCount + " done", "All wrapped up", done.isEmpty() ? null : done.get(0));
        } else {
            say(Mood.QUIET, "All quiet", nextCount > 0 ? "Napping till the next job" : "Napping. Nothing’s running", null);
            if (!next.isEmpty()) detail = "Next: " + next.get(0).title;
        }
    }

    private void say(Mood mood, String headline, String quip, Item about) {
        this.mood = mood;
        this.headline = headline;
        this.quip = quip;
        if (about == null) return;
        detail = about.title;
        link = about.link;
    }

    private static void read(JSONObject status, String lane, List<Item> into) {
        JSONArray items = status.optJSONArray(lane);
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item != null) into.add(new Item(item));
        }
    }

    private static boolean sameDay(long a, long b) {
        Calendar one = Calendar.getInstance();
        Calendar other = Calendar.getInstance();
        one.setTimeInMillis(a);
        other.setTimeInMillis(b);
        return one.get(Calendar.YEAR) == other.get(Calendar.YEAR) && one.get(Calendar.DAY_OF_YEAR) == other.get(Calendar.DAY_OF_YEAR);
    }

    /**
     * How many rows of each lane (needs, running, next, done) the large widget
     * shows: one each, then more in turn while there is room. A running chat
     * with steps takes two lines, an empty lane one for its "Nothing".
     */
    int[] shares(int budget) {
        List<List<Item>> lanes = List.of(needs, running, next, done);
        int[] take = new int[4];
        int left = budget;
        for (int i = 0; i < 4; i++) {
            take[i] = Math.min(1, lanes.get(i).size());
            left -= take[i] == 0 ? 1 : cost(i, 0);
        }
        for (boolean grew = true; left > 0 && grew; ) {
            grew = false;
            for (int i = 0; i < 4; i++) {
                if (take[i] >= lanes.get(i).size() || (i == 2 && take[i] >= 2) || left < cost(i, take[i])) continue;
                left -= cost(i, take[i]++);
                grew = true;
            }
        }
        return take;
    }

    private int cost(int lane, int index) {
        return lane == 1 && running.get(index).total > 0 ? 2 : 1;
    }
}
