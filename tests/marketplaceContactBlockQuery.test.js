// tests/marketplaceContactBlockQuery.test.js
//
// Regression guard for a class of bug the handler tests cannot catch.
//
// contactSeller and sendMessage each run a block check:
//
//     SELECT id FROM marketplace_user_blocks WHERE ...
//
// but the primary key on marketplace_user_blocks is `block_id` - there is no
// `id` column. Every contact-seller request therefore threw ER_BAD_FIELD_ERROR
// and answered 500 "Failed to contact seller", and every message send in an
// existing personal chat did the same. The fake-pool tests in
// marketplace-handlers.test.js returned rows for any SELECT regardless of the
// columns named, so the typo was invisible to them.
//
// The guard is schema-aware: read the table definition out of db.sql and assert
// that every column the handler selects actually exists. It catches the whole
// family of "selected a column that isn't there" errors, not just this one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const SCHEMA = read('backend/data/db.sql');
const CONTROLLER = read('backend/controllers/marketplace.controller.js');

/** Column names declared in a CREATE TABLE block for the given table. */
function columnsOf(table) {
  const start = SCHEMA.indexOf(`CREATE TABLE \`${table}\``);
  assert.notEqual(start, -1, `CREATE TABLE ${table} not found in db.sql`);

  const depth = { value: 0 };
  let end = start;
  for (let i = start; i < SCHEMA.length; i++) {
    if (SCHEMA[i] === '(') depth.value++;
    else if (SCHEMA[i] === ')') {
      depth.value--;
      if (depth.value === 0) { end = i; break; }
    }
  }

  const body = SCHEMA.slice(start, end);
  const cols = [];
  // Column declarations are `name TYPE ...`; constraint lines are keywords that
  // are not column names and must not be collected as if they were.
  const notColumns = /^(PRIMARY KEY|UNIQUE KEY|FOREIGN KEY|INDEX|KEY|CONSTRAINT)$/i;
  for (const line of body.split('\n').slice(1)) {
    const m = line.trim().match(/^`([^`]+)`/);
    if (m && !notColumns.test(m[1])) cols.push(m[1]);
  }
  return cols;
}

test('marketplace_user_blocks has block_id and no id column', () => {
  const cols = columnsOf('marketplace_user_blocks');
  assert.ok(cols.includes('block_id'), `expected block_id among ${cols.join(', ')}`);
  assert.ok(!cols.includes('id'), 'id must not exist - the handler selected it and 500ed');
});

test('every block-check query selects only columns that exist', () => {
  const tableCols = columnsOf('marketplace_user_blocks');

  // Pull each "SELECT ... FROM marketplace_user_blocks" select-list out of the
  // controller and check the names the handler actually asks for.
  const queries = [...CONTROLLER.matchAll(/SELECT\s+([a-z_,\s`]+?)\s+FROM\s+marketplace_user_blocks/gi)];
  assert.ok(queries.length > 0, 'expected the controller to query marketplace_user_blocks');

  for (const q of queries) {
    for (const col of q[1].split(',').map((c) => c.trim().replace(/`/g, '')).filter(Boolean)) {
      assert.ok(
        tableCols.includes(col),
        `handler selects \`${col}\` from marketplace_user_blocks, which only has: ${tableCols.join(', ')}`,
      );
    }
  }
});

test('the block query still checks both directions', () => {
  // The fix must not weaken the block rule: neither party may contact the other.
  const blocks = [...CONTROLLER.matchAll(/marketplace_user_blocks[\s\S]*?LIMIT 1/g)];
  assert.ok(blocks.length >= 2, `expected both contactSeller and sendMessage checks, found ${blocks.length}`);

  const bidirectional = /blocker_id = \?\s*AND blocked_id = \?\)\s*OR\s*\(blocker_id = \?\s*AND blocked_id = \?/i;
  for (const b of blocks) {
    assert.ok(
      bidirectional.test(b[0]),
      'block check must cover blocker→blocked and blocked→blocker',
    );
  }
});