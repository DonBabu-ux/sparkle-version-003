import { Capacitor } from '@capacitor/core';

const INSTALLATION_ID_KEY = 'sparkle_installation_id_v1';

/**
 * Generates or retrieves a persistent app-private installation ID.
 * Never uses IMEI, MAC address, serial numbers, or advertising IDs.
 */
export function getOrCreateInstallationId(): string {
  try {
    const existing = localStorage.getItem(INSTALLATION_ID_KEY);
    if (existing && existing.length >= 16) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `inst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(INSTALLATION_ID_KEY, generated);
    if (!localStorage.getItem('sparkle_device_id')) {
      localStorage.setItem('sparkle_device_id', generated);
    }
    return generated;
  } catch {
    return 'web-ephemeral-device';
  }
}

export function getDeviceDisplayName(): string {
  const platform = Capacitor.getPlatform();
  if (platform === 'android') return 'Sparkle Android App';
  if (platform === 'ios') return 'Sparkle iOS App';

  if (typeof navigator === 'undefined') return 'Sparkle Web';
  const ua = navigator.userAgent || '';
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Chrome/')
      ? 'Chrome'
      : ua.includes('Firefox/')
        ? 'Firefox'
        : ua.includes('Safari/')
          ? 'Safari'
          : 'Browser';
  const os = ua.includes('Android')
    ? 'Android'
    : ua.includes('iPhone') || ua.includes('iPad')
      ? 'iOS'
      : ua.includes('Windows')
        ? 'Windows'
        : ua.includes('Mac')
          ? 'macOS'
          : ua.includes('Linux')
            ? 'Linux'
            : 'Web';
  return `${browser} on ${os}`;
}
