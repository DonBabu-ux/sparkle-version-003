/**
 * Smoke test: Verify feature routing map correctness
 * Run: node scripts/test_media_routing.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const MediaRouter = require('../services/storage/MediaRouter');

console.log('\n📡 MediaRouter — Feature Routing Verification\n');

const tests = [
    // ── Cloudinary: Stories and Messages only ──────────────────────────────────
    ['story',              'cloudinary'],
    ['story_image',        'cloudinary'],
    ['story_video',        'cloudinary'],
    ['message',            'cloudinary'],
    ['message_image',      'cloudinary'],
    ['message_video',      'cloudinary'],
    ['message_audio',      'cloudinary'],
    ['voice',              'cloudinary'],
    ['message_attachment', 'cloudinary'],
    // ── R2: Social/permanent media — including Moments and Reels ──────────────
    ['moment',             'r2'],
    ['post',               'r2'],
    ['reel',               'r2'],
    ['profile',            'r2'],
    ['avatar',             'r2'],
    ['cover',              'r2'],
    ['marketplace',        'r2'],
    ['explore',            'r2'],
    ['general',            'r2'],
    ['confession',         'r2'],
];

let pass = 0;
let fail = 0;

for (const [feature, expectedProvider] of tests) {
    const got = MediaRouter.getProviderForFeature(feature);
    const ok = got === expectedProvider;
    console.log(`${ok ? '✅' : '❌'} ${feature.padEnd(22)} → ${got.padEnd(12)} ${ok ? '' : `(expected ${expectedProvider})`}`);
    if (ok) pass++; else fail++;
}

console.log(`\n${pass}/${tests.length} passed, ${fail} failed`);

// Test unknown feature throws
try {
    MediaRouter.getProviderForFeature('unknown_xyz');
    console.log('❌ Unknown feature should have thrown!');
} catch (e) {
    console.log('✅ Unknown feature correctly throws:', e.message.substring(0, 60));
}

// Test category mapping
console.log('\n📂 Category mapping spot-check:');
const catTests = [['story', 'story'], ['post', 'post'], ['reel', 'reel'], ['voice', 'message'], ['avatar', 'profile']];
for (const [f, expected] of catTests) {
    const got = MediaRouter.getCategoryForFeature(f);
    console.log(`${got === expected ? '✅' : '❌'} ${f.padEnd(10)} → category: ${got}`);
}

// Test Cloudinary folder mapping
console.log('\n📁 Cloudinary folder spot-check:');
const folderTests = [['story', 'sparkle_stories'], ['message', 'sparkle_messages'], ['voice', 'sparkle_voice_messages']];
for (const [f, expected] of folderTests) {
    const got = MediaRouter.getCloudinaryFolder(f);
    console.log(`${got === expected ? '✅' : '❌'} ${f.padEnd(10)} → ${got}`);
}

console.log('\n✅ Routing smoke test complete\n');
process.exit(fail > 0 ? 1 : 0);
