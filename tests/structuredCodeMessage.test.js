'use strict';

require('dotenv').config({ path: '.env' });
require('dotenv').config({ path: 'backend/.env', override: false });

const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../backend/config/database');
const {
    validateStructuredPayload,
    VALID_CARD_TYPES
} = require('../backend/services/StructuredMessageService');
const structuredService = require('../backend/services/StructuredMessageService');

test('validateStructuredPayload accepts all 6 card types cleanly', () => {
    assert.equal(VALID_CARD_TYPES.size, 6);

    const assignment = validateStructuredPayload({
        type: 'assignment',
        title: 'Lab Assignment 5',
        subject: 'Web Development',
        description: 'Complete the tasks.',
        instructions: ['Step 1', 'Step 2'],
        marks: 20
    });
    assert.equal(assignment.payload.type, 'assignment');
    assert.equal(assignment.payload.marks, 20);

    const announcement = validateStructuredPayload({
        type: 'announcement',
        heading: 'Maintenance',
        body: 'Scheduled tonight.',
        priority: 'high'
    });
    assert.equal(announcement.payload.type, 'announcement');

    const instructions = validateStructuredPayload({
        type: 'instructions',
        title: 'Onboarding',
        steps: ['Open app', 'Sign in']
    });
    assert.equal(instructions.payload.steps.length, 2);

    const eventNotice = validateStructuredPayload({
        type: 'event_notice',
        eventName: 'Hackathon',
        date: '2026-12-20',
        venue: 'Auditorium'
    });
    assert.equal(eventNotice.payload.type, 'event_notice');

    const studyMaterial = validateStructuredPayload({
        type: 'study_material',
        title: 'Week 4 Slides',
        subject: 'Algorithms'
    });
    assert.equal(studyMaterial.payload.type, 'study_material');

    const infoCard = validateStructuredPayload({
        type: 'information_card',
        heading: 'Office Hours',
        fields: [{ label: 'Monday', value: '10:00 - 12:00' }]
    });
    assert.equal(infoCard.payload.fields.length, 1);
});

test('validateStructuredPayload rejects invalid types and unsafe attachment URLs', () => {
    assert.throws(
        () => validateStructuredPayload({ type: 'unknown_card', title: 'X' }),
        (err) => err.status === 400
    );

    assert.throws(
        () =>
            validateStructuredPayload({
                type: 'assignment',
                title: 'XSS Test',
                attachments: [{ name: 'bad', url: 'javascript:alert(1)' }]
            }),
        (err) => err.status === 400
    );
});

test('StructuredMessageService rejects unauthenticated or non-admin publishers', async (t) => {
    await assert.rejects(
        () => structuredService.assertPublisherAuthorized(null),
        (err) => err.status === 401
    );

    t.mock.method(pool, 'query', async () => [[]]);
    await assert.rejects(
        () => structuredService.assertPublisherAuthorized('00000000-0000-0000-0000-000000000000'),
        (err) => err.status === 401
    );

    t.mock.method(pool, 'query', async () => [[{ user_id: 'u-1', role: 'user', display_name: 'User' }]]);
    await assert.rejects(
        () => structuredService.assertPublisherAuthorized('u-1'),
        (err) => err.status === 403
    );
});
