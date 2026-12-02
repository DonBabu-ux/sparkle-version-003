'use strict';

const crypto = require('crypto');
const pool = require('../../config/database');
const infobipService = require('../infobip.service');
const reawapService = require('./reawap.service');
const logger = require('../../utils/logger');

function maskPhone(phone) {
    const s = String(phone || '').replace(/\s+/g, '');
    if (s.length <= 6) return '***';
    return `${s.slice(0, 4)}••••${s.slice(-3)}`;
}

function buildOtpMessage(code, expiryMinutes = 5) {
    return `${code} is your SparkleApp verification code. It expires in ${expiryMinutes} minutes. Never share this code with anyone.`;
}

function mapProviderStatus(raw) {
    const s = String(raw || '').toUpperCase();
    if (['QUEUED', 'ACCEPTED', 'SENT', 'DELIVERED', 'FAILED', 'REJECTED'].includes(s)) return s;
    if (s.includes('DELIVER')) return 'DELIVERED';
    if (s.includes('SENT')) return 'SENT';
    if (s.includes('ACCEPT') || s.includes('PENDING')) return 'ACCEPTED';
    if (s.includes('REJECT')) return 'REJECTED';
    if (s.includes('FAIL') || s.includes('ERROR')) return 'FAILED';
    return 'UNKNOWN';
}

/**
 * Central OTP Messaging Router
 *
 * Separates OTP generation/validation (handled by auth.controller / otp_verifications)
 * from multi-provider transport (Infobip SMS, Reawap WhatsApp, dev simulation).
 * Supports routing modes: infobip_primary | reawap_primary | auto_fallback | test.
 */
class OtpProviderRouter {
    async getConfig() {
        try {
            const [rows] = await pool.query(
                'SELECT * FROM otp_provider_config WHERE config_key = ? LIMIT 1',
                ['default']
            );
            if (rows.length > 0) return rows[0];
        } catch {
            // fail open to env defaults
        }
        return {
            config_key: 'default',
            primary_provider: process.env.SMS_PROVIDER === 'reawap' ? 'reawap' : 'infobip',
            routing_mode: process.env.OTP_ROUTING_MODE || 'infobip_primary',
            reawap_enabled: 1,
            infobip_enabled: 1,
            sms_sender_id: process.env.INFOBIP_SMS_SENDER || 'SparkleApp',
            sender_id_status: 'pending_registration',
        };
    }

    async updateConfig(patch = {}, actorId = null) {
        const current = await this.getConfig();
        const primary = ['infobip', 'reawap'].includes(patch.primary_provider)
            ? patch.primary_provider
            : current.primary_provider;
        const mode = ['infobip_primary', 'reawap_primary', 'auto_fallback', 'test'].includes(patch.routing_mode)
            ? patch.routing_mode
            : current.routing_mode;
        const reawapEnabled = patch.reawap_enabled !== undefined ? (patch.reawap_enabled ? 1 : 0) : current.reawap_enabled;
        const infobipEnabled = patch.infobip_enabled !== undefined ? (patch.infobip_enabled ? 1 : 0) : current.infobip_enabled;
        const senderId = patch.sms_sender_id
            ? String(patch.sms_sender_id).replace(/[^a-zA-Z0-9]/g, '').slice(0, 11) || 'SparkleApp'
            : current.sms_sender_id;
        const senderStatus = ['pending_registration', 'approved', 'rejected', 'unverified'].includes(patch.sender_id_status)
            ? patch.sender_id_status
            : current.sender_id_status;

        await pool.query(
            `UPDATE otp_provider_config
             SET primary_provider = ?, routing_mode = ?, reawap_enabled = ?, infobip_enabled = ?,
                 sms_sender_id = ?, sender_id_status = ?, updated_by = ?
             WHERE config_key = 'default'`,
            [primary, mode, reawapEnabled, infobipEnabled, senderId, senderStatus, actorId]
        );
        return this.getConfig();
    }

    async sendOtp({ to, code, expiryMinutes = 5, otpTransactionId = null, forceProvider = null }) {
        if (!to) throw new Error('Phone number is required for OTP delivery');
        const txId = otpTransactionId || crypto.randomUUID();
        const text = buildOtpMessage(code, expiryMinutes);
        const cfg = await this.getConfig();

        const order = this._resolveOrder(cfg, forceProvider);
        let lastErr = null;

        for (let idx = 0; idx < order.length; idx++) {
            const provider = order[idx];
            const attempt = idx + 1;
            try {
                const res = await this._dispatchSingle({ provider, to, text, txId, senderId: cfg.sms_sender_id });
                await this._logDelivery({
                    otpTransactionId: txId,
                    provider,
                    channel: res.channel,
                    providerMessageId: res.providerMessageId,
                    recipientMasked: maskPhone(to),
                    senderIdRequested: res.senderUsed || cfg.sms_sender_id,
                    status: mapProviderStatus(res.status),
                    attemptNumber: attempt,
                    meta: res.rawStatus,
                });
                return { ...res, otpTransactionId: txId };
            } catch (err) {
                lastErr = err;
                await this._logDelivery({
                    otpTransactionId: txId,
                    provider,
                    channel: provider === 'reawap' ? 'whatsapp' : 'sms',
                    recipientMasked: maskPhone(to),
                    senderIdRequested: cfg.sms_sender_id,
                    status: 'FAILED',
                    attemptNumber: attempt,
                    failureReason: String(err.message || 'Provider dispatch failed').slice(0, 240),
                });
                if (!err.retryable || cfg.routing_mode !== 'auto_fallback') {
                    // In auto_fallback, continue to next provider; otherwise stop unless next is fallback-allowed
                    if (cfg.routing_mode !== 'auto_fallback') break;
                }
            }
        }

        if (process.env.NODE_ENV !== 'production') {
            logger.info(`[OTP DEV SIMULATION] To: ${maskPhone(to)} (providers unavailable)`);
            return { success: true, provider: 'dev_simulation', channel: 'sms', otpTransactionId: txId, messageId: 'dev-simulated-otp-id' };
        }

        throw lastErr || new Error('All configured OTP messaging providers failed');
    }

    _resolveOrder(cfg, forceProvider) {
        if (forceProvider === 'reawap') return ['reawap'];
        if (forceProvider === 'infobip') return ['infobip'];
        const list = [];
        const preferReawap = cfg.routing_mode === 'reawap_primary' || cfg.primary_provider === 'reawap';
        if (preferReawap) {
            if (cfg.reawap_enabled && reawapService.isConfigured()) list.push('reawap');
            if (cfg.routing_mode === 'auto_fallback' && cfg.infobip_enabled && infobipService.isConfigured()) list.push('infobip');
        } else {
            if (cfg.infobip_enabled && infobipService.isConfigured()) list.push('infobip');
            if (cfg.routing_mode === 'auto_fallback' && cfg.reawap_enabled && reawapService.isConfigured()) list.push('reawap');
        }
        return list.length ? list : ['infobip'];
    }

    async _dispatchSingle({ provider, to, text, txId, senderId }) {
        if (provider === 'reawap') {
            return reawapService.sendOTPMessage({ to, text, otpTransactionId: txId });
        }
        if (!infobipService.isConfigured()) {
            const err = new Error('Infobip SMS gateway is not configured on the server');
            err.retryable = true;
            throw err;
        }
        const out = await infobipService.sendSms({ to, text });
        return {
            success: true,
            provider: 'infobip',
            channel: 'sms',
            providerMessageId: out?.messages?.[0]?.messageId || out?.messageId || null,
            status: 'ACCEPTED',
            senderUsed: process.env.INFOBIP_SMS_SENDER || senderId || 'SparkleApp',
            rawStatus: out?.messages?.[0]?.status?.name || 'PENDING_ENROUTE',
        };
    }

    async _logDelivery({
        otpTransactionId,
        provider,
        channel,
        providerMessageId = null,
        webhookEventId = null,
        recipientMasked,
        senderIdRequested,
        status,
        attemptNumber = 1,
        failureReason = null,
        meta = null,
    }) {
        try {
            await pool.query(
                `INSERT INTO otp_delivery_logs (
                    delivery_id, otp_transaction_id, provider, channel, provider_message_id,
                    webhook_event_id, recipient_masked, sender_id_requested, delivery_status,
                    attempt_number, failure_reason, provider_response_meta
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    crypto.randomUUID(),
                    otpTransactionId,
                    provider,
                    channel,
                    providerMessageId,
                    webhookEventId,
                    recipientMasked,
                    senderIdRequested,
                    status,
                    attemptNumber,
                    failureReason,
                    meta ? String(meta).slice(0, 480) : null,
                ]
            );
        } catch (err) {
            logger.warn(`[OtpProviderRouter] Delivery log skipped: ${err.message}`);
        }
    }

    async recordWebhookEvent(event = {}) {
        const eventId = event.id ? String(event.id).slice(0, 128) : null;
        const eventType = String(event.type || 'unknown');

        if (eventType === 'webhook.test') {
            return { received: true, type: 'webhook.test', id: eventId };
        }

        const msgId = event.data?.messageId || event.data?.id || event.messageId || null;
        const mappedStatus = mapProviderStatus(event.data?.status || event.status || eventType);

        if (msgId) {
            await pool.query(
                `UPDATE otp_delivery_logs
                 SET delivery_status = ?,
                     webhook_event_id = COALESCE(webhook_event_id, ?),
                     provider_response_meta = ?
                 WHERE provider_message_id = ?
                 LIMIT 1`,
                [mappedStatus, eventId, JSON.stringify({ type: eventType }).slice(0, 480), msgId]
            ).catch(() => {});
        }
        return { received: true, type: eventType, status: mappedStatus };
    }

    async getAdminOverview() {
        const [config, reawapStatus, [stats], [logs]] = await Promise.all([
            this.getConfig(),
            reawapService.checkConnection(),
            pool.query(
                `SELECT provider,
                        COUNT(*) AS total,
                        SUM(CASE WHEN delivery_status IN ('ACCEPTED','SENT','DELIVERED') THEN 1 ELSE 0 END) AS accepted_or_sent,
                        SUM(CASE WHEN delivery_status = 'DELIVERED' THEN 1 ELSE 0 END) AS delivered,
                        SUM(CASE WHEN delivery_status IN ('FAILED','REJECTED') THEN 1 ELSE 0 END) AS failed
                 FROM otp_delivery_logs
                 WHERE created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
                 GROUP BY provider`
            ).catch(() => [[]]),
            pool.query(
                `SELECT delivery_id, otp_transaction_id, provider, channel, recipient_masked,
                        sender_id_requested, delivery_status, attempt_number, failure_reason, created_at
                 FROM otp_delivery_logs
                 ORDER BY created_at DESC
                 LIMIT 30`
            ).catch(() => [[]]),
        ]);

        return {
            config,
            providers: {
                reawap: {
                    ...reawapStatus,
                    channel: 'whatsapp',
                    baseUrl: reawapService.getBaseUrl(),
                },
                infobip: {
                    configured: infobipService.isConfigured(),
                    channel: 'sms',
                    senderId: process.env.INFOBIP_SMS_SENDER || config.sms_sender_id || 'SparkleApp',
                },
            },
            stats: stats || [],
            recentLogs: logs || [],
        };
    }
}

module.exports = new OtpProviderRouter();
module.exports.OtpProviderRouter = OtpProviderRouter;
module.exports.buildOtpMessage = buildOtpMessage;
module.exports.maskPhone = maskPhone;
