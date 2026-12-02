/**
 * Regression tests for price-drop alerts.
 *
 * `marketplace_notifications` has had a price_drop type since the schema was
 * written and nothing ever filled it, so someone who saved a listing never
 * learned it got cheaper.
 *
 * The methods are extracted from the model source and run against a fake pool
 * (the module itself pulls in Firebase), which exercises the real code. The
 * assertions are on the SQL issued and its bound parameters.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const MODEL = require.resolve('../backend/models/Marketplace.js');
const SRC = fs.readFileSync(MODEL, 'utf8').replace(/\r\n/g, '\n');

function methodBody(name) {
  const sig = new RegExp('static (async )?' + name + '\\s*\\([^)]*\\)\\s*\\{', 'g');
  let idx = -1;
  let last = '';
  let m;
  while ((m = sig.exec(SRC))) { idx = m.index; last = m[0]; }
  assert.ok(idx !== -1, `${name} not found in Marketplace.js`);
  const open = idx + last.length - 1;
  const after = SRC.slice(idx + 10);
  const nextMember = after.search(/\n    static |\n    \/\*\*/);
  const moIdx = SRC.indexOf('module.exports');
  let classClose = -1;
  if (moIdx !== -1) for (let i = moIdx - 1; i >= 0; i--) { if (SRC[i] === '}') { classClose = i; break; } }
  const end = nextMember !== -1 ? idx + 10 + nextMember : (classClose !== -1 ? classClose : SRC.length);
  const slice = SRC.slice(open + 1, end);
  const paramList = last.slice(last.indexOf('(') + 1, last.lastIndexOf(')'));
  return { body: slice.slice(0, slice.lastIndexOf('}')), paramList };
}

function load(name, pool) {
  const { body, paramList } = methodBody(name);
  return new Function('pool', 'logger', 'uuidv4',
    'return async function (' + paramList + ') {' + body + '\n}')(pool, { error() {}, info() {}, warn() {} }, () => 'uuid-fixed');
}

describe('notifyPriceDrop', () => {
  it('writes one row per watcher, skipping the seller', async () => {
    const sql = [];
    const params = [];
    let n = 0;
    let valueCount = 0;
    const pool = {
      query: async (s, p) => {
        const q = String(s).replace(/\s+/g, ' ').trim();
        sql.push(q);
        if (/^SELECT DISTINCT user_id FROM marketplace_wishlist/.test(q)) {
          valueCount = n;
          return [[{ user_id: 'u-2' }, { user_id: 'u-3' }]];
        }
        params.push(p || []);
        n++;
        return [[]];
      },
    };

    const out = await load('notifyPriceDrop', pool)({
      listingId: 'L-1',
      sellerId: 'u-1',
      oldPrice: '2000',
      newPrice: '1500',
    });

    assert.deepEqual(out, { notified: 2 });
    assert.match(sql[0], /user_id <> \?/, 'the seller is excluded from the watch list');

    const insert = sql.findIndex((s) => /^INSERT INTO marketplace_notifications/.test(s));
    assert.ok(insert !== -1, 'the alert is written');
    assert.match(sql[insert], /price_drop/, 'it is stored as a price_drop');
    assert.ok((sql[insert].match(/UUID\(\), \?, 'price_drop', \?, \?, \?, NOW\(\)/g) || []).length >= 2,
      'one VALUES row per watcher, not one query each');
    assert.deepEqual(params, [
      ['u-2', 'L-1', 'Price drop: 2000 → 1500', 'A listing you saved just got cheaper.',
        'u-3', 'L-1', 'Price drop: 2000 → 1500', 'A listing you saved just got cheaper.'],
    ]);
  });

  it('does nothing when nobody saved the listing', async () => {
    const sql = [];
    const pool = { query: async (s) => { sql.push(String(s)); return [[]]; } };
    const out = await load('notifyPriceDrop', pool)({ listingId: 'L-9', sellerId: 'u-1', oldPrice: '10', newPrice: '5' });
    assert.deepEqual(out, { notified: 0 });
    assert.ok(!sql.some((s) => /^INSERT INTO marketplace_notifications/.test(String(s).replace(/\s+/g, ' ').trim())),
      'no insert when there are no watchers');
  });
});

describe('marketplace notification reads', () => {
  it('reads the newest alerts for one user', async () => {
    const sql = [];
    const params = [];
    await load('getMarketplaceNotifications', { query: async (s, p) => { sql.push(String(s).replace(/\s+/g, ' ').trim()); params.push(p); return [[]]; } })('u-5');
    assert.match(sql[0], /ORDER BY created_at DESC/);
    assert.deepEqual(params[0], ['u-5']);
  });

  it('marks the unread ones read', async () => {
    const sql = [];
    const params = [];
    await load('markMarketplaceNotificationsRead', { query: async (s, p) => { sql.push(String(s).replace(/\s+/g, ' ').trim()); params.push(p); return [{ affectedRows: 1 }]; } })('u-5');
    assert.match(sql[0], /SET is_read = 1, read_at = NOW\(\)/);
    assert.match(sql[0], /is_read = 0/);
    assert.deepEqual(params[0], ['u-5']);
  });
});