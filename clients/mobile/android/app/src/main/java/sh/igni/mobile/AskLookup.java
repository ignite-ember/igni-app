package sh.igni.mobile;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * An ask's words for its notification, read on the phone.
 *
 * <p>The push carries only the organisation and the ask's slug, so the relay
 * (SRV-9) and Google never see what an agent wants to do. With igni's own
 * sign-in this makes the three calls the app makes for an ask
 * ({@code src/mobile/docchain.ts}): DocChain's address from igni server's
 * extensions, a token for it, and the ask's fields. The iPhone's twin is
 * {@code IgniNotifications/NotificationService.swift}.
 */
final class AskLookup {

    static final String EXTENSION = "igni.docchain";
    static final String ASK_TYPE = "agent_action";
    static final String TOKEN_EXCHANGE = "urn:ietf:params:oauth:grant-type:token-exchange";
    static final String ACCESS_TOKEN = "urn:ietf:params:oauth:token-type:access_token";
    /** Each of the three calls; Android gives a high-priority message about 20 s in all. */
    private static final int WAIT_MS = 5_000;
    /** An ask's fields are a few kilobytes; anything bigger is a mistake. */
    private static final int MAX_BYTES = 256 * 1024;

    /** As much of an {@code agent_action} document's head as the notification shows. */
    static final class Ask {
        final String tool;
        final String summary;
        final int tier;

        Ask(String tool, String summary, int tier) {
            this.tool = tool;
            this.summary = summary;
            this.tier = tier;
        }
    }

    private AskLookup() {}

    /** The ask, or null: signed out, another organisation's, offline, or not an ask. Never throws. */
    static Ask read(Context context, String org, String slug) {
        try {
            String kept = IgniSignInPlugin.session(context);
            if (kept == null) return null;
            JSONObject session = new JSONObject(kept);
            String token = session.optString("token");
            if (token.isEmpty() || session.optLong("expiresAt") <= System.currentTimeMillis()) return null;
            String mine = claim("org", token);
            if (!org.isEmpty() && !mine.isEmpty() && !org.equals(mine)) return null;
            boolean lab = (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            String server = address(session.optString("server"), lab);
            if (server == null) return null;
            String docChain = address(serviceUrl(call("GET", server + "/v1/extensions", token, null)), lab);
            if (docChain == null) return null;
            String form = "grant_type=" + Uri.encode(TOKEN_EXCHANGE)
                + "&subject_token=" + Uri.encode(token)
                + "&subject_token_type=" + Uri.encode(ACCESS_TOKEN)
                + "&audience=" + Uri.encode(docChain);
            String traded = call("POST", server + "/v1/oauth/token", null, form).optString("access_token");
            if (traded.isEmpty()) return null;
            return askOf(call("GET", docChain + "/v1/docchain/shared/" + Uri.encode(slug) + "/fields", traded, null));
        } catch (Exception e) {
            return null;
        }
    }

    private static String serviceUrl(JSONObject listed) {
        JSONArray extensions = listed.optJSONArray("extensions");
        for (int i = 0; extensions != null && i < extensions.length(); i++) {
            JSONObject extension = extensions.optJSONObject(i);
            if (extension != null && EXTENSION.equals(extension.optString("extension_id"))) return text(extension.opt("service_url"));
        }
        return "";
    }

    /** {@code askOf} in {@code src/mobile/approvals.ts}, for the fields shown. */
    static Ask askOf(JSONObject typed) {
        JSONObject type = typed.optJSONObject("type");
        JSONObject definition = type != null ? type.optJSONObject("definition") : null;
        if (definition == null || !ASK_TYPE.equals(definition.optString("name"))) return null;
        String tool = field(typed, "tool");
        int tier = 0;
        try {
            tier = (int) Double.parseDouble(field(typed, "tier"));
        } catch (NumberFormatException e) {
            // An ask that doesn't say its tier is treated as needing the strong key.
        }
        return new Ask(tool.isEmpty() ? "a tool" : tool, field(typed, "summary"), tier > 0 ? tier : 2);
    }

    private static String field(JSONObject typed, String name) {
        JSONArray fields = typed.optJSONArray("fields");
        for (int i = 0; fields != null && i < fields.length(); i++) {
            JSONObject entry = fields.optJSONObject(i);
            JSONObject field = entry != null ? entry.optJSONObject("field") : null;
            if (field == null || !name.equals(field.optString("name")) || entry.optBoolean("missing")) continue;
            return text(entry.opt("value")).trim();
        }
        return "";
    }

    private static String text(Object value) {
        return value instanceof String || value instanceof Number ? value.toString() : "";
    }

    /** A token's claim, read without checking it: igni server checks it. */
    static String claim(String name, String token) {
        String[] parts = token.split("\\.", -1);
        if (parts.length != 3) return "";
        try {
            byte[] claims = Base64.decode(parts[1], Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
            return text(new JSONObject(new String(claims, StandardCharsets.UTF_8)).opt(name));
        } catch (IllegalArgumentException | JSONException e) {
            return "";
        }
    }

    /** An address to call: https, or in a debuggable build a server on this machine ({@code adb reverse}). */
    static String address(String raw, boolean lab) {
        String trimmed = raw.replaceAll("/+$", "");
        Uri uri = Uri.parse(trimmed);
        if (uri.getHost() == null || uri.getScheme() == null) return null;
        if ("https".equalsIgnoreCase(uri.getScheme())) return trimmed;
        boolean here = "localhost".equals(uri.getHost()) || "127.0.0.1".equals(uri.getHost());
        return lab && here && "http".equalsIgnoreCase(uri.getScheme()) ? trimmed : null;
    }

    private static JSONObject call(String method, String url, String bearer, String form) throws IOException, JSONException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        try {
            connection.setRequestMethod(method);
            connection.setConnectTimeout(WAIT_MS);
            connection.setReadTimeout(WAIT_MS);
            // A redirect would carry the token to an address nobody checked.
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", "application/json");
            if (bearer != null) connection.setRequestProperty("Authorization", "Bearer " + bearer);
            if (form != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(form.getBytes(StandardCharsets.UTF_8));
                }
            }
            int status = connection.getResponseCode();
            if (status < 200 || status > 299) throw new IOException("HTTP " + status);
            ByteArrayOutputStream body = new ByteArrayOutputStream();
            try (InputStream in = connection.getInputStream()) {
                byte[] part = new byte[8192];
                for (int n = in.read(part); n >= 0; n = in.read(part)) {
                    body.write(part, 0, n);
                    if (body.size() > MAX_BYTES) throw new IOException("Too big");
                }
            }
            return new JSONObject(body.toString("UTF-8"));
        } finally {
            connection.disconnect();
        }
    }
}
