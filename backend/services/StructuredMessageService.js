'use strict';

const crypto = require('crypto');
const pool = require('../config/database');
const Message = require('../models/Message');
const securityControlService = require('./SecurityControlService');
const { isSafeMediaUrl } = require('../utils/safeUrl');

const VALID_CARD_TYPES = new Set([
    'assignment',
    'announcement',
    'instructions',
    'event_notice',
    'study_material',
    'information_card'
]);

const MAX_PAYLOAD_BYTES = 32 * 1024;
const MAX_STRING_LEN = 4000;
const MAX_ARRAY_ITEMS = 50;

function getIO() {
    try {
        return require('../socket').getIO();
    } catch {
        return null;
    }
}

function cleanString(val, maxLen = MAX_STRING_LEN) {
    if (val === undefined || val === null) return '';
    return String(val).trim().slice(0, maxLen);
}

function cleanStringArray(arr) {
    if (!Array.isArray(arr)) return [];
    return arr
        .slice(0, MAX_ARRAY_ITEMS)
        .map((x) => cleanString(x, 1000))
        .filter(Boolean);
}

function cleanAttachments(arr) {
    if (!Array.isArray(arr)) return [];
    const out = [];
    for (const item of arr.slice(0, 10)) {
        if (!item || typeof item !== 'object') continue;
        const url = cleanString(item.url || item.mediaUrl || '', 1000);
        if (!url || !isSafeMediaUrl(url)) {
            const err = new Error('Invalid or unsafe attachment URL');
            err.status = 400;
            throw err;
        }
        out.push({
            name: cleanString(item.name || item.title || 'Attachment', 200),
            url,
            mimeType: cleanString(item.mimeType || item.type || 'application/octet-stream', 120),
            sizeBytes: Number.isFinite(Number(item.sizeBytes)) ? Number(item.sizeBytes) : undefined
        });
    }
    return out;
}

/**
 * Validate and normalize a structured Code Message payload.
 * Rejects malformed schemas, deeply nested/oversized payloads, and unsafe URLs.
 */
function validateStructuredPayload(rawPayload, publisherName = 'Administrator') {
    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
        const err = new Error('Structured payload must be a JSON object');
        err.status = 400;
        throw err;
    }

    const serializedSize = Buffer.byteLength(JSON.stringify(rawPayload), 'utf8');
    if (serializedSize > MAX_PAYLOAD_BYTES) {
        const err = new Error(`Structured payload exceeds ${MAX_PAYLOAD_BYTES} bytes limit`);
        err.status = 400;
        throw err;
    }

    const type = cleanString(rawPayload.type, 40).toLowerCase();
    if (!VALID_CARD_TYPES.has(type)) {
        const err = new Error(`Unsupported structured message type "${type}"`);
        err.status = 400;
        throw err;
    }

    const attachments = cleanAttachments(rawPayload.attachments);
    const publisher = cleanString(rawPayload.publisher || publisherName, 120);
    const publishedAt = rawPayload.publishedAt || new Date().toISOString();

    let normalized;
    let fallbackSummary = '';

    switch (type) {
        case 'assignment': {
            const title = cleanString(rawPayload.title, 200);
            if (!title) {
                const err = new Error('Assignment requires a title');
                err.status = 400;
                throw err;
            }
            normalized = {
                version: 1,
                type: 'assignment',
                title,
                subject: cleanString(rawPayload.subject, 160),
                description: cleanString(rawPayload.description, 2000),
                instructions: cleanStringArray(rawPayload.instructions),
                deadline: cleanString(rawPayload.deadline, 80) || null,
                marks:
                    rawPayload.marks !== undefined && rawPayload.marks !== null && rawPayload.marks !== ''
                        ? Number(rawPayload.marks)
                        : null,
                attachments,
                publisher,
                publishedAt
            };
            fallbackSummary = `${normalized.subject ? `[${normalized.subject}] ` : ''}${normalized.title}`;
            break;
        }
        case 'announcement': {
            const heading = cleanString(rawPayload.heading || rawPayload.title, 200);
            const body = cleanString(rawPayload.body || rawPayload.description, 3000);
            if (!heading || !body) {
                const err = new Error('Announcement requires heading and body');
                err.status = 400;
                throw err;
            }
            const imageUrl = cleanString(rawPayload.imageUrl, 1000) || null;
            if (imageUrl && !isSafeMediaUrl(imageUrl)) {
                const err = new Error('Invalid announcement imageUrl');
                err.status = 400;
                throw err;
            }
            normalized = {
                version: 1,
                type: 'announcement',
                heading,
                body,
                category: cleanString(rawPayload.category || 'General', 80),
                priority: ['normal', 'high', 'urgent'].includes(String(rawPayload.priority || '').toLowerCase())
                    ? String(rawPayload.priority).toLowerCase()
                    : 'normal',
                imageUrl,
                attachments,
                publisher,
                publishedAt
            };
            fallbackSummary = `${heading}: ${body.slice(0, 120)}`;
            break;
        }
        case 'instructions': {
            const title = cleanString(rawPayload.title, 200);
            const steps = cleanStringArray(rawPayload.steps);
            if (!title || steps.length === 0) {
                const err = new Error('Instructions requires title and at least one step');
                err.status = 400;
                throw err;
            }
            normalized = {
                version: 1,
                type: 'instructions',
                title,
                description: cleanString(rawPayload.description, 2000),
                steps,
                notes: cleanStringArray(rawPayload.notes),
                attachments,
                publisher,
                publishedAt
            };
            fallbackSummary = `${title} (${steps.length} steps)`;
            break;
        }
        case 'event_notice': {
            const eventName = cleanString(rawPayload.eventName || rawPayload.title, 200);
            if (!eventName) {
                const err = new Error('Event Notice requires eventName');
                err.status = 400;
                throw err;
            }
            normalized = {
                version: 1,
                type: 'event_notice',
                eventName,
                description: cleanString(rawPayload.description, 2000),
                date: cleanString(rawPayload.date, 80),
                time: cleanString(rawPayload.time, 80),
                venue: cleanString(rawPayload.venue, 200),
                attachments,
                publisher,
                publishedAt
            };
            fallbackSummary = `${eventName}${normalized.date ? ` · ${normalized.date}` : ''}`;
            break;
        }
        case 'study_material': {
            const title = cleanString(rawPayload.title, 200);
            if (!title) {
                const err = new Error('Study Material requires title');
                err.status = 400;
                throw err;
            }
            normalized = {
                version: 1,
                type: 'study_material',
                title,
                subject: cleanString(rawPayload.subject, 160),
                description: cleanString(rawPayload.description, 2000),
                category: cleanString(rawPayload.category || 'Notes', 80),
                attachments,
                publisher,
                publishedAt
            };
            fallbackSummary = `${normalized.subject ? `[${normalized.subject}] ` : ''}${title}`;
            break;
        }
        case 'information_card': {
            const heading = cleanString(rawPayload.heading || rawPayload.title, 200);
            if (!heading) {
                const err = new Error('Information Card requires heading');
                err.status = 400;
                throw err;
            }
            const fields = Array.isArray(rawPayload.fields)
                ? rawPayload.fields
                      .slice(0, 20)
                      .filter((f) => f && typeof f === 'object' && cleanString(f.label, 80))
                      .map((f) => ({
                          label: cleanString(f.label, 80),
                          value: cleanString(f.value, 400)
                      }))
                : [];
            const imageUrl = cleanString(rawPayload.imageUrl, 1000) || null;
            if (imageUrl && !isSafeMediaUrl(imageUrl)) {
                const err = new Error('Invalid information card imageUrl');
                err.status = 400;
                throw err;
            }
            normalized = {
                version: 1,
                type: 'information_card',
                heading,
                description: cleanString(rawPayload.description, 2000),
                fields,
                imageUrl,
                attachments,
                publisher,
                publishedAt
            };
            fallbackSummary = heading;
            break;
        }
    }

    return { payload: normalized, fallbackSummary };
}

class StructuredMessageService {
    async assertPublisherAuthorized(userId) {
        if (!userId) {
            const err = new Error('Authentication required');
            err.status = 401;
            throw err;
        }
        const [rows] = await pool.query(
            'SELECT user_id, role, COALESCE(NULLIF(TRIM(name), ""), NULLIF(TRIM(username), ""), "Administrator") AS display_name FROM users WHERE user_id = ? LIMIT 1',
            [userId]
        );
        if (!rows.length) {
            const err = new Error('User not found');
            err.status = 401;
            throw err;
        }
        const role = String(rows[0].role || '').toLowerCase();
        if (role !== 'admin' && role !== 'moderator') {
            const err = new Error('Access denied: only authorised administrators or moderators can publish structured messages');
            err.status = 403;
            throw err;
        }
        return { userId: rows[0].user_id, role, displayName: rows[0].display_name };
    }

    async publishStructuredMessage({ chatId, publisherUserId, rawPayload, idempotencyKey = null }) {
        const publisher = await this.assertPublisherAuthorized(publisherUserId);
        const ctx = await securityControlService.assertChatParticipant(chatId, publisherUserId);
        const { payload, fallbackSummary } = validateStructuredPayload(rawPayload, publisher.displayName);

        if (idempotencyKey) {
            const [existing] = await pool.query(
                'SELECT message_id, payload, metadata FROM messages WHERE idempotency_key = ? LIMIT 1',
                [idempotencyKey]
            );
            if (existing.length > 0) {
                return {
                    messageId: existing[0].message_id,
                    deduplicated: true,
                    payload: typeof existing[0].payload === 'string' ? JSON.parse(existing[0].payload) : existing[0].payload
                };
            }
        }

        const metadataObj = {
            structured_version: 1,
            card_type: payload.type,
            publisher_id: publisherUserId,
            publisher_name: publisher.displayName,
            audit: [{ action: 'published', by: publisherUserId, at: new Date().toISOString() }]
        };

        const messageId = await Message.sendMessage({
            chatId,
            recipientId: ctx.partnerId || null,
            senderId: publisherUserId,
            content: fallbackSummary,
            type: 'code_message',
            metadata: JSON.stringify(metadataObj)
        });

        await pool.query(
            `UPDATE messages
             SET payload = ?, message_type = 'code_message', idempotency_key = COALESCE(?, idempotency_key)
             WHERE message_id = ?`,
            [JSON.stringify(payload), idempotencyKey, messageId]
        );

        const canonicalMessage = {
            message_id: messageId,
            id: messageId,
            chat_id: chatId,
            chatId,
            sender_id: publisherUserId,
            senderId: publisherUserId,
            type: 'code_message',
            message_type: 'code_message',
            content: fallbackSummary,
            payload,
            metadata: metadataObj,
            sent_at: new Date().toISOString(),
            status: 'sent'
        };

        const io = getIO();
        if (io) {
            io.to(`chat:${chatId}`).emit('new-message', canonicalMessage);
        }

        return { messageId, deduplicated: false, message: canonicalMessage };
    }

    async updateStructuredMessage({ messageId, publisherUserId, rawPayload }) {
        const publisher = await this.assertPublisherAuthorized(publisherUserId);
        const [rows] = await pool.query(
            'SELECT message_id, sender_id, chat_id, personal_chat_id, conversation_id, type, metadata FROM messages WHERE message_id = ? LIMIT 1',
            [messageId]
        );
        if (!rows.length) {
            const err = new Error('Structured message not found');
            err.status = 404;
            throw err;
        }
        const msg = rows[0];
        if (msg.type !== 'code_message') {
            const err = new Error('Target message is not a structured code message');
            err.status = 400;
            throw err;
        }
        if (String(msg.sender_id) !== String(publisherUserId) && publisher.role !== 'admin') {
            const err = new Error('Not authorised to edit this structured message');
            err.status = 403;
            throw err;
        }

        const { payload, fallbackSummary } = validateStructuredPayload(rawPayload, publisher.displayName);
        let metaObj = {};
        try {
            metaObj = typeof msg.metadata === 'string' ? JSON.parse(msg.metadata) : (msg.metadata || {});
        } catch {
            metaObj = {};
        }
        const audit = Array.isArray(metaObj.audit) ? metaObj.audit : [];
        audit.push({ action: 'edited', by: publisherUserId, at: new Date().toISOString() });
        metaObj.audit = audit;
        metaObj.card_type = payload.type;

        await pool.query(
            `UPDATE messages
             SET content = ?, payload = ?, metadata = ?, is_edited = 1, edited = 1, edited_at = NOW(), version = version + 1
             WHERE message_id = ?`,
            [fallbackSummary, JSON.stringify(payload), JSON.stringify(metaObj), messageId]
        );

        const chatId = msg.personal_chat_id || msg.chat_id || msg.conversation_id;
        const io = getIO();
        if (io && chatId) {
            io.to(`chat:${chatId}`).emit('message-edited', {
                chatId,
                messageId,
                content: fallbackSummary,
                payload,
                metadata: metaObj,
                type: 'code_message',
                is_edited: true,
                edited: true,
                edited_at: new Date().toISOString()
            });
        }

        return { messageId, chatId, payload, metadata: metaObj };
    }

    async withdrawStructuredMessage({ messageId, publisherUserId }) {
        const publisher = await this.assertPublisherAuthorized(publisherUserId);
        const [rows] = await pool.query(
            'SELECT message_id, sender_id, chat_id, personal_chat_id, conversation_id, type FROM messages WHERE message_id = ? LIMIT 1',
            [messageId]
        );
        if (!rows.length) {
            const err = new Error('Structured message not found');
            err.status = 404;
            throw err;
        }
        const msg = rows[0];
        if (msg.type !== 'code_message') {
            const err = new Error('Target message is not a structured code message');
            err.status = 400;
            throw err;
        }
        if (String(msg.sender_id) !== String(publisherUserId) && publisher.role !== 'admin') {
            const err = new Error('Not authorised to withdraw this structured message');
            err.status = 403;
            throw err;
        }

        await pool.query(
            `UPDATE messages
             SET is_deleted_for_everyone = 1, deleted_for_everyone = 1, deleted_at = NOW(), deleted_by = ?, content = 'Withdrawn by administrator'
             WHERE message_id = ?`,
            [publisherUserId, messageId]
        );

        const chatId = msg.personal_chat_id || msg.chat_id || msg.conversation_id;
        const io = getIO();
        if (io && chatId) {
            io.to(`chat:${chatId}`).emit('message-deleted', {
                chatId,
                messageId,
                deletedForEveryone: true
            });
        }

        return { messageId, chatId, withdrawn: true };
    }
}

module.exports = new StructuredMessageService();
module.exports.StructuredMessageService = StructuredMessageService;
module.exports.validateStructuredPayload = validateStructuredPayload;
module.exports.VALID_CARD_TYPES = VALID_CARD_TYPES;
