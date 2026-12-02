/**
 * Regression test for seller analytics.
 *
 * The settings screen showed "Stats are being generated" and a hardcoded null,
 * because nothing ever computed the numbers. These tests pin the aggregation
 * (kept to one query per figure, never one per listing) and the guarded
 * engagement rate so a new seller does not get NaN.
 *
 * The method is extracted from the model source and run against a fake pool
 * (the module itself pulls in Firebase), which exercises the real code.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const MODEL = require.resolve('../backend/models/Marketplace.js');
const SRC = fs.readFileSync(MODEL, 'utf8').replace(/\r\n/g, '\n');

function methodBody(name) {
  const sig = new RegExp('static (async )?' + name + '\\s*\\([^)]*\\)\\s*\\{', 'g');
  let idx = -1;
  let lastMatch = '';
  let m;
  while ((m = sig.exec(SRC))) { idx = m.index; lastMatch = m[0]; }
  assert.ok(idx !== -1, `${name} not found in Marketplace.js`);
  const open = idx + lastMatch.length - 1;

  const after = SRC.slice(idx + 10);
  const nextMember = after.search(/\n    static |\n    \/\*\*/);
  const moIdx = SRC.indexOf('module.exports');
  let classClose = -1;
  if (moIdx !== -1) {
    for (let i = moIdx - 1; i >= 0; i--) { if (SRC[i] === '}') { classClose = i; break; } }
  }
  const end = nextMember !== -1 ? idx + 10 + nextMember : (classClose !== -1 ? classClose : SRC.length);
  const slice = SRC.slice(open + 1, end);
  return slice.slice(0, slice.lastIndexOf('}'));
}

function makeDb(overrides = {}) {
  const state = Object.assign({ listingRows: [{}], orderRows: [{}], calls: [] }, overrides);
  const pool = {
    query: async (sql, params) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      state.calls.push({ s, params: params || [] });
      if (/^SELECT[\s\S]*COUNT\(\*\) AS total,/.test(s) && /marketplace_listings/.test(s)) return [state.listingRows];
      if (/^SELECT[\s\S]*COUNT\(\*\) AS orders,/.test(s) && /marketplace_orders/.test(s)) return [state.orderRows];
      return [[]];
    },
  };
  return { state, pool };
}
const logger = { error() {}, info() {}, warn() {} };

function load(pool) {
  return new Function('pool', 'logger', 'uuidv4',
    'return async function (sellerId) {' + methodBody('getSellerAnalytics') + '\n}')(pool, logger, () => 'x');
}

describe('getSellerAnalytics', () => {
  it('aggregates listings and orders in one query each, never per listing', async () => {
    const h = makeDb({
      listingRows: [{ total: '12', sold: '5', active: '7', views: '240', shares: '18', boosts: '3' }],
      orderRows: [{ orders: '6', completed: '4', agreed_total: '1250' }],
    });
    const out = await load(h.pool)('seller-1');

    assert.deepEqual(out, {
      listings: 12,
      active: 7,
      sales: 5,
      views: 240,
      shares: 18,
      boosts: 3,
      orders: 6,
      completed: 4,
      agreed_total: 1250,
      engagement_rate: 6 / 240,
    });
    assert.equal(h.state.calls.length, 2, 'exactly one listings query and one orders query');
  });

  it('guards the engagement rate so a seller with no views does not get NaN', async () => {
    const h = makeDb({
      listingRows: [{ total: '3', sold: '0', active: '3', views: '0', shares: '0', boosts: '0' }],
      orderRows: [{ orders: '0', completed: '0', agreed_total: '0' }],
    });
    const out = await load(h.pool)('seller-2');
    assert.equal(out.engagement_rate, 0);
    assert.equal(out.views, 0);
    assert.ok(Number.isFinite(out.engagement_rate), 'engagement_rate must stay finite');
  });

  it('counts a new seller as zero rather than failing', async () => {
    const h = makeDb({ listingRows: [], orderRows: [] });
    const out = await load(h.pool)('brand-new');
    assert.equal(out.listings, 0);
    assert.equal(out.sales, 0);
    assert.equal(out.engagement_rate, 0);
  });
});