'use strict';

require('dotenv').config({ path: '.env' });
require('dotenv').config({ path: 'backend/.env', override: false });

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const pool = require('../backend/config/database');
const securityControlService = require('../backend/services/SecurityControlService');
const {
    ALLOWED_DISAPPEARING_SECONDS,
    formatDisappearingDuration
} = require('../backend/services/SecurityControlService');

test('ALLOWED_DISAPPEARING_SECONDS and formatDisappearingDuration', () => {
    for (const val of [0, 30, 300, 3600, 86400, 604800, 2592000]) {
        assert.equal(ALLOWED_DISAPPEARING_SECONDS.has(val), true);
    }
    assert.equal(ALLOWED_DISAPPEARING_SECONDS.has(15), false);
    assert.equal(formatDisappearingDuration(0), 'Off');
    assert.equal(formatDisappearingDuration(30), '30 seconds');
    assert.equal(formatDisappearingDuration(300), '5 minutes');
    assert.equal(formatDisappearingDuration(3600), '1 hour');
    assert.equal(formatDisappearingDuration(86400), '1 day');
});

test('SecurityControlService lifecycle: shared settings, idempotent system events, forwarding & export enforcement', async () => {
    const [chats] = await pool.query(
        'SELECT chat_id, participant1_id, participant2_id FROM personal_chats LIMIT 1'
    );
    if (!chats.length) {
        return;
    }

    const chat = chats[0];
    const chatId = chat.chat_id;
    const actorUserId = chat.participant1_id;
    const partnerId = chat.participant2_id;
    const idemKey = `test-sec-${crypto.randomUUID()}`;

    // Snapshot original state so we leave DB clean
    const before = await securityControlService.getSecurityState(chatId, actorUserId);

    try {
        // 1. Disable forwarding with idempotencyKey -> creates 1 system event
        const r1 = await securityControlService.updateSecurityControls({
            chatId,
            actorUserId,
            patch: { allowForward: false, exportProtection: true },
            idempotencyKey: idemKey
        });
        assert.equal(r1.controls.effective.canForward, false);
        assert.equal(r1.controls.effective.canExport, false);

        const fwdBlocked = await securityControlService.canForwardFromChat(chatId);
        assert.equal(fwdBlocked.allowed, false);

        const expBlocked = await securityControlService.canExportChat(chatId);
        assert.equal(expBlocked.allowed, false);

        // Partner sees the exact same state
        const partnerState = await securityControlService.getSecurityState(chatId, partnerId);
        assert.equal(partnerState.controls.allowForward, false);
        assert.equal(partnerState.controls.exportProtection, true);

        // Retry with same idempotencyKey -> must deduplicate
        const rRetry = await securityControlService.updateSecurityControls({
            chatId,
            actorUserId,
            patch: { allowForward: false },
            idempotencyKey: idemKey
        });
        assert.equal(rRetry.events.length, 0);

        // Invalid disappearing duration rejected
        await assert.rejects(
            () =>
                securityControlService.updateSecurityControls({
                    chatId,
                    actorUserId,
                    patch: { disappearingDuration: 999 }
                }),
            (err) => err.status === 400
        );

        // Unauthorized user rejected
        await assert.rejects(
            () => securityControlService.getSecurityState(chatId, '00000000-0000-0000-0000-000000000000'),
            (err) => err.status === 403
        );
    } finally {
        // Restore prior controls & clean up test events/messages
        await securityControlService.updateSecurityControls({
            chatId,
            actorUserId,
            patch: {
                allowForward: before.controls.allowForward,
                exportProtection: before.controls.exportProtection,
                disappearingDuration: before.controls.disappearingDuration
            }
        }).catch(() => {});

        await pool.query('DELETE FROM chat_security_events WHERE idempotency_key LIKE ?', [`${idemKey}%`]).catch(() => {});
        await pool.query('DELETE FROM messages WHERE idempotency_key LIKE ?', [`${idemKey}%`]).catch(() => {});
    }
});
