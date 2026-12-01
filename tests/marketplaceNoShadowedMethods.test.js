/**
 * Guard: no method may be defined more than once in Marketplace.js.
 *
 * This class previously defined createReview 5 times, blockUser 3 times, and
 * createListing/updateListing/toggleFavorite/etc. 2 times. JavaScript keeps
 * only the last definition, so the earlier ones were silently dead - and that
 * is exactly how the lost geo (createListing), the unsafe updateListing, and
 * the never-called updateAverageRating all shipped without a failing test.
 * A source-level guard turns a re-introduced duplicate into a red suite.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const MODEL = require.resolve('../backend/models/Marketplace.js');
const SRC = fs.readFileSync(MODEL, 'utf8').replace(/\r\n/g, '\n');

function methodCounts(src) {
    const re = /^    static async ([A-Za-z0-9_]+)\s*\(/gm;
    const counts = new Map();
    let m;
    while ((m = re.exec(src))) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
    return counts;
}

describe('Marketplace.js has no shadowed (duplicate) methods', () => {
    it('every static method is defined exactly once', () => {
        const counts = methodCounts(SRC);
        const dupes = [...counts.entries()].filter(([, n]) => n > 1).map(([name, n]) => `${name} x${n}`);
        assert.deepEqual(dupes, [],
            'these methods are defined more than once; the earlier definitions are dead code and hide lost logic: ' + dupes.join(', '));
    });

    it('still defines the methods that were de-duplicated', () => {
        const counts = methodCounts(SRC);
        for (const name of ['createListing', 'updateListing', 'createReview', 'blockUser', 'toggleFavorite', 'updateAverageRating']) {
            assert.equal(counts.get(name), 1, name + ' should be defined exactly once');
        }
    });
});