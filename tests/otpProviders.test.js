'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const { ReawapService } = require('../backend/services/otp/reawap.service');
const { OtpProviderRouter, buildOtpMessage, maskPhone } = require('../backend/services/otp/OtpProviderRouter');

test('buildOtpMessage formats code-first 6-digit SparkleApp OTP cleanly', () => {
    const msg = buildOtpMessage('482913', 5);
    assert.ok(msg.startsWith('482913 is your SparkleApp verification code.'));
    assert.ok(msg.includes('5 minutes'));
    assert.equal(msg.includes('http'), false);
});

test('maskPhone protects full recipient phone numbers in logs', () => {
    assert.equal(maskPhone('+254712345678'), '+254••••678');
    assert.equal(maskPhone('12345'), '***');
});

test('ReawapService validates config and webhook signatures', () => {
    const reawap = new ReawapService();
    const prevEndpoint = process.env.REAWAP_SEND_ENDPOINT;
    const prevKey = process.env.REAWAP_API_KEY;
    const prevSecret = process.env.REAWAP_WEBHOOK_SECRET;

    process.env.REAWAP_API_KEY = 'rw_test_key';
    delete process.env.REAWAP_SEND_ENDPOINT;
    assert.equal(reawap.validateConfiguration().ok, false);

    process.env.REAWAP_SEND_ENDPOINT = '/messages';
    assert.equal(reawap.validateConfiguration().ok, true);

    // Webhook test payload with no secret configured must NOT verify: unlike
    // the old shape-only check, verification fails closed, because an
    // unauthenticated POST can forge otp_delivery_logs delivery statuses.
    delete process.env.REAWAP_WEBHOOK_SECRET;
    assert.equal(
        reawap.verifyWebhook({
            headers: {},
            body: { id: 'evt_test_1', type: 'webhook.test', data: { message: 'ok' } },
        }),
        false
    );

    // Webhook with HMAC secret
    process.env.REAWAP_WEBHOOK_SECRET = 'whsec_test_123';
    const raw = JSON.stringify({ id: 'evt_2', type: 'message.delivered' });
    const goodSig = crypto.createHmac('sha256', 'whsec_test_123').update(raw).digest('hex');
    // Secret configured but no signature header → rejected outright.
    assert.equal(
        reawap.verifyWebhook({ headers: {}, rawBody: raw, body: JSON.parse(raw) }),
        false
    );
    assert.equal(
        reawap.verifyWebhook({
            headers: { 'x-reawap-signature': `sha256=${goodSig}` },
            rawBody: raw,
            body: JSON.parse(raw),
        }),
        true
    );
    assert.equal(
        reawap.verifyWebhook({
            headers: { 'x-reawap-signature': 'sha256=' + '0'.repeat(64) },
            rawBody: raw,
            body: JSON.parse(raw),
        }),
        false
    );
    // A non-hex "signature" of the right character count must be rejected,
    // not throw inside timingSafeEqual.
    assert.equal(
        reawap.verifyWebhook({
            headers: { 'x-reawap-signature': 'z'.repeat(64) },
            rawBody: raw,
            body: JSON.parse(raw),
        }),
        false
    );

    if (prevEndpoint !== undefined) process.env.REAWAP_SEND_ENDPOINT = prevEndpoint;
    else delete process.env.REAWAP_SEND_ENDPOINT;
    if (prevKey !== undefined) process.env.REAWAP_API_KEY = prevKey;
    else delete process.env.REAWAP_API_KEY;
    if (prevSecret !== undefined) process.env.REAWAP_WEBHOOK_SECRET = prevSecret;
    else delete process.env.REAWAP_WEBHOOK_SECRET;
});

test('OtpProviderRouter resolves provider order for routing modes', () => {
    const router = new OtpProviderRouter();
    const prevKey = process.env.REAWAP_API_KEY;
    const prevInfoKey = process.env.INFOBIP_API_KEY;
    const prevInfoUrl = process.env.INFOBIP_BASE_URL;

    process.env.REAWAP_API_KEY = 'rw_test';
    process.env.INFOBIP_API_KEY = 'ib_test';
    process.env.INFOBIP_BASE_URL = 'https://api.infobip.com';

    assert.deepEqual(
        router._resolveOrder({ routing_mode: 'reawap_primary', primary_provider: 'reawap', reawap_enabled: 1, infobip_enabled: 1 }),
        ['reawap']
    );
    assert.deepEqual(
        router._resolveOrder({ routing_mode: 'auto_fallback', primary_provider: 'reawap', reawap_enabled: 1, infobip_enabled: 1 }),
        ['reawap', 'infobip']
    );
    assert.deepEqual(
        router._resolveOrder({ routing_mode: 'auto_fallback', primary_provider: 'infobip', reawap_enabled: 1, infobip_enabled: 1 }),
        ['infobip', 'reawap']
    );

    if (prevKey !== undefined) process.env.REAWAP_API_KEY = prevKey;
    else delete process.env.REAWAP_API_KEY;
    if (prevInfoKey !== undefined) process.env.INFOBIP_API_KEY = prevInfoKey;
    else delete process.env.INFOBIP_API_KEY;
    if (prevInfoUrl !== undefined) process.env.INFOBIP_BASE_URL = prevInfoUrl;
    else delete process.env.INFOBIP_BASE_URL;
});
