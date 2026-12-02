import api from '../api/api';

export type StoryAudienceType =
  | 'public'
  | 'followers'
  | 'close_friends'
  | 'custom'
  | 'only_share_with'
  | 'only_me';

export type StoryReplyPolicy = 'everyone' | 'followers' | 'close_friends' | 'off';

export type AudienceListType = 'close_friends' | 'custom' | 'only_share_with' | 'hidden' | 'muted';

export interface StorySettings {
  user_id?: string;
  account_is_private?: boolean;
  default_audience: StoryAudienceType;
  reply_policy: StoryReplyPolicy;
  allow_reactions: boolean;
  allow_likes: boolean;
  allow_sharing: boolean;
  allow_resharing: boolean;
  allow_message_sharing: boolean;
  allow_external_sharing: boolean;
  allow_mentions: boolean;
  allow_mention_resharing: boolean;
  save_to_archive: boolean;
  auto_save_device: boolean;
  hide_view_status: boolean;
  notification_preferences: {
    followed_new_story: boolean;
    close_friends_story: boolean;
    story_replies: boolean;
    story_reactions: boolean;
    story_mentions: boolean;
    story_interactions: boolean;
  };
  creation_preferences: {
    save_original_media: boolean;
    save_edited_media: boolean;
    camera_facing: 'front' | 'back';
    video_quality: 'high' | 'standard';
    upload_wifi_only: boolean;
    mobile_data_quality: 'standard' | 'data_saver';
    default_text_style: string;
    remember_last_used: boolean;
  };
  counts?: {
    close_friends: number;
    custom_audience: number;
    only_share_with: number;
    hidden_from: number;
    muted_accounts: number;
  };
}

export interface AudienceMemberRow {
  user_id: string;
  username: string;
  name?: string;
  avatar_url?: string;
  created_at?: string;
}

export const AUDIENCE_LABELS: Record<StoryAudienceType, string> = {
  public: 'Everyone',
  followers: 'Followers',
  close_friends: 'Close Friends',
  custom: 'Custom Audience',
  only_share_with: 'Only Share With',
  only_me: 'Only Me',
};

export const storySettingsApi = {
  async getSettings(): Promise<StorySettings> {
    const { data } = await api.get<{ success: boolean; settings: StorySettings }>('/stories/settings');
    return data.settings;
  },

  async updateSettings(patch: Partial<StorySettings>): Promise<StorySettings> {
    const { data } = await api.put<{ success: boolean; settings: StorySettings }>('/stories/settings', patch);
    return data.settings;
  },

  async listMembers(type: AudienceListType): Promise<AudienceMemberRow[]> {
    const { data } = await api.get<{ success: boolean; members: AudienceMemberRow[] }>(
      `/stories/settings/audience/${type}`
    );
    return data.members || [];
  },

  async addMember(type: AudienceListType, userId: string): Promise<void> {
    await api.post(`/stories/settings/audience/${type}`, { userId });
  },

  async removeMember(type: AudienceListType, userId: string): Promise<void> {
    await api.delete(`/stories/settings/audience/${type}/${encodeURIComponent(userId)}`);
  },

  async searchUsers(query: string): Promise<AudienceMemberRow[]> {
    const { data } = await api.get<{ success: boolean; users: AudienceMemberRow[] }>(
      `/stories/settings/users/search?q=${encodeURIComponent(query)}`
    );
    return data.users || [];
  },

  async updatePerStorySettings(storyId: string, patch: Record<string, unknown>): Promise<void> {
    await api.patch(`/stories/${encodeURIComponent(storyId)}/settings`, patch);
  },

  async restoreArchivedStory(storyId: string): Promise<void> {
    await api.post(`/stories/${encodeURIComponent(storyId)}/restore`);
  },
};
