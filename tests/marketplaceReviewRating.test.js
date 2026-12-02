/**
 * Regression test: the winning createReview must maintain the listing's
 * average_rating (it never did, because the only caller of
 * updateAverageRating was a shadowed (dead) earlier createReview).
 *
 * The method is extracted from the model source and run against a fake pool
 * with a stubbed updateAverageRating bound as `this`, so the real code runs
 * with no DB/Firebase.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const SRC = fs.readFileSync(require.resolve('../backend/models/Marketplace.js'), 'utf8').replace(/\r\n/g, '\n');

function winningCreateReviewBody() {
    const start = SRC.lastIndexOf('static async createReview(reviewData) {');
    const end = SRC.indexOf('static async blockUser(', start);
    assert.ok(start !== -1 && end !== -1, 'winning createReview not found');
    const slice = SRC.slice(start, end);
    return slice.slice(slice.indexOf('{') + 1, slice.lastIndexOf('}'));
}

function harness(existing) {
    const ratingCalls = [];
    const inserts = [];
    let selectCalls = 0;
    const pool = {
        query: async (sql, params) => {
            const s = String(sql);
            if (/^CREATE TABLE/.test(s)) return [[]];
            if (/^SELECT review_id FROM marketplace_reviews/.test(s)) { selectCalls++; return existing ? [[{ review_id: 'r-existing' }]] : [[]]; }
            if (/^UPDATE marketplace_reviews SET rating/.test(s)) return [{ affectedRows: 1 }];
            if (/^INSERT INTO marketplace_reviews/.test(s)) { inserts.push(params); return [{ affectedRows: 1 }]; }
            return [[]];
        },
    };
    const uuidv4 = () => 'r-new';
    const logger = { info() {}, warn() {}, error() {} };
    const fn = new Function('pool', 'uuidv4', 'logger',
        'return async function (reviewData) {' + winningCreateReviewBody() + '\n}')(pool, uuidv4, logger);
    const thiz = { updateAverageRating: async (id) => { ratingCalls.push(id); } };
    return { run: (data) => fn.call(thiz, data), ratingCalls, inserts };
}

const DATA = { listing_id: 'L-100', reviewer_id: 'buyer-1', reviewee_id: 'seller-9', rating: 5, comment: 'Great' };

describe('winning createReview maintains average_rating', () => {
    it('refreshes the rating after inserting a new review', async () => {
        const h = harness(false);
        const res = await h.run(DATA);
        assert.equal(res.updated, false);
        assert.equal(h.inserts.length, 1, 'a review was inserted');
        assert.deepEqual(h.ratingCalls, ['L-100'], 'updateAverageRating called with the listing id');
    });

    it('refreshes the rating after updating an existing review', async () => {
        const h = harness(true);
        const res = await h.run(DATA);
        assert.equal(res.updated, true);
        assert.equal(h.inserts.length, 0, 'no insert on the update path');
        assert.deepEqual(h.ratingCalls, ['L-100'], 'updateAverageRating called with the listing id');
    });

    it('does not call updateAverageRating when there is no listing (null)', async () => {
        const h = harness(false);
        await h.run({ ...DATA, listing_id: null });
        assert.deepEqual(h.ratingCalls, [], 'no listing -> no rating update');
    });
});