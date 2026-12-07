import { localBehaviourEngine } from '../intelligence/LocalBehaviourEngine';

export interface ProbabilisticWakeEstimate {
  morningHour: number;
  afternoonHour: number;
  eveningHour: number;
  confidence: number;
  source: 'sic_histogram_and_unlocks' | 'cold_start_prior';
}

const STORAGE_KEY_UNLOCK_HOURS = 'sparkle_unlock_hours_histogram_v1';

/**
 * WakePredictionService — estimates likely waking / active windows
 * probabilistically from SIC's on-device hourly activity histogram and
 * optional passive USER_PRESENT unlock signals.
 *
 * Strictly probabilistic: never claims to know physical sleep/waking states.
 */
class WakePredictionService {
  private unlockHistogram: number[] = this.loadHistogram();

  private loadHistogram(): number[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_UNLOCK_HOURS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length === 24) return parsed.map((n) => Number(n) || 0);
      }
    } catch {
      // ignore
    }
    return new Array(24).fill(0);
  }

  public recordUnlockTimestamp(timestampMs: number): void {
    const hr = new Date(timestampMs).getHours();
    if (hr >= 0 && hr < 24) {
      this.unlockHistogram[hr] = (this.unlockHistogram[hr] || 0) + 1;
      try {
        localStorage.setItem(STORAGE_KEY_UNLOCK_HOURS, JSON.stringify(this.unlockHistogram));
      } catch {
        // ignore
      }
    }
  }

  public estimateWakeWindows(): ProbabilisticWakeEstimate {
    const profile = localBehaviourEngine.getProfile();
    const activity = profile.hourlyActivityHistogram || new Array(24).fill(0);

    // Combine SIC app activity + optional unlock histogram
    const combined = activity.map((v, i) => (Number(v) || 0) + (this.unlockHistogram[i] || 0) * 0.5);
    const totalSignals = combined.reduce((s, v) => s + v, 0);

    if (totalSignals < 4) {
      return {
        morningHour: 8,
        afternoonHour: 14,
        eveningHour: 19,
        confidence: 0.15,
        source: 'cold_start_prior',
      };
    }

    const pickPeak = (startHour: number, endHour: number, fallback: number): number => {
      let bestHr = fallback;
      let bestVal = -1;
      for (let h = startHour; h <= endHour; h++) {
        if (combined[h] > bestVal) {
          bestVal = combined[h];
          bestHr = h;
        }
      }
      return bestVal > 0 ? bestHr : fallback;
    };

    return {
      morningHour: pickPeak(6, 11, 8),
      afternoonHour: pickPeak(12, 17, 14),
      eveningHour: pickPeak(18, 22, 19),
      confidence: Number(Math.min(0.92, 0.2 + 0.72 * (1 - Math.exp(-totalSignals / 40))).toFixed(3)),
      source: 'sic_histogram_and_unlocks',
    };
  }
}

export const wakePredictionService = new WakePredictionService();
