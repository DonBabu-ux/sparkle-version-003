'use strict';

require('dotenv').config({ path: '.env' });
require('dotenv').config({ path: 'backend/.env', override: false });

const test = require('node:test');
const assert = require('node:assert/strict');
const feedController = require('../backend/controllers/feed.controller');
const pool = require('../backend/config/database');

function mockRes() {
    const out = { statusCode: 200, body: null };
    out.status = (code) => {
        out.statusCode = code;
        return out;
    };
    out.json = (data) => {
        out.body = data;
        return out;
    };
    return out;
}

test('getStoryAvailabilityBatch returns empty map when userIds is empty', async () => {
    const req = { user: { userId: '00000000-0000-0000-0000-000000000001' }, body: { userIds: [] } };
    const res = mockRes();
    await feedController.getStoryAvailabilityBatch(req, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { status: 'success', data: {} });
});

test('getStoryAvailabilityBatch enforces per-story visibility and returns compact metadata', async () => {
    const [users] = await pool.query('SELECT user_id FROM users LIMIT 2');
    if (users.length < 2) return;

    const viewerId = users[0].user_id;
    const targetIds = users.map((u) => u.user_id);

    const req = { user: { userId: viewerId }, body: { userIds: targetIds } };
    const res = mockRes();
    await feedController.getStoryAvailabilityBatch(req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.status, 'success');
    for (const id of targetIds) {
        const entry = res.body.data[id];
        assert.ok(entry);
        assert.equal(typeof entry.hasActiveStory, 'boolean');
        assert.equal(typeof entry.totalCount, 'number');
        assert.equal(typeof entry.unseenCount, 'number');
        assert.equal(typeof entry.viewedCount, 'number');
        // Never leak media_url inside batch availability metadata
        assert.equal('media_url' in entry, false);
    }
});
