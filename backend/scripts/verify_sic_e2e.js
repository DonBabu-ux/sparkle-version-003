'use strict';

const path = require('path');
const assert = require('node:assert/strict');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const pool = require('../config/database');

const predictionEval = require('../services/sic/PredictionEvaluationEngine');
const experimentation = require('../services/sic/ExperimentationEngine');
const retentionProduct = require('../services/sic/RetentionProductEngine');
const insightGenerator = require('../services/sic/InsightGeneratorService');

async function run() {
    console.log('🧪 Running Sparkle Intelligence Core (SIC) live DB integration check...');

    // 1. Model Registry check
    const activeModel = await predictionEval.getActiveModel('global');
    assert.equal(activeModel.version, 'sic-v1.0.0');

    // 2. Log prediction + report outcome + verify evaluation report
    const testIntelId = '00000000-0000-4000-8000-00000000e2e1';
    const predId = predictionEval.logPrediction({
        domain: 'feed',
        modelVersion: activeModel.version,
        userIntelligenceId: testIntelId,
        targetRef: 'e2e-post-1',
        predictedProb: 0.82,
        confidence: 0.65,
        deviceClass: 'high',
        networkType: 'wifi',
    });

    // Poll briefly for fire-and-forget insert on remote MySQL
    let outcomeRes = { updated: false };
    for (let attempt = 0; attempt < 8; attempt++) {
        await new Promise((r) => setTimeout(r, 500));
        outcomeRes = await predictionEval.reportPredictionOutcome({
            predictionId: predId,
            outcome: true,
            outcomeType: 'post_open',
        });
        if (outcomeRes.updated) break;
    }
    assert.equal(outcomeRes.updated, true);

    const evalReport = await predictionEval.getEvaluationReport({ days: 7 });
    assert.ok(evalReport.totalLogged >= 1);

    // 3. Experiment lifecycle + sticky assignment + rollback
    const expKey = 'sic_e2e_test_exp';
    await pool.query('DELETE FROM sic_experiment_metrics WHERE experiment_key = ?', [expKey]);
    await pool.query('DELETE FROM sic_experiment_assignments WHERE experiment_key = ?', [expKey]);
    await pool.query('DELETE FROM sic_experiments WHERE experiment_key = ?', [expKey]);

    await experimentation.createExperiment({
        experimentKey: expKey,
        name: 'E2E Test Experiment',
        hypothesis: 'Verify sticky assignment and rollback',
        targetFeature: 'feed',
        primaryMetric: 'open_rate',
        activateNow: true,
    });
    const assign1 = await experimentation.getAssignment(expKey, testIntelId, { personalizationAllowed: true });
    const assign2 = await experimentation.getAssignment(expKey, testIntelId, { personalizationAllowed: true });
    assert.equal(assign1.active, true);
    assert.equal(assign1.variantKey, assign2.variantKey);

    await experimentation.updateExperimentStatus({
        experimentKey: expKey,
        status: 'rolled_back',
        rollbackReason: 'E2E cleanup test',
    });

    // 4. Retention, UX, Monetisation & Insights checks
    const [ret, ux, mon, insights] = await Promise.all([
        retentionProduct.getRetentionMetrics(30),
        retentionProduct.getUserExperienceInsights(14),
        retentionProduct.getMonetisationInsights(30),
        insightGenerator.listInsights({ limit: 5 }),
    ]);
    assert.ok(ret.cohorts && typeof ret.cohorts.totalRealUsers === 'number');
    assert.ok(Array.isArray(ux.flaggedFriction));
    assert.ok(mon.policyGuardrail.includes('zero dynamic pricing'));
    assert.ok(Array.isArray(insights));

    // Clean synthetic E2E rows
    await pool.query('DELETE FROM sic_prediction_logs WHERE prediction_id = ?', [predId]);
    await pool.query('DELETE FROM sic_experiment_metrics WHERE experiment_key = ?', [expKey]);
    await pool.query('DELETE FROM sic_experiment_assignments WHERE experiment_key = ?', [expKey]);
    await pool.query('DELETE FROM sic_experiments WHERE experiment_key = ?', [expKey]);

    console.log('✅ SIC E2E verification passed cleanly!');
    process.exit(0);
}

run().catch((err) => {
    console.error('❌ SIC E2E verification failed:', err);
    process.exit(1);
});
