import { v4 as uuidv4 } from 'uuid';
import api from '../../api/api';
import { Capacitor } from '@capacitor/core';
import type { IntelligenceIdentity } from '../../types/intelligence';
import { logger } from '../../utils/logger';

const KEY_USER_INTEL_ID = 'sparkle_intel_uid_v1';
const KEY_DEVICE_INTEL_ID = 'sparkle_intel_did_v1';

/**
 * IdentityManager — generates and maintains non-hardware-fingerprinted,
 * revocable internal intelligence identifiers:
 *  - User Intelligence ID (random UUID per account link)
 *  - Device Intelligence ID (random UUID per app install, never IMEI/MAC/serial/adId)
 *  - Session ID (fresh per Sparkle launch/session)
 *  - Event ID (fresh UUID per event)
 */
class IdentityManagerService {
  private userIntelIds: Record<string, string> = {};
  private deviceIntelId: string | null = null;
  private sessionId: string = uuidv4();
  private registeredUserIds = new Set<string>();

  constructor() {
    this.load();
  }

  private load(): void {
    try {
      const rawUids = localStorage.getItem(KEY_USER_INTEL_ID);
      if (rawUids) {
        this.userIntelIds = JSON.parse(rawUids);
      }
      const did = localStorage.getItem(KEY_DEVICE_INTEL_ID);
      if (did && did.length >= 16) {
        this.deviceIntelId = did;
      }
    } catch {
      // storage restricted
    }
  }

  private persist(): void {
    try {
      localStorage.setItem(KEY_USER_INTEL_ID, JSON.stringify(this.userIntelIds));
      if (this.deviceIntelId) {
        localStorage.setItem(KEY_DEVICE_INTEL_ID, this.deviceIntelId);
      }
    } catch {
      // ignore
    }
  }

  public getDeviceIntelligenceId(): string {
    if (!this.deviceIntelId) {
      this.deviceIntelId = uuidv4();
      this.persist();
    }
    return this.deviceIntelId;
  }

  public getUserIntelligenceId(accountUserId?: string | null): string {
    const key = accountUserId || '_local';
    if (!this.userIntelIds[key]) {
      this.userIntelIds[key] = uuidv4();
      this.persist();
    }
    return this.userIntelIds[key];
  }

  public getSessionId(): string {
    return this.sessionId;
  }

  public rotateSessionId(): string {
    this.sessionId = uuidv4();
    return this.sessionId;
  }

  public generateEventId(): string {
    return uuidv4();
  }

  public getIdentity(accountUserId?: string | null): IntelligenceIdentity {
    return {
      userIntelligenceId: this.getUserIntelligenceId(accountUserId),
      deviceIntelligenceId: this.getDeviceIntelligenceId(),
      sessionId: this.sessionId,
    };
  }

  /**
   * Registers/syncs the random intelligence IDs with the authenticated Sparkle account
   * on the server so the backend knows the account <-> userIntelligenceId relationship
   * without storing any hardware serial or IMEI.
   */
  public async ensureServerRegistration(accountUserId: string): Promise<void> {
    if (!accountUserId || this.registeredUserIds.has(accountUserId)) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    try {
      const deviceIntelligenceId = this.getDeviceIntelligenceId();
      const res = await api.post('/intelligence/identity/register', {
        proposedUserIntelligenceId: this.getUserIntelligenceId(accountUserId),
        deviceIntelligenceId,
        platform: Capacitor.getPlatform(),
        deviceLabel: this.getNonInvasiveDeviceLabel(),
      });
      const serverUii = res.data?.userIntelligenceId;
      if (serverUii && typeof serverUii === 'string') {
        this.userIntelIds[accountUserId] = serverUii;
        this.persist();
      }
      this.registeredUserIds.add(accountUserId);
    } catch (err) {
      // Analytics registration must NEVER break normal app flow
      logger.debug('[IdentityManager] Deferred server registration:', (err as Error)?.message);
    }
  }

  public resetIdentityForAccount(accountUserId?: string | null): void {
    const key = accountUserId || '_local';
    delete this.userIntelIds[key];
    this.deviceIntelId = uuidv4();
    this.sessionId = uuidv4();
    if (accountUserId) this.registeredUserIds.delete(accountUserId);
    this.persist();
  }

  private getNonInvasiveDeviceLabel(): string {
    const p = Capacitor.getPlatform();
    if (p === 'android') return 'Android Device';
    if (p === 'ios') return 'iOS Device';
    return 'Web Browser';
  }
}

export const identityManager = new IdentityManagerService();
export default identityManager;
