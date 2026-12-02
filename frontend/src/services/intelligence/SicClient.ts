import api from '../../api/api';
import { deviceContextService } from './DeviceContextService';

export interface SicPrefetchTarget {
  feature: string;
  probability: number;
  endpoint: string;
  payloadType: string;
}

export interface SicSessionPlan {
  predictionId?: string;
  nextLikelyAction: string;
  nextLikelyFeature: string;
  probability: number;
  prefetchPlan: {
    allowPrefetch: boolean;
    maxPrefetchItems?: number;
    mediaQuality?: 'low' | 'standard' | 'high';
    targets: SicPrefetchTarget[];
  };
  devicePolicy?: {
    mediaQuality: 'low' | 'standard' | 'high';
    allowVideoAutoplay: boolean;
    allowBackgroundPrefetch: boolean;
    allowVideoPreload: boolean;
  };
}

const prefetchedEndpoints = new Map<string, number>();
const PREFETCH_COOLDOWN_MS = 120_000;

/**
 * SicClient — Frontend gateway to Sparkle Intelligence Core (SIC).
 * Strictly fail-open: network/offline errors never affect UI responsiveness.
 */
class SicClientService {
  public async getSessionPlan(currentScreen: string, unreadMessagesCount = 0): Promise<SicSessionPlan | null> {
    try {
      const ctx = deviceContextService.getSnapshot();
      const { data } = await api.post<SicSessionPlan>('/intelligence/sic/session-plan', {
        sessionContext: { currentScreen, unreadMessagesCount },
        deviceContext: {
          networkTransport: ctx.networkTransport,
          effectiveType: ctx.effectiveType,
          batteryLevel: ctx.batteryLevel,
          isCharging: ctx.isCharging,
          saveData: ctx.saveData,
          perfClass: ctx.perfClass,
        },
      });
      return data;
    } catch {
      return null;
    }
  }

  public async executeAdaptivePrefetch(currentScreen: string, unreadMessagesCount = 0): Promise<void> {
    const policy = deviceContextService.getAdaptiveDataPolicy();
    if (!policy.allowOptionalPrefetch) return;

    const plan = await this.getSessionPlan(currentScreen, unreadMessagesCount);
    if (!plan?.prefetchPlan?.allowPrefetch || !plan.prefetchPlan.targets?.length) return;

    const now = Date.now();
    for (const target of plan.prefetchPlan.targets.slice(0, 2)) {
      if (target.payloadType === 'reels' && !policy.allowVideoPreload) continue;
      const last = prefetchedEndpoints.get(target.endpoint) || 0;
      if (now - last < PREFETCH_COOLDOWN_MS) continue;
      prefetchedEndpoints.set(target.endpoint, now);
      // Lightweight background GET warm-up
      api.get(target.endpoint.replace(/^\/api/, '')).catch(() => {});
    }
  }

  public async reportOutcome(params: {
    predictionId?: string;
    domain?: 'feed' | 'reels' | 'stories' | 'notifications' | 'messaging' | 'discovery' | 'marketplace' | 'session';
    targetRef?: string;
    outcome: boolean | 0 | 1;
    outcomeType?: string;
    outcomeValue?: number;
  }): Promise<void> {
    try {
      await api.post('/intelligence/sic/outcome', params);
    } catch {
      // fail-open
    }
  }

  public async getExperimentAssignment(experimentKey: string): Promise<{
    experimentKey: string;
    variantKey: string;
    params: Record<string, unknown>;
    active: boolean;
  }> {
    try {
      const { data } = await api.get(`/intelligence/sic/experiment/${encodeURIComponent(experimentKey)}`);
      return data;
    } catch {
      return { experimentKey, variantKey: 'control', params: {}, active: false };
    }
  }

  public async recordExperimentMetric(
    experimentKey: string,
    variantKey: string,
    opts: { converted?: boolean; guardrailBreach?: boolean } = {}
  ): Promise<void> {
    try {
      await api.post(`/intelligence/sic/experiment/${encodeURIComponent(experimentKey)}/metric`, {
        variantKey,
        converted: Boolean(opts.converted),
        guardrailBreach: Boolean(opts.guardrailBreach),
      });
    } catch {
      // fail-open
    }
  }
}

export const sicClient = new SicClientService();
