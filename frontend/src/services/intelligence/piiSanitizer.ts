/**
 * Strict PII & secret sanitizer for all behavioral telemetry before local storage or sync.
 * Ensures passwords, auth tokens, message contents, private keys, emails, and raw URLs
 * with sensitive query strings never enter the intelligence store.
 */

const FORBIDDEN_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'refreshtoken',
  'accesstoken',
  'authtoken',
  'secret',
  'privatekey',
  'messagebody',
  'messagecontent',
  'content',
  'text',
  'body',
  'pin',
  'otp',
  'creditcard',
  'cvv',
  'email',
  'phone',
  'phonenumber',
]);

export function sanitizeContentRef(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  // Never keep message text or emails — only short IDs/slugs
  if (trimmed.includes('@') || trimmed.length > 96) {
    return `ref_${fnv1aHex(trimmed)}`;
  }
  return trimmed.replace(/[^a-zA-Z0-9_.:/-]/g, '').slice(0, 64) || undefined;
}

export function sanitizeRouteScreen(path?: string | null): string {
  if (!path || typeof path !== 'string') return 'unknown';
  const clean = path.split('?')[0].split('#')[0].trim().toLowerCase();
  if (!clean || clean === '/' || clean === '/home' || clean.startsWith('/dashboard')) return 'home';
  if (clean.startsWith('/messages')) return 'messages';
  if (clean.startsWith('/stories') || clean.startsWith('/story') || clean.startsWith('/afterglow')) return 'stories';
  if (clean.startsWith('/moments')) return 'reels';
  if (clean.startsWith('/connect') || clean.startsWith('/explore')) return 'discovery';
  if (clean.startsWith('/marketplace') || clean.startsWith('/shop')) return 'marketplace';
  if (clean.startsWith('/profile')) return 'profile';
  if (clean.startsWith('/groups') || clean.startsWith('/clubs')) return 'groups';
  if (clean.startsWith('/confessions')) return 'confessions';
  if (clean.startsWith('/wallet') || clean.startsWith('/pay') || clean.startsWith('/boost')) return 'sparkle_pay';
  if (clean.startsWith('/streams') || clean.startsWith('/live')) return 'live';
  if (clean.startsWith('/settings')) return 'settings';
  if (clean.startsWith('/notifications')) return 'notifications';
  if (clean.startsWith('/search')) return 'search';
  if (clean.startsWith('/ai')) return 'sparkle_ai';
  if (clean.startsWith('/admin')) return 'admin';
  return 'other';
}

export function sanitizeMetadata(
  input?: Record<string, unknown>
): Record<string, string | number | boolean | null> | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(input)) {
    const normalized = k.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (FORBIDDEN_KEYS.has(normalized)) continue;
    if (v === null) {
      clean[k.slice(0, 48)] = null;
    } else if (typeof v === 'boolean' || typeof v === 'number') {
      if (typeof v === 'number' && !Number.isFinite(v)) continue;
      clean[k.slice(0, 48)] = v;
    } else if (typeof v === 'string') {
      // Strip JWT-looking strings or long free-form strings
      if (v.length > 80 || v.startsWith('eyJ') || v.includes('BEGIN PRIVATE KEY')) continue;
      clean[k.slice(0, 48)] = v;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

function fnv1aHex(str: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
