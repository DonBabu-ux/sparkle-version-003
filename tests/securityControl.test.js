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

// The suite above only ever exercised a personal_chats row, which is why a
// group-chat membership check against the wrong table went unnoticed:
// assertChatParticipant looked up group_members.chat_id, a column that does
// not exist (group_members is keyed by group_id), so EVERY group-chat
// security action threw a raw DB error and answered 500. Group chats are
// keyed by group_chat_members.chat_id. These cases cover that path.
test('SecurityControlService group chat: membership resolves and non-members are refused', async () => {
    const crypto = require('crypto');
    const chatId = crypto.randomUUID();
    const memberId = crypto.randomUUID();
    const strangerId = crypto.randomUUID();

    for (const id of [memberId, strangerId]) {
        await pool.query(
            `INSERT INTO users (user_id, name, username, email, password_hash, email_verified, account_status, onboarding_step)
             VALUES (?, 'SecCtl Fixture', ?, ?, 'test-hash', 1, 'active', 0)`,
            [id, `secctl_${id.slice(0, 8)}`, `${id}@secctl.test`]
        );
    }
    await pool.query(
        'INSERT INTO group_chats (chat_id, creator_id, name) VALUES (?, ?, ?)',
        [chatId, memberId, `secctl-group-${chatId.slice(0, 8)}`]
    );
    await pool.query(
        'INSERT INTO group_chat_members (chat_id, user_id, role, status) VALUES (?, ?, ?, ?)',
        [chatId, memberId, 'admin', 'active']
    );

    try {
        // A member resolves, and reports the group shape the rest of the
        // service depends on.
        const ctx = await securityControlService.assertChatParticipant(chatId, memberId);
        assert.equal(ctx.isGroup, true);
        assert.ok(ctx.participantIds.includes(memberId),
            'the member was not listed among the participants');

        // A non-member refused with 403 — never a raw DB error.
        await assert.rejects(
            () => securityControlService.assertChatParticipant(chatId, strangerId),
            (err) => err.status === 403,
            'a non-member must be refused with 403, not a driver error'
        );

        // The whole read path runs, not just the guard.
        const state = await securityControlService.getSecurityState(chatId, memberId);
        assert.ok(state && state.controls, 'getSecurityState returned nothing for a group chat');
    } finally {
        await pool.query('DELETE FROM group_chat_members WHERE chat_id = ?', [chatId]).catch(() => {});
        await pool.query('DELETE FROM group_chats WHERE chat_id = ?', [chatId]).catch(() => {});
        await pool.query('DELETE FROM chat_security_events WHERE conversation_id = ?', [chatId]).catch(() => {});
        await pool.query('DELETE FROM chat_security_controls WHERE conversation_id = ?', [chatId]).catch(() => {});
        for (const id of [memberId, strangerId]) {
            await pool.query('DELETE FROM users WHERE user_id = ?', [id]).catch(() => {});
        }
    }
});
