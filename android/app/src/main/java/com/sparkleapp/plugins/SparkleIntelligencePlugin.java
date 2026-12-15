package com.sparkleapp.plugins;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.AppOpsManager;
import android.app.NotificationManager;
import android.app.usage.UsageStats;
import android.app.usage.UsageStatsManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Native Android bridge for Sparkle Local-First Encrypted Intelligence:
 *  1. Layer-1 hardware-backed Android Keystore AES-256-GCM storage in private filesDir.
 *  2. Event-driven battery, charging, battery-saver, thermal, memory & screen-lock context.
 *  3. ConnectivityManager transport detection (Wi-Fi vs cellular vs offline, never inferring prepaid balance).
 *  4. WorkManager opportunistic batch sync (retains staged envelopes until durable server ACK).
 *  5. Optional strictly opt-in Usage Awareness (aggregated duration & switch frequency ONLY, no app names).
 */
@CapacitorPlugin(name = "SparkleIntelligence")
public class SparkleIntelligencePlugin extends Plugin {

    private static final String WORK_NAME = "sparkle_intelligence_sync";

    private SparkleIntelligenceCrypto crypto;
    private BroadcastReceiver contextReceiver;
    private ConnectivityManager.NetworkCallback networkCallback;

    @Override
    public void load() {
        super.load();
        crypto = new SparkleIntelligenceCrypto(getContext());
        registerNativeContextReceivers();
    }

    private void registerNativeContextReceivers() {
        Context ctx = getContext();
        if (ctx == null) return;

        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_BATTERY_CHANGED);
        filter.addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
        filter.addAction(Intent.ACTION_SCREEN_OFF);
        filter.addAction(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_USER_PRESENT);

        contextReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null || intent.getAction() == null) return;
                String action = intent.getAction();
                if (Intent.ACTION_BATTERY_CHANGED.equals(action)
                        || PowerManager.ACTION_POWER_SAVE_MODE_CHANGED.equals(action)) {
                    notifyListeners("deviceContextChanged", buildDeviceContextPayload());
                } else if (Intent.ACTION_SCREEN_OFF.equals(action)) {
                    JSObject p = new JSObject();
                    p.put("event", "screen_off");
                    p.put("timestamp", System.currentTimeMillis());
                    notifyListeners("lifecycleSignal", p);
                } else if (Intent.ACTION_SCREEN_ON.equals(action)) {
                    JSObject p = new JSObject();
                    p.put("event", "screen_on");
                    p.put("timestamp", System.currentTimeMillis());
                    notifyListeners("lifecycleSignal", p);
                } else if (Intent.ACTION_USER_PRESENT.equals(action)) {
                    JSObject p = new JSObject();
                    p.put("event", "device_unlocked");
                    p.put("timestamp", System.currentTimeMillis());
                    notifyListeners("lifecycleSignal", p);
                }
            }
        };

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ctx.registerReceiver(contextReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                ctx.registerReceiver(contextReceiver, filter);
            }
        } catch (Exception ignored) {
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null) {
                    networkCallback = new ConnectivityManager.NetworkCallback() {
                        @Override
                        public void onAvailable(@NonNull Network network) {
                            notifyListeners("deviceContextChanged", buildDeviceContextPayload());
                        }

                        @Override
                        public void onLost(@NonNull Network network) {
                            notifyListeners("deviceContextChanged", buildDeviceContextPayload());
                        }

                        @Override
                        public void onCapabilitiesChanged(@NonNull Network network, @NonNull NetworkCapabilities caps) {
                            notifyListeners("deviceContextChanged", buildDeviceContextPayload());
                        }
                    };
                    cm.registerDefaultNetworkCallback(networkCallback);
                }
            } catch (Exception ignored) {
            }
        }
    }

    private JSObject buildDeviceContextPayload() {
        Context ctx = getContext();
        JSObject out = new JSObject();
        out.put("timestamp", System.currentTimeMillis());

        // Battery & Power
        int levelPct = -1;
        boolean isCharging = false;
        String chargingSource = "none";
        try {
            Intent batteryIntent = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (batteryIntent != null) {
                int level = batteryIntent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int scale = batteryIntent.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
                if (level >= 0 && scale > 0) {
                    levelPct = Math.round((level * 100f) / scale);
                }
                int status = batteryIntent.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                isCharging = status == BatteryManager.BATTERY_STATUS_CHARGING
                        || status == BatteryManager.BATTERY_STATUS_FULL;
                int plugged = batteryIntent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
                if (plugged == BatteryManager.BATTERY_PLUGGED_AC) chargingSource = "ac";
                else if (plugged == BatteryManager.BATTERY_PLUGGED_USB) chargingSource = "usb";
                else if (plugged == BatteryManager.BATTERY_PLUGGED_WIRELESS) chargingSource = "wireless";
            }
        } catch (Exception ignored) {
        }

        boolean batterySaver = false;
        String thermalState = "nominal";
        try {
            PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                batterySaver = pm.isPowerSaveMode();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    int thermal = pm.getCurrentThermalStatus();
                    if (thermal >= PowerManager.THERMAL_STATUS_SEVERE) thermalState = "severe";
                    else if (thermal >= PowerManager.THERMAL_STATUS_MODERATE) thermalState = "moderate";
                    else if (thermal >= PowerManager.THERMAL_STATUS_LIGHT) thermalState = "light";
                }
            }
        } catch (Exception ignored) {
        }

        out.put("batteryLevel", levelPct);
        out.put("isCharging", isCharging);
        out.put("chargingSource", chargingSource);
        out.put("batterySaver", batterySaver);
        out.put("isLowBattery", levelPct >= 0 && levelPct <= 15);
        out.put("isCriticalBattery", levelPct >= 0 && levelPct <= 5);
        out.put("thermalState", thermalState);

        // Network transport (never infers operator prepaid data balance)
        String transport = "offline";
        boolean isMetered = false;
        try {
            ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null) {
                isMetered = cm.isActiveNetworkMetered();
                Network active = cm.getActiveNetwork();
                NetworkCapabilities caps = active != null ? cm.getNetworkCapabilities(active) : null;
                if (caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) transport = "wifi";
                    else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) transport = "cellular";
                    else if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) transport = "ethernet";
                    else transport = "other";
                }
            }
        } catch (Exception ignored) {
        }
        out.put("networkTransport", transport);
        out.put("isMetered", isMetered);

        // Memory / device performance class
        String perfClass = "mid";
        long totalMb = 0;
        long availMb = 0;
        boolean lowMem = false;
        try {
            ActivityManager am = (ActivityManager) ctx.getSystemService(Context.ACTIVITY_SERVICE);
            if (am != null) {
                ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                am.getMemoryInfo(mi);
                totalMb = mi.totalMem / (1024L * 1024L);
                availMb = mi.availMem / (1024L * 1024L);
                lowMem = mi.lowMemory;
                if (totalMb >= 6000) perfClass = "high";
                else if (totalMb > 0 && totalMb <= 3000) perfClass = "low";
            }
        } catch (Exception ignored) {
        }
        out.put("totalMemoryMb", totalMb);
        out.put("availableMemoryMb", availMb);
        out.put("isLowMemory", lowMem);
        out.put("perfClass", perfClass);

        return out;
    }

    @PluginMethod
    public void getDeviceContext(PluginCall call) {
        call.resolve(buildDeviceContextPayload());
    }

    /**
     * Snapshot-only notification-time device context (never continuously polled).
     * Returns coarse volume and audio route categories without collecting
     * Bluetooth MACs, device names, serials, mic audio, or media volume.
     */
    @PluginMethod
    public void getNotificationContextSnapshot(PluginCall call) {
        Context ctx = getContext();
        JSObject out = new JSObject();
        out.put("timestamp", System.currentTimeMillis());
        out.put("androidVersion", Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : "unknown");

        String volumeCategory = "UNKNOWN";
        String audioRouteCategory = "UNKNOWN";

        try {
            AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);

            if (am != null) {
                int ringerMode = am.getRingerMode();
                boolean dndMuted = false;
                if (nm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    int filter = nm.getCurrentInterruptionFilter();
                    if (filter == NotificationManager.INTERRUPTION_FILTER_NONE) {
                        dndMuted = true;
                    }
                }

                if (dndMuted || ringerMode == AudioManager.RINGER_MODE_SILENT || ringerMode == AudioManager.RINGER_MODE_VIBRATE) {
                    volumeCategory = "MUTED";
                } else {
                    int vol = am.getStreamVolume(AudioManager.STREAM_NOTIFICATION);
                    int maxVol = am.getStreamMaxVolume(AudioManager.STREAM_NOTIFICATION);
                    if (maxVol > 0) {
                        if (vol <= 0) {
                            volumeCategory = "MUTED";
                        } else {
                            float ratio = (float) vol / (float) maxVol;
                            if (ratio <= 0.33f) volumeCategory = "LOW";
                            else if (ratio <= 0.66f) volumeCategory = "MEDIUM";
                            else volumeCategory = "HIGH";
                        }
                    }
                }

                // Audio output route category via AudioManager.getDevices(GET_DEVICES_OUTPUTS)
                // Does not require BLUETOOTH_CONNECT and does not inspect device names/MACs.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    AudioDeviceInfo[] outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
                    boolean hasBluetooth = false;
                    boolean hasWired = false;
                    boolean hasSpeaker = false;
                    boolean hasOther = false;
                    if (outputs != null) {
                        for (AudioDeviceInfo dev : outputs) {
                            int type = dev.getType();
                            if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                                    || type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                                    || type == 26 /* TYPE_BLE_HEADSET */
                                    || type == 27 /* TYPE_BLE_SPEAKER */
                                    || type == AudioDeviceInfo.TYPE_HEARING_AID) {
                                hasBluetooth = true;
                            } else if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                                    || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                                    || type == AudioDeviceInfo.TYPE_USB_HEADSET
                                    || type == AudioDeviceInfo.TYPE_USB_DEVICE) {
                                hasWired = true;
                            } else if (type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
                                    || type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) {
                                hasSpeaker = true;
                            } else {
                                hasOther = true;
                            }
                        }
                    }
                    if (hasBluetooth) audioRouteCategory = "BLUETOOTH_AUDIO";
                    else if (hasWired) audioRouteCategory = "WIRED_HEADPHONES";
                    else if (hasSpeaker) audioRouteCategory = "BUILT_IN_SPEAKER";
                    else if (hasOther) audioRouteCategory = "OTHER_AUDIO_ROUTE";
                }
            }
        } catch (Exception ignored) {
            // Unavailable or restricted signals safely remain UNKNOWN
        }

        String confidence = "low";
        if (!"UNKNOWN".equals(volumeCategory) && !"UNKNOWN".equals(audioRouteCategory)) {
            confidence = "high";
        } else if (!"UNKNOWN".equals(volumeCategory) || !"UNKNOWN".equals(audioRouteCategory)) {
            confidence = "partial";
        }

        out.put("notificationVolumeCategory", volumeCategory);
        out.put("audioRouteCategory", audioRouteCategory);
        out.put("contextConfidence", confidence);
        call.resolve(out);
    }

    // ── Layer-1 Encrypted Private Storage ────────────────────────────────────

    @PluginMethod
    public void getEncryptionStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("keystoreBacked", true);
        ret.put("algorithm", "AES-256-GCM");
        ret.put("keyVersion", crypto.getActiveKeyVersion());
        ret.put("privateStorageDir", "filesDir/sparkle_intel");
        call.resolve(ret);
    }

    @PluginMethod
    public void putEncryptedRecords(PluginCall call) {
        JSArray records = call.getArray("records");
        if (records == null) {
            call.reject("records array required");
            return;
        }
        try {
            crypto.putRecords(new JSONArray(records.toString()));
            JSObject ret = new JSObject();
            ret.put("saved", records.length());
            ret.put("keyVersion", crypto.getActiveKeyVersion());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to encrypt/write records: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void getEncryptedRecords(PluginCall call) {
        try {
            JSONObject map = crypto.loadRecordsMap();
            JSArray list = new JSArray();
            Iterator<String> keys = map.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                list.put(map.get(k));
            }
            JSObject ret = new JSObject();
            ret.put("records", list);
            ret.put("keyVersion", crypto.getActiveKeyVersion());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to decrypt local records: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void removeEncryptedRecords(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids == null) {
            call.reject("ids array required");
            return;
        }
        try {
            crypto.removeRecordIds(new JSONArray(ids.toString()));
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to remove records: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void rotateLocalKey(PluginCall call) {
        try {
            int newVer = crypto.rotateKey();
            JSObject ret = new JSObject();
            ret.put("keyVersion", newVer);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Key rotation failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void purgeLocalIntelligence(PluginCall call) {
        try {
            WorkManager.getInstance(getContext()).cancelUniqueWork(WORK_NAME);
        } catch (Exception ignored) {
        }
        crypto.purgeAll();
        call.resolve();
    }

    // ── Layer-2 Outbox Staging & WorkManager Background Sync ─────────────────

    @PluginMethod
    public void stageEncryptedBatch(PluginCall call) {
        String batchId = call.getString("batchId");
        String envelopeJson = call.getString("envelopeJson");
        String ingestUrl = call.getString("ingestUrl", "");
        String authToken = call.getString("authToken", "");
        String deviceIntelligenceId = call.getString("deviceIntelligenceId", "");
        boolean wifiOnly = Boolean.TRUE.equals(call.getBoolean("wifiOnly", true));
        boolean requireCharging = Boolean.TRUE.equals(call.getBoolean("requireCharging", false));

        if (batchId == null || batchId.isEmpty() || envelopeJson == null || envelopeJson.isEmpty()) {
            call.reject("batchId and envelopeJson required");
            return;
        }

        try {
            // Store non-sensitive HTTPS URL + auth token encrypted under Layer-1 Keystore
            if (!ingestUrl.isEmpty() && !authToken.isEmpty()) {
                JSONObject cfg = new JSONObject();
                cfg.put("ingestUrl", ingestUrl);
                cfg.put("authToken", authToken);
                cfg.put("deviceIntelligenceId", deviceIntelligenceId);
                byte[] encCfg = crypto.encrypt(
                        cfg.toString().getBytes(StandardCharsets.UTF_8),
                        crypto.getActiveKeyVersion()
                );
                SparkleIntelligenceCrypto.writeAllBytesAtomic(
                        new File(crypto.getIntelDir(), "sync_config.enc"),
                        encCfg
                );
            }

            // Stage Layer-2 encrypted envelope inside private filesDir/sparkle_intel/outbox
            String safeBatchName = batchId.replaceAll("[^a-zA-Z0-9_-]", "");
            File batchFile = new File(crypto.getOutboxDir(), "batch_" + System.currentTimeMillis() + "_" + safeBatchName + ".json");
            SparkleIntelligenceCrypto.writeAllBytesAtomic(batchFile, envelopeJson.getBytes(StandardCharsets.UTF_8));

            Constraints constraints = new Constraints.Builder()
                    .setRequiredNetworkType(wifiOnly ? NetworkType.UNMETERED : NetworkType.CONNECTED)
                    .setRequiresBatteryNotLow(true)
                    .setRequiresCharging(requireCharging)
                    .build();

            OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(SparkleIntelligenceSyncWorker.class)
                    .setConstraints(constraints)
                    .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 5, TimeUnit.MINUTES)
                    .build();

            WorkManager.getInstance(getContext()).enqueueUniqueWork(
                    WORK_NAME,
                    ExistingWorkPolicy.REPLACE,
                    req
            );

            JSObject ret = new JSObject();
            ret.put("staged", true);
            ret.put("workEnqueued", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to stage encrypted batch: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void listStagedBatchIds(PluginCall call) {
        JSArray ids = new JSArray();
        File[] files = crypto.getOutboxDir().listFiles((d, name) -> name.startsWith("batch_") && name.endsWith(".json"));
        if (files != null) {
            for (File f : files) {
                try {
                    byte[] raw = SparkleIntelligenceCrypto.readAllBytes(f);
                    JSONObject obj = new JSONObject(new String(raw, StandardCharsets.UTF_8));
                    String id = obj.optString("batchId", "");
                    if (!id.isEmpty()) ids.put(id);
                } catch (Exception ignored) {
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("batchIds", ids);
        call.resolve(ret);
    }

    // ── Optional Opt-In Cross-App Usage Awareness ────────────────────────────

    private boolean isUsageAccessGranted() {
        try {
            Context ctx = getContext();
            AppOpsManager appOps = (AppOpsManager) ctx.getSystemService(Context.APP_OPS_SERVICE);
            if (appOps == null) return false;
            int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), ctx.getPackageName())
                    : appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), ctx.getPackageName());
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void hasUsageAccessPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", isUsageAccessGranted());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestUsageAccessPermission(PluginCall call) {
        try {
            Activity activity = getActivity();
            if (activity != null) {
                Intent intent = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
                activity.startActivity(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Unable to open Usage Access Settings: " + e.getMessage(), e);
        }
    }

    /**
     * Strictly aggregated non-app-identifying metrics. Never returns package names,
     * messages, screen contents, or per-app browsing histories.
     */
    @PluginMethod
    public void getAggregatedUsageSummary(PluginCall call) {
        if (!isUsageAccessGranted()) {
            JSObject ret = new JSObject();
            ret.put("granted", false);
            call.resolve(ret);
            return;
        }

        try {
            Context ctx = getContext();
            UsageStatsManager usm = (UsageStatsManager) ctx.getSystemService(Context.USAGE_STATS_SERVICE);
            if (usm == null) {
                call.reject("UsageStatsManager unavailable");
                return;
            }
            long end = System.currentTimeMillis();
            long start = end - 24L * 3600L * 1000L;
            List<UsageStats> stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, start, end);

            String myPkg = ctx.getPackageName();
            long totalOtherForegroundMs = 0L;
            long totalSparkleMs = 0L;
            int activeAppBuckets = 0;

            if (stats != null) {
                for (UsageStats us : stats) {
                    long fg = us.getTotalTimeInForeground();
                    if (fg <= 1000L) continue;
                    if (myPkg.equals(us.getPackageName())) {
                        totalSparkleMs += fg;
                    } else {
                        totalOtherForegroundMs += fg;
                        activeAppBuckets++;
                    }
                }
            }

            JSObject ret = new JSObject();
            ret.put("granted", true);
            ret.put("windowHours", 24);
            ret.put("nonSparkleForegroundMinutes", Math.round(totalOtherForegroundMs / 60_000f));
            ret.put("sparkleForegroundMinutes", Math.round(totalSparkleMs / 60_000f));
            ret.put("distinctActiveBuckets", activeAppBuckets);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Usage query failed: " + e.getMessage(), e);
        }
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        Context ctx = getContext();
        if (ctx != null) {
            if (contextReceiver != null) {
                try {
                    ctx.unregisterReceiver(contextReceiver);
                } catch (Exception ignored) {
                }
            }
            if (networkCallback != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                try {
                    ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
                    if (cm != null) cm.unregisterNetworkCallback(networkCallback);
                } catch (Exception ignored) {
                }
            }
        }
    }
}
