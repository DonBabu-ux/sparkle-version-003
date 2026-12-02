'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    smoothedProb,
    timeDecay,
    deterministicVariantBucket,
    computeEvaluationMetrics,
} = require('../backend/services/sic/math');
const { DeviceOptimisationEngine } = require('../backend/services/sic/DeviceOptimisationEngine');
const { FeedIntelligenceEngine } = require('../backend/services/sic/FeedIntelligenceEngine');
const { ReelIntelligenceEngine } = require('../backend/services/sic/ReelIntelligenceEngine');
const { ServerNotificationIntelligenceEngine } = require('../backend/services/sic/NotificationIntelligenceEngine');
const { MessagingIntelligenceEngine } = require('../backend/services/sic/MessagingIntelligenceEngine');
const { DiscoveryMarketplaceEngine } = require('../backend/services/sic/DiscoveryMarketplaceEngine');

test('math: smoothedProb & computeEvaluationMetrics calibration', () => {
    const pCold = smoothedProb(0, 0, 0.35, 5);
    assert.equal(pCold, 0.35);

    const pWarm = smoothedProb(9, 10, 0.35, 5);
    assert.ok(pWarm > 0.7 && pWarm < 0.8);

    const decay = timeDecay(24, 0.1, 0.05);
    assert.ok(decay >= 0.05 && decay < 0.2);

    const evalRes = computeEvaluationMetrics([
        { predicted_prob: 0.9, outcome: 1 },
        { predicted_prob: 0.8, outcome: 1 },
        { predicted_prob: 0.2, outcome: 0 },
        { predicted_prob: 0.1, outcome: 0 },
    ]);
    assert.equal(evalRes.evaluatedCount, 4);
    assert.equal(evalRes.accuracy, 1);
    assert.equal(evalRes.precision, 1);
    assert.equal(evalRes.recall, 1);
    assert.ok(evalRes.brierScore < 0.03);
});

test('math: deterministicVariantBucket assigns consistently', () => {
    const variants = [
        { key: 'control', weight: 50 },
        { key: 'treatment', weight: 50 },
    ];
    const first = deterministicVariantBucket('exp_feed_1', 'user-abc-123', variants);
    const second = deterministicVariantBucket('exp_feed_1', 'user-abc-123', variants);
    assert.equal(first.key, second.key);
});

test('DeviceOptimisationEngine adapts to constrained network and low battery', () => {
    const engine = new DeviceOptimisationEngine();

    const constrained = engine.getAdaptivePolicy(
        { dataSavingMode: false },
        { networkTransport: 'cellular', effectiveType: '2g', batteryLevel: 12, isCharging: false }
    );
    assert.equal(constrained.mediaQuality, 'low');
    assert.equal(constrained.allowVideoAutoplay, false);
    assert.equal(constrained.allowBackgroundPrefetch, false);
    assert.equal(constrained.deferNonUrgentSync, true);

    const optimal = engine.getAdaptivePolicy(
        { dataSavingMode: false },
        { networkTransport: 'wifi', effectiveType: '4g', batteryLevel: 85, isCharging: true, perfClass: 'high' }
    );
    assert.equal(optimal.mediaQuality, 'high');
    assert.equal(optimal.allowVideoAutoplay, true);
    assert.equal(optimal.allowBackgroundPrefetch, true);
    assert.equal(optimal.allowVideoPreload, true);
});

test('FeedIntelligenceEngine enforces diversity and respects opt-out', () => {
    const feed = new FeedIntelligenceEngine();
    const posts = [
        { post_id: 'p1', user_id: 'c1', category: 'tech', sparks: 20, views: 40, created_at: new Date().toISOString() },
        { post_id: 'p2', user_id: 'c1', category: 'tech', sparks: 19, views: 40, created_at: new Date().toISOString() },
        { post_id: 'p3', user_id: 'c2', category: 'music', sparks: 18, views: 40, created_at: new Date().toISOString() },
    ];

    const ranked = feed.scoreAndRankPosts({
        posts,
        userProfile: { personalizationAllowed: false, predictions: { posts: { openProb: 0.42 } } },
        deviceContext: { networkTransport: 'wifi' },
        logTopPredictions: false,
    });
    assert.equal(ranked.length, 3);
    assert.equal(ranked[0]._sic.personalized, false);
    // Repeated creator c1's second post receives diversity penalty relative to c2
    const c1Posts = ranked.filter((p) => p.user_id === 'c1');
    assert.ok(c1Posts[0]._sic.score > c1Posts[1]._sic.score);
});

test('ReelIntelligenceEngine re-ranks and applies creator spacing', () => {
    const reelsEngine = new ReelIntelligenceEngine();
    const reels = [
        { moment_id: 'm1', user_id: 'u1', category: 'comedy', view_count: 100, spark_count: 30, exploration_score: 2.0 },
        { moment_id: 'm2', user_id: 'u1', category: 'comedy', view_count: 100, spark_count: 29, exploration_score: 1.99 },
        { moment_id: 'm3', user_id: 'u2', category: 'campus', view_count: 100, spark_count: 28, exploration_score: 1.95 },
    ];
    const ranked = reelsEngine.rerankReels({
        reels,
        userProfile: { personalizationAllowed: true, predictions: { reels: { completeProb: 0.7 } } },
        deviceContext: { networkTransport: 'wifi' },
        logTopPredictions: false,
    });
    assert.equal(ranked[0].moment_id, 'm1');
    assert.equal(ranked[1].moment_id, 'm3');
});

test('NotificationIntelligenceEngine never suppresses critical alerts', () => {
    const notif = new ServerNotificationIntelligenceEngine();
    const profile = {
        autoSuppressNotifications: true,
        predictions: {
            notifications: {
                openProb: 0.1,
                categoryIgnoreProbs: { security: 0.99, promotional: 0.95 },
            },
        },
    };
    const sec = notif.predictEngagement({
        userProfile: profile,
        notificationContext: { category: 'security', priority: 'critical' },
    });
    assert.equal(sec.shouldSuppressForFatigue, false);
});

test('MessagingIntelligenceEngine & DiscoveryMarketplaceEngine work without private text', () => {
    const msg = new MessagingIntelligenceEngine();
    const res = msg.predictMessageResponse({
        userProfile: { predictions: { messages: { replyProb: 0.8 } } },
        conversationMetadata: { conversationRef: 'conv-1', unreadCount: 2, oldestUnreadAgeHours: 1 },
    });
    assert.ok(res.replyProb > 0.7);
    assert.equal(res.shouldPrepareMetadataPrefetch, true);

    const dm = new DiscoveryMarketplaceEngine();
    const users = dm.scoreDiscoveryUsers({
        users: [
            { user_id: 'u1', campus: 'Main', major: 'CS', creator_reputation: 0.9 },
            { user_id: 'u2', campus: 'West', major: 'Art', creator_reputation: 0.9 },
        ],
        userProfile: { personalizationAllowed: true, campus: 'Main', major: 'CS', predictions: { features: { discoveryProb: 0.4 } } },
        logTopPredictions: false,
    });
    assert.equal(users[0].user_id, 'u1');
});
