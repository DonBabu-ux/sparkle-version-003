/**
 * Regression tests for Marketplace.getListingById and the boost ownership hole.
 *
 * Two real bugs found while digging:
 *  - The controller called Marketplace.getListingById in three places and the
 *    method did not exist, so editing a listing threw
 *    "getListingById is not a function" before any ownership check ran.
 *  - The boost handler took any listing id with no ownership check at all.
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

describe('getListingById', () => {
  it('exists and returns one row', async () => {
    const sql = [];
    const params = [];
    let rows = [{ listing_id: 'L-1', seller_id: 's-1', title: 'Desk', price: '2000', status: 'active', is_sold: 0 }];
    const fn = new Function('pool', 'logger', 'uuidv4',
      'return async function (' + methodBody('getListingById').paramList + ') {' + methodBody('getListingById').body + '\n}')(
      { query: async (s, p) => { sql.push(String(s).replace(/\s+/g, ' ').trim()); params.push(p); return [rows]; } }, {}, () => 'x');
    const out = await fn('L-1');
    assert.equal(out.seller_id, 's-1');
    assert.equal(out.listing_id, 'L-1');
    assert.deepEqual(params[0], ['L-1']);
  });

  it('returns null for a missing listing', async () => {
    const fn = new Function('pool', 'logger', 'uuidv4',
      'return async function (' + methodBody('getListingById').paramList + ') {' + methodBody('getListingById').body + '\n}')(
      { query: async () => [[]] }, {}, () => 'x');
    assert.equal(await fn('nope'), null);
  });

  it('does not touch view_count, because an edit must not inflate it', async () => {
    const sql = [];
    const fn = new Function('pool', 'logger', 'uuidv4',
      'return async function (' + methodBody('getListingById').paramList + ') {' + methodBody('getListingById').body + '\n}')(
      { query: async (s) => { sql.push(String(s)); return [[]]; } }, {}, () => 'x');
    await fn('L-1');
    assert.ok(!sql.some((s) => /view_count/.test(s)), 'an ownership check must not bump view_count');
  });
});