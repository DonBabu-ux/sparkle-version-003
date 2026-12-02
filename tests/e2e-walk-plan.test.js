/**
 * Offline rehearsal of the walker's planning step: prove the plan is built
 * from the inventory, contains no unsubstituted params, and is deduplicated.
 * Run: node tests/e2e-walk-plan.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const { resolveDynamic } = require('../scripts/e2e-route-resolver.cjs');
const INVENTORY = require('../scripts/e2e-route-inventory.json');

const originalFetch = global.fetch;

test.afterEach(() => { global.fetch = originalFetch; });

/** Stub: every endpoint returns one row with a plausible id. */
function stubAll() {
    global.fetch = async (url, opts = {}) => {
        const u = String(url);
        const method = opts.method || 'GET';
        const id = 'stub-id';
        const body = method === 'POST'
            ? { ticket: { ticket_id: id } }
            : {
                posts: [{ post_id: id }], feed: [{ id }], groups: [{ group_id: id }],
                moments: [{ moment_id: id }], stories: [{ story_id: id }], confessions: [{ confession_id: id }],
                clubs: [{ club_id: id }], polls: [{ poll_id: id }], categories: [{ category_id: id }],
                listings: [{ listing_id: id, seller_id: id }], orders: [{ order_id: id }],
                conversations: [{ conversation_id: id }], data: [{ id }],
                users: [{ user_id: id, username: 'kim' }], suggestions: [{ user_id: id }], id,
            };
        return { ok: true, status: 200, json: async () => body };
    };
}

/** No data anywhere: endpoints 404 immediately (no network waits). */
function stubEmpty() {
    global.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
}

test('the plan covers every static route plus the catch-all and profile', async () => {
    stubEmpty(); // ids that need the API resolve to nothing; static ids still work
    const planned = [...INVENTORY.staticRoutes, '/profile/qatester', INVENTORY.catchAllRoute];
    for (const entry of INVENTORY.dynamicRoutes) {
        const out = await resolveDynamic(entry, { $username: 'qatester', $userId: 'u1' }, { apiBase: 'http://x', token: 't' });
        planned.push(...out.walked);
    }
    const deduped = [...new Set(planned)];

    // No unsubstituted parameters can reach the browser.
    for (const route of deduped) assert.ok(!route.includes(':'), `unsubstituted param in ${route}`);

    // Everything in App.tsx's page inventory is represented.
    assert.ok(deduped.length >= INVENTORY.staticRoutes.length + INVENTORY.dynamicRoutes.length);
    // The catch-all really is walked.
    assert.ok(deduped.includes('/this-page-does-not-exist'));
    // The profile page is walked.
    assert.ok(deduped.includes('/profile/qatester'));
});

test('a successful resolution walks at least one path per dynamic route', async () => {
    stubAll();
    const unresolved = [];
    for (const entry of INVENTORY.dynamicRoutes) {
        const out = await resolveDynamic(entry, { $username: 'qatester', $userId: 'u1' }, { apiBase: 'http://x', token: 't' });
        if (!out.walked.length) unresolved.push(entry.route);
    }
    // Every route must be reachable when the API has data — otherwise the
    // resolver config (endpoint or id field) is wrong.
    assert.deepStrictEqual(unresolved, []);
});

test('with no data at all, API-backed routes are skipped, static ids still work', async () => {
    stubEmpty();
    const skipped = [];
    for (const entry of INVENTORY.dynamicRoutes) {
        const out = await resolveDynamic(entry, {}, { apiBase: 'http://x', token: 't' });
        const needsApi = !Array.isArray(entry.resolver?.staticIds);
        if (needsApi) {
            assert.strictEqual(out.walked.length, 0, entry.route);
            assert.ok(out.skipped.length >= 1, entry.route);
            skipped.push(...out.skipped);
        } else {
            // Static ids (legal docs, help categories, own username) need no data.
            assert.ok(out.walked.length >= 1, entry.route);
        }
    }
    const apiBacked = INVENTORY.dynamicRoutes.filter((e) => !Array.isArray(e.resolver?.staticIds));
    assert.strictEqual(skipped.length, apiBacked.length);
});