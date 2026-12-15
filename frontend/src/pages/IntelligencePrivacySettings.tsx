import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Shield,
  Lock,
  Sparkles,
  Wifi,
  Smartphone,
  KeyRound,
  RefreshCw,
  Trash2,
  Eye,
  Info,
  X,
} from 'lucide-react';
import { SettingCardGroup } from '../components/settings/SettingCardGroup';
import { SettingRow } from '../components/settings/SettingRow';
import {
  secureEventQueue,
  localEncryptionService,
  localBehaviourEngine,
  predictiveBehaviourEngine,
  backgroundSyncManager,
  optionalUsageAwarenessService,
  identityManager,
  deviceContextService,
} from '../services/intelligence';
import { useUserStore } from '../store/userStore';
import api from '../api/api';
import { confirmDialog } from '../store/dialogStore';
import { showSuccess, showInfo, showError } from '../utils/toast';
import { Capacitor } from '@capacitor/core';
import type { IntelligencePrivacySettings, PredictionSnapshot, UsageAwarenessSummary } from '../types/intelligence';

export default function IntelligencePrivacySettingsPage() {
  const navigate = useNavigate();
  const user = useUserStore((s) => s.user);
  const userId = user?.user_id || user?.id || null;

  const [settings, setSettings] = useState<IntelligencePrivacySettings>(() =>
    secureEventQueue.getPrivacySettings()
  );
  const [predictions, setPredictions] = useState<PredictionSnapshot>(() =>
    predictiveBehaviourEngine.computePredictions()
  );
  const [pendingEvents, setPendingEvents] = useState<number>(0);
  const [keyVersion, setKeyVersion] = useState<number>(() => localEncryptionService.getKeyVersion());
  const [usageGranted, setUsageGranted] = useState<boolean>(false);
  const [usageSummary, setUsageSummary] = useState<UsageAwarenessSummary | null>(() =>
    optionalUsageAwarenessService.getCachedSummary()
  );
  const [showInspector, setShowInspector] = useState(false);
  const [showLearnMoreModal, setShowLearnMoreModal] = useState(false);

  const refreshDiagnostics = async () => {
    setPendingEvents(await secureEventQueue.getPendingCount());
    setKeyVersion(localEncryptionService.getKeyVersion());
    setPredictions(predictiveBehaviourEngine.computePredictions());
    const hasPerm = await optionalUsageAwarenessService.hasPermission();
    setUsageGranted(hasPerm);
    if (hasPerm && settings.usageAwarenessOptIn) {
      const sum = await optionalUsageAwarenessService.refreshLocalSummary(true);
      setUsageSummary(sum);
    }
  };

  useEffect(() => {
    void refreshDiagnostics();
  }, []);

  const updateSetting = async (patch: Partial<IntelligencePrivacySettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    secureEventQueue.updatePrivacySettings(patch);
    try {
      await api.put('/intelligence/privacy', next);
    } catch {
      // Offline-first: local settings remain authoritative immediately
    }
  };

  const handleToggleUsageAwareness = async (enable: boolean) => {
    await updateSetting({ usageAwarenessOptIn: enable });
    if (enable && Capacitor.isNativePlatform()) {
      const granted = await optionalUsageAwarenessService.hasPermission();
      if (!granted) {
        await optionalUsageAwarenessService.requestPermission();
        showInfo('Grant Usage Access in Android Settings if you wish to enable aggregate usage awareness.');
      } else {
        const sum = await optionalUsageAwarenessService.refreshLocalSummary(true);
        setUsageSummary(sum);
      }
    } else if (!enable) {
      optionalUsageAwarenessService.deleteLocalUsageData();
      setUsageSummary(null);
      showSuccess('Local usage awareness data deleted.');
    }
  };

  const handleRotateLocalKey = async () => {
    try {
      const nextVer = await localEncryptionService.rotateLocalKey();
      setKeyVersion(nextVer);
      showSuccess(`Rotated local encryption key to v${nextVer}`);
    } catch {
      showError('Could not rotate local key');
    }
  };

  const handleResetPersonalization = async () => {
    if (!(await confirmDialog('Reset your local personalised recommendations and predictive model?'))) return;
    const uii = identityManager.getUserIntelligenceId(userId);
    await localBehaviourEngine.reset(uii);
    setPredictions(predictiveBehaviourEngine.computePredictions());
    showSuccess('Local personalisation model reset.');
  };

  const handleEraseAllIntelligence = async () => {
    if (
      !(await confirmDialog(
        'Permanently erase your encrypted intelligence records on this device and withdraw intelligence consent?'
      ))
    ) {
      return;
    }
    await secureEventQueue.clearAll();
    optionalUsageAwarenessService.deleteLocalUsageData();
    const uii = identityManager.getUserIntelligenceId(userId);
    await localBehaviourEngine.reset(uii);
    identityManager.resetIdentityForAccount(userId);
    await updateSetting({
      analyticsEnabled: false,
      personalizationEnabled: false,
      crossDeviceSyncEnabled: false,
      usageAwarenessOptIn: false,
    });
    try {
      await api.delete('/intelligence/erase');
    } catch {
      // queued erasure offline will remain disabled
    }
    setPendingEvents(0);
    showSuccess('All intelligence records erased and identity reset.');
  };

  const handleSyncNow = async () => {
    const res = await backgroundSyncManager.maybeSyncOpportunistically(true);
    await refreshDiagnostics();
    showInfo(`Sync result: ${res.reason} (${res.synced} uploaded)`);
  };

  const ctx = deviceContextService.getSnapshot();

  return (
    <div className="min-h-dvh bg-[#fdf2f4] dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 pb-[calc(env(safe-area-inset-bottom)+6rem)]">
      <main className="max-w-2xl mx-auto px-4 pt-[calc(var(--safe-area-inset-top)+1rem)] sm:pt-6">
        <div className="flex items-center gap-3 mb-6">
          <button
            onClick={() => navigate('/settings')}
            className="w-11 h-11 rounded-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex items-center justify-center"
            aria-label="Back to Settings"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Intelligence & Privacy</h1>
            <p className="text-xs text-slate-500 dark:text-zinc-300">
              Local-first encrypted analytics, predictions & transparency controls
            </p>
          </div>
        </div>

        {/* Compact Privacy Summary + Learn More Trigger */}
        <div className="mb-5 px-4 py-3 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 text-xs text-slate-600 dark:text-zinc-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Info className="w-4 h-4 text-[#ff1493] shrink-0" />
            <span className="truncate">
              Behavioural events are encrypted locally before any sync; private messages are never read.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowLearnMoreModal(true)}
            className="text-[#ff1493] font-bold whitespace-nowrap hover:underline shrink-0"
          >
            Learn more
          </button>
        </div>

        <SettingCardGroup title="Collection & Synchronisation Controls">
          <SettingRow
            icon={Shield}
            title="Local Behavioural Intelligence"
            description="Store encrypted session, navigation, and interaction events locally to power adaptive experiences"
            rightElement="toggle"
            toggleValue={settings.analyticsEnabled}
            onToggleChange={(val) => void updateSetting({ analyticsEnabled: val })}
          />
          <SettingRow
            icon={Sparkles}
            title="On-Device Personalised Recommendations"
            description="Use local predictions for feed ranking, prefetching, and Smart Reminder timing"
            rightElement="toggle"
            toggleValue={settings.personalizationEnabled}
            onToggleChange={(val) => void updateSetting({ personalizationEnabled: val })}
          />
          <SettingRow
            icon={Lock}
            title="Encrypted Background Admin Sync"
            description="Allow sealed batches to sync when on Wi-Fi/charging to improve Sparkle features and stability"
            rightElement="toggle"
            toggleValue={settings.crossDeviceSyncEnabled}
            disabled={!settings.analyticsEnabled}
            onToggleChange={(val) => void updateSetting({ crossDeviceSyncEnabled: val })}
          />
          <SettingRow
            icon={Wifi}
            title="Allow Conservative Mobile Data Sync"
            description="Permit small encrypted batches over cellular data only while charging (never infers data balance)"
            rightElement="toggle"
            toggleValue={settings.allowMobileDataSync}
            disabled={!settings.analyticsEnabled || !settings.crossDeviceSyncEnabled}
            onToggleChange={(val) => void updateSetting({ allowMobileDataSync: val })}
          />
        </SettingCardGroup>

        <SettingCardGroup title="Optional Cross-App Usage Awareness (Strict Opt-In)">
          <SettingRow
            icon={Smartphone}
            title="Notification & Device-Context Analytics (Opt-In)"
            description="Records coarse notification volume tier (Muted/Low/Med/High), audio output category (Bluetooth/Wired/Speaker), and network type only when a notification is posted or tapped. Never reads message contents, Bluetooth MACs, Wi-Fi SSIDs, GPS, or microphone audio. Declining never restricts messaging or account access."
            rightElement="toggle"
            toggleValue={Boolean(settings.deviceContextEnabled)}
            disabled={!settings.analyticsEnabled}
            onToggleChange={(val) => void updateSetting({ deviceContextEnabled: val })}
          />
          <SettingRow
            icon={Smartphone}
            title="Enable Usage Awareness"
            description="Reads only aggregate screen duration outside Sparkle via Android Usage Access. Kept strictly on this device; never accesses other apps' messages, contents, or app lists."
            rightElement="toggle"
            toggleValue={settings.usageAwarenessOptIn}
            onToggleChange={(val) => void handleToggleUsageAwareness(val)}
          />
          {settings.usageAwarenessOptIn && (
            <SettingRow
              icon={Info}
              title="Usage Access Status"
              description={
                usageSummary
                  ? `Last 24h: ${usageSummary.sparkleForegroundMinutes}m Sparkle · ${usageSummary.nonSparkleForegroundMinutes}m other active time (${usageSummary.distinctActiveBuckets} buckets)`
                  : usageGranted
                  ? 'Permission granted (summary updates locally on device)'
                  : 'Android Usage Access permission not granted yet'
              }
              rightElement="badge"
              badgeText={usageGranted ? 'GRANTED' : 'GRANT'}
              badgeVariant={usageGranted ? 'green' : 'amber'}
              onClick={() => void optionalUsageAwarenessService.requestPermission()}
            />
          )}
        </SettingCardGroup>

        <SettingCardGroup title="Local Encryption & Transparency">
          <SettingRow
            icon={KeyRound}
            title="Local Encryption Key Version"
            description={`AES-256-GCM · Queued encrypted records: ${pendingEvents} · Device transport: ${ctx.networkTransport}`}
            rightElement="badge"
            badgeText={`KEY v${keyVersion} · ROTATE`}
            badgeVariant="pink"
            onClick={() => void handleRotateLocalKey()}
          />
          <SettingRow
            icon={Eye}
            title="View Collected Categories & Predictions"
            description="Inspect your current probabilistic model on this device"
            rightElement="chevron"
            onClick={() => setShowInspector((v) => !v)}
          />
          <SettingRow
            icon={RefreshCw}
            title="Run Opportunistic Sync Check Now"
            description="Evaluate battery/network policy and upload sealed batch if eligible"
            rightElement="chevron"
            onClick={() => void handleSyncNow()}
          />
        </SettingCardGroup>

        {showInspector && (
          <div className="mb-6 p-4 rounded-2xl bg-slate-900 text-emerald-300 text-xs overflow-x-auto">
            <p className="font-bold text-white mb-2">
              On-Device Probabilistic Model (Confidence: {Math.round(predictions.confidence * 100)}%)
            </p>
            <pre>{JSON.stringify(predictions, null, 2)}</pre>
          </div>
        )}

        <SettingCardGroup title="Data Reset & Erasure">
          <SettingRow
            icon={RefreshCw}
            title="Reset Personalised Recommendations"
            description="Clear local behavioural weights and reset predictions to baseline defaults"
            rightElement="chevron"
            onClick={() => void handleResetPersonalization()}
          />
          <SettingRow
            icon={Trash2}
            title="Delete Intelligence Data & Withdraw Consent"
            description="Securely wipe encrypted device store, local keys, and server-side intelligence records"
            rightElement="chevron"
            onClick={() => void handleEraseAllIntelligence()}
          />
        </SettingCardGroup>
      </main>

      {/* Full-Page Learn More Modal */}
      {showLearnMoreModal && (
        <div
          className="fixed inset-0 z-50 bg-[#fdf2f4] dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="How Sparkle protects your behavioural data"
        >
          <div className="max-w-2xl mx-auto px-4 pt-[calc(var(--safe-area-inset-top)+1rem)] pb-[calc(env(safe-area-inset-bottom)+3rem)]">
            <div className="flex items-center justify-between gap-3 mb-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-pink-500/10 flex items-center justify-center">
                  <Shield className="w-5 h-5 text-[#ff1493]" />
                </div>
                <div>
                  <h2 className="text-lg font-bold tracking-tight">Intelligence &amp; Privacy</h2>
                  <p className="text-xs text-slate-500 dark:text-zinc-400">
                    Local-first encrypted analytics, predictions &amp; transparency controls
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowLearnMoreModal(false)}
                className="w-10 h-10 rounded-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex items-center justify-center"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 space-y-2">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Info className="w-4 h-4 text-[#ff1493]" />
                  How Sparkle protects your behavioural data
                </h3>
                <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                  Detailed interaction events are encrypted locally on your device using Android Keystore / Web Crypto (AES-256-GCM) before any background sync. When enabled, encrypted batches are sealed for Sparkle’s authorised administrative analytics service so only authorised analytics infrastructure can decrypt aggregate insights — ordinary database admins and messaging systems cannot read them, and private message text is never collected.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 space-y-2">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#ff1493]" />
                  Local-First Cryptographic Protection
                </h3>
                <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                  Events are encrypted on-device before entering the sync queue, then wrapped with an administrative RSA-4096 public recipient key. Private decryption keys never live on your device or inside normal app APIs.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 space-y-2">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#ff1493]" />
                  What Is Never Collected
                </h3>
                <ul className="text-xs text-slate-600 dark:text-zinc-300 space-y-1.5 list-disc pl-4">
                  <li>Private message contents, chat media, or contact books.</li>
                  <li>Contents or titles of other apps on your device.</li>
                  <li>Device or battery state is never used to infer wealth or alter prices.</li>
                </ul>
              </div>

              <button
                type="button"
                onClick={() => setShowLearnMoreModal(false)}
                className="w-full py-3 rounded-2xl bg-[#ff1493] text-white text-sm font-bold"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
