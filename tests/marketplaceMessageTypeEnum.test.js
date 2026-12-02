/**
 * Regression guard: marketplace_messages.message_type must accept every type
 * MarketplaceChat.tsx sends.
 *
 * The shipped ENUM was ('text','image','offer','system'). The chat UI sends
 * 'video' (picked clip), 'gif' (Giphy) and 'sticker' - all omitted, so each of
 * those inserts hard-failed on a strict DB and the UI rolled the text back out.
 * This test pins the widened ENUM in both the fresh-install DDL and the
 * idempotent ALTER so neither can silently drop a type again.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const INIT = require.resolve('../backend/utils/database/init.js');
const SRC = fs.readFileSync(INIT, 'utf8').replace(/\r\n/g, '\n');

// The marketplace_messages DDL block, from its CREATE TABLE to the next entry.
function marketplaceMessagesDDL() {
    const start = SRC.indexOf('CREATE TABLE IF NOT EXISTS marketplace_messages');
    assert.ok(start !== -1, 'marketplace_messages DDL not found in init.js');
    const end = SRC.indexOf('CREATE TABLE', start + 10);
    return SRC.slice(start, end === -1 ? undefined : end);
}

const REQUIRED = ['text', 'image', 'video', 'gif', 'sticker', 'offer', 'system'];

describe('marketplace_messages.message_type accepts every sent type', () => {
    it('fresh-install DDL includes all required types', () => {
        const ddl = marketplaceMessagesDDL();
        const m = ddl.match(/message_type ENUM\(([^)]*)\)/);
        assert.ok(m, 'message_type ENUM not found in the marketplace_messages DDL');
        const values = m[1].split(',').map((v) => v.trim().replace(/^['"]|['"]$/g, ''));
        for (const need of REQUIRED) {
            assert.ok(values.includes(need), `DDL ENUM is missing '${need}'; got [${values.join(', ')}]`);
        }
    });

    it('an idempotent MODIFY migration exists for existing databases', () => {
        assert.match(SRC, /ALTER TABLE marketplace_messages MODIFY message_type ENUM\(/,
            'existing databases need the ALTER ... MODIFY to pick up the new types');
        for (const need of REQUIRED) {
            assert.ok(SRC.includes(`'${need}'`), `migration should mention '${need}'`);
        }
    });
});