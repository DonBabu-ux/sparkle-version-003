package com.sparkleapp.plugins;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Background WorkManager worker triggered on incoming message FCM data pushes
 * (and deferred until NetworkType.CONNECTED) to reconcile missed message events
 * when Android permits background execution, without requiring an active WebView.
 */
public class SparkleMessageSyncWorker extends Worker {

    private static final String TAG = "SparkleMsgSyncWorker";
    private static final String CAPACITOR_PREFS = "CapacitorStorage";
    private static final String DEFAULT_API_BASE = "https://sparkle-backend-1000.onrender.com/api";

    public SparkleMessageSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        SharedPreferences prefs = ctx.getSharedPreferences(CAPACITOR_PREFS, Context.MODE_PRIVATE);

        String token = prefs.getString("token", null);
        if (token == null || token.trim().isEmpty()) {
            Log.d(TAG, "No auth token in CapacitorStorage; skipping background message sync");
            return Result.success();
        }

        String apiBase = prefs.getString("sparkle_api_base_url", DEFAULT_API_BASE);
        if (apiBase == null || !apiBase.startsWith("https://")) {
            apiBase = DEFAULT_API_BASE;
        }
        apiBase = apiBase.replaceAll("/+$", "");

        String cursor = prefs.getString("sparkle_last_server_seq", "0");
        if (cursor == null || cursor.trim().isEmpty()) {
            cursor = "0";
        }

        HttpURLConnection conn = null;
        try {
            URL url = new URL(apiBase + "/messages/sync/events?cursor=" + cursor);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(12_000);
            conn.setReadTimeout(15_000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Accept", "application/json");

            int status = conn.getResponseCode();
            if (status == 401 || status == 403) {
                Log.w(TAG, "Auth rejected during background sync: HTTP " + status);
                return Result.failure();
            }
            if (status < 200 || status >= 300) {
                Log.w(TAG, "Transient HTTP error during background sync: " + status);
                return Result.retry();
            }

            StringBuilder sb = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(
                    new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    sb.append(line);
                }
            }

            JSONObject json = new JSONObject(sb.toString());
            JSONArray events = json.optJSONArray("events");
            long maxSeq = Long.parseLong(cursor);
            if (events != null) {
                for (int i = 0; i < events.length(); i++) {
                    JSONObject ev = events.optJSONObject(i);
                    if (ev != null) {
                        long seq = ev.optLong("sequence_no", 0L);
                        if (seq > maxSeq) maxSeq = seq;
                    }
                }
            }
            prefs.edit().putString("sparkle_last_server_seq", String.valueOf(maxSeq)).apply();
            Log.d(TAG, "Background sync complete; events=" + (events != null ? events.length() : 0));
            return Result.success();
        } catch (Exception e) {
            Log.w(TAG, "Background message sync failed: " + e.getMessage());
            return Result.retry();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }
}
