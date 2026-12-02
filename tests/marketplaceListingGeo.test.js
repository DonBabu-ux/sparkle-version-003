/**
 * Regression test: the winning createListing must persist latitude/longitude.
 *
 * Bug: Marketplace.js defined createListing more than once. JavaScript keeps
 * only the last definition, and that winner wrote the INSERT without
 * latitude/longitude even though the controller computed them - so every new
 * listing landed with null geo and the distance filter / map views silently
 * returned nothing. This pins the fix.
 *
 * The method is extracted from the model source and run against a fake
 * connection (creating the model module would pull in Firebase), so it
 * exercises the real code with no DB or Firebase.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

// Return the *last* (winning) createListing(listingData) as a callable,
// injecting the module-level deps it closes over.
function loadWinningCreateListing() {
    const src = fs.readFileSync(require.resolve('../backend/models/Marketplace.js'), 'utf8').replace(/\r\n/g, '\n');
    const re = /static async createListing\(listingData\) \{/g;
    let idx = -1;
    let m;
    while ((m = re.exec(src))) idx = m.index; // keep the last match = the winner
    assert.ok(idx !== -1, 'createListing(listingData) not found in Marketplace.js');

    const open = src.indexOf('{', idx); // opening brace of the method body
    let depth = 0;
    let end = -1;
    for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
    }
    const body = src.slice(open + 1, end);
    return new Function('pool', 'uuidv4', 'logger', 'return async function (listingData) {' + body + '\n}');
}

function harness() {
    const calls = [];
    const connection = {
        beginTransaction: async () => {},
        commit: async () => {},
        rollback: async () => {},
        release: () => {},
        query: async (sql, params) => {
            calls.push({ sql: String(sql).replace(/\s+/g, ' ').trim(), params: params || [] });
            return [[]];
        },
    };
    const pool = { getConnection: async () => connection };
    let n = 0;
    const uuidv4 = () => 'uuid-' + ++n;
    const logger = { info() {}, warn() {}, error() {} };
    const insert = () => calls.find((c) => /INSERT INTO marketplace_listings/.test(c.sql));
    return { run: (data) => loadWinningCreateListing()(pool, uuidv4, logger)(data), insert };
}

describe('createListing persists geo', () => {
    it('binds the passed latitude/longitude into the INSERT', async () => {
        const h = harness();
        await h.run({
            seller_id: 'seller-1', title: 'Bike', price: '2500', category: 'vehicles',
            campus: 'main', location: 'Nairobi', latitude: -1.2921, longitude: 36.8219,
            tags: [], image_url: null, media: [],
        });
        const ins = h.insert();
        assert.ok(ins, 'no INSERT INTO marketplace_listings captured');
        assert.match(ins.sql, /latitude/, 'INSERT must include the latitude column');
        assert.match(ins.sql, /longitude/, 'INSERT must include the longitude column');
        assert.equal(ins.params.length, 13, '13 bound params expected, got ' + ins.params.length);
        assert.ok(ins.params.includes(-1.2921), 'latitude value is bound');
        assert.ok(ins.params.includes(36.8219), 'longitude value is bound');
    });

    it('writes null geo when none is provided (does not crash)', async () => {
        const h = harness();
        await h.run({ seller_id: 's', title: 'x', price: '10', media: [] });
        const ins = h.insert();
        assert.equal(ins.params.length, 13);
        assert.deepEqual(ins.params.slice(9, 11), [null, null], 'latitude/longitude are null when absent');
    });
});