/**
 * Regression tests for marketplace offer negotiation.
 *
 * The composer's offer modal used to POST /marketplace/listings/:id/offer, a
 * route that never existed, so every "Send Custom Offer" 404'd and the typed
 * price went nowhere.
 *
 * The methods are extracted from the model source and run against a fake pool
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

// Minimal fake pool with a table dispatch.
function makeDb(state) {
  const s = Object.assign({
    listing: { listing_id: 'L-1', seller_id: 'seller-1' },
    conversation: null,
    messages: [],
    orders: [],
    uuid: 0,
    calls: [],
  }, state);
  const pool = {
    query: async (sql, params) => {
      const q = String(sql).replace(/\s+/g, ' ').trim();
      s.calls.push({ q, params: params || [] });
      if (/^SELECT id FROM marketplace_conversations/.test(q)) return s.conversation ? [[{ id: s.conversation }]] : [[]];
      if (/^INSERT INTO marketplace_conversations/.test(q)) { s.conversation = params[0]; return [{ affectedRows: 1 }]; }
      if (/^SELECT m\.id, m\.conversation_id/.test(q)) return [s.messages.filter((x) => x.id === params[0]).map((x) => ({
        id: x.id, conversation_id: x.conversation_id, sender_id: x.sender_id,
        message_text: x.message_text, message_type: x.message_type }))];
      if (/^SELECT buyer_id, seller_id, listing_id FROM marketplace_conversations/.test(q)) {
        return [[{ buyer_id: 'buyer-1', seller_id: 'seller-1', listing_id: 'L-1' }]];
      }
      if (/^UPDATE marketplace_orders/.test(q)) return [{ affectedRows: s.orders.length }];
      return [{ affectedRows: 1 }];
    },
  };
  return { pool, s };
}

const uuidv4 = () => 'uuid-' + ++fakeDb && 'x';
let fakeDb = 0;

describe('sendListingOffer', () => {
  it('creates the thread and writes the price as an offer message', async () => {
    const db = makeDb({ conversation: null });
    fakeDb = 0;
    const fn = new Function('pool', 'logger', 'uuidv4', 'return async function (' +
      methodBody('sendListingOffer').paramList + ') {' + methodBody('sendListingOffer').body + '\n}')(
      Object.assign(db.pool, {}), { error() {}, info() {}, warn() {} }, () => 'msg-1');

    // getListingById is a separate method on the model; provide it via `this`.
    const self = { getListingById: async () => ({ listing_id: 'L-1', seller_id: 'seller-1' }) };
    const bound = fn.bind(self);
    const out = await bound({ buyerId: 'buyer-1', listingId: 'L-1', price: '1500.5' });

    assert.deepEqual(out, { conversationId: 'msg-1', messageId: 'msg-1', price: 1500.5 });
    const offerMsg = db.s.calls.find((c) => /^INSERT INTO marketplace_messages/.test(c.q) && /'offer'/.test(c.q));
    assert.ok(offerMsg, 'an offer message is written');
    assert.deepEqual(offerMsg.params[3], JSON.stringify({ price: 1500.5 }));
    const conv = db.s.calls.find((c) => /^INSERT INTO marketplace_conversations/.test(c.q));
    assert.ok(conv, 'the conversation is created when it does not exist');
  });

  it('refuses an offer on your own listing', async () => {
    const db = makeDb();
    fakeDb = 0;
    const fn = new Function('pool', 'logger', 'uuidv4', 'return async function (' +
      methodBody('sendListingOffer').paramList + ') {' + methodBody('sendListingOffer').body + '\n}')(
      db.pool, { error() {}, info() {}, warn() {} }, () => 'msg-1');
    const self = { getListingById: async () => ({ listing_id: 'L-1', seller_id: 'buyer-1' }) };
    await assert.rejects(() => fn.call(self, { buyerId: 'buyer-1', listingId: 'L-1', price: '10' }), /CANNOT_OFFER_OWN/);
  });

  it('rejects a non-positive price', async () => {
    const db = makeDb();
    fakeDb = 0;
    const fn = new Function('pool', 'logger', 'uuidv4', 'return async function (' +
      methodBody('sendListingOffer').paramList + ') {' + methodBody('sendListingOffer').body + '\n}')(
      db.pool, { error() {}, info() {}, warn() {} }, () => 'msg-1');
    const self = { getListingById: async () => ({ listing_id: 'L-1', seller_id: 'seller-1' }) };
    await assert.rejects(() => fn.call(self, { buyerId: 'buyer-1', listingId: 'L-1', price: '0' }), /INVALID_PRICE/);
  });
});

describe('resolveOfferMessage', () => {
  it('accepting moves the agreed price and posts a system note', async () => {
    const db = makeDb({ messages: [{ id: 'm-1', conversation_id: 'c-1', sender_id: 'buyer-1', message_text: JSON.stringify({ price: 1500 }), message_type: 'offer' }] });
    fakeDb = 0;
    const fn = new Function('pool', 'logger', 'uuidv4', 'return async function (' +
      methodBody('resolveOfferMessage').paramList + ') {' + methodBody('resolveOfferMessage').body + '\n}')(
      db.pool, { error() {}, info() {}, warn() {} }, () => 'r-1');
    const out = await fn({ messageId: 'm-1', userId: 'seller-1', accept: true });

    assert.deepEqual(out, { conversationId: 'c-1', accepted: true, price: 1500 });
    const upd = db.s.calls.find((c) => /^UPDATE marketplace_orders/.test(c.q));
    assert.ok(upd, 'the pending order price is updated');
    assert.equal(upd.params[0], 1500);
    const note = db.s.calls.find((c) => /^INSERT INTO marketplace_messages/.test(c.q) && /'system'/.test(c.q));
    assert.ok(note, 'a system note is posted');
  });

  it('declining does not touch the order', async () => {
    const db = makeDb({ messages: [{ id: 'm-2', conversation_id: 'c-1', sender_id: 'buyer-1', message_text: JSON.stringify({ price: 1500 }), message_type: 'offer' }] });
    fakeDb = 0;
    const fn = new Function('pool', 'logger', 'uuidv4', 'return async function (' +
      methodBody('resolveOfferMessage').paramList + ') {' + methodBody('resolveOfferMessage').body + '\n}')(
      db.pool, { error() {}, info() {}, warn() {} }, () => 'r-2');
    const out = await fn({ messageId: 'm-2', userId: 'seller-1', accept: false });
    assert.equal(out.accepted, false);
    assert.ok(!db.s.calls.some((c) => /^UPDATE marketplace_orders/.test(c.q)), 'a decline must not change the price');
  });

  it('refuses the sender answering their own offer', async () => {
    const db = makeDb({ messages: [{ id: 'm-3', conversation_id: 'c-1', sender_id: 'buyer-1', message_text: '{"price":1}', message_type: 'offer' }] });
    fakeDb = 0;
    const fn = new Function('pool', 'logger', 'uuidv4', 'return async function (' +
      methodBody('resolveOfferMessage').paramList + ') {' + methodBody('resolveOfferMessage').body + '\n}')(
      db.pool, { error() {}, info() {}, warn() {} }, () => 'r-3');
    await assert.rejects(() => fn({ messageId: 'm-3', userId: 'buyer-1', accept: true }), /CANNOT_ANSWER_OWN/);
  });
});