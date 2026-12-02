/**
 * Regression tests for marketplace search history.
 *
 * marketplace_search_history was modelled with the whole filter set (category,
 * campus, min/max price) and never written, so the composer could not remember a
 * search and buyers retyped it every time.
 *
 * The methods are extracted from the model source and run against a fake pool
 * (the module itself pulls in Firebase), which exercises the real code. The
 * assertions are on the SQL actually issued and its bound parameters.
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
  // Drop the parameter list from the wrapper's scope so the extracted body
  // keeps only the statements.
  return { body: slice.slice(0, slice.lastIndexOf('}')), sig: last };
}

function run(name, sql, params) {
  // Reuse the method's own parameter list so the extracted body resolves.
  const { body, sig } = methodBody(name);
  const paramList = sig.slice(sig.indexOf('(') + 1, sig.lastIndexOf(')'));
  const fn = new Function('pool', 'logger', 'uuidv4',
    'return async function (' + paramList + ') {' + body + '\n}');
  let n = 0;
  const uuidv4 = () => 'uuid-' + ++n;
  return fn({ query: async (s, p) => { sql.push(String(s).replace(/\s+/g, ' ').trim()); params.push(p || []); return [[]]; } }, { error() {}, info() {}, warn() {} }, uuidv4);
}

describe('recordMarketplaceSearch', () => {
  it('stores the words, the filters, and the price bounds', async () => {
    const sql = [];
    const params = [];
    await run('recordMarketplaceSearch', sql, params)('u-1', {
      query: '  blue desk  ',
      category: 'furniture',
      campus: 'main',
      minPrice: 10,
      maxPrice: 200,
    });

    const insert = sql.findIndex((s) => /^INSERT INTO marketplace_search_history/.test(s));
    assert.ok(insert !== -1, 'the search is written');
    assert.match(sql[insert], /NULLIF\(\?, ''\)/, 'empty category and campus become NULL');
    assert.deepEqual(params[insert], ['uuid-1', 'u-1', 'blue desk', 'furniture', 'main', 10, 200]);
  });

  it('re-running the same query floats it to the top instead of duplicating', async () => {
    const sql = [];
    const params = [];
    await run('recordMarketplaceSearch', sql, params)('u-1', { query: 'lamp', category: null, campus: null });

    const dedupe = sql.findIndex((s) => /DELETE FROM marketplace_search_history/.test(s) && /search_query = \?/.test(s));
    assert.ok(dedupe !== -1, 'older rows with the same query are removed');
    // The new row is kept by excluding its own id.
    assert.deepEqual(params[dedupe], ['u-1', 'uuid-1', 'lamp']);
  });

  it('caps the list so it cannot grow without bound', async () => {
    const sql = [];
    const params = [];
    await run('recordMarketplaceSearch', sql, params)('u-1', { query: 'chair' });

    const cap = sql.findIndex((s) => /LIMIT 20/.test(s));
    assert.ok(cap !== -1, 'the history is capped');
    assert.match(sql.find((s) => /NOT IN/.test(s)), /recent/, 'the cap uses a derived table so MySQL allows the delete');
  });
});

describe('search history reads and deletes', () => {
  it('reads the newest searches for one user', async () => {
    const sql = [];
    const params = [];
    await run('getMarketplaceSearchHistory', sql, params)('u-7');
    assert.match(sql[0], /ORDER BY created_at DESC/);
    assert.deepEqual(params[0], ['u-7']);
  });

  it('deletes one search scoped to its owner', async () => {
    const sql = [];
    const params = [];
    await run('deleteMarketplaceSearch', sql, params)('u-7', 's-9');
    assert.match(sql[0], /DELETE FROM marketplace_search_history WHERE user_id = \? AND search_id = \?/);
    assert.deepEqual(params[0], ['u-7', 's-9']);
  });

  it('clears only that user history', async () => {
    const sql = [];
    const params = [];
    await run('clearMarketplaceSearchHistory', sql, params)('u-7');
    assert.match(sql[0], /DELETE FROM marketplace_search_history WHERE user_id = \?/);
    assert.deepEqual(params[0], ['u-7']);
  });
});