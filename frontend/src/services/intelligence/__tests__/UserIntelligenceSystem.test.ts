import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ANALYTICS_PUBLIC_KEY_CONFIG } from '../publicKey';

const { apiPostMock, apiGetMock, apiPutMock, apiDeleteMock } = vi.hoisted(() => {
  if (typeof globalThis.localStorage === 'undefined') {
    const store = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => { store.clear(); },
    };
  }
  return {
    apiPostMock: vi.fn(),
    apiGetMock: vi.fn().mockResolvedValue({ data: {} }),
    apiPutMock: vi.fn().mockResolvedValue({ data: {} }),
    apiDeleteMock: vi.fn().mockResolvedValue({ data: {} }),
  };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => false,
    getPlatform: () => 'web',
  },
  registerPlugin: () => ({}),
}));

vi.mock('@capacitor/app', () => ({
  App: { addListener: vi.fn().mockResolvedValue({ remove: vi.fn() }) },
}));

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn().mockResolvedValue({ value: null }),
    set: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock('../../../api/api', () => ({
  default: {
    post: apiPostMock,
    get: apiGetMock,
    put: apiPutMock,
    delete: apiDeleteMock,
    defaults: { baseURL: 'https://api.sparkleapp.test/api' },
  },
}));

import { localEncryptionService } from '../LocalEncryptionService';
import { secureEventQueue } from '../SecureEventQueue';
import { localBehaviourEngine } from '../LocalBehaviourEngine';
import { predictiveBehaviourEngine } from '../PredictiveBehaviourEngine';
import { adaptiveExperienceEngine } from '../AdaptiveExperienceEngine';
import { deviceContextService } from '../DeviceContextService';
import { navigationIntelligenceService } from '../NavigationIntelligenceService';
import { interactionTracker } from '../InteractionTracker';
import { activityTracker } from '../ActivityTracker';
import { backgroundSyncManager } from '../BackgroundSyncManager';
import { identityManager } from '../IdentityManager';
import { useUserStore } from '../../../store/userStore';

describe('Sparkle Local-First Encrypted Intelligence System', () => {
  beforeEach(async () => {
    localStorage.clear();
    apiPostMock.mockReset();
    await secureEventQueue.clearAll();
    secureEventQueue.updatePrivacySettings({
      analyticsEnabled: true,
      personalizationEnabled: true,
      crossDeviceSyncEnabled: true,
      usageAwarenessOptIn: false,
      allowMobileDataSync: false,
      retentionDays: 14,
    });
    identityManager.resetIdentityForAccount('user-1');
    await localBehaviourEngine.reset(identityManager.getUserIntelligenceId('user-1'));
    useUserStore.setState({
      isAuthenticated: true,
      token: 'jwt-test-token',
      user: { user_id: 'user-1', username: 'alice' },
    } as any);
  });

  it('prevents private keys from ever shipping in the client publicKey module', () => {
    expect(ANALYTICS_PUBLIC_KEY_CONFIG.publicKeyPem).toContain('BEGIN PUBLIC KEY');
    expect(ANALYTICS_PUBLIC_KEY_CONFIG.publicKeyPem).not.toContain('PRIVATE KEY');
  });

  it('tracks navigation sequences, durations, and interactions while stripping passwords/messages/tokens', async () => {
    const collected: unknown[] = [];
    navigationIntelligenceService.bindEmitter((ev) => {
      collected.push(ev);
      void activityTracker.record({
        category: 'navigation',
        eventType: ev.eventType,
        feature: ev.feature,
        durationMs: ev.durationMs,
        metadata: ev.metadata,
      });
    });

    interactionTracker.bindEmitter((ev) => {
      collected.push(ev);
      void activityTracker.record({
        category: ev.category,
        eventType: ev.eventType,
        feature: ev.feature,
        contentRef: ev.contentRef,
        durationMs: ev.durationMs,
        success: ev.success,
        metadata: ev.metadata,
      });
    });

    navigationIntelligenceService.onRouteChange('/dashboard');
    navigationIntelligenceService.onRouteChange('/moments');
    interactionTracker.trackReelAction('reel_play', 'reel-1');
    interactionTracker.trackReelAction('reel_complete', 'reel-1', 15000, 15000);
    navigationIntelligenceService.onRouteChange('/profile/creator1');
    navigationIntelligenceService.onRouteChange('/messages');

    // Attempt to pass sensitive PII keys in metadata -> must be stripped
    await activityTracker.record({
      category: 'interaction',
      eventType: 'button_click',
      feature: 'messages',
      metadata: {
        password: 'super-secret-password',
        messageBody: 'Hello secret chat text',
        authToken: 'eyJhbGciOiJIUzI1NiJ9.payload.sig',
        safeHint: 'composer_tap',
      },
    });

    await new Promise((r) => setTimeout(r, 20));
    const events = await secureEventQueue.getPendingEvents(50);
    expect(events.length).toBeGreaterThanOrEqual(6);

    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain('super-secret-password');
    expect(serialized).not.toContain('Hello secret chat text');
    expect(serialized).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(serialized).toContain('composer_tap');
  });

  it('encrypts local records at rest (Layer 1) and supports key rotation without data loss', async () => {
    await localEncryptionService.putEncryptedRecords([
      { id: 'test:1', data: { eventType: 'post_open', secretNote: 'local-only-behavior' } },
    ]);

    // Raw localStorage must never contain plaintext intelligence record payload
    const metaRaw = localStorage.getItem('sparkle_intel_key_meta_v1') || '';
    expect(metaRaw).not.toContain('local-only-behavior');

    // Rotate local key from v1 -> v2
    const oldVer = localEncryptionService.getKeyVersion();
    const newVer = await localEncryptionService.rotateLocalKey();
    expect(newVer).toBe(oldVer + 1);

    const decrypted = await localEncryptionService.getDecryptedRecords<{ eventType: string; secretNote: string }>();
    const match = decrypted.find((r) => r.id === 'test:1');
    expect(match?.data.secretNote).toBe('local-only-behavior');

    // Layer 2 administrative envelope packaging using RSA-4096 public key
    const env = await localEncryptionService.packageAdministrativeEnvelope({
      payload: { userIntelligenceId: 'uii-test', events: [{ eventId: 'e1', eventType: 'post_open' }] },
      userIntelligenceId: 'uii-test',
      deviceIntelligenceId: 'did-test',
      batchSeqNo: 1,
      priority: 'recent',
      eventCount: 1,
    });
    expect(env.algorithm).toBe('RSA-OAEP-SHA256+AES-256-GCM');
    expect(env.wrappedDekB64.length).toBeGreaterThan(200);
    expect(env.authTagB64.length).toBeGreaterThan(16);
    expect(env.ciphertextB64).not.toContain('post_open');
  });

  it('adapts data policy cleanly for offline, mobile+low battery vs wifi+charging', () => {
    const anyCtx = deviceContextService as any;

    anyCtx.snapshot.networkTransport = 'offline';
    anyCtx.snapshot.networkQuality = 'offline';
    expect(deviceContextService.getAdaptiveDataPolicy().allowOptionalPrefetch).toBe(false);
    expect(backgroundSyncManager.evaluateSyncPolicy().eligible).toBe(false);

    anyCtx.snapshot.networkTransport = 'cellular';
    anyCtx.snapshot.networkQuality = 'weak';
    anyCtx.snapshot.isMetered = true;
    anyCtx.snapshot.batteryLevel = 10;
    anyCtx.snapshot.isLowBattery = true;
    anyCtx.snapshot.isCharging = false;
    const mobLow = backgroundSyncManager.evaluateSyncPolicy();
    expect(mobLow.eligible).toBe(false);
    expect(deviceContextService.getAdaptiveDataPolicy().preferLightweightPreviews).toBe(true);

    anyCtx.snapshot.networkTransport = 'wifi';
    anyCtx.snapshot.networkQuality = 'strong';
    anyCtx.snapshot.isMetered = false;
    anyCtx.snapshot.batteryLevel = 80;
    anyCtx.snapshot.isLowBattery = false;
    anyCtx.snapshot.isCharging = true;
    const wifiChg = backgroundSyncManager.evaluateSyncPolicy();
    expect(wifiChg.eligible).toBe(true);
    expect(wifiChg.maxBatchSize).toBe(80);
  });

  it('computes sensible fallback predictions for new users and updates with real outcomes', async () => {
    const uii = identityManager.getUserIntelligenceId('user-1');
    await localBehaviourEngine.reset(uii);
    const baseline = predictiveBehaviourEngine.computePredictions();
    expect(baseline.confidence).toBeLessThan(0.2);
    expect(baseline.notifications.openProb).toBeGreaterThan(0.2);
    expect(baseline.notifications.openProb).toBeLessThan(0.6);

    // Feed real opens & reel completions
    for (let i = 0; i < 20; i++) {
      await activityTracker.record({ category: 'notification', eventType: 'notif_delivered', feature: 'notifications', metadata: { notifCategory: 'social' } });
      await activityTracker.record({ category: 'notification', eventType: 'notif_opened', feature: 'notifications', durationMs: 30_000, metadata: { notifCategory: 'social' } });
      await activityTracker.record({ category: 'interaction', eventType: 'reel_play', feature: 'reels', contentRef: `r${i}` });
      await activityTracker.record({ category: 'interaction', eventType: 'reel_complete', feature: 'reels', contentRef: `r${i}`, durationMs: 12_000 });
    }

    const updated = predictiveBehaviourEngine.computePredictions();
    expect(updated.confidence).toBeGreaterThan(baseline.confidence);
    expect(updated.notifications.openProb).toBeGreaterThan(baseline.notifications.openProb);
    expect(updated.reels.completeProb).toBeGreaterThan(baseline.reels.completeProb);

    const feedHints = adaptiveExperienceEngine.getFeedRankingHints();
    expect(feedHints.preferredFormats[0]).toBe('reel');
  });

  it('retains encrypted batches when upload fails and deletes ONLY after confirmed server ACK', async () => {
    const anyCtx = deviceContextService as any;
    anyCtx.snapshot.networkTransport = 'wifi';
    anyCtx.snapshot.networkQuality = 'strong';
    anyCtx.snapshot.isCharging = true;
    anyCtx.snapshot.isLowBattery = false;
    anyCtx.snapshot.isCriticalBattery = false;
    anyCtx.snapshot.batterySaver = false;

    for (let i = 0; i < 4; i++) {
      await activityTracker.record({ category: 'interaction', eventType: 'post_open', feature: 'home', contentRef: `p${i}` });
    }

    expect(await secureEventQueue.getPendingCount()).toBe(4);

    // 1. Simulate failed upload (503 / network failure) -> records MUST remain in encrypted queue
    apiPostMock.mockRejectedValueOnce(new Error('Network offline'));
    const failRes = await backgroundSyncManager.maybeSyncOpportunistically(true);
    expect(failRes.synced).toBe(0);
    expect(await secureEventQueue.getPendingCount()).toBe(4);

    // Reset backoff timer so retry can run immediately in test
    (backgroundSyncManager as any).nextAllowedAttemptAt = 0;

    // 2. Simulate successful upload returning matching batchId + payloadSha256 ACK
    apiPostMock.mockImplementation(async (url: string, body: any) => {
      if (url.includes('/identity/register')) {
        return { data: { userIntelligenceId: body.proposedUserIntelligenceId } };
      }
      return {
        data: {
          acknowledged: true,
          batchId: body.batchId,
          payloadSha256: body.payloadSha256,
        },
      };
    });

    const okRes = await backgroundSyncManager.maybeSyncOpportunistically(true);
    expect(okRes.synced).toBe(4);
    expect(okRes.reason).toBe('acked');
    expect(await secureEventQueue.getPendingCount()).toBe(0);
  });
});
