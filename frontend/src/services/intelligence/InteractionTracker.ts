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
