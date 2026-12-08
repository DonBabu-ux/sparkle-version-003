import api from '../api/api';

export interface SecurityControlsDto {
  conversationId: string;
  disappearingDuration: number;
  disappearingVersion: number;
  allowForward: boolean;
  exportProtection: boolean;
  allowMediaSaving: boolean;
  allowMediaSharing: boolean;
  screenshotProtection: boolean;
  screenRecordingProtection: boolean;
  contentProtection: boolean;
  protectedMediaViewing: boolean;
  effective: {
    canForward: boolean;
    canExport: boolean;
    canSaveMedia: boolean;
    canShareMedia: boolean;
    screenshotProtection: boolean;
    screenRecordingProtection: boolean;
    protectedMediaViewing: boolean;
  };
  version: number;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface SecurityActivityEventDto {
  event_id: string;
  conversation_id: string;
  event_type: string;
  setting_key: string;
  actor_user_id: string | null;
  actor_name: string | null;
  previous_value: string | null;
  new_value: string | null;
  title: string;
  description: string;
  learn_more_topic: string | null;
  system_message_id: string | null;
  created_at: string;
}

export interface SecurityStateResponse {
  controls: SecurityControlsDto;
  activity: SecurityActivityEventDto[];
  serverTimeUtc: string;
}

export const securityControlApi = {
  async getState(chatId: string): Promise<SecurityStateResponse> {
    const res = await api.get(`/messages/${chatId}/security-controls`);
    return res.data?.data ?? res.data;
  },

  async updateControls(
    chatId: string,
    patch: Partial<{
      disappearingDuration: number;
      allowForward: boolean;
      exportProtection: boolean;
      allowMediaSaving: boolean;
      allowMediaSharing: boolean;
      screenshotProtection: boolean;
      screenRecordingProtection: boolean;
      contentProtection: boolean;
      protectedMediaViewing: boolean;
    }>,
    idempotencyKey?: string
  ): Promise<{ controls: SecurityControlsDto; events: any[] }> {
    const key = idempotencyKey || `sec-${chatId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const res = await api.patch(
      `/messages/${chatId}/security-controls`,
      { ...patch, idempotencyKey: key },
      { headers: { 'Idempotency-Key': key } }
    );
    return res.data?.data ?? res.data;
  },

  async getActivity(chatId: string, limit = 50): Promise<SecurityActivityEventDto[]> {
    const res = await api.get(`/messages/${chatId}/security-activity`, { params: { limit } });
    return res.data?.data ?? [];
  },

  async exportConversation(chatId: string): Promise<{
    conversationId: string;
    exportedAt: string;
    messageCount: number;
    messages: any[];
  }> {
    const res = await api.get(`/messages/${chatId}/export`);
    return res.data?.data ?? res.data;
  },
};
