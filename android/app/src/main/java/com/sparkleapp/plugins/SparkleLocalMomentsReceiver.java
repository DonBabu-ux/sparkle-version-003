package com.sparkleapp.plugins;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.sparkleapp.MainActivity;
import com.sparkleapp.R;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.Iterator;

/**
 * SparkleLocalMomentsReceiver
 *
 * Delivers scheduled offline-capable rich BigPictureStyle local notifications
 * when the app is backgrounded, force-closed, locked, or offline.
 * Reconciles schedules on BOOT_COMPLETED and optionally records passive
 * USER_PRESENT unlock timestamps for probabilistic wake-window estimation.
 */
public class SparkleLocalMomentsReceiver extends BroadcastReceiver {

    public static final String ACTION_DELIVER_MOMENT = "com.sparkleapp.ACTION_DELIVER_LOCAL_MOMENT";
    public static final String ACTION_MOMENT_OPENED = "com.sparkleapp.ACTION_MOMENT_OPENED";
    public static final String ACTION_MOMENT_DISMISSED = "com.sparkleapp.ACTION_MOMENT_DISMISSED";
    public static final String EXTRA_MOMENT_ID = "moment_id";
    public static final String EXTRA_ACTION_ID = "action_id";
    public static final String EXTRA_DEEP_LINK = "deep_link";

    public static final String PREFS_SCHEDULES = "sparkle_local_moments_schedules_v1";
    public static final String PREFS_FEEDBACK = "sparkle_local_moments_feedback_v1";
    private static final String CHANNEL_ID = "reminders";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();

        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                || AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equals(action)) {
            reconcileAllSchedules(context);
            return;
        }

        if (Intent.ACTION_USER_PRESENT.equals(action)) {
            recordFeedback(context, "device_unlock", 0, null);
            return;
        }

        if (ACTION_MOMENT_DISMISSED.equals(action)) {
            int id = intent.getIntExtra(EXTRA_MOMENT_ID, 0);
            recordFeedback(context, "dismissed", id, null);
            return;
        }

        if (ACTION_MOMENT_OPENED.equals(action)) {
            int id = intent.getIntExtra(EXTRA_MOMENT_ID, 0);
            String actionId = intent.getStringExtra(EXTRA_ACTION_ID);
            String deepLink = intent.getStringExtra(EXTRA_DEEP_LINK);
            recordFeedback(context, actionId != null ? "action_selected" : "opened", id, actionId);
            NotificationManagerCompat.from(context).cancel(id);

            Intent launch = new Intent(context, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            if (deepLink != null && !deepLink.isEmpty()) {
                launch.setAction(Intent.ACTION_VIEW);
                launch.setData(Uri.parse("sparkle://app" + (deepLink.startsWith("/") ? deepLink : "/" + deepLink)));
            }
            context.startActivity(launch);
            return;
        }

        if (ACTION_DELIVER_MOMENT.equals(action)) {
            int id = intent.getIntExtra(EXTRA_MOMENT_ID, 0);
            deliverScheduledMoment(context, id);
        }
    }

    private void deliverScheduledMoment(Context context, int id) {
        if (id == 0) return;

        SharedPreferences prefs = context.getSharedPreferences(PREFS_SCHEDULES, Context.MODE_PRIVATE);
        String raw = prefs.getString(String.valueOf(id), null);
        if (raw == null) return;

        try {
            JSONObject pkg = new JSONObject(raw);
            long expiresAt = pkg.optLong("expiresAtMs", 0L);
            if (expiresAt > 0 && System.currentTimeMillis() > expiresAt) {
                recordFeedback(context, "expired", id, null);
                prefs.edit().remove(String.valueOf(id)).apply();
                return;
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    recordFeedback(context, "permission_denied", id, null);
                    return;
                }
            }

            String targetChannelId = pkg.optString("channelId", CHANNEL_ID);
            String soundName = pkg.optString("soundName", "notification");
            boolean useDefaultSound = pkg.optBoolean("useDefaultSound", false);
            boolean soundMuted = pkg.optBoolean("soundMuted", false);
            ensureChannel(context, targetChannelId, soundName, useDefaultSound, soundMuted);

            NotificationManagerCompat nmCompat = NotificationManagerCompat.from(context);
            if (!nmCompat.areNotificationsEnabled()) {
                recordFeedback(context, "blocked_by_os_setting", id, "notifications_disabled");
                return;
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                NotificationChannel ch = nm != null ? nm.getNotificationChannel(targetChannelId) : null;
                if (ch != null && ch.getImportance() == NotificationManager.IMPORTANCE_NONE) {
                    recordFeedback(context, "channel_disabled", id, targetChannelId);
                    return;
                }
            }

            String title = pkg.optString("title", "Sparkle");
            String body = pkg.optString("body", "");
            String deepLink = pkg.optString("deepLink", "/dashboard");
            String imagePath = pkg.optString("imagePath", "");
            boolean lockScreenPrivate = pkg.optBoolean("lockScreenPrivate", true);

            PendingIntent contentPi = buildOpenPendingIntent(context, id, null, deepLink, id * 10 + 1);
            PendingIntent deletePi = buildDismissPendingIntent(context, id);

            NotificationCompat.Builder builder = new NotificationCompat.Builder(context, targetChannelId)
                    .setSmallIcon(R.drawable.ic_notification)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setAutoCancel(true)
                    .setContentIntent(contentPi)
                    .setDeleteIntent(deletePi)
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .setCategory(NotificationCompat.CATEGORY_SOCIAL);

            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
                if (soundMuted) {
                    builder.setSound(null);
                } else {
                    builder.setSound(resolveNotificationSoundUri(context, soundName, useDefaultSound));
                }
            }

            // Privacy-preserving public lock-screen version when requested
            if (lockScreenPrivate) {
                Notification publicVer = new NotificationCompat.Builder(context, targetChannelId)
                        .setSmallIcon(R.drawable.ic_notification)
                        .setContentTitle("Sparkle")
                        .setContentText("You have a new Sparkle Moment")
                        .build();
                builder.setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
                builder.setPublicVersion(publicVer);
            } else {
                builder.setVisibility(NotificationCompat.VISIBILITY_PUBLIC);
            }

            // Local BigPictureStyle when verified cached bitmap exists (zero network dependency)
            Bitmap bitmap = decodeLocalBitmap(imagePath);
            if (bitmap != null) {
                builder.setLargeIcon(bitmap);
                builder.setStyle(new NotificationCompat.BigPictureStyle()
                        .bigPicture(bitmap)
                        .bigLargeIcon((Bitmap) null)
                        .setBigContentTitle(title)
                        .setSummaryText(body));
            } else {
                builder.setStyle(new NotificationCompat.BigTextStyle().bigText(body));
            }

            // Optional action buttons (max 2)
            JSONArray actions = pkg.optJSONArray("actions");
            if (actions != null) {
                int count = Math.min(2, actions.length());
                for (int i = 0; i < count; i++) {
                    JSONObject act = actions.optJSONObject(i);
                    if (act == null) continue;
                    String actId = act.optString("id", "open");
                    String actTitle = act.optString("title", "Open");
                    String actRoute = act.optString("route", deepLink);
                    PendingIntent actPi = buildOpenPendingIntent(context, id, actId, actRoute, id * 10 + 2 + i);
                    builder.addAction(0, actTitle, actPi);
                }
            }

            NotificationManagerCompat.from(context).notify(id, builder.build());
            recordFeedback(context, "delivered", id, pkg.optString("category", "moments"));
            prefs.edit().remove(String.valueOf(id)).apply();
        } catch (Exception ignored) {
            recordFeedback(context, "delivery_error", id, null);
        }
    }

    private Bitmap decodeLocalBitmap(String imagePath) {
        if (imagePath == null || imagePath.isEmpty()) return null;
        File f = new File(imagePath);
        if (!f.exists() || !f.isFile() || f.length() > 3_000_000L) return null;
        return BitmapFactory.decodeFile(f.getAbsolutePath());
    }

    private PendingIntent buildOpenPendingIntent(Context context, int id, String actionId, String deepLink, int reqCode) {
        Intent i = new Intent(context, SparkleLocalMomentsReceiver.class);
        i.setAction(ACTION_MOMENT_OPENED);
        i.putExtra(EXTRA_MOMENT_ID, id);
        if (actionId != null) i.putExtra(EXTRA_ACTION_ID, actionId);
        if (deepLink != null) i.putExtra(EXTRA_DEEP_LINK, deepLink);
        return PendingIntent.getBroadcast(
                context,
                reqCode,
                i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private PendingIntent buildDismissPendingIntent(Context context, int id) {
        Intent i = new Intent(context, SparkleLocalMomentsReceiver.class);
        i.setAction(ACTION_MOMENT_DISMISSED);
        i.putExtra(EXTRA_MOMENT_ID, id);
        return PendingIntent.getBroadcast(
                context,
                id * 10 + 9,
                i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private Uri resolveNotificationSoundUri(Context context, String soundName, boolean forceDefault) {
        if (!forceDefault && soundName != null && soundName.matches("^[a-z0-9_]+$")) {
            int resId = context.getResources().getIdentifier(soundName, "raw", context.getPackageName());
            if (resId != 0) {
                return Uri.parse("android.resource://" + context.getPackageName() + "/raw/" + soundName);
            }
        }
        return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
    }

    private void ensureChannel(Context context, String channelId, String soundName, boolean useDefaultSound, boolean soundMuted) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(channelId) != null) return;
        String channelName = "Sparkle Moments & Check-Ins";
        if ("engagement".equals(channelId) || "engagement_default".equals(channelId)) {
            channelName = "Sparkle Presence & Highlights";
        } else if ("reminders_silent".equals(channelId)) {
            channelName = "Smart Reminders (Silent)";
        }
        int importance = soundMuted ? NotificationManager.IMPORTANCE_LOW : NotificationManager.IMPORTANCE_DEFAULT;
        NotificationChannel ch = new NotificationChannel(
                channelId,
                channelName,
                importance
        );
        ch.setDescription("Thoughtful offline-ready local Sparkle notifications");
        ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        if (soundMuted) {
            ch.setSound(null, null);
        } else {
            Uri soundUri = resolveNotificationSoundUri(context, soundName, useDefaultSound);
            if (soundUri != null) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build();
                ch.setSound(soundUri, attrs);
            }
        }
        nm.createNotificationChannel(ch);
    }

    public static void scheduleAlarm(Context context, int id, long triggerAtMs) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent intent = new Intent(context, SparkleLocalMomentsReceiver.class);
        intent.setAction(ACTION_DELIVER_MOMENT);
        intent.putExtra(EXTRA_MOMENT_ID, id);
        PendingIntent pi = PendingIntent.getBroadcast(
                context,
                id,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        boolean canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms();
        if (canExact) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
        }
    }

    public static void cancelAlarm(Context context, int id) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        Intent intent = new Intent(context, SparkleLocalMomentsReceiver.class);
        intent.setAction(ACTION_DELIVER_MOMENT);
        PendingIntent pi = PendingIntent.getBroadcast(
                context,
                id,
                intent,
                PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE
        );
        if (pi != null) {
            am.cancel(pi);
            pi.cancel();
        }
    }

    public static void reconcileAllSchedules(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_SCHEDULES, Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        Iterator<String> it = prefs.getAll().keySet().iterator();
        while (it.hasNext()) {
            String key = it.next();
            String raw = prefs.getString(key, null);
            if (raw == null) continue;
            try {
                JSONObject pkg = new JSONObject(raw);
                int id = Integer.parseInt(key);
                long triggerAt = pkg.optLong("triggerAtMs", 0L);
                long expiresAt = pkg.optLong("expiresAtMs", 0L);
                if (expiresAt > 0 && now > expiresAt) {
                    prefs.edit().remove(key).apply();
                    continue;
                }
                long nextTrigger = Math.max(now + 5_000L, triggerAt);
                scheduleAlarm(context, id, nextTrigger);
            } catch (Exception ignored) {
                prefs.edit().remove(key).apply();
            }
        }
    }

    public static synchronized void recordFeedback(Context context, String eventType, int id, String detail) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS_FEEDBACK, Context.MODE_PRIVATE);
            JSONArray arr = new JSONArray(prefs.getString("events", "[]"));
            JSONObject ev = new JSONObject();
            ev.put("type", eventType);
            ev.put("id", id);
            if (detail != null) ev.put("detail", detail);
            ev.put("timestamp", System.currentTimeMillis());
            arr.put(ev);
            // Keep bounded to last 100 local feedback events
            JSONArray bounded = new JSONArray();
            int start = Math.max(0, arr.length() - 100);
            for (int i = start; i < arr.length(); i++) {
                bounded.put(arr.get(i));
            }
            prefs.edit().putString("events", bounded.toString()).apply();
        } catch (Exception ignored) {
        }
    }
}
