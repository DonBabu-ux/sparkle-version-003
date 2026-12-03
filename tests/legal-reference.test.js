'use strict';

// The legal-inquiry tracking reference is the lookup key for a PUBLIC route
// (GET /inquiries/track/:reference). It must be unguessable: the previous
// shape (LC-YYYYMMDD-<5 digits from Math.random>) had 90,000 combinations per
// day, which made every inquiry enumerable. This test locks the fix in.
const test = require('node:test');
const assert = require('node:assert/strict');

const legalController = require('../backend/controllers/legal.controller');

test('tracking references are unguessable, not enumerable', () => {
    const refs = new Set();
    for (let i = 0; i < 5000; i++) {
        const ref = legalController.generateReferenceNumber();
        assert.match(ref, /^LC-\d{8}-[0-9A-F]{8}$/, `unexpected shape: ${ref}`);
        refs.add(ref);
    }
    // 5000 draws with no collision, and the suffix space is 2^32 - not 90,000.
    assert.equal(refs.size, 5000, 'references collided');
});

test('references keep the compliant LC-YYYYMMDD prefix', () => {
    const ref = legalController.generateReferenceNumber();
    const date = ref.slice(3, 11);
    assert.match(date, /^\d{8}$/, 'date segment must be YYYYMMDD');
    const year = Number(date.slice(0, 4));
    const month = Number(date.slice(4, 6));
    const day = Number(date.slice(6, 8));
    assert.ok(year >= 2026 && month >= 1 && month <= 12 && day >= 1 && day <= 31, 'sane date');
});