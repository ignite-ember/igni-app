package sh.igni.mobile;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.format.DateFormat;
import android.text.style.ForegroundColorSpan;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * igni's Home Screen widget: what needs the person, what is running and what
 * is done, with the cat keeping watch, as the iPhone's
 * ({@code StatusViews.swift}): small, medium or large by the room it is given.
 *
 * <p>The page tells it whenever what it shows changes
 * ({@link IgniWidgetsPlugin}); it is as fresh as the last time igni ran.
 * Between those Android redraws it every half hour, so "Been a while" comes
 * true. A tap opens the chat or page; Allow once and Reject go through
 * {@link WidgetAnswerActivity}.
 */
public class IgniStatusWidget extends AppWidgetProvider {

    private static final int WIDE_DP = 230;
    private static final int TALL_DP = 290;
    /** The large widget's lines under its header, at its least height, and what each more takes. */
    private static final int ROWS = 4;
    private static final int ROW_DP = 24;
    private static final int MORE = 6;
    /** The dots of the day, on light and dark alike: a span's colour is fixed when drawn. */
    private static final int DOT = 0xFF8E8D88;
    private static final int DOT_FAILED = 0xFFE5484D;

    static void redraw(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        // None on a device without widgets, such as some managed ones.
        if (manager == null) return;
        for (int id : manager.getAppWidgetIds(new ComponentName(context, IgniStatusWidget.class))) draw(context, manager, id);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        for (int id : ids) draw(context, manager, id);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        draw(context, manager, id);
    }

    private static void draw(Context context, AppWidgetManager manager, int id) {
        WidgetSummary summary = new WidgetSummary(WidgetStore.status(context), System.currentTimeMillis());
        if (Build.VERSION.SDK_INT >= 31) {
            // The launcher picks the largest that fits, and again as it is resized or turned.
            Map<SizeF, RemoteViews> sizes = new LinkedHashMap<>();
            sizes.put(new SizeF(100, 100), small(context, summary));
            sizes.put(new SizeF(WIDE_DP, 100), medium(context, summary));
            for (int more = 0; more <= MORE; more++) {
                sizes.put(new SizeF(WIDE_DP, TALL_DP + more * ROW_DP), large(context, summary, ROWS + more));
            }
            manager.updateAppWidget(id, new RemoteViews(sizes));
            return;
        }
        Bundle options = manager.getAppWidgetOptions(id);
        int width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
        int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        RemoteViews views;
        if (width < WIDE_DP) views = small(context, summary);
        else if (height < TALL_DP) views = medium(context, summary);
        else views = large(context, summary, ROWS + Math.min(MORE, (height - TALL_DP) / ROW_DP));
        manager.updateAppWidget(id, views);
    }

    // ---- The three sizes ----

    private static RemoteViews small(Context context, WidgetSummary summary) {
        boolean asks = !summary.ask.isEmpty();
        RemoteViews views = views(context, asks ? R.layout.widget_small_ask : R.layout.widget_small);
        cat(views, summary);
        opens(context, views, android.R.id.background, summary.link);
        if (asks) {
            views.setTextViewText(R.id.ask, summary.ask);
            boolean answers = !summary.answering.isEmpty();
            text(views, R.id.detail, answers ? "" : summary.detail);
            views.removeAllViews(R.id.answers);
            if (answers) views.addView(R.id.answers, answers(context, R.layout.widget_answers_stacked, summary.answering));
            return views;
        }
        views.setTextViewText(R.id.headline, summary.headline);
        WidgetSummary.Item stepping = summary.stepping;
        CharSequence dots = summary.mood == WidgetSummary.Mood.WORKING ? "" : dots(summary, 12, false);
        views.setTextViewText(R.id.detail, summary.detail.isEmpty() ? summary.quip : summary.detail);
        views.setInt(R.id.detail, "setMaxLines", stepping == null && dots.length() == 0 ? 2 : 1);
        views.setViewVisibility(R.id.bar, stepping != null ? View.VISIBLE : View.GONE);
        if (stepping != null) views.setProgressBar(R.id.bar, stepping.total, stepping.done, false);
        text(views, R.id.steps, stepping != null ? stepping.stepsLine() : "");
        text(views, R.id.dots, dots);
        return views;
    }

    private static RemoteViews medium(Context context, WidgetSummary summary) {
        RemoteViews views = views(context, R.layout.widget_medium);
        cat(views, summary);
        opens(context, views, android.R.id.background, summary.link);
        views.setTextViewText(R.id.headline, summary.headline);
        CharSequence dots = dots(summary, 12, false);
        views.setTextViewText(R.id.detail, summary.quip);
        views.setInt(R.id.detail, "setMaxLines", dots.length() == 0 ? 2 : 1);
        text(views, R.id.dots, dots);
        views.removeAllViews(R.id.lanes);
        if (summary.ask.isEmpty()) {
            views.addView(R.id.lanes, lane(context, R.drawable.widget_needs, "NEEDS YOU", summary.needsCount, summary.needs, 0));
        } else {
            WidgetSummary.Item first = summary.needs.get(0);
            RemoteViews bubble = views(context, R.layout.widget_medium_ask);
            bubble.setTextViewText(R.id.title, first.title);
            bubble.setTextViewText(R.id.ask, summary.ask);
            opens(context, bubble, R.id.row, first.link);
            views.addView(R.id.lanes, bubble);
        }
        if (!summary.answering.isEmpty()) {
            views.addView(R.id.lanes, answers(context, R.layout.widget_answers, summary.answering));
            return views;
        }
        views.addView(R.id.lanes, lane(context, R.drawable.widget_running, "RUNNING", summary.runningCount, summary.running, 0));
        int finished = Math.max(0, summary.doneCount - summary.failedCount);
        views.addView(R.id.lanes, lane(context, R.drawable.widget_done, "DONE", finished, summary.done, summary.failedCount));
        return views;
    }

    private static RemoteViews large(Context context, WidgetSummary summary, int rows) {
        RemoteViews views = views(context, R.layout.widget_large);
        opens(context, views, android.R.id.background, summary.link);
        boolean asks = !summary.ask.isEmpty();
        boolean answers = !summary.answering.isEmpty();
        RemoteViews header = views(context, asks ? R.layout.widget_large_ask : R.layout.widget_large_telling);
        cat(header, summary);
        header.setTextViewText(R.id.headline, summary.headline);
        if (asks) header.setTextViewText(R.id.ask, summary.ask);
        else header.setTextViewText(R.id.detail, summary.quip);
        views.removeAllViews(R.id.header);
        views.addView(R.id.header, header);
        views.removeAllViews(R.id.answers);
        if (answers) views.addView(R.id.answers, answers(context, R.layout.widget_answers, summary.answering));
        views.removeAllViews(R.id.lanes);
        if (summary.updated == 0) {
            views.addView(R.id.lanes, empty(context, "The cat keeps watch on your chats, jobs and watchers once igni has opened."));
            views.setTextViewText(R.id.dots, "");
            views.setTextViewText(R.id.updated, "");
            return views;
        }
        // The answers take three lines' room. Where that leaves less than a
        // line for each lane, what is next and done gives way.
        int left = rows - (answers ? 3 : 0);
        int[] take = summary.shares(left);
        // The header above already says what needs the person.
        section(context, views, R.drawable.widget_needs, summary.needsCount > 0 && summary.mood == WidgetSummary.Mood.NEEDS_YOU ? "" : "NEEDS YOU",
            summary.needsCount, summary.needs.subList(0, take[0]), 0, "Nothing needs you");
        section(context, views, R.drawable.widget_running, "RUNNING", summary.runningCount, summary.running.subList(0, take[1]), 1, "Nothing running");
        if (left >= 4) {
            section(context, views, R.drawable.widget_next, "UP NEXT", summary.nextCount, summary.next.subList(0, take[2]), 2, "Nothing scheduled");
            section(context, views, R.drawable.widget_done, "DONE", summary.doneCount, summary.done.subList(0, take[3]), 3, "Nothing new");
        }
        views.setTextViewText(R.id.dots, summary.today.isEmpty() ? "Nothing finished yet today" : dots(summary, 24, true));
        views.setContentDescription(R.id.dots, spoken(summary.today));
        views.setTextViewText(R.id.updated, "Updated " + time(context, summary.updated));
        return views;
    }

    // ---- Their parts ----

    private static RemoteViews lane(Context context, int icon, String label, int count, List<WidgetSummary.Item> items, int failed) {
        RemoteViews views = views(context, R.layout.widget_lane);
        WidgetSummary.Item first = items.isEmpty() ? null : items.get(0);
        mark(views, icon, first);
        views.setTextViewText(R.id.label, first != null && first.total > 0 ? label + " · " + first.done + " OF " + first.total : label);
        views.setTextViewText(R.id.title, first != null ? first.title : "Nothing");
        views.setTextColor(R.id.title, context.getColor(first != null ? R.color.widget_text : R.color.widget_tertiary));
        text(views, R.id.failed, failed > 0 ? "✕ " + failed : "");
        views.setTextViewText(R.id.count, String.valueOf(count));
        views.setTextColor(R.id.count, context.getColor(count > 0 ? R.color.widget_text : R.color.widget_tertiary));
        if (first != null) opens(context, views, R.id.row, first.link);
        return views;
    }

    private static void section(
        Context context, RemoteViews into, int icon, String label, int count, List<WidgetSummary.Item> items, int lane, String nothing
    ) {
        if (!label.isEmpty()) {
            RemoteViews title = views(context, R.layout.widget_section);
            title.setImageViewResource(R.id.icon, icon);
            title.setTextViewText(R.id.label, label);
            title.setTextViewText(R.id.more, count > items.size() ? "+" + (count - items.size()) + " more" : "");
            into.addView(R.id.lanes, title);
        }
        if (items.isEmpty()) into.addView(R.id.lanes, empty(context, nothing));
        for (WidgetSummary.Item item : items) into.addView(R.id.lanes, row(context, item, lane));
    }

    private static RemoteViews row(Context context, WidgetSummary.Item item, int lane) {
        RemoteViews views = views(context, R.layout.widget_row);
        int icon = "job".equals(item.kind) ? R.drawable.widget_job : "watcher".equals(item.kind) ? R.drawable.widget_watcher : R.drawable.widget_chat;
        mark(views, icon, lane == 1 ? item : null);
        views.setTextViewText(R.id.title, item.title);
        text(views, R.id.steps, lane == 1 && item.total > 0 ? item.stepsLine() : "");
        if (lane < 2 && item.since > 0) {
            // How long it has run, or waited: it ticks by itself.
            long base = SystemClock.elapsedRealtime() - Math.max(0, System.currentTimeMillis() - item.since);
            views.setViewVisibility(R.id.timer, View.VISIBLE);
            views.setChronometer(R.id.timer, base, null, true);
        }
        text(views, R.id.time, lane == 2 && item.due > 0 ? time(context, item.due) : "");
        if (lane == 3) {
            views.setViewVisibility(R.id.outcome, View.VISIBLE);
            views.setImageViewResource(R.id.outcome, item.failed ? R.drawable.widget_failed : R.drawable.widget_ok);
            views.setContentDescription(R.id.outcome, item.failed ? "Failed" : "Done");
        }
        opens(context, views, R.id.row, item.link);
        return views;
    }

    private static RemoteViews empty(Context context, String text) {
        RemoteViews views = views(context, R.layout.widget_empty);
        views.setTextViewText(R.id.title, text);
        views.setInt(R.id.title, "setMaxLines", 3);
        return views;
    }

    private static RemoteViews answers(Context context, int layout, String chat) {
        RemoteViews views = views(context, layout);
        views.setOnClickPendingIntent(R.id.allow, answer(context, chat, "allow"));
        views.setOnClickPendingIntent(R.id.reject, answer(context, chat, "reject"));
        return views;
    }

    /** The lane's icon, or how far a running chat is, as a small ring. */
    private static void mark(RemoteViews views, int icon, WidgetSummary.Item item) {
        boolean ring = item != null && item.total > 0;
        views.setViewVisibility(R.id.icon, ring ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.ring, ring ? View.VISIBLE : View.GONE);
        if (ring) views.setProgressBar(R.id.ring, item.total, item.done, false);
        else views.setImageViewResource(R.id.icon, icon);
    }

    private static void cat(RemoteViews views, WidgetSummary summary) {
        int picture;
        String badge = "";
        switch (summary.mood) {
            case NEEDS_YOU:
                // Asking, the cat itself says it, eyes open, not its "!".
                picture = summary.ask.isEmpty() ? R.drawable.cat_alert : R.drawable.cat_idle;
                break;
            case WORKING:
                picture = R.drawable.cat_working;
                break;
            case DONE:
                picture = R.drawable.cat_happy;
                badge = "✦";
                break;
            case FAILED:
                picture = R.drawable.cat_idle;
                badge = "✕";
                break;
            case QUIET:
                picture = R.drawable.cat_nap;
                badge = "zzz";
                break;
            case STALE:
                picture = R.drawable.cat_idle;
                badge = "zzz";
                break;
            default:
                picture = R.drawable.cat_thinking;
        }
        views.setImageViewResource(R.id.cat, picture);
        views.setTextViewText(R.id.badge, badge);
    }

    /** A dot for every run that finished today, red for a failure, the latest last. */
    private static CharSequence dots(WidgetSummary summary, int most, boolean label) {
        List<Boolean> today = summary.today;
        if (today.isEmpty()) return "";
        SpannableStringBuilder out = new SpannableStringBuilder(label ? "Today  " : "");
        for (Boolean ok : today.subList(Math.max(0, today.size() - most), today.size())) {
            int from = out.length();
            out.append("● ");
            out.setSpan(new ForegroundColorSpan(ok ? DOT : DOT_FAILED), from, out.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
        return out;
    }

    private static String spoken(List<Boolean> today) {
        if (today.isEmpty()) return "Nothing finished yet today";
        int failed = 0;
        for (Boolean ok : today) if (!ok) failed++;
        String runs = today.size() == 1 ? "1 run" : today.size() + " runs";
        return "Today: " + runs + " finished" + (failed > 0 ? ", " + failed + " failed" : "");
    }

    // ---- Small things ----

    private static RemoteViews views(Context context, int layout) {
        return new RemoteViews(context.getPackageName(), layout);
    }

    /** The text, or no line at all where there is none. */
    private static void text(RemoteViews views, int id, CharSequence text) {
        views.setViewVisibility(id, text.length() > 0 ? View.VISIBLE : View.GONE);
        views.setTextViewText(id, text);
    }

    private static String time(Context context, long at) {
        return DateFormat.getTimeFormat(context).format(new Date(at));
    }

    /** A tap opens igni at the link; the page follows it (Capacitor's appUrlOpen). */
    private static void opens(Context context, RemoteViews views, int id, String link) {
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(link), context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        views.setOnClickPendingIntent(id, pending(context, intent));
    }

    private static PendingIntent answer(Context context, String chat, String choice) {
        Uri data = new Uri.Builder().scheme("igni-answer").authority(choice).appendPath(chat).build();
        Intent intent = new Intent(context, WidgetAnswerActivity.class).setData(data).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return pending(context, intent);
    }

    private static PendingIntent pending(Context context, Intent intent) {
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
