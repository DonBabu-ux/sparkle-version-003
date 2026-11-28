/**
 * e2e-route-resolver — the ids the walker depends on to reach id-bearing pages.
 *
 * These run offline: fetch is stubbed, so the tests check the resolver's
 * contract (which payload shapes it understands, what it does when an
 * endpoint has nothing, that unresolvable routes are reported rather than
 * dropped) without any server.
 */
const test = require('node:test');
const assert = require('node:assert');
const { rowsFrom, idCandidates, firstId, resolveDynamic } = require('../scripts/e2e-route-resolver.cjs');
const INVENTORY = require('../scripts/e2e-route-inventory.json');

const CTX = { apiBase: 'http://api.test', token: 'tok' };

/** Install a fetch stub: path prefix → body (null → 404). */
function stubFetch(map) {
    const calls = [];
    global.fetch = async (url, opts = {}) => {
        calls.push({ url: String(url), method: opts.method || 'GET' });
        for (const [prefix, body] of Object.entries(map)) {
            if (String(url).includes(prefix)) {
                if (body === null) return { ok: false, status: 404, json: async () => ({}) };
                return { ok: true, status: 200, json: async () => body };
            }
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    return calls;
}

test('rowsFrom reads the list out of whichever envelope the endpoint used', () => {
    assert.deepStrictEqual(rowsFrom([{ a: 1 }], ['posts']), [{ a: 1 }]);
    assert.deepStrictEqual(rowsFrom({ posts: [{ a: 1 }] }, ['posts']), [{ a: 1 }]);
    assert.deepStrictEqual(rowsFrom({ data: { groups: [{ a: 1 }] } }, ['posts', 'groups']), [{ a: 1 }]);
    // Unknown envelope: falls back to the first array value anywhere inside.
    assert.deepStrictEqual(rowsFrom({ meta: {}, items: [{ a: 1 }] }, ['nope']), [{ a: 1 }]);
    assert.deepStrictEqual(rowsFrom({ meta: {} }, ['nope']), []);
    assert.deepStrictEqual(rowsFrom(null, []), []);
});

test('firstId prefers the earlier field, and skips empty values', () => {
    assert.strictEqual(firstId([{ user_id: 'u1', id: 'x' }], ['user_id', 'id']), 'u1');
    assert.strictEqual(firstId([{ user_id: '', id: 'x' }], ['user_id', 'id']), 'x');
    assert.strictEqual(firstId([{ user_id: null }], ['user_id']), null);
    assert.strictEqual(firstId([], ['id']), null);
});

test('idCandidates exposes single-resource envelopes for id lookup', () => {
    assert.deepStrictEqual(idCandidates({ ticket: { ticket_id: 't1' } }), [{ ticket: { ticket_id: 't1' } }, { ticket_id: 't1' }]);
    assert.strictEqual(firstId(idCandidates({ ticket: { ticket_id: 't1' } }), ['ticket_id', 'id']), 't1');
    assert.strictEqual(firstId(idCandidates({ id: 'i9' }), ['id']), 'i9');
    assert.deepStrictEqual(idCandidates(null), []);
});

test('staticIds resolve directly and substitute the placeholders', async () => {
    const entry = INVENTORY.dynamicRoutes.find((e) => e.route === '/legal/:documentId');
    const out = await resolveDynamic(entry, {}, CTX);
    assert.strictEqual(out.skipped.length, 0);
    assert.ok(out.walked.includes('/legal/terms'));
    assert.ok(out.walked.includes('/legal/privacy'));

    const profile = INVENTORY.dynamicRoutes.find((e) => e.route === '/profile/:username');
    const p = await resolveDynamic(profile, { $username: 'qatest42' }, CTX);
    assert.deepStrictEqual(p.walked, ['/profile/qatest42']);
});

test('a GET endpoint resolves its first id and emits every declared path', async () => {
    stubFetch({ '/api/groups': { groups: [{ group_id: 'g9', name: 'Campus Circle' }] } });
    const entry = INVENTORY.dynamicRoutes.find((e) => e.route === '/groups/:id');
    const out = await resolveDynamic(entry, {}, CTX);
    assert.deepStrictEqual(out.walked, ['/groups/g9', '/groups/g9/settings']);
    assert.deepStrictEqual(out.skipped, []);
});

test('the second endpoint is tried when the first has no rows', async () => {
    stubFetch({ '/api/users/suggestions': { data: [] }, '/api/users/search': [{ user_id: 'u7', username: 'kim' }] });
    const entry = INVENTORY.dynamicRoutes.find((e) => e.route === '/messages/:targetId');
    const out = await resolveDynamic(entry, {}, CTX);
    assert.deepStrictEqual(out.walked, ['/messages/u7']);
});

test('an endpoint that 404s leaves the route skipped, not dropped', async () => {
    stubFetch({ '/api/marketplace/orders': null });
    const entry = INVENTORY.dynamicRoutes.find((e) => e.route === '/marketplace/orders/:orderId');
    const out = await resolveDynamic(entry, {}, CTX);
    assert.deepStrictEqual(out.walked, []);
    assert.deepStrictEqual(out.skipped, ['/marketplace/orders/:orderId']);
});

test('an empty list is reported as skipped so the gap is visible', async () => {
    stubFetch({ '/api/polls': { polls: [] } });
    const entry = INVENTORY.dynamicRoutes.find((e) => e.route === '/polls/:id');
    const out = await resolveDynamic(entry, {}, CTX);
    assert.deepStrictEqual(out.walked, []);
    assert.deepStrictEqual(out.skipped, ['/polls/:id']);
});

test('a POST resolver creates its resource and walks the ticket page', async () => {
    const calls = stubFetch({ '/api/support/tickets': { ticket: { ticket_id: 't55', subject: 'x' } } });
    const entry = INVENTORY.dynamicRoutes.find((e) => e.route === '/support/ticket/:ticketId');
    const out = await resolveDynamic(entry, {}, CTX);
    assert.deepStrictEqual(out.walked, ['/support/ticket/t55']);
    assert.strictEqual(calls[0].method, 'POST');
    assert.ok(calls[0].url.endsWith('/api/support/tickets'));
});

test('a POST resolver that fails reports skipped', async () => {
    stubFetch({ '/api/support/tickets': null });
    const entry = INVENTORY.dynamicRoutes.find((e) => e.route === '/support/ticket/:ticketId');
    const out = await resolveDynamic(entry, {}, CTX);
    assert.deepStrictEqual(out.walked, []);
    assert.deepStrictEqual(out.skipped, ['/support/ticket/:ticketId']);
});

test('every dynamic route in the inventory resolves or skips — never throws', async () => {
    stubFetch({}); // nothing exists: the harshest realistic case
    for (const entry of INVENTORY.dynamicRoutes) {
        const out = await resolveDynamic(entry, { $username: 'qa', $userId: 'qa-1' }, CTX);
        assert.ok(Array.isArray(out.walked), entry.route);
        assert.ok(Array.isArray(out.skipped), entry.route);
        assert.ok(out.walked.length + out.skipped.length > 0, `${entry.route} produced nothing`);
        for (const p of out.walked) assert.ok(!p.includes(':'), `${entry.route} left a param in ${p}`);
    }
});

test('ids are url-encoded into the path', async () => {
    stubFetch({ '/api/moments/stream': [{ moment_id: 'a b/c', title: 't' }] });
    const entry = INVENTORY.dynamicRoutes.find((e) => e.route === '/moments/:id');
    const out = await resolveDynamic(entry, {}, CTX);
    assert.deepStrictEqual(out.walked, ['/moments/a%20b%2Fc', '/moments/a%20b%2Fc/sticker']);
});