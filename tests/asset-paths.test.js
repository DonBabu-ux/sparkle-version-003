// tests/asset-paths.test.js
// Every /uploads/... path referenced in code must exist on disk. A single
// broken default path produced 16 broken images on /marketplace and 2 more on
// /groups during the e2e walkthrough.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'backend', 'public');
const SOURCES = [
    path.join(ROOT, 'backend'),
    path.join(ROOT, 'frontend', 'src'),
];

const IGNORE_DIRS = new Set(['node_modules', 'dist', '.vite', '__tests__', 'coverage']);

const walk = (dir, out = []) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (!IGNORE_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
        } else if (/\.(ts|tsx|js|jsx|html)$/.test(entry.name)) {
            out.push(path.join(dir, entry.name));
        }
    }
    return out;
};

describe('referenced /uploads paths exist', () => {
    const refs = new Map(); // path -> [files]
    for (const root of SOURCES) {
        for (const file of walk(root)) {
            const src = fs.readFileSync(file, 'utf8');
            // Skip interpolated template paths (/uploads/${id}, /uploads/cache/${name})
            // — they can't be resolved statically. Match a literal path that
            // stops at a quote/backtick, whitespace, or a '$' (template start).
            const re = /['"`](\/uploads\/[^'"`\s$]+)['"`]/g;
            let m;
            while ((m = re.exec(src)) !== null) {
                const rel = path.relative(ROOT, file).replace(/\\/g, '/');
                if (!refs.has(m[1])) refs.set(m[1], new Set());
                refs.get(m[1]).add(rel);
            }
        }
    }

    it('found a meaningful number of referenced upload paths', () => {
        assert.ok(refs.size >= 5, `expected the sweep to find the upload paths, found ${refs.size}`);
    });

    it('every referenced /uploads path resolves to a real file', () => {
        const missing = [];
        for (const [p, files] of refs) {
            // PUBLIC is backend/public; a "/uploads/x" reference lives at
            // backend/public/uploads/x — keep the leading /uploads segment.
            if (!fs.existsSync(path.join(PUBLIC, p))) {
                missing.push(`${p}  (referenced by ${[...files].slice(0, 3).join(', ')})`);
            }
        }
        assert.deepEqual(missing, [], `missing upload assets:\n${missing.join('\n')}`);
    });

    it('default images referenced in code are real images of the right type', () => {
        for (const p of ['/uploads/defaults/no-image.png', '/uploads/avatars/no-profile.png']) {
            const bytes = fs.readFileSync(path.join(PUBLIC, p));
            const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
            assert.ok(isPng, `${p} must be a real PNG (extension must match bytes)`);
        }
    });
});