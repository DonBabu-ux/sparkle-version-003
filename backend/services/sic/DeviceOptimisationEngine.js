'use strict';

/**
 * DeviceOptimisationEngine
 *
 * Adapts Sparkle's media quality, autoplay, background sync cadence, and prefetch
 * limits to real-time device & network conditions + user data-saver preferences.
 *
 * Strictly NEVER infers user wealth or adjusts prices based on device/battery.
 */
class DeviceOptimisationEngine {
    getAdaptivePolicy(userProfile = {}, deviceContext = {}) {
        const netTransport = String(deviceContext.networkTransport || 'unknown').toLowerCase();
        const effectiveType = String(deviceContext.effectiveType || '').toLowerCase();
        const battery =
            typeof deviceContext.batteryLevel === 'number' ? deviceContext.batteryLevel : null;
        const isCharging = Boolean(deviceContext.isCharging);
        const saveData = Boolean(deviceContext.saveData || userProfile.dataSavingMode);
        const perfClass = String(deviceContext.perfClass || 'medium').toLowerCase();

        const isOffline = netTransport === 'offline';
        const isConstrainedNetwork =
            saveData ||
            netTransport === 'cellular' && (effectiveType === '2g' || effectiveType === 'slow-2g' || effectiveType === '3g') ||
            effectiveType === '2g' ||
            effectiveType === 'slow-2g';

        const isLowBattery = battery !== null && battery >= 0 && battery <= 18 && !isCharging;
        const isCriticalBattery = battery !== null && battery >= 0 && battery <= 8 && !isCharging;
        const isWifi = netTransport === 'wifi' || netTransport === 'ethernet';

        let mediaQuality = 'standard';
        if (isOffline || isCriticalBattery || saveData || effectiveType === '2g' || effectiveType === 'slow-2g') {
            mediaQuality = 'low';
        } else if (isWifi && !isLowBattery && perfClass !== 'low') {
            mediaQuality = 'high';
        }

        const allowVideoAutoplay =
            !isOffline &&
            !saveData &&
            !isLowBattery &&
            !isConstrainedNetwork &&
            (isWifi || effectiveType === '4g');

        const allowBackgroundPrefetch =
            !isOffline &&
            !saveData &&
            !isCriticalBattery &&
            (isWifi || (!isLowBattery && !isConstrainedNetwork));

        const allowVideoPreload = allowVideoAutoplay && !isLowBattery && perfClass !== 'low';

        const maxPrefetchItems = !allowBackgroundPrefetch
            ? 0
            : isWifi && !isLowBattery
              ? 6
              : 2;

        return {
            mediaQuality,
            preferLightweightPreviews: mediaQuality === 'low' || isConstrainedNetwork,
            allowVideoAutoplay,
            allowBackgroundPrefetch,
            allowVideoPreload,
            maxPrefetchItems,
            deferNonUrgentSync: isOffline || isCriticalBattery || (isLowBattery && netTransport === 'cellular'),
            reasons: {
                isOffline,
                isConstrainedNetwork,
                isLowBattery,
                isCriticalBattery,
                saveData,
                isWifi,
            },
        };
    }
}

module.exports = new DeviceOptimisationEngine();
module.exports.DeviceOptimisationEngine = DeviceOptimisationEngine;
