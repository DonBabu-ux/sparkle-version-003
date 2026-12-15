package com.sparkleapp.plugins;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.util.Base64;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.security.MessageDigest;

/**
 * SparkleLocalMomentsPlugin
 *
 * Capacitor bridge for Sparkle's offline-ready local rich notifications,
 * private local media pool storage, and native feedback retrieval.
 */
@CapacitorPlugin(name = "SparkleLocalMoments")
public class SparkleLocalMomentsPlugin extends Plugin {

    private static final int MAX_MEDIA_BYTES = 2 * 1024 * 1024; // 2 MB cap per card

    @PluginMethod
    public void saveMediaAsset(PluginCall call) {
        String id = call.getString("id");
        String base64Data = call.getString("base64Data");
        String mimeType = call.getString("mimeType", "image/png");

        if (id == null || id.isEmpty() || base64Data == null || base64Data.isEmpty()) {
            call.reject("id and base64Data are required");
            return;
        }
        if (!"image/png".equals(mimeType) && !"image/jpeg".equals(mimeType) && !"image/webp".equals(mimeType)) {
            call.reject("Unsupported local notification image MIME type");
            return;
        }

        try {
            String cleanB64 = base64Data.contains(",") ? base64Data.substring(base64Data.indexOf(',') + 1) : base64Data;
            byte[] bytes = Base64.decode(cleanB64, Base64.DEFAULT);
            if (bytes.length == 0 || bytes.length > MAX_MEDIA_BYTES) {
                call.reject("Media asset exceeds 2MB safety cap or is empty");
                return;
            }

            File dir = new File(getContext().getFilesDir(), "sparkle_local_moments");
            if (!dir.exists()) dir.mkdirs();

            String safeId = id.replaceAll("[^a-zA-Z0-9_-]", "_");
            String ext = "image/jpeg".equals(mimeType) ? ".jpg" : ("image/webp".equals(mimeType) ? ".webp" : ".png");
            File outFile = new File(dir, safeId + ext);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(bytes);
            }

            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] hash = md.digest(bytes);
            StringBuilder hex = new StringBuilder();
            for (byte b : hash) hex.append(String.format("%02x", b));

            JSObject ret = new JSObject();
            ret.put("path", outFile.getAbsolutePath());
            ret.put("bytes", bytes.length);
            ret.put("sha256", hex.toString());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to store local media asset: " + e.getMessage());
        }
    }

    @PluginMethod
    public void scheduleMoment(PluginCall call) {
        Integer idObj = call.getInt("id");
        String title = call.getString("title", "Sparkle");
        String body = call.getString("body", "");
        Long triggerAtObj = call.getLong("triggerAtMs");

        if (idObj == null || triggerAtObj == null) {
            call.reject("id and triggerAtMs are required");
            return;
        }

        try {
            int id = idObj;
            JSONObject pkg = new JSONObject();
            pkg.put("id", id);
            pkg.put("title", title);
            pkg.put("body", body);
            pkg.put("triggerAtMs", triggerAtObj);
            pkg.put("expiresAtMs", call.getLong("expiresAtMs", 0L));
            pkg.put("imagePath", call.getString("imagePath", ""));
            pkg.put("deepLink", call.getString("deepLink", "/dashboard"));
            pkg.put("category", call.getString("category", "moments"));
            pkg.put("channelId", call.getString("channelId", "reminders"));
            pkg.put("soundName", call.getString("soundName", "notification"));
            pkg.put("useDefaultSound", call.getBoolean("useDefaultSound", false));
            pkg.put("soundMuted", call.getBoolean("soundMuted", false));
            pkg.put("lockScreenPrivate", call.getBoolean("lockScreenPrivate", true));

            JSArray actions = call.getArray("actions");
            if (actions != null) pkg.put("actions", actions);

            SharedPreferences prefs = getContext().getSharedPreferences(
                    SparkleLocalMomentsReceiver.PREFS_SCHEDULES, Context.MODE_PRIVATE);
            prefs.edit().putString(String.valueOf(id), pkg.toString()).apply();

            SparkleLocalMomentsReceiver.scheduleAlarm(getContext(), id, triggerAtObj);
            SparkleLocalMomentsReceiver.recordFeedback(getContext(), "scheduled", id, pkg.optString("category"));

            JSObject res = new JSObject();
            res.put("scheduled", true);
            res.put("id", id);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Failed to schedule rich moment: " + e.getMessage());
        }
    }

    @PluginMethod
    public void cancelMoment(PluginCall call) {
        Integer id = call.getInt("id");
        if (id == null) {
            call.reject("id is required");
            return;
        }
        SharedPreferences prefs = getContext().getSharedPreferences(
                SparkleLocalMomentsReceiver.PREFS_SCHEDULES, Context.MODE_PRIVATE);
        prefs.edit().remove(String.valueOf(id)).apply();
        SparkleLocalMomentsReceiver.cancelAlarm(getContext(), id);
        SparkleLocalMomentsReceiver.recordFeedback(getContext(), "cancelled", id, null);
        call.resolve(new JSObject().put("cancelled", true));
    }

    @PluginMethod
    public void getDeliveryDiagnostics(PluginCall call) {
        Context ctx = getContext();
        String channelId = call.getString("channelId", "reminders");
        JSObject ret = new JSObject();
        try {
            boolean notificationsEnabled = NotificationManagerCompat.from(ctx).areNotificationsEnabled();
            boolean postPermissionGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                    || ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;

            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            boolean canExactAlarms = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                    || (am != null && am.canScheduleExactAlarms());

            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            boolean ignoringBatteryOpt = Build.VERSION.SDK_INT < Build.VERSION_CODES.M
                    || (pm != null && pm.isIgnoringBatteryOptimizations(ctx.getPackageName()));

            boolean channelBlocked = false;
            int channelImportance = NotificationManager.IMPORTANCE_DEFAULT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                NotificationChannel ch = nm != null ? nm.getNotificationChannel(channelId) : null;
                if (ch != null) {
                    channelImportance = ch.getImportance();
                    channelBlocked = channelImportance == NotificationManager.IMPORTANCE_NONE;
                }
            }

            SharedPreferences prefs = ctx.getSharedPreferences(
                    SparkleLocalMomentsReceiver.PREFS_SCHEDULES, Context.MODE_PRIVATE);

            ret.put("notificationsEnabled", notificationsEnabled);
            ret.put("postPermissionGranted", postPermissionGranted);
            ret.put("canScheduleExactAlarms", canExactAlarms);
            ret.put("ignoringBatteryOptimizations", ignoringBatteryOpt);
            ret.put("channelBlocked", channelBlocked);
            ret.put("channelImportance", channelImportance);
            ret.put("pendingScheduleCount", prefs.getAll().size());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to read delivery diagnostics: " + e.getMessage());
        }
    }

    @PluginMethod
    public void validateSoundResource(PluginCall call) {
        String soundName = call.getString("soundName", "notification");
        Context ctx = getContext();
        JSObject ret = new JSObject();
        try {
            boolean validName = soundName != null && soundName.matches("^[a-z0-9_]+$");
            int resId = validName
                    ? ctx.getResources().getIdentifier(soundName, "raw", ctx.getPackageName())
                    : 0;
            boolean customAvailable = resId != 0;

            Uri defaultUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
            boolean defaultAvailable = defaultUri != null;

            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            int ringerMode = am != null ? am.getRingerMode() : AudioManager.RINGER_MODE_NORMAL;
            boolean deviceMuted = ringerMode != AudioManager.RINGER_MODE_NORMAL;

            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            boolean dndActive = false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && nm != null) {
                int filter = nm.getCurrentInterruptionFilter();
                dndActive = filter != NotificationManager.INTERRUPTION_FILTER_ALL
                        && filter != NotificationManager.INTERRUPTION_FILTER_UNKNOWN;
            }

            ret.put("soundName", soundName);
            ret.put("customAvailable", customAvailable);
            ret.put("defaultAvailable", defaultAvailable);
            ret.put("deviceMuted", deviceMuted);
            ret.put("dndActive", dndActive);
            ret.put("resolvedMode", customAvailable ? "custom" : (defaultAvailable ? "device_default" : "silent"));
            call.resolve(ret);
        } catch (Exception e) {
            ret.put("soundName", soundName);
            ret.put("customAvailable", false);
            ret.put("defaultAvailable", true);
            ret.put("deviceMuted", false);
            ret.put("dndActive", false);
            ret.put("resolvedMode", "device_default");
            call.resolve(ret);
        }
    }

    @PluginMethod
    public void consumeFeedbackEvents(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(
                SparkleLocalMomentsReceiver.PREFS_FEEDBACK, Context.MODE_PRIVATE);
        String raw = prefs.getString("events", "[]");
        prefs.edit().putString("events", "[]").apply();
        try {
            JSONArray arr = new JSONArray(raw);
            JSObject out = new JSObject();
            out.put("events", JSArray.from(arr));
            call.resolve(out);
        } catch (Exception e) {
            call.resolve(new JSObject().put("events", new JSArray()));
        }
    }
}
