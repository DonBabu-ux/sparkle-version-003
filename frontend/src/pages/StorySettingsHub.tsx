import { useEffect, useState, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Globe,
  Users,
  Heart,
  Lock,
  EyeOff,
  MessageCircle,
  Share2,
  Archive,
  Bell,
  Camera,
  VolumeX,
  UserPlus,
  Search,
  X,
  Trash2,
  RotateCcw,
  ChevronRight,
} from 'lucide-react';
import { SettingCardGroup } from '../components/settings/SettingCardGroup';
import { SettingRow } from '../components/settings/SettingRow';
import Spinner from '../components/ui/Spinner';
import { showError, showSuccess } from '../utils/toast';
import { getAvatarUrl } from '../utils/imageUtils';
import api from '../api/api';
import {
  storySettingsApi,
  AUDIENCE_LABELS,
  type StorySettings,
  type StoryAudienceType,
  type StoryReplyPolicy,
  type AudienceListType,
  type AudienceMemberRow,
} from '../services/storySettingsApi';

type HubSection =
  | 'root'
  | 'privacy'
  | 'replies'
  | 'sharing'
  | 'archive'
  | 'notifications'
  | 'creation'
  | 'muted'
  | 'hidden';

const LIST_TITLES: Record<AudienceListType, string> = {
  close_friends: 'Close Friends',
  custom: 'Custom Audience',
  only_share_with: 'Only Share With',
  hidden: 'Hide Story From',
  muted: 'Muted Story Accounts',
};

export default function StorySettingsHub() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSection = (searchParams.get('section') as HubSection) || 'root';

  const [section, setSection] = useState<HubSection>(initialSection);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [settings, setSettings] = useState<StorySettings | null>(null);

  // Audience list editor modal
  const [activeListType, setActiveListType] = useState<AudienceListType | null>(null);
  const [listMembers, setListMembers] = useState<AudienceMemberRow[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<AudienceMemberRow[]>([]);

  // Inline Muted / Hidden / Archive lists
  const [mutedRows, setMutedRows] = useState<AudienceMemberRow[]>([]);
  const [hiddenRows, setHiddenRows] = useState<AudienceMemberRow[]>([]);
  const [archiveRows, setArchiveRows] = useState<Array<{ story_id: string; media_url: string; media_type: string; caption?: string; created_at: string }>>([]);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    try {
      const s = await storySettingsApi.getSettings();
      setSettings(s);
    } catch {
      showError('Could not load story settings');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const openSection = (next: HubSection) => {
    setSection(next);
    if (next === 'root') setSearchParams({});
    else setSearchParams({ section: next });
  };

  useEffect(() => {
    if (section === 'muted') {
      void storySettingsApi.listMembers('muted').then(setMutedRows).catch(() => {});
    } else if (section === 'hidden') {
      void storySettingsApi.listMembers('hidden').then(setHiddenRows).catch(() => {});
    } else if (section === 'archive') {
      void api
        .get('/stories/archive')
        .then((res) => setArchiveRows(res.data?.stories || []))
        .catch(() => {});
    }
  }, [section]);

  const applyPatch = async (patch: Partial<StorySettings>) => {
    if (!settings) return;
    const prev = settings;
    const optimistic: StorySettings = {
      ...settings,
      ...patch,
      notification_preferences: {
        ...settings.notification_preferences,
        ...(patch.notification_preferences || {}),
      },
      creation_preferences: {
        ...settings.creation_preferences,
        ...(patch.creation_preferences || {}),
      },
    };
    setSettings(optimistic);
    setSaving(true);
    try {
      const saved = await storySettingsApi.updateSettings(patch);
      setSettings(saved);
    } catch {
      setSettings(prev);
      showError('Failed to save story preference — reverted');
    } finally {
      setSaving(false);
    }
  };

  const openListManager = async (type: AudienceListType) => {
    setActiveListType(type);
    setListLoading(true);
    setSearchQuery('');
    setSearchResults([]);
    try {
      const rows = await storySettingsApi.listMembers(type);
      setListMembers(rows);
    } catch {
      showError('Could not load audience list');
    } finally {
      setListLoading(false);
    }
  };

  useEffect(() => {
    if (!activeListType || searchQuery.trim().length < 1) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(() => {
      void storySettingsApi.searchUsers(searchQuery).then(setSearchResults).catch(() => {});
    }, 220);
    return () => clearTimeout(timer);
  }, [activeListType, searchQuery]);

  const toggleListMember = async (member: AudienceMemberRow) => {
    if (!activeListType) return;
    const exists = listMembers.some((m) => m.user_id === member.user_id);
    try {
      if (exists) {
        await storySettingsApi.removeMember(activeListType, member.user_id);
        setListMembers((prev) => prev.filter((m) => m.user_id !== member.user_id));
      } else {
        await storySettingsApi.addMember(activeListType, member.user_id);
        setListMembers((prev) => [...prev, member]);
      }
      const fresh = await storySettingsApi.getSettings();
      setSettings(fresh);
    } catch {
      showError('Could not update audience member');
    }
  };

  const handleBack = () => {
    if (section !== 'root') {
      openSection('root');
    } else {
      navigate(-1);
    }
  };

  if (loading || !settings) {
    return (
      <div className="min-h-dvh bg-[#fdf2f4] dark:bg-zinc-950 flex items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#fdf2f4] dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 pb-[calc(env(safe-area-inset-bottom)+5rem)]">
      <main className="max-w-2xl mx-auto px-4 pt-[calc(var(--safe-area-inset-top)+1rem)] sm:pt-6">
        <div className="flex items-center justify-between gap-3 mb-6">
          <div className="flex items-center gap-3">
            <button
              onClick={handleBack}
              className="w-10 h-10 rounded-full bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-800 flex items-center justify-center"
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div>
              <h1 className="text-xl font-bold tracking-tight">
                {section === 'root' ? 'Stories & Status' : {
                  privacy: 'Privacy & Audience',
                  replies: 'Replies & Reactions',
                  sharing: 'Sharing & Mentions',
                  archive: 'Archive & Saving',
                  notifications: 'Story Notifications',
                  creation: 'Camera & Upload Preferences',
                  muted: 'Muted Stories',
                  hidden: 'Hidden Audience',
                }[section]}
              </h1>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                {saving ? 'Saving changes...' : 'Applied across future Stories & existing permissions'}
              </p>
            </div>
          </div>
        </div>

        {section === 'root' && (
          <>
            <SettingCardGroup title="Stories & Status">
              <SettingRow
                icon={Globe}
                title="Privacy & Audience"
                description={`Default: ${AUDIENCE_LABELS[settings.default_audience]} · ${settings.counts?.close_friends ?? 0} Close Friends`}
                rightElement="chevron"
                onClick={() => openSection('privacy')}
              />
              <SettingRow
                icon={MessageCircle}
                title="Replies & Reactions"
                description={`Replies: ${settings.reply_policy} · Reactions ${settings.allow_reactions ? 'On' : 'Off'}`}
                rightElement="chevron"
                onClick={() => openSection('replies')}
              />
              <SettingRow
                icon={Share2}
                title="Sharing & Mentions"
                description={`Story sharing ${settings.allow_sharing ? 'allowed' : 'off'} · Mentions ${settings.allow_mentions ? 'allowed' : 'off'}`}
                rightElement="chevron"
                onClick={() => openSection('sharing')}
              />
              <SettingRow
                icon={Archive}
                title="Archive & Saving"
                description={`Archive ${settings.save_to_archive ? 'On' : 'Off'} · Device auto-save ${settings.auto_save_device ? 'On' : 'Off'}`}
                rightElement="chevron"
                onClick={() => openSection('archive')}
              />
              <SettingRow
                icon={Bell}
                title="Story Notifications"
                description="Control alerts for new Stories, Close Friends, replies & reactions"
                rightElement="chevron"
                onClick={() => openSection('notifications')}
              />
              <SettingRow
                icon={Camera}
                title="Camera & Upload Preferences"
                description={`Quality: ${settings.creation_preferences.video_quality} · Wi-Fi only ${settings.creation_preferences.upload_wifi_only ? 'On' : 'Off'}`}
                rightElement="chevron"
                onClick={() => openSection('creation')}
              />
              <SettingRow
                icon={VolumeX}
                title="Muted Stories"
                description={`${settings.counts?.muted_accounts ?? 0} muted account(s)`}
                rightElement="chevron"
                onClick={() => openSection('muted')}
              />
              <SettingRow
                icon={EyeOff}
                title="Hidden Audience"
                description={`${settings.counts?.hidden_from ?? 0} excluded user(s)`}
                rightElement="chevron"
                onClick={() => openSection('hidden')}
              />
            </SettingCardGroup>
          </>
        )}

        {section === 'privacy' && (
          <div className="space-y-4">
            {settings.account_is_private && (
              <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-700 dark:text-amber-300">
                Your account is Private. Even when "Everyone" is selected, only approved followers can view your Stories.
              </div>
            )}
            <SettingCardGroup title="Default Story Audience">
              {(
                [
                  { id: 'public', label: 'Everyone', desc: 'Anyone allowed by your account privacy rules', icon: Globe },
                  { id: 'followers', label: 'Followers', desc: 'Only accounts that follow you', icon: Users },
                  { id: 'close_friends', label: 'Close Friends', desc: `${settings.counts?.close_friends ?? 0} selected friend(s)`, icon: Heart },
                  { id: 'custom', label: 'Custom Audience', desc: `${settings.counts?.custom_audience ?? 0} selected user(s)`, icon: UserPlus },
                  { id: 'only_share_with', label: 'Only Share With', desc: `${settings.counts?.only_share_with ?? 0} specific user(s)`, icon: Users },
                  { id: 'only_me', label: 'Only Me', desc: 'Private draft-like visibility (only you)', icon: Lock },
                ] as Array<{ id: StoryAudienceType; label: string; desc: string; icon: typeof Globe }>
              ).map((opt) => (
                <SettingRow
                  key={opt.id}
                  icon={opt.icon}
                  title={opt.label}
                  description={opt.desc}
                  rightElement="badge"
                  badgeText={settings.default_audience === opt.id ? 'ACTIVE' : 'SELECT'}
                  badgeVariant={settings.default_audience === opt.id ? 'pink' : undefined}
                  onClick={() => void applyPatch({ default_audience: opt.id })}
                />
              ))}
            </SettingCardGroup>

            <SettingCardGroup title="Manage Audience Lists">
              <SettingRow
                icon={Heart}
                title="Close Friends List"
                description={`${settings.counts?.close_friends ?? 0} member(s)`}
                rightElement="chevron"
                onClick={() => void openListManager('close_friends')}
              />
              <SettingRow
                icon={UserPlus}
                title="Custom Audience Members"
                description={`${settings.counts?.custom_audience ?? 0} member(s)`}
                rightElement="chevron"
                onClick={() => void openListManager('custom')}
              />
              <SettingRow
                icon={Users}
                title="Only Share With List"
                description={`${settings.counts?.only_share_with ?? 0} member(s)`}
                rightElement="chevron"
                onClick={() => void openListManager('only_share_with')}
              />
              <SettingRow
                icon={EyeOff}
                title="Hide Story From"
                description={`${settings.counts?.hidden_from ?? 0} excluded user(s)`}
                rightElement="chevron"
                onClick={() => void openListManager('hidden')}
              />
            </SettingCardGroup>
          </div>
        )}

        {section === 'replies' && (
          <div className="space-y-4">
            <SettingCardGroup title="Who Can Reply to Your Stories">
              {(
                [
                  { id: 'everyone', label: 'Everyone in Story Audience', desc: 'Anyone who can view the Story can reply' },
                  { id: 'followers', label: 'Followers Only', desc: 'Only followers in the audience can reply' },
                  { id: 'close_friends', label: 'Close Friends Only', desc: 'Only Close Friends can reply' },
                  { id: 'off', label: 'Turn Off Replies', desc: 'Disable text replies without blocking reactions or sharing' },
                ] as Array<{ id: StoryReplyPolicy; label: string; desc: string }>
              ).map((opt) => (
                <SettingRow
                  key={opt.id}
                  icon={MessageCircle}
                  title={opt.label}
                  description={opt.desc}
                  rightElement="badge"
                  badgeText={settings.reply_policy === opt.id ? 'ACTIVE' : 'SELECT'}
                  badgeVariant={settings.reply_policy === opt.id ? 'pink' : undefined}
                  onClick={() => void applyPatch({ reply_policy: opt.id })}
                />
              ))}
            </SettingCardGroup>

            <SettingCardGroup title="Reactions & Likes">
              <SettingRow
                icon={Heart}
                title="Allow Emoji Reactions"
                description="Viewers can send quick emoji reactions on your Stories"
                rightElement="toggle"
                toggleValue={settings.allow_reactions}
                onToggleChange={(v) => void applyPatch({ allow_reactions: v })}
              />
              <SettingRow
                icon={Heart}
                title="Allow Story Likes"
                description="Viewers can tap heart/like on your Stories"
                rightElement="toggle"
                toggleValue={settings.allow_likes}
                onToggleChange={(v) => void applyPatch({ allow_likes: v })}
              />
            </SettingCardGroup>
          </div>
        )}

        {section === 'sharing' && (
          <SettingCardGroup title="Sharing & Mention Permissions">
            <SettingRow
              icon={Share2}
              title="Allow Others to Share My Stories"
              description="Permit viewers to share your Stories where audience allows"
              rightElement="toggle"
              toggleValue={settings.allow_sharing}
              onToggleChange={(v) => void applyPatch({ allow_sharing: v })}
            />
            <SettingRow
              icon={RotateCcw}
              title="Allow Resharing to Stories"
              description="Permit others to reshare your Story into theirs"
              rightElement="toggle"
              toggleValue={settings.allow_resharing}
              onToggleChange={(v) => void applyPatch({ allow_resharing: v })}
            />
            <SettingRow
              icon={MessageCircle}
              title="Allow Sharing in Sparkle Messages"
              description="Let viewers forward Stories in direct chats"
              rightElement="toggle"
              toggleValue={settings.allow_message_sharing}
              onToggleChange={(v) => void applyPatch({ allow_message_sharing: v })}
            />
            <SettingRow
              icon={Globe}
              title="Allow External Sharing"
              description="Permit external share sheet / link copying for public Stories"
              rightElement="toggle"
              toggleValue={settings.allow_external_sharing}
              onToggleChange={(v) => void applyPatch({ allow_external_sharing: v })}
            />
            <SettingRow
              icon={UserPlus}
              title="Allow Mentions"
              description="Allow @mentions in Story creation and replies"
              rightElement="toggle"
              toggleValue={settings.allow_mentions}
              onToggleChange={(v) => void applyPatch({ allow_mentions: v })}
            />
            <SettingRow
              icon={Share2}
              title="Allow Mention Resharing"
              description="People you mention can reshare that Story to their own Story"
              rightElement="toggle"
              toggleValue={settings.allow_mention_resharing}
              onToggleChange={(v) => void applyPatch({ allow_mention_resharing: v })}
            />
          </SettingCardGroup>
        )}

        {section === 'archive' && (
          <div className="space-y-4">
            <SettingCardGroup title="Storage & Expiry Behaviour">
              <SettingRow
                icon={Archive}
                title="Save Stories to Sparkle Archive"
                description="Automatically keep expired Stories in your private Sparkle archive"
                rightElement="toggle"
                toggleValue={settings.save_to_archive}
                onToggleChange={(v) => void applyPatch({ save_to_archive: v })}
              />
              <SettingRow
                icon={Camera}
                title="Auto-Save Original Media to Device"
                description="Download a copy to your device gallery when publishing"
                rightElement="toggle"
                toggleValue={settings.auto_save_device}
                onToggleChange={(v) => void applyPatch({ auto_save_device: v })}
              />
              <SettingRow
                icon={EyeOff}
                title="Hide My View Status Where Permitted"
                description="Limit viewer analytics visibility when supported"
                rightElement="toggle"
                toggleValue={settings.hide_view_status}
                onToggleChange={(v) => void applyPatch({ hide_view_status: v })}
              />
            </SettingCardGroup>

            <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold">Your Story Archive ({archiveRows.length})</h2>
                <span className="text-[11px] text-slate-500">Private to you</span>
              </div>
              {archiveRows.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No archived Stories yet.</p>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {archiveRows.map((a) => (
                    <div key={a.story_id} className="relative rounded-xl overflow-hidden bg-zinc-900 aspect-[9/14] group">
                      {a.media_url && a.media_url !== 'text' ? (
                        <img src={a.media_url} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center p-2 text-[10px] text-white text-center">
                          {a.caption || 'Text Story'}
                        </div>
                      )}
                      <div className="absolute inset-x-0 bottom-0 p-1.5 bg-black/70 flex items-center justify-between gap-1">
                        <button
                          onClick={async () => {
                            await storySettingsApi.restoreArchivedStory(a.story_id);
                            setArchiveRows((prev) => prev.filter((x) => x.story_id !== a.story_id));
                            showSuccess('Story restored');
                          }}
                          className="text-[10px] font-bold text-emerald-400 flex items-center gap-0.5"
                        >
                          <RotateCcw className="w-3 h-3" /> Restore
                        </button>
                        <button
                          onClick={async () => {
                            await api.delete(`/stories/${encodeURIComponent(a.story_id)}`);
                            setArchiveRows((prev) => prev.filter((x) => x.story_id !== a.story_id));
                            showSuccess('Archived story deleted');
                          }}
                          className="text-[10px] font-bold text-rose-400"
                          aria-label="Delete archived story"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {section === 'notifications' && (
          <SettingCardGroup title="Granular Story Alerts">
            {(
              [
                ['followed_new_story', 'New Stories from Followed Accounts', 'Notify when people you follow publish a Story'],
                ['close_friends_story', 'Close Friends Stories', 'Prioritise alerts when Close Friends post'],
                ['story_replies', 'Story Replies', 'Notify when someone replies to your Story'],
                ['story_reactions', 'Story Reactions & Likes', 'Notify on emoji reactions and heart likes'],
                ['story_mentions', 'Story Mentions', 'Notify when someone mentions you in a Story'],
                ['story_interactions', 'Story Shares & Interactions', 'Notify on Story shares and sticker responses'],
              ] as const
            ).map(([key, label, desc]) => (
              <SettingRow
                key={key}
                icon={Bell}
                title={label}
                description={desc}
                rightElement="toggle"
                toggleValue={settings.notification_preferences[key]}
                onToggleChange={(v) =>
                  void applyPatch({
                    notification_preferences: { ...settings.notification_preferences, [key]: v },
                  })
                }
              />
            ))}
          </SettingCardGroup>
        )}

        {section === 'creation' && (
          <SettingCardGroup title="Camera & Upload Defaults">
            <SettingRow
              icon={Camera}
              title="Save Original Media to Device"
              description="Keep unedited photo/video locally when capturing"
              rightElement="toggle"
              toggleValue={settings.creation_preferences.save_original_media}
              onToggleChange={(v) =>
                void applyPatch({ creation_preferences: { ...settings.creation_preferences, save_original_media: v } })
              }
            />
            <SettingRow
              icon={Camera}
              title="Save Edited Media"
              description="Save final Story with stickers & filters locally"
              rightElement="toggle"
              toggleValue={settings.creation_preferences.save_edited_media}
              onToggleChange={(v) =>
                void applyPatch({ creation_preferences: { ...settings.creation_preferences, save_edited_media: v } })
              }
            />
            <SettingRow
              icon={Camera}
              title="Upload Over Wi-Fi Only"
              description="Defer heavy HD Story uploads until connected to Wi-Fi"
              rightElement="toggle"
              toggleValue={settings.creation_preferences.upload_wifi_only}
              onToggleChange={(v) =>
                void applyPatch({ creation_preferences: { ...settings.creation_preferences, upload_wifi_only: v } })
              }
            />
            <SettingRow
              icon={Camera}
              title="High Video Upload Quality"
              description={`Current: ${settings.creation_preferences.video_quality.toUpperCase()}`}
              rightElement="toggle"
              toggleValue={settings.creation_preferences.video_quality === 'high'}
              onToggleChange={(v) =>
                void applyPatch({
                  creation_preferences: { ...settings.creation_preferences, video_quality: v ? 'high' : 'standard' },
                })
              }
            />
            <SettingRow
              icon={Camera}
              title="Remember Last-Used Creation Preferences"
              description="Keep your last selected audience and text style between Stories"
              rightElement="toggle"
              toggleValue={settings.creation_preferences.remember_last_used}
              onToggleChange={(v) =>
                void applyPatch({ creation_preferences: { ...settings.creation_preferences, remember_last_used: v } })
              }
            />
          </SettingCardGroup>
        )}

        {section === 'muted' && (
          <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold">Muted Story Accounts</h2>
                <p className="text-xs text-slate-500">Their Stories are hidden from your feed without unfollowing them.</p>
              </div>
              <button
                onClick={() => void openListManager('muted')}
                className="px-3 py-1.5 rounded-xl bg-[#ff1493] text-white text-xs font-bold"
              >
                Manage
              </button>
            </div>
            {mutedRows.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">You haven't muted anyone's Stories.</p>
            ) : (
              <div className="space-y-2">
                {mutedRows.map((u) => (
                  <div key={u.user_id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-800/60">
                    <button
                      onClick={() => navigate(`/profile/${u.user_id}`)}
                      className="flex items-center gap-2.5 text-left"
                    >
                      <img src={getAvatarUrl(u.avatar_url, u.username)} alt="" className="w-9 h-9 rounded-full object-cover" />
                      <div>
                        <p className="text-xs font-bold">{u.name || u.username}</p>
                        <p className="text-[11px] text-slate-500">@{u.username}</p>
                      </div>
                    </button>
                    <button
                      onClick={async () => {
                        await storySettingsApi.removeMember('muted', u.user_id);
                        setMutedRows((prev) => prev.filter((x) => x.user_id !== u.user_id));
                        showSuccess(`Unmuted @${u.username}`);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-zinc-700 text-xs font-bold"
                    >
                      Unmute
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {section === 'hidden' && (
          <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-slate-200/80 dark:border-zinc-800 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold">Hide Story From</h2>
                <p className="text-xs text-slate-500">Excluded users cannot view your Stories or direct Story links.</p>
              </div>
              <button
                onClick={() => void openListManager('hidden')}
                className="px-3 py-1.5 rounded-xl bg-[#ff1493] text-white text-xs font-bold"
              >
                Add / Edit
              </button>
            </div>
            {hiddenRows.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No users excluded from your Stories.</p>
            ) : (
              <div className="space-y-2">
                {hiddenRows.map((u) => (
                  <div key={u.user_id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-zinc-800/60">
                    <div className="flex items-center gap-2.5">
                      <img src={getAvatarUrl(u.avatar_url, u.username)} alt="" className="w-9 h-9 rounded-full object-cover" />
                      <div>
                        <p className="text-xs font-bold">{u.name || u.username}</p>
                        <p className="text-[11px] text-slate-500">@{u.username}</p>
                      </div>
                    </div>
                    <button
                      onClick={async () => {
                        await storySettingsApi.removeMember('hidden', u.user_id);
                        setHiddenRows((prev) => prev.filter((x) => x.user_id !== u.user_id));
                        showSuccess(`Unhid stories for @${u.username}`);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-200 dark:bg-zinc-700 text-xs font-bold"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Audience / Muted / Hidden Member Picker Modal */}
      {activeListType && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-zinc-800 p-5 max-h-[85dvh] flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-bold">{LIST_TITLES[activeListType]}</h3>
              <button
                onClick={() => setActiveListType(null)}
                className="w-8 h-8 rounded-full bg-slate-100 dark:bg-zinc-800 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="relative mb-3">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search username or name..."
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-100 dark:bg-zinc-800 text-xs outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-2">
              {listLoading ? (
                <div className="py-8 flex justify-center"><Spinner /></div>
              ) : (
                <>
                  {searchResults.length > 0 && (
                    <div className="space-y-1.5 mb-3">
                      <p className="text-[11px] font-bold uppercase text-slate-400">Search Results</p>
                      {searchResults.map((u) => {
                        const selected = listMembers.some((m) => m.user_id === u.user_id);
                        return (
                          <button
                            key={u.user_id}
                            onClick={() => void toggleListMember(u)}
                            className="w-full flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-zinc-800/70 text-left"
                          >
                            <div className="flex items-center gap-2.5">
                              <img src={getAvatarUrl(u.avatar_url, u.username)} alt="" className="w-8 h-8 rounded-full object-cover" />
                              <div>
                                <p className="text-xs font-bold">{u.name || u.username}</p>
                                <p className="text-[11px] text-slate-500">@{u.username}</p>
                              </div>
                            </div>
                            <span className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${selected ? 'bg-[#ff1493] text-white' : 'bg-slate-200 dark:bg-zinc-700'}`}>
                              {selected ? 'Added' : 'Add'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <p className="text-[11px] font-bold uppercase text-slate-400">Selected ({listMembers.length})</p>
                  {listMembers.length === 0 ? (
                    <p className="text-xs text-slate-500 py-4 text-center">No users in this list yet.</p>
                  ) : (
                    listMembers.map((u) => (
                      <div key={u.user_id} className="flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-zinc-800/70">
                        <div className="flex items-center gap-2.5">
                          <img src={getAvatarUrl(u.avatar_url, u.username)} alt="" className="w-8 h-8 rounded-full object-cover" />
                          <div>
                            <p className="text-xs font-bold">{u.name || u.username}</p>
                            <p className="text-[11px] text-slate-500">@{u.username}</p>
                          </div>
                        </div>
                        <button
                          onClick={() => void toggleListMember(u)}
                          className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-600 text-[11px] font-bold"
                        >
                          Remove
                        </button>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>
            <button
              onClick={() => setActiveListType(null)}
              className="mt-3 w-full py-2.5 rounded-xl bg-[#ff1493] text-white text-xs font-bold flex items-center justify-center gap-1"
            >
              Done <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
