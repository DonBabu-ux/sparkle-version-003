import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Bell,
  Clock,
  MessageSquare,
  UserCheck,
  HeartHandshake,
  Sun,
  Compass,
  FileEdit,
  Award,
  Sparkles,
  Trash2,
  Send,
  Volume2,
  Image as ImageIcon,
  ShieldCheck,
} from 'lucide-react';
import { SettingCardGroup } from '../components/settings/SettingCardGroup';
import { SettingRow } from '../components/settings/SettingRow';
import { smartReminderService } from '../services/smartReminders/SmartReminderService';
import { DEFAULT_SEASONAL_SETTINGS } from '../services/smartReminders/SeasonalMomentsEngine';
import {
  sparkleNotificationSoundManager,
  type NotificationSoundPreferences,
} from '../services/SparkleNotificationSoundManager';
import type {
  ReminderCategory,
  ReminderFrequency,
  SeasonalCelebrationSettings,
  SmartReminderSettings,
} from '../types/smartReminders';
import { showSuccess, showInfo } from '../utils/toast';
import { Capacitor } from '@capacitor/core';

const FREQUENCY_OPTIONS: { value: ReminderFrequency; label: string; desc: string }[] = [
  { value: 'low', label: 'Gentle', desc: 'Up to 1/day' },
  { value: 'balanced', label: 'Balanced', desc: 'Up to 2/day' },
  { value: 'active', label: 'Active', desc: 'Up to 3/day' },
];

const CATEGORY_META: {
  key: ReminderCategory;
  title: string;
  description: string;
  icon: typeof MessageSquare;
}[] = [
  {
    key: 'unanswered_messages',
    title: 'Unanswered Messages',
    description: 'Gentle nudges when an unread conversation has been waiting (never shows message text)',
    icon: MessageSquare,
  },
  {
    key: 'incomplete_profile',
    title: 'Profile Completion',
    description: 'Helpful reminders if your avatar, bio, or campus details are still missing',
    icon: UserCheck,
  },
  {
    key: 'inactivity',
    title: 'Welcome Back & Check-ins',
    description: 'Thoughtful notes if you have been away from Sparkle for a few days',
    icon: HeartHandshake,
  },
  {
    key: 'greetings',
    title: 'Personal Greetings',
    description: 'Warm morning, weekend, and new-week wishes in your local timezone',
    icon: Sun,
  },
  {
    key: 'discovery',
    title: 'Discovery & Campus Tips',
    description: 'Occasional ideas to explore groups, marketplace, and trending moments',
    icon: Compass,
  },
  {
    key: 'unfinished_activity',
    title: 'Unfinished Drafts',
    description: 'Reminders when you have a saved story draft waiting on your device',
    icon: FileEdit,
  },
  {
    key: 'milestones',
    title: 'Milestones & Appreciation',
    description: 'Celebrate your journey and community presence on Sparkle',
    icon: Award,
  },
];

export default function SmartRemindersSettings() {
  const navigate = useNavigate();
  const [settings, setSettings] = useState<SmartReminderSettings>(() =>
    smartReminderService.getSettings()
  );
  const [pendingCount, setPendingCount] = useState<number>(
    () => smartReminderService.getScheduledReminders().length
  );
  const [soundPrefs, setSoundPrefs] = useState<NotificationSoundPreferences>(() =>
    sparkleNotificationSoundManager.getPreferences()
  );

  const applySoundUpdate = (patch: Partial<NotificationSoundPreferences>) => {
    const next = sparkleNotificationSoundManager.updatePreferences(patch);
    setSoundPrefs(next);
  };

  const applyUpdate = async (patch: Partial<SmartReminderSettings>) => {
    const next: SmartReminderSettings = {
      ...settings,
      ...patch,
      categories: {
        ...settings.categories,
        ...(patch.categories || {}),
      },
      quietHours: {
        ...settings.quietHours,
        ...(patch.quietHours || {}),
      },
    };
    setSettings(next);
    await smartReminderService.updateSettings(patch);
    setPendingCount(smartReminderService.getScheduledReminders().length);
  };

  const handleTestReminder = async () => {
    if (!Capacitor.isNativePlatform()) {
      showInfo('Local engagement notifications run natively on Android/iOS devices.');
      return;
    }
    await smartReminderService.sendTestReminder();
    showSuccess('Test reminder scheduled — it will arrive in 5 seconds!');
  };

  const handleClearPending = async () => {
    await smartReminderService.cancelAllSmartReminders();
    setPendingCount(0);
    showSuccess('All pending smart reminders cleared.');
  };

  return (
    <div className="min-h-dvh bg-[#fdf2f4] dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 pb-[calc(env(safe-area-inset-bottom)+6rem)] transition-colors">
      <main className="max-w-2xl mx-auto px-4 pt-[calc(var(--safe-area-inset-top)+1rem)] sm:pt-[calc(var(--safe-area-inset-top)+1.5rem)]">
        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <button
            onClick={() => navigate('/settings')}
            className="w-11 h-11 rounded-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex items-center justify-center text-slate-700 dark:text-zinc-300 hover:scale-105 active:scale-95 transition-all shadow-sm"
            aria-label="Back to Settings"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-zinc-100">
              Smart Reminders
            </h1>
            <p className="text-xs text-slate-500 dark:text-zinc-300">
              Offline-ready, personalised local check-ins
            </p>
          </div>
        </div>

        {/* Master Switch */}
        <SettingCardGroup title="General">
          <SettingRow
            icon={Bell}
            title="Enable Smart Reminders"
            description="Allow Sparkle to schedule thoughtful local check-ins, greetings, and draft reminders on this device"
            rightElement="toggle"
            toggleValue={settings.enabled}
            onToggleChange={(val) => applyUpdate({ enabled: val })}
          />
          <SettingRow
            icon={Sparkles}
            title="Scheduled on Device"
            description="Local reminders work even when you are offline"
            rightElement="badge"
            badgeText={`${pendingCount} pending`}
            badgeVariant={settings.enabled ? 'pink' : 'slate'}
          />
        </SettingCardGroup>

        {/* Frequency & Quiet Hours */}
        <SettingCardGroup title="Schedule & Quiet Hours">
          <div className="p-4 border-b border-slate-100 dark:border-zinc-800/80">
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                Daily Frequency Limit
              </span>
              <span className="text-xs text-slate-500 dark:text-zinc-400">
                Anti-spam protection
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {FREQUENCY_OPTIONS.map((opt) => {
                const active = settings.frequency === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={!settings.enabled}
                    onClick={() => applyUpdate({ frequency: opt.value })}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      active
                        ? 'bg-pink-500/10 border-[#ff1493] text-[#ff1493] dark:text-pink-400'
                        : 'bg-slate-50 dark:bg-zinc-900 border-slate-200 dark:border-zinc-800 text-slate-700 dark:text-zinc-300'
                    } ${!settings.enabled ? 'opacity-50 pointer-events-none' : ''}`}
                  >
                    <div className="text-xs font-bold">{opt.label}</div>
                    <div className="text-[11px] opacity-80">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <SettingRow
            icon={Clock}
            title="Quiet Hours"
            description="Pause local reminders overnight in your device timezone"
            rightElement="toggle"
            toggleValue={settings.quietHours.enabled}
            disabled={!settings.enabled}
            onToggleChange={(val) =>
              applyUpdate({ quietHours: { ...settings.quietHours, enabled: val } })
            }
          />

          {settings.quietHours.enabled && (
            <div className="px-4 pb-4 pt-1 flex items-center gap-3">
              <label className="flex-1">
                <span className="block text-[11px] font-medium text-slate-500 dark:text-zinc-400 mb-1">
                  Start (Local Time)
                </span>
                <input
                  type="time"
                  disabled={!settings.enabled}
                  value={settings.quietHours.start}
                  onChange={(e) =>
                    applyUpdate({
                      quietHours: { ...settings.quietHours, start: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-sm text-slate-900 dark:text-zinc-100"
                />
              </label>
              <label className="flex-1">
                <span className="block text-[11px] font-medium text-slate-500 dark:text-zinc-400 mb-1">
                  End (Local Time)
                </span>
                <input
                  type="time"
                  disabled={!settings.enabled}
                  value={settings.quietHours.end}
                  onChange={(e) =>
                    applyUpdate({
                      quietHours: { ...settings.quietHours, end: e.target.value },
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 text-sm text-slate-900 dark:text-zinc-100"
                />
              </label>
            </div>
          )}
        </SettingCardGroup>

        {/* Presence & Sound Reliability */}
        <SettingCardGroup title="Intelligent Presence & Sound">
          <SettingRow
            icon={Sparkles}
            title="Adaptive Presence Updates"
            description="Surface 1–2 relevant Sparkle highlights per 2-hour window when useful activity is waiting"
            rightElement="toggle"
            toggleValue={settings.presenceEnabled !== false}
            disabled={!settings.enabled}
            onToggleChange={(val) => applyUpdate({ presenceEnabled: val })}
          />
          <SettingRow
            icon={Volume2}
            title="Notification Sound"
            description="Play sound for eligible local reminders (device silent mode and DND always take priority)"
            rightElement="toggle"
            toggleValue={soundPrefs.soundEnabled}
            disabled={!settings.enabled}
            onToggleChange={(val) => applySoundUpdate({ soundEnabled: val })}
          />
          <SettingRow
            icon={Volume2}
            title="Custom Sparkle Sound"
            description="Use Sparkle's custom tone with automatic device-default fallback"
            rightElement="toggle"
            toggleValue={soundPrefs.useCustomSparkleSound}
            disabled={!settings.enabled || !soundPrefs.soundEnabled}
            onToggleChange={(val) => applySoundUpdate({ useCustomSparkleSound: val })}
          />
          <SettingRow
            icon={ImageIcon}
            title="Rich-Media Cards"
            description="Prepare offline visual cards when available (falls back to text-only if unavailable)"
            rightElement="toggle"
            toggleValue={settings.richMediaEnabled !== false}
            disabled={!settings.enabled}
            onToggleChange={(val) => applyUpdate({ richMediaEnabled: val })}
          />
          <SettingRow
            icon={ShieldCheck}
            title="Lock-Screen Previews"
            description="When off, lock screen displays a privacy-safe summary"
            rightElement="toggle"
            toggleValue={settings.lockScreenPreviews !== false}
            disabled={!settings.enabled}
            onToggleChange={(val) => applyUpdate({ lockScreenPreviews: val })}
          />
          <div className="px-4 py-3 border-t border-slate-100 dark:border-zinc-800/80 text-xs text-slate-500 dark:text-zinc-400 leading-relaxed">
            Sparkle uses its notification sound when available. If it cannot be used, your device&apos;s default notification sound is used. Your notification and silent-mode settings always take priority.
          </div>
        </SettingCardGroup>

        {/* Individual Categories */}
        <SettingCardGroup title="Reminder Categories">
          {CATEGORY_META.map((cat) => (
            <SettingRow
              key={cat.key}
              icon={cat.icon}
              title={cat.title}
              description={cat.description}
              rightElement="toggle"
              toggleValue={settings.categories[cat.key]}
              disabled={!settings.enabled}
              onToggleChange={(val) =>
                applyUpdate({
                  categories: { ...settings.categories, [cat.key]: val },
                })
              }
            />
          ))}
        </SettingCardGroup>

        {/* Seasonal & Celebrations */}
        <SettingCardGroup title="Seasonal & Celebrations">
          {(() => {
            const seasonal: SeasonalCelebrationSettings = {
              ...DEFAULT_SEASONAL_SETTINGS,
              ...(settings.seasonal || {}),
            };
            const updateSeasonal = (patch: Partial<SeasonalCelebrationSettings>) =>
              applyUpdate({ seasonal: { ...seasonal, ...patch } });

            return (
              <>
                <SettingRow
                  icon={Sparkles}
                  title="Enable Seasonal & Cultural Moments"
                  description="Celebrate Kenyan national holidays, seasonal events, and milestones"
                  rightElement="toggle"
                  toggleValue={seasonal.enabled}
                  disabled={!settings.enabled}
                  onToggleChange={(val) => void updateSeasonal({ enabled: val })}
                />
                <SettingRow
                  icon={Award}
                  title="Kenyan National Celebrations"
                  description="Jamhuri Day, Madaraka Day, Mashujaa Day & Labour Day"
                  rightElement="toggle"
                  toggleValue={seasonal.kenyanNational}
                  disabled={!settings.enabled || !seasonal.enabled}
                  onToggleChange={(val) => void updateSeasonal({ kenyanNational: val })}
                />
                <SettingRow
                  icon={Sparkles}
                  title="Christmas Celebrations"
                  description="Christmas Eve, Christmas Day & Boxing Day moments"
                  rightElement="toggle"
                  toggleValue={seasonal.christmas}
                  disabled={!settings.enabled || !seasonal.enabled}
                  onToggleChange={(val) => void updateSeasonal({ christmas: val })}
                />
                <SettingRow
                  icon={Clock}
                  title="New Year Celebrations"
                  description="New Year's Eve & New Year's Day greetings"
                  rightElement="toggle"
                  toggleValue={seasonal.newYear}
                  disabled={!settings.enabled || !seasonal.enabled}
                  onToggleChange={(val) => void updateSeasonal({ newYear: val })}
                />
                <SettingRow
                  icon={Clock}
                  title="Allow Midnight New Year Alert"
                  description="Only schedules 00:00 New Year greeting when explicitly enabled"
                  rightElement="toggle"
                  toggleValue={seasonal.allowMidnight}
                  disabled={!settings.enabled || !seasonal.enabled || !seasonal.newYear}
                  onToggleChange={(val) => void updateSeasonal({ allowMidnight: val })}
                />
                <SettingRow
                  icon={HeartHandshake}
                  title="Kenyan Cultural Moments"
                  description="Community festivals, heritage, creative & sports celebrations"
                  rightElement="toggle"
                  toggleValue={seasonal.culturalMoments}
                  disabled={!settings.enabled || !seasonal.enabled}
                  onToggleChange={(val) => void updateSeasonal({ culturalMoments: val })}
                />
                <SettingRow
                  icon={Sun}
                  title="Religious Celebrations (Optional)"
                  description="Eid, Ramadan, Good Friday & Easter greetings (explicit opt-in only)"
                  rightElement="toggle"
                  toggleValue={seasonal.religiousCelebrations}
                  disabled={!settings.enabled || !seasonal.enabled}
                  onToggleChange={(val) => void updateSeasonal({ religiousCelebrations: val })}
                />
                <SettingRow
                  icon={Compass}
                  title="International Occasions"
                  description="Women's Day, Youth Day, Environment Day & Valentine's Day"
                  rightElement="toggle"
                  toggleValue={seasonal.internationalCelebrations}
                  disabled={!settings.enabled || !seasonal.enabled}
                  onToggleChange={(val) => void updateSeasonal({ internationalCelebrations: val })}
                />
                <SettingRow
                  icon={Bell}
                  title="Rich Images on Celebration Cards"
                  description={seasonal.mediaMode === 'rich_images' ? 'Local cached artwork enabled' : 'Text-only notifications'}
                  rightElement="toggle"
                  toggleValue={seasonal.mediaMode === 'rich_images'}
                  disabled={!settings.enabled || !seasonal.enabled}
                  onToggleChange={(val) => void updateSeasonal({ mediaMode: val ? 'rich_images' : 'text_only' })}
                />
                <SettingRow
                  icon={Bell}
                  title="Show Rich Media on Lock Screen"
                  description="When off, lock screen shows a private redacted summary"
                  rightElement="toggle"
                  toggleValue={seasonal.lockScreenMedia}
                  disabled={!settings.enabled || !seasonal.enabled}
                  onToggleChange={(val) => void updateSeasonal({ lockScreenMedia: val })}
                />
                <div className="px-4 py-3 border-t border-slate-100 dark:border-zinc-800 flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-700 dark:text-zinc-200">Celebration Language</span>
                  <div className="flex gap-1.5">
                    {(['en', 'sw'] as const).map((lang) => (
                      <button
                        key={lang}
                        type="button"
                        disabled={!settings.enabled || !seasonal.enabled}
                        onClick={() => void updateSeasonal({ language: lang })}
                        className={`px-3 py-1 rounded-lg text-xs font-bold ${
                          seasonal.language === lang
                            ? 'bg-[#ff1493] text-white'
                            : 'bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300'
                        }`}
                      >
                        {lang === 'en' ? 'English' : 'Kiswahili'}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            );
          })()}
        </SettingCardGroup>

        {/* Diagnostics & Controls */}
        <SettingCardGroup title="Controls">
          <SettingRow
            icon={Send}
            title="Preview a Smart Reminder"
            description="Schedules a sample local notification in 5 seconds (native app)"
            rightElement="chevron"
            disabled={!settings.enabled}
            onClick={handleTestReminder}
          />
          <SettingRow
            icon={Trash2}
            title="Clear Pending Reminders"
            description="Cancel all locally queued engagement reminders on this device"
            rightElement="chevron"
            onClick={handleClearPending}
          />
        </SettingCardGroup>
      </main>
    </div>
  );
}
