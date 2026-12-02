import { localBehaviourEngine } from './LocalBehaviourEngine';
import type { BehaviouralProfile, PredictionSnapshot } from '../../types/intelligence';

/**
 * Beta-binomial Laplace/prior smoothed probability:
 *   P = (priorAlpha + hits) / (priorAlpha + priorBeta + totalTrials)
 * Ensures cold-start users receive sensible fallbacks instead of 0% or 100%.
 */
function smoothedProb(hits: number, trials: number, priorMean: number, priorStrength = 4): number {
  const safeTrials = Math.max(0, trials);
  const safeHits = Math.max(0, Math.min(hits, safeTrials));
  const alpha = priorMean * priorStrength;
  const beta = (1 - priorMean) * priorStrength;
  const val = (alpha + safeHits) / (alpha + beta + safeTrials);
  return Number(Math.max(0.01, Math.min(0.99, val)).toFixed(4));
}

/**
 * PredictiveBehaviourEngine — lightweight, explainable local probabilistic model.
 * Computes live engagement probabilities & confidence directly from encrypted device history.
 */
class PredictiveBehaviourEngineService {
  private lastSnapshot: PredictionSnapshot | null = null;

  public computePredictions(profileOverride?: BehaviouralProfile): PredictionSnapshot {
    const p = profileOverride || localBehaviourEngine.getProfile();

    const nStats = p.notificationStats;
    const notifTrials = Math.max(nStats.delivered, nStats.opened + nStats.dismissed + nStats.ignored);
    const notifOpenProb = smoothedProb(nStats.opened, notifTrials, 0.35, 5);
    const notifWithin5mProb = smoothedProb(nStats.openedWithin5m, notifTrials, 0.18, 5);
    const notifLaterProb = smoothedProb(nStats.openedLater, notifTrials, 0.17, 5);
    const notifDismissProb = smoothedProb(nStats.dismissed, notifTrials, 0.25, 5);

    const categoryIgnoreProbs: Record<string, number> = {};
    for (const [cat, stats] of Object.entries(nStats.byCategory)) {
      const catTrials = Math.max(stats.delivered, stats.opened + stats.dismissed);
      const ignoredOrDismissed = Math.max(0, catTrials - stats.opened);
      categoryIgnoreProbs[cat] = smoothedProb(ignoredOrDismissed, catTrials, 0.4, 3);
    }

    // Best local hour derived from user's real hourly histogram (default 18:00 if empty)
    let bestLocalHour = 18;
    let maxHourCount = 0;
    p.hourlyActivityHistogram.forEach((cnt, hr) => {
      if (cnt > maxHourCount) {
        maxHourCount = cnt;
        bestLocalHour = hr;
      }
    });

    // Messaging probabilities (metadata only — never message text)
    const mStats = p.messageMetaStats;
    const replyProb = smoothedProb(mStats.repliedCount, mStats.incomingSignals, 0.65, 4);
    const msgNotifOpenProb = smoothedProb(mStats.notifOpens, Math.max(mStats.notifOpens, nStats.delivered), 0.55, 4);
    const revisitConversationProb = smoothedProb(
      mStats.conversationRevisits,
      Math.max(1, mStats.repliedCount + mStats.incomingSignals),
      0.4,
      5
    );

    // Post probabilities
    const postTrials = Math.max(1, p.postStats.opens + (p.featureVisits.home || 0));
    const postOpenProb = smoothedProb(p.postStats.opens, postTrials, 0.42, 5);
    const postLikeProb = smoothedProb(p.postStats.likes, p.postStats.opens, 0.28, 4);
    const postCommentOpenProb = smoothedProb(p.postStats.commentOpens, p.postStats.opens, 0.22, 4);
    const postCommentProb = smoothedProb(p.postStats.comments, p.postStats.commentOpens, 0.18, 4);
    const postShareProb = smoothedProb(p.postStats.shares, p.postStats.opens, 0.08, 5);
    const postVisitCreatorProb = smoothedProb(p.postStats.creatorVisits, p.postStats.opens, 0.14, 4);

    // Reel probabilities
    const reelViews = p.reelStats.views;
    const reelWatchProb = smoothedProb(reelViews, Math.max(reelViews, p.featureVisits.reels || 0), 0.55, 4);
    const reelCompleteProb = smoothedProb(p.reelStats.completions, reelViews, 0.48, 4);
    const reelReplayProb = smoothedProb(p.reelStats.replays, reelViews, 0.12, 5);
    const reelLikeProb = smoothedProb(p.reelStats.likes, reelViews, 0.24, 4);
    const reelShareProb = smoothedProb(p.reelStats.shares, reelViews, 0.09, 5);
    const reelVisitCreatorProb = smoothedProb(p.reelStats.creatorVisits, reelViews, 0.15, 4);

    // Feature adoption probabilities across sessions
    const totalVisits = Math.max(
      1,
      Object.values(p.featureVisits).reduce((sum, v) => sum + v, 0)
    );
    const storiesProb = smoothedProb(p.featureVisits.stories || 0, totalVisits, 0.25, 6);
    const marketplaceProb = smoothedProb(p.featureVisits.marketplace || 0, totalVisits, 0.12, 6);
    const groupsProb = smoothedProb(p.featureVisits.groups || 0, totalVisits, 0.14, 6);
    const discoveryProb = smoothedProb(p.featureVisits.discovery || 0, totalVisits, 0.20, 6);
    const sparklePayProb = smoothedProb(p.featureVisits.sparkle_pay || 0, totalVisits, 0.08, 6);

    // Calibrated confidence: grows smoothly from ~0.10 (new user) toward 0.95 as observations grow
    const totalEvidence = totalVisits + notifTrials + reelViews + p.postStats.opens + mStats.repliedCount;
    const confidence = Number(Math.min(0.96, 0.1 + 0.86 * (1 - Math.exp(-totalEvidence / 45))).toFixed(3));

    const snapshot: PredictionSnapshot = {
      computedAt: Date.now(),
      confidence,
      notifications: {
        openProb: notifOpenProb,
        openWithin5mProb: notifWithin5mProb,
        openLaterProb: notifLaterProb,
        dismissProb: notifDismissProb,
        categoryIgnoreProbs,
        bestLocalHour,
      },
      messages: {
        replyProb,
        expectedResponseSec: Math.round(mStats.ewmaReplyLatencySec),
        openNotificationProb: msgNotifOpenProb,
        revisitConversationProb,
      },
      posts: {
        openProb: postOpenProb,
        likeProb: postLikeProb,
        commentOpenProb: postCommentOpenProb,
        commentProb: postCommentProb,
        shareProb: postShareProb,
        visitCreatorProb: postVisitCreatorProb,
      },
      reels: {
        watchProb: reelWatchProb,
        completeProb: reelCompleteProb,
        replayProb: reelReplayProb,
        likeProb: reelLikeProb,
        shareProb: reelShareProb,
        visitCreatorProb: reelVisitCreatorProb,
      },
      features: {
        storiesProb,
        marketplaceProb,
        groupsProb,
        discoveryProb,
        sparklePayProb,
      },
    };

    this.lastSnapshot = snapshot;
    return snapshot;
  }

  public getLastPredictions(): PredictionSnapshot {
    return this.lastSnapshot || this.computePredictions();
  }
}

export { PredictiveBehaviourEngineService };
export const predictiveBehaviourEngine = new PredictiveBehaviourEngineService();
export default predictiveBehaviourEngine;
