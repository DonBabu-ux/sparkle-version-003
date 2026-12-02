'use strict';

const crypto = require('crypto');

/**
 * Clamp a number between min and max.
 */
function clamp(value, min = 0, max = 1) {
    const n = Number(value);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
}

/**
 * Beta-binomial Laplace/prior smoothed probability.
 * Guarantees safe cold-start priors without 0% or 100% hard-cliffs.
 */
function smoothedProb(hits, trials, priorMean = 0.5, priorStrength = 5) {
    const safeTrials = Math.max(0, Number(trials) || 0);
    const safeHits = Math.max(0, Math.min(Number(hits) || 0, safeTrials));
    const alpha = priorMean * priorStrength;
    const beta = (1 - priorMean) * priorStrength;
    const val = (alpha + safeHits) / (alpha + beta + safeTrials);
    return Number(clamp(val, 0.01, 0.99).toFixed(4));
}

/**
 * Time-decay multiplier using exponential decay: exp(-lambda * ageHours).
 */
function timeDecay(ageHours, lambda = 0.1, floor = 0.05) {
    const h = Math.max(0, Number(ageHours) || 0);
    return Number(Math.max(floor, Math.exp(-lambda * h)).toFixed(4));
}

/**
 * Deterministic consistent hashing into weighted experiment variants.
 * Ensures the same user + experiment always maps to the same variant.
 */
function deterministicVariantBucket(experimentKey, subjectId, variants) {
    if (!Array.isArray(variants) || variants.length === 0) {
        return { key: 'control', weight: 100 };
    }
    const normalized = variants.map((v) => ({
        key: String(v.key || 'control'),
        weight: Math.max(0, Number(v.weight ?? 1) || 0),
        params: v.params || {},
    }));
    const totalWeight = normalized.reduce((acc, v) => acc + v.weight, 0);
    if (totalWeight <= 0) return normalized[0];

    const digest = crypto
        .createHash('sha256')
        .update(`${experimentKey}::${subjectId}`)
        .digest();
    // Use unsigned 32-bit integer modulo 10000 for 0.01% bucket resolution
    const bucket = (digest.readUInt32BE(0) % 10000) / 10000;
    const target = bucket * totalWeight;

    let cumulative = 0;
    for (const v of normalized) {
        cumulative += v.weight;
        if (target <= cumulative) return v;
    }
    return normalized[normalized.length - 1];
}

/**
 * Computes calibration bins, accuracy, precision, recall, F1, and Brier score
 * for an array of prediction outcomes `{ predicted_prob, outcome }`.
 */
function computeEvaluationMetrics(rows) {
    const bins = Array.from({ length: 10 }, (_, idx) => ({
        bin: `${idx * 10}-${(idx + 1) * 10}%`,
        min: idx / 10,
        max: (idx + 1) / 10,
        count: 0,
        avgPredicted: 0,
        empiricalRate: 0,
        _sumPred: 0,
        _sumOut: 0,
    }));

    let total = 0;
    let brierSum = 0;
    let tp = 0;
    let fp = 0;
    let tn = 0;
    let fn = 0;

    for (const row of rows || []) {
        if (row.outcome === null || row.outcome === undefined) continue;
        const p = clamp(Number(row.predicted_prob), 0, 1);
        const y = Number(row.outcome) >= 1 ? 1 : 0;

        total++;
        brierSum += (p - y) * (p - y);

        const predPositive = p >= 0.5;
        if (predPositive && y === 1) tp++;
        else if (predPositive && y === 0) fp++;
        else if (!predPositive && y === 0) tn++;
        else fn++;

        const binIdx = Math.min(9, Math.floor(p * 10));
        bins[binIdx].count++;
        bins[binIdx]._sumPred += p;
        bins[binIdx]._sumOut += y;
    }

    const accuracy = total > 0 ? Number(((tp + tn) / total).toFixed(4)) : null;
    const precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(4)) : null;
    const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(4)) : null;
    const brierScore = total > 0 ? Number((brierSum / total).toFixed(4)) : null;

    let ece = 0;
    const formattedBins = bins.map((b) => {
        if (b.count > 0) {
            const avgPred = b._sumPred / b.count;
            const emp = b._sumOut / b.count;
            ece += (b.count / total) * Math.abs(avgPred - emp);
            return {
                bin: b.bin,
                count: b.count,
                avgPredicted: Number(avgPred.toFixed(4)),
                empiricalRate: Number(emp.toFixed(4)),
            };
        }
        return { bin: b.bin, count: 0, avgPredicted: null, empiricalRate: null };
    });

    return {
        evaluatedCount: total,
        accuracy,
        precision,
        recall,
        brierScore,
        expectedCalibrationError: total > 0 ? Number(ece.toFixed(4)) : null,
        confusion: { tp, fp, tn, fn },
        calibrationBins: formattedBins,
    };
}

module.exports = {
    clamp,
    smoothedProb,
    timeDecay,
    deterministicVariantBucket,
    computeEvaluationMetrics,
};
