'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ChatRestrictionService, MIN_DURATION_SEC, MAX_DURATION_SEC } = require('../backend/services/ChatRestrictionService');

test('ChatRestrictionService: duration bounds & Content Protection precedence over Allow Forward', async () => {
    const svc = new ChatRestrictionService();

    // Mock participant + content protection check
    svc.isContentProtected = async (chatId) => chatId === 'chat-protected';
    svc.validateMessagePermission = async ({ conversationId, senderId }) => {
        if (conversationId === 'chat-dest-restricted' && senderId === 'user-b') {
            return { allowed: false, expiresAt: new Date(Date.now() + 60000).toISOString(), remainingSeconds: 60 };
        }
        return { allowed: true };
    };

    // 1. Allow Forward ON + Content Protection ON = BLOCKED
    const r1 = await svc.validateForwardPermission({
        sourceConversationId: 'chat-protected',
        targetConversationId: 'chat-normal',
        senderId: 'user-a',
        allowForwardFlag: true,
    });
    assert.equal(r1.allowed, false);
    assert.equal(r1.reasonCode, 'CONTENT_PROTECTED');

    // 2. Allow Forward OFF + Content Protection OFF = BLOCKED
    const r2 = await svc.validateForwardPermission({
        sourceConversationId: 'chat-normal',
        targetConversationId: 'chat-normal',
        senderId: 'user-a',
        allowForwardFlag: false,
    });
    assert.equal(r2.allowed, false);
    assert.equal(r2.reasonCode, 'FORWARD_DISABLED');

    // 3. Content Protection OFF + Allow Forward ON -> destination timed restriction STILL BLOCKS
    const r3 = await svc.validateForwardPermission({
        sourceConversationId: 'chat-normal',
        targetConversationId: 'chat-dest-restricted',
        senderId: 'user-b',
        allowForwardFlag: true,
    });
    assert.equal(r3.allowed, false);
    assert.equal(r3.reasonCode, 'MESSAGING_RESTRICTED');

    // 4. Content Protection OFF + Allow Forward ON + unrestricted destination = ALLOWED
    const r4 = await svc.validateForwardPermission({
        sourceConversationId: 'chat-normal',
        targetConversationId: 'chat-open',
        senderId: 'user-a',
        allowForwardFlag: true,
    });
    assert.equal(r4.allowed, true);

    assert.equal(MIN_DURATION_SEC, 60);
    assert.equal(MAX_DURATION_SEC, 7 * 86400);
});

test('ChatRestrictionService: rejects invalid durations & self-restriction', async () => {
    const svc = new ChatRestrictionService();
    svc.assertParticipant = async () => ({ chat: { chat_id: 'c1' }, otherUserId: 'user-b' });

    await assert.rejects(
        () => svc.createRestriction({ conversationId: 'c1', restrictedByUserId: 'user-a', restrictedUserId: 'user-a', durationSeconds: 300 }),
        (err) => err.status === 403
    );

    await assert.rejects(
        () => svc.createRestriction({ conversationId: 'c1', restrictedByUserId: 'user-a', restrictedUserId: 'user-b', durationSeconds: 10 }),
        (err) => err.status === 400
    );
});
