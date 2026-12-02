/**
 * Regression tests for the marketplace dispute dead end.
 *
 * An order set to 'disputed' had no exit in the transition table, so one raised
 * dispute froze the order permanently: nobody could complete it, nobody could
 * cancel it. OrderDetail also sent reason: 'other' for every dispute, losing the
 * real reason.
 *
 * Methods are extracted from the model source and run against fake DB objects
 * (the module itself pulls in Firebase), which exercises the real code.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const MODEL = require.resolve('../backend/models/Marketplace.js');
const SRC = fs.readFileSync(MODEL, 'utf8').replace(/\r\n/g, '\n');

// Body text of the last definition of a static method, sliced from its opening
// brace to the closing brace of that method. Works for both `static async x()`
// and `static x()` without counting nested braces.
function methodBody(name) {
  const sig = new RegExp('static (async )?' + name + '\\s*\\([^)]*\\)\\s*\\{', 'g');
  let idx = -1;
  let lastMatch = '';
  let m;
  while ((m = sig.exec(SRC))) { idx = m.index; lastMatch = m[0]; }
  assert.ok(idx !== -1, `${name} not found in Marketplace.js`);
  // m[0] ends at the body's opening brace, so this is the real one and not the
  // `{` of a destructured parameter list.
  const open = idx + lastMatch.length - 1;

  // The method ends just before the next class member, or before the brace that
  // closes the class when it is the last one.
  const after = SRC.slice(idx + 10);
  const nextMember = after.search(/\n    static |\n    \/\*\*/);
  const moIdx = SRC.indexOf('module.exports');
  let classClose = -1;
  if (moIdx !== -1) {
    for (let i = moIdx - 1; i >= 0; i--) {
      if (SRC[i] === '}') { classClose = i; break; }
    }
  }
  const end = nextMember !== -1 ? idx + 10 + nextMember : (classClose !== -1 ? classClose : SRC.length);
  const slice = SRC.slice(open + 1, end);
  return slice.slice(0, slice.lastIndexOf('}'));
}

function makeDb(overrides = {}) {
  const state = Object.assign({
    disputeRows: [{ order_id: 'o-1' }],
    calls: [],
  }, overrides);
  const pool = {
    query: async (sql, params) => {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      state.calls.push({ s, params: params || [] });
      if (/^SELECT order_id FROM order_disputes/.test(s)) return [state.disputeRows];
      if (/^UPDATE order_disputes/.test(s)) return [{ affectedRows: 1 }];
      if (/^UPDATE marketplace_orders/.test(s)) return [{ affectedRows: 1 }];
      if (/^UPDATE marketplace_listings/.test(s)) return [{ affectedRows: 1 }];
      if (/^INSERT INTO order_audit_log/.test(s)) return [{ affectedRows: 1 }];
      return [[]];
    },
  };
  return { state, pool };
}
const logger = { error() {}, info() {}, warn() {} };

function load(name, pool) {
  // resolveDispute takes a destructured argument; declare it in the wrapper
  // because the extractor trims the signature.
  return new Function('pool', 'logger', 'uuidv4',
    'return async function ({ disputeId, adminId, resolution, notes, orderOutcome }) {' +
    methodBody(name) + '\n}')(pool, logger, () => 'uuid-fixed');
}

describe('order status transitions', () => {
  it('lets either side cancel out of a disputed order', () => {
    const fn = new Function('return function (oldStatus, newStatus, isBuyer, isSeller) {' + methodBody('validateStatusTransition') + '\n}')();
    assert.doesNotThrow(() => fn('disputed', 'cancelled', true, false));
    assert.doesNotThrow(() => fn('disputed', 'cancelled', false, true));
  });

  it('still refuses a disputed order from a stranger', () => {
    const fn = new Function('return function (oldStatus, newStatus, isBuyer, isSeller) {' + methodBody('validateStatusTransition') + '\n}')();
    assert.throws(() => fn('disputed', 'cancelled', false, false), /UNAUTHORIZED/);
  });

  it('keeps completed-from-disputed closed so only an admin can do it', () => {
    const fn = new Function('return function (oldStatus, newStatus, isBuyer, isSeller) {' + methodBody('validateStatusTransition') + '\n}')();
    assert.throws(() => fn('disputed', 'completed', true, true), /INVALID_TRANSITION/);
  });

  it('still lets either side raise a dispute from accepted', () => {
    const fn = new Function('return function (oldStatus, newStatus, isBuyer, isSeller) {' + methodBody('validateStatusTransition') + '\n}')();
    assert.doesNotThrow(() => fn('accepted', 'disputed', true, false));
  });
});

describe('resolveDispute', () => {
  it('moves the order to cancelled and records the resolution', async () => {
    const h = makeDb();
    const fn = await load('resolveDispute', h.pool);
    const out = await fn({ disputeId: 'd-1', adminId: 'admin-1', resolution: 'resolved_cancelled', notes: 'called off', orderOutcome: 'cancelled' });

    assert.deepEqual(out, { orderId: 'o-1', outcome: 'cancelled' });

    const disputeUpdate = h.state.calls.find((c) => /^UPDATE order_disputes/.test(c.s));
    assert.ok(disputeUpdate, 'the dispute row is updated');
    assert.equal(disputeUpdate.params[0], 'resolved_cancelled');

    const orderUpdate = h.state.calls.find((c) => /^UPDATE marketplace_orders/.test(c.s));
    assert.ok(orderUpdate, 'the order is updated');
    assert.match(orderUpdate.s, /status = \?/);
    assert.equal(orderUpdate.params[1], 'cancelled');
    assert.match(orderUpdate.s, /cancelled_by = \?/);

    const audit = h.state.calls.find((c) => /^INSERT INTO order_audit_log/.test(c.s));
    assert.ok(audit, 'an audit row is written');
    assert.match(audit.s, /DISPUTE_RESOLVED/);
  });

  it('marks the listing sold when the deal is settled as completed', async () => {
    const h = makeDb();
    const fn = await load('resolveDispute', h.pool);
    const out = await fn({ disputeId: 'd-1', adminId: 'admin-1', resolution: 'resolved_completed', notes: null, orderOutcome: 'completed' });

    assert.deepEqual(out, { orderId: 'o-1', outcome: 'completed' });
    const listing = h.state.calls.find((c) => /^UPDATE marketplace_listings/.test(c.s));
    assert.ok(listing, 'the listing is marked sold');
    assert.match(listing.s, /is_sold = 1/);
    assert.ok(!h.state.calls.some((c) => /cancelled_by = \?/.test(c.s)), 'a completed outcome does not write cancelled_by');
  });

  it('rejects an unknown dispute instead of touching an order', async () => {
    const h = makeDb({ disputeRows: [] });
    const fn = await load('resolveDispute', h.pool);
    await assert.rejects(() => fn({ disputeId: 'nope', adminId: 'admin-1', resolution: 'dismissed' }), /DISPUTE_NOT_FOUND/);
    assert.ok(!h.state.calls.some((c) => /^UPDATE marketplace_orders/.test(c.s)), 'no order was touched');
  });
});