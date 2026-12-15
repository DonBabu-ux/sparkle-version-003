/**
 * Types for Sparkle Local-First Encrypted User Intelligence, Device Context,
 * Predictive Behaviour Engine, and Envelope Encryption Sync.
 */

export type NetworkTransport = 'wifi' | 'cellular' | 'ethernet' | 'other' | 'offline' | 'unknown';
export type NetworkQualityClass = 'strong' | 'weak' | 'unstable' | 'offline';
export type DevicePerfClass = 'low' | 'mid' | 'high' | 'unknown';
export type ThermalClass = 'nominal' | 'light' | 'moderate' | 'severe';

export interface DeviceContextSnapshot {
  timestamp: number;
  batteryLevel: number; // 0..100 or -1 if unavailable
  isCharging: boolean;
  chargingSource: 'ac' | 'usb' | 'wireless' | 'none';
  batterySaver: boolean;
  isLowBattery: boolean;
  isCriticalBattery: boolean;
  thermalState: ThermalClass;
  networkTransport: NetworkTransport;
  isMetered: boolean;
  /** Effective connection type reported by the browser ('4g', '3g', 'slow-2g'). */
  effectiveType: string;
  /** The user asked the OS to save data. */
  saveData: boolean;
  networkQuality: NetworkQualityClass;
  estimatedBandwidthMbps: number | null;
  avgLatencyMs: number | null;
  failedRequestsCount: number;
  failedUploadsCount: number;
  perfClass: DevicePerfClass;
  totalMemoryMb: number;
  availableMemoryMb: number;
  isLowMemory: boolean;
}

export type LifecycleReason =
  | 'app_launch'
  | 'foreground_resume'
  | 'background_app_switch'
  | 'screen_locked'
  | 'incoming_call_interruption'
  | 'os_suspend'
  | 'user_exit'
  | 'screen_unlocked'
  | 'visibility_hidden'
  | 'visibility_visible';

export type IntelligenceEventCategory =
  | 'lifecycle'
  | 'navigation'
  | 'interaction'
  | 'notification'
  | 'message_meta'
  | 'device_context'
  | 'performance'
  | 'prediction_feedback'
  | 'usage_summary';

export type SyncPriority = 'health' | 'summary' | 'recent' | 'archive';

export interface IntelligenceIdentity {
  userIntelligenceId: string;
  deviceIntelligenceId: string;
  sessionId: string;
}

export interface IntelligenceEvent {
  eventId: string;
  userIntelligenceId: string;
  deviceIntelligenceId: string;
  sessionId: string;
  category: IntelligenceEventCategory;
  eventType: string;
  feature: string;
  /** Strictly anonymous content hash/slug/id — NEVER message bodies or PII */
  contentRef?: string;
  durationMs?: number;
  success?: boolean;
  metadata?: Record<string, string | number | boolean | null>;
  context: {
    batteryLevel: number;
    isCharging: boolean;
    batterySaver: boolean;
    networkTransport: NetworkTransport;
    networkQuality: NetworkQualityClass;
    perfClass: DevicePerfClass;
  };
  schemaVersion: string;
  priority: SyncPriority;
  timestamp: number;
}

export interface ScreenVisitRecord {
  screen: string;
  enteredAt: number;
  leftAt?: number;
  durationMs?: number;
  previousScreen?: string | null;
  entryPoint?: string;
}

export interface BehaviouralProfile {
  userIntelligenceId: string;
  updatedAt: number;
  totalSessions: number;
  sessionsToday: number;
  sessionsDate: string;
  avgSessionDurationMs: number;
  lastActiveAt: number;
  /** 24-bucket local-hour histogram (0..23) */
  hourlyActivityHistogram: number[];
  /** 7-bucket day-of-week histogram (0=Sun..6=Sat) */
  weeklyActivityHistogram: number[];
  featureVisits: Record<string, number>;
  featureTimeMs: Record<string, number>;
  navigationTransitions: Record<string, number>; // "from->to": count
  abandonedWorkflows: Record<string, number>;
  completedWorkflows: Record<string, number>;
  contentFormatAffinity: Record<string, number>; // photo, video, reel, story, text, marketplace
  notificationStats: {
    delivered: number;
    opened: number;
    openedWithin5m: number;
    openedLater: number;
    dismissed: number;
    ignored: number;
    ewmaResponseSec: number;
    byCategory: Record<string, { delivered: number; opened: number; dismissed: number }>;
  };
  messageMetaStats: {
    incomingSignals: number;
    repliedCount: number;
    ewmaReplyLatencySec: number;
    conversationRevisits: number;
    notifOpens: number;
  };
  postStats: {
    opens: number;
    likes: number;
    commentOpens: number;
    comments: number;
    shares: number;
    creatorVisits: number;
  };
  reelStats: {
    views: number;
    completions: number;
    replays: number;
    likes: number;
    shares: number;
    creatorVisits: number;
    avgWatchDurationSec: number;
  };
  connectivityStats: {
    wifiSamples: number;
    cellularSamples: number;
    offlineSamples: number;
    lowBatterySamples: number;
    chargingSamples: number;
    avgLatencyMs: number;
  };
  usabilitySignals: {
    dismissedModals: Record<string, number>;
    slowScreens: Record<string, number>;
    failedInteractions: Record<string, number>;
  };
}

export interface PredictionSnapshot {
  computedAt: number;
  confidence: number; // 0..1 calibrated confidence based on effective observations
  notifications: {
    openProb: number;
    openWithin5mProb: number;
    openLaterProb: number;
    dismissProb: number;
    categoryIgnoreProbs: Record<string, number>;
    bestLocalHour: number;
  };
  messages: {
    replyProb: number;
    expectedResponseSec: number;
    openNotificationProb: number;
    revisitConversationProb: number;
  };
  posts: {
    openProb: number;
    likeProb: number;
    commentOpenProb: number;
    commentProb: number;
    shareProb: number;
    visitCreatorProb: number;
  };
  reels: {
    watchProb: number;
    completeProb: number;
    replayProb: number;
    likeProb: number;
    shareProb: number;
    visitCreatorProb: number;
  };
  features: {
    storiesProb: number;
    marketplaceProb: number;
    groupsProb: number;
    discoveryProb: number;
    sparklePayProb: number;
  };
}

export interface EncryptedBatchEnvelope {
  batchId: string;
  idempotencyKey: string;
  userIntelligenceId: string;
  deviceIntelligenceId: string;
  batchSeqNo: number;
  algorithm: string;
  keyId: string;
  encryptionVersion: number;
  nonceB64: string;
  authTagB64: string;
  wrappedDekB64: string;
  ciphertextB64: string;
  payloadSha256: string;
  priority: SyncPriority;
  eventCount: number;
  schemaVersion: string;
  createdAt: string;
}

export interface IntelligencePrivacySettings {
  analyticsEnabled: boolean;
  personalizationEnabled: boolean;
  crossDeviceSyncEnabled: boolean;
  usageAwarenessOptIn: boolean;
  deviceContextEnabled?: boolean;
  allowMobileDataSync: boolean;
  retentionDays: number;
}

export interface UsageAwarenessSummary {
  granted: boolean;
  windowHours: number;
  nonSparkleForegroundMinutes: number;
  sparkleForegroundMinutes: number;
  distinctActiveBuckets: number;
  capturedAt: number;
}

/**
 * The random, non-hardware identity the app uses for intelligence events.
 * It is linked to the account only through the server-side registration.
 */
export interface IntelligenceIdentity {
  userIntelligenceId: string;
  deviceIntelligenceId: string;
  sessionId: string;
}
