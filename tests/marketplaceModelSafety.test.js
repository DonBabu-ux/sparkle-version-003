/**
 * Regression tests for the Marketplace model hardening (Slice 2).
 *
 *  1. The winning updateListing wrote `SET <column>` for whatever keys it was
 *     handed (no allowlist) with no ownership check. It now filters to
 *     ALLOWED_FIELDS and re-verifies seller ownership.
 *  2. The winning blockUser wrote marketplace_blocks while the contact/messaging
 *     checks read marketplace_user_blocks, so a block never took effect. It now
 *     writes marketplace_user_blocks.
 *
 * Methods are extracted from the model source and run against fake DB objects
 * (the module itself pulls in Firebase), exercising the real code.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const SRC = fs.readFileSync(require.resolve('../backend/models/Marketplace.js'), 'utf8').replace(/\r\n/g, '\n');

// Body text (inside the braces) of the LAST definition of a method, sliced to
// the next top-level method. Robust to template-literal braces (first `{`
// to last `}` of the region).
function lastMethodBody(sig, nextMarker) {
    const start = SRC.lastIndexOf(sig);
    assert.ok(start !== -1, sig + ' not found in Marketplace.js');
    const end = nextMarker ? SRC.indexOf(nextMarker, start) : SRC.length;
    const slice = SRC.slice(start, end);
    const open = slice.indexOf('{');
    const close = slice.lastIndexOf('}');
    return slice.slice(open + 1, close);
}

function makeDb(overrides = {}) {
    const state = Object.assign({ updateSql: '', updateParams: [], inserts: [], ownerRows: [[{ seller_id: 'owner-1' }]], blockRows: [[]] }, overrides);
    const connection = {
        beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
        query: async (sql, params) => {
            const s = String(sql);
            if (/^SELECT seller_id FROM marketplace_listings/.test(s)) return state.ownerRows;
            if (/^UPDATE marketplace_listings/.test(s)) { state.updateSql = s; state.updateParams = params; return [{ affectedRows: 1 }]; }
            return [[]];
        },
    };
    const pool = {
        getConnection: async () => connection,
        query: async (sql, params) => {
            const s = String(sql);
            if (/^CREATE TABLE/.test(s)) return [[]];
            if (/^SELECT block_id FROM marketplace_user_blocks/.test(s)) return state.blockRows;
            if (/^DELETE FROM marketplace_user_blocks/.test(s)) return [{ affectedRows: 1 }];
            if (/^INSERT INTO marketplace_user_blocks/.test(s)) { state.inserts.push(String(sql)); return [{ affectedRows: 1 }]; }
            return [[]];
        },
    };
    return { state, pool };
}
const deps = () => [() => 'uuid-fixed', { info() {}, warn() {}, error() {} }];

function runUpdate(overrides, listingId, updateData, sellerId) {
    const { state, pool } = makeDb(overrides);
    const [uuidv4, logger] = deps();
    const fn = new Function('pool', 'uuidv4', 'logger',
        'return async function (listingId, updateData, sellerId) {' +
        lastMethodBody('static async updateListing(listingId, updateData, sellerId', 'static async boostListing(') +
        '\n}')(pool, uuidv4, logger);
    return { call: () => fn(listingId, updateData, sellerId), state };
}
function runBlock(overrides, blockerId, blockedId, reason) {
    const { state, pool } = makeDb(overrides);
    const [uuidv4, logger] = deps();
    const fn = new Function('pool', 'uuidv4', 'logger',
        'return async function (blockerId, blockedId, reason) {' +
        lastMethodBody('static async blockUser(blockerId, blockedId, reason', 'static async isFavoriteSeller(') +
        '\n}')(pool, uuidv4, logger);
    return { call: () => fn(blockerId, blockedId, reason), state };
}

describe('updateListing hardening', () => {
    it('writes only allowlisted columns; a stray seller_id is dropped', async () => {
        const { call, state } = runUpdate({}, 'L1', { title: 'New', price: 100, seller_id: 'attacker' }, 'owner-1');
        await call();
        assert.match(state.updateSql, /`title` = \?/);
        assert.match(state.updateSql, /`price` = \?/);
        assert.doesNotMatch(state.updateSql, /seller_id/, 'seller_id must never be written');
        assert.deepEqual(state.updateParams, ['New', 100, 'L1']);
    });

    it('throws when the caller is not the owner, and runs no UPDATE', async () => {
        const { call, state } = runUpdate({}, 'L1', { title: 'X' }, 'someone-else');
        await assert.rejects(() => call(), /Listing not found or unauthorized/);
        assert.equal(state.updateSql, '', 'no UPDATE should have executed for a non-owner');
    });
});

describe('blockUser writes the table readers use', () => {
    it('blocks into marketplace_user_blocks, then toggles off', async () => {
        const first = runBlock({ blockRows: [[]] }, 'u1', 'u2', 'spam');
        assert.equal((await first.call()).blocked, true);
        assert.equal(first.state.inserts.length, 1, 'one INSERT into marketplace_user_blocks');
        assert.match(first.state.inserts[0], /INSERT INTO marketplace_user_blocks/);

        const second = runBlock({ blockRows: [[{ block_id: 'b-1' }]] }, 'u1', 'u2');
        assert.equal((await second.call()).blocked, false, 'second call unblocks (toggle)');
    });
});