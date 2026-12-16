import { sanitizeContentRef, sanitizeMetadata } from './piiSanitizer';

export type InteractionEmitFn = (event: {
  category: 'interaction' | 'notification' | 'message_meta' | 'performance';
  eventType: string;
  feature: string;
  contentRef?: string;
  durationMs?: number;
  success?: boolean;
  metadata?: Record<string, string | number | boolean | null>;
}) => void;

/**
 * InteractionTracker — typed local tracker for all Sparkle interactions:
 * buttons, tabs, modals, swipes, scroll depth, search, posts, reels, stories,
 * notifications, message timing metadata (NEVER message content), and failures.
 */
class InteractionTrackerService {
  private emitFn: InteractionEmitFn | null = null;
  private modalOpenedAt = new Map<string, number>();

  public bindEmitter(emit: InteractionEmitFn): void {
    this.emitFn = emit;
  }

  public trackClick(feature: string, elementId: string): void {
    this.emitFn?.({
      category: 'interaction',
      eventType: 'button_click',
      feature,
      contentRef: sanitizeContentRef(elementId),
    });
  }

  public trackTabSelect(feature: string, tabName: string): void {
    this.emitFn?.({
      category: 'interaction',
      eventType: 'tab_select',
      feature,
      contentRef: sanitizeContentRef(tabName),
    });
  }

  public trackModalOpen(modalName: string, feature = 'ui'): void {
    this.modalOpenedAt.set(modalName, Date.now());
    this.emitFn?.({
      category: 'interaction',
      eventType: 'modal_open',
      feature,
      metadata: { modal: modalName.slice(0, 48) },
    });
  }

  public trackModalClose(modalName: string, dismissedWithoutAction = false, feature = 'ui'): void {
    const start = this.modalOpenedAt.get(modalName);
    this.modalOpenedAt.delete(modalName);
    this.emitFn?.({
      category: 'interaction',
      eventType: dismissedWithoutAction ? 'modal_dismiss' : 'modal_close',
      feature,
      durationMs: start ? Date.now() - start : undefined,
      metadata: { modal: modalName.slice(0, 48) },
    });
  }

  public trackScrollDepth(feature: string, depthPercent: number): void {
    this.emitFn?.({
      category: 'interaction',
      eventType: 'scroll_depth',
      feature,
      metadata: { depthBucket: Math.min(100, Math.max(0, Math.round(depthPercent / 25) * 25)) },
    });
  }

  public trackSwipe(feature: string, direction: 'left' | 'right' | 'up' | 'down'): void {
    this.emitFn?.({
      category: 'interaction',
      eventType: 'swipe',
      feature,
      metadata: { direction },
    });
  }

  public trackSearch(queryLength: number, resultCount: number, hasResults: boolean): void {
    // NEVER logs search query text! Only query length & result hit counts
    this.emitFn?.({
      category: 'interaction',
      eventType: 'search',
      feature: 'search',
      success: hasResults,
      metadata: { queryLength, resultCount },
    });
  }

  public trackPostAction(
    action: 'post_open' | 'post_like' | 'comment_open' | 'comment_submit' | 'post_share' | 'creator_visit' | 'post_skip',
    postId: string,
    durationMs?: number
  ): void {
    this.emitFn?.({
      category: 'interaction',
      eventType: action,
      feature: 'home',
      contentRef: sanitizeContentRef(postId),
      durationMs,
      success: true,
    });
  }

  public trackReelAction(
    action: 'reel_play' | 'reel_complete' | 'reel_replay' | 'reel_like' | 'reel_share' | 'creator_visit',
    reelId: string,
    watchDurationMs?: number,
    totalDurationMs?: number
  ): void {
    this.emitFn?.({
      category: 'interaction',
      eventType: action,
      feature: 'reels',
      contentRef: sanitizeContentRef(reelId),
      durationMs: watchDurationMs,
      metadata: totalDurationMs ? { totalDurationMs } : undefined,
      success: true,
    });
  }

  public trackStoryAction(action: 'story_view' | 'story_skip' | 'story_complete', storyId: string, durationMs?: number): void {
    this.emitFn?.({
      category: 'interaction',
      eventType: action,
      feature: 'stories',
      contentRef: sanitizeContentRef(storyId),
      durationMs,
      success: true,
    });
  }

  public trackFollow(targetUserId: string): void {
    this.emitFn?.({
      category: 'interaction',
      eventType: 'follow',
      feature: 'profile',
      contentRef: sanitizeContentRef(targetUserId),
      success: true,
    });
  }

  public trackNotificationOutcome(
    outcome: 'notif_delivered' | 'notif_opened' | 'notif_dismissed' | 'notif_ignored',
    notifCategory: string,
    responseLatencyMs?: number
  ): void {
    this.emitFn?.({
      category: 'notification',
      eventType: outcome,
      feature: 'notifications',
      durationMs: responseLatencyMs,
      metadata: { notifCategory: notifCategory.slice(0, 40) },
      success: outcome === 'notif_opened',
    });
  }

  /**
   * Privacy-aware structured NotificationInteractionEvent for SIC.
   * Respects `analyticsEnabled` and `deviceContextEnabled` consent flags;
   * never stores message content, GPS, Bluetooth MACs, or Wi-Fi SSIDs.
   */
  public async trackNotificationInteraction(params: {
    notificationId?: string | null;
    eventType: string;
    category: string;
    interactionType:
      | 'device_delivered'
      | 'android_posted'
      | 'dismissed'
      | 'tapped'
      | 'inline_reply'
      | 'app_opened_from_notification'
      | 'manual_app_open';
    interactionSurface?: 'notification_shade' | 'in_app_centre' | 'lock_screen' | 'heads_up' | 'system' | 'unknown';
    destinationType?: string | null;
    postedTimestampUtc?: string | null;
    appState?: 'FOREGROUND' | 'BACKGROUND' | 'COLD_START' | 'UNKNOWN';
    screenContext?: 'active_chat' | 'messages_list' | 'home' | 'stories' | 'marketplace' | 'other' | 'unknown';
    deliveryMethod?: 'fcm' | 'socket_io' | 'local_notification' | 'in_app' | 'unknown';
    deliveryOutcome?: 'accepted' | 'posted' | 'suppressed' | 'failed' | 'unknown';
  }): Promise<void> {
    try {
      const { secureEventQueue } = await import('./SecureEventQueue');
      const privacy = await secureEventQueue.getPrivacySettings();
      if (!privacy.analyticsEnabled) return;

      const { deviceContextService } = await import('./DeviceContextService');
      const ctx = privacy.deviceContextEnabled
        ? await deviceContextService.getNotificationContextSnapshot()
        : {
            notificationVolumeCategory: 'UNKNOWN' as const,
            audioRouteCategory: 'UNKNOWN' as const,
            networkCategory: 'UNKNOWN' as const,
            androidVersion: null,
            contextConfidence: 'low' as const,
          };

      const now = new Date();
      let latencyMs: number | null = null;
      if (params.postedTimestampUtc) {
        const diff = now.getTime() - new Date(params.postedTimestampUtc).getTime();
        if (Number.isFinite(diff) && diff >= 0) latencyMs = Math.round(diff);
      }

      const eventId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `sic_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

      const payload = {
        event_id: eventId,
        schema_version: 1,
        notification_id: params.notificationId || null,
        notification_event_type: params.eventType || 'general',
        notification_category: params.category || 'system',
        interaction_type: params.interactionType,
        installation_id:
          typeof localStorage !== 'undefined' ? localStorage.getItem('sparkle_installation_id') : null,
        android_version: ctx.androidVersion,
        event_timestamp_utc: now.toISOString(),
        timezone_offset: -now.getTimezoneOffset(),
        notification_posted_timestamp: params.postedTimestampUtc || null,
        interaction_latency_ms: latencyMs,
        interaction_surface: params.interactionSurface || 'unknown',
        destination_type: params.destinationType || null,
        app_state: params.appState || 'UNKNOWN',
        screen_context: params.screenContext || 'unknown',
        audio_route_category: ctx.audioRouteCategory,
        notification_volume_category: ctx.notificationVolumeCategory,
        network_category: ctx.networkCategory,
        delivery_method: params.deliveryMethod || 'unknown',
        delivery_outcome: params.deliveryOutcome || 'unknown',
        context_confidence: ctx.contextConfidence,
      };

      const { default: api } = await import('../../api/api');
      await api.post('/intelligence/notification-events', { events: [payload] }).catch(() => {});
    } catch {
      // Telemetry must never disrupt notification delivery or navigation
    }
  }

  /**
   * Message metadata ONLY — NEVER collects message bodies, attachments, or contacts.
   */
  public trackMessageMetadata(
    eventType: 'message_received_meta' | 'message_compose_started' | 'message_sent_meta' | 'message_read_meta' | 'conversation_revisit' | 'message_notif_open',
    chatId: string,
    latencyMs?: number
  ): void {
    this.emitFn?.({
      category: 'message_meta',
      eventType,
      feature: 'messages',
      contentRef: sanitizeContentRef(chatId),
      durationMs: latencyMs,
      success: true,
    });
  }

  public trackScreenLoadPerformance(feature: string, loadMs: number): void {
    this.emitFn?.({
      category: 'performance',
      eventType: 'screen_load',
      feature,
      durationMs: Math.round(loadMs),
      success: loadMs < 5000,
    });
  }

  public trackFailedInteraction(feature: string, eventType: string, meta?: Record<string, unknown>): void {
    this.emitFn?.({
      category: 'interaction',
      eventType,
      feature,
      success: false,
      metadata: sanitizeMetadata(meta),
    });
  }
}

export const interactionTracker = new InteractionTrackerService();
export default interactionTracker;
