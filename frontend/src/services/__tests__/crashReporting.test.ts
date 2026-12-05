// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Web platform: the plugin does not exist here, and every call must be a
// silent no-op rather than an unhandled rejection.
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false, getPlatform: () => 'web' },
  registerPlugin: () => ({
    recordNonFatal: vi.fn().mockRejectedValue(new Error('not implemented on web')),
    log: vi.fn().mockRejectedValue(new Error('not implemented on web')),
    setUserId: vi.fn().mockRejectedValue(new Error('not implemented on web')),
    isAvailable: vi.fn().mockRejectedValue(new Error('not implemented on web')),
  }),
}));

import { crashReporting, describeError, initCrashReporting } from '../crashReporting';

describe('crashReporting', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports itself unavailable on web and never throws', async () => {
    const available = await crashReporting.checkAvailability();

    expect(available).toBe(false);
    expect(crashReporting.isAvailable()).toBe(false);

    expect(() =>
      crashReporting.logError(new Error('boom'), { kind: 'window.error' }),
    ).not.toThrow();
    expect(() => crashReporting.log('breadcrumb')).not.toThrow();
    expect(() => crashReporting.setUserId('user-1')).not.toThrow();
  });

  it('installs the global error and rejection handlers', () => {
    const addSpy = vi.spyOn(window, 'addEventListener');

    crashReporting.installGlobalHandlers();

    expect(addSpy).toHaveBeenCalledWith('error', expect.any(Function));
    expect(addSpy).toHaveBeenCalledWith('unhandledrejection', expect.any(Function));
  });

  it('installs handlers idempotently', () => {
    crashReporting.installGlobalHandlers();
    const addSpy = vi.spyOn(window, 'addEventListener');

    crashReporting.installGlobalHandlers();

    expect(addSpy).not.toHaveBeenCalled();
  });

  it('describes thrown values for the native bridge', () => {
    const err = new Error('socket died');
    expect(describeError(err)).toEqual({ message: 'socket died', stack: err.stack });

    expect(describeError('plain string')).toEqual({ message: 'plain string' });
    expect(describeError({ code: 'ECONNRESET' })).toEqual({ message: '{"code":"ECONNRESET"}' });
    expect(describeError(null)).toEqual({ message: 'null' });
  });

  it('exposes a startup entry point that never throws on web', () => {
    expect(() => initCrashReporting()).not.toThrow();
  });
});