'use strict';

const crypto = require('crypto');
const axios = require('axios');
const logger = require('../../utils/logger');

const DEFAULT_BASE_URL = 'https://reawap.com/api/v1';

/**
 * Reawap WhatsApp OTP Adapter
 *
 * Verified live contract from Reawap dashboard:
 *  - Base URL: https://reawap.com/api/v1
 *  - Auth: Authorization: Bearer <REAWAP_API_KEY>
 *  - Account/Number status: GET /number -> { id, name, phone, country, status }
 *  - Webhook test event: { id, type: 'webhook.test', numberId, data: { message }, createdAt }
 *
 * Outbound send endpoint is configured via REAWAP_SEND_ENDPOINT once verified from
 * the user's Reawap dashboard docs (never guessed or hardcoded).
 */
class ReawapService {
    getBaseUrl() {
        const raw = process.env.REAWAP_BASE_URL || DEFAULT_BASE_URL;
        return String(raw).trim().replace(/\/+$/, '');
    }

    getApiKey() {
        return (process.env.REAWAP_API_KEY || '').trim();
    }

    isConfigured() {
        return Boolean(this.getApiKey());
    }

    isSendEndpointConfigured() {
        return Boolean((process.env.REAWAP_SEND_ENDPOINT || '').trim());
    }

    normalizePhoneNumber(phone) {
        if (!phone) return '';
        let cleaned = String(phone).replace(/[^\d+]/g, '');
        if (cleaned.startsWith('+')) cleaned = cleaned.slice(1);
        if (cleaned.startsWith('0') && cleaned.length === 10) {
            cleaned = `254${cleaned.slice(1)}`;
        }
        return cleaned;
    }

    validateConfiguration() {
        if (!this.isConfigured()) {
            return { ok: false, reason: 'REAWAP_API_KEY is not configured in backend environment' };
        }
        if (!this.isSendEndpointConfigured()) {
            return {
                ok: false,
                reason: 'REAWAP_SEND_ENDPOINT is not configured yet (awaiting documented send path from Reawap dashboard)',
            };
        }
        return { ok: true };
    }

    /**
     * Checks live connection & connected WhatsApp number profile via verified GET /number.
     */
    async checkConnection() {
        if (!this.isConfigured()) {
            return { connected: false, configured: false, reason: 'REAWAP_API_KEY missing' };
        }
        try {
            const resp = await axios.get(`${this.getBaseUrl()}/number`, {
                headers: {
                    Authorization: `Bearer ${this.getApiKey()}`,
                    Accept: 'application/json',
                },
                timeout: 8000,
            });
            const d = resp.data || {};
            return {
                connected: d.status === 'connected',
                configured: true,
                sendEndpointConfigured: this.isSendEndpointConfigured(),
                profileName: d.name || null,
                country: d.country || null,
                status: d.status || 'unknown',
                numberId: d.id || null,
            };
        } catch (err) {
            const norm = this.normaliseProviderError(err);
            return {
                connected: false,
                configured: true,
                sendEndpointConfigured: this.isSendEndpointConfigured(),
                status: 'error',
                reason: norm.message,
            };
        }
    }

    async sendOTPMessage({ to, text, otpTransactionId }) {
        const cfg = this.validateConfiguration();
        if (!cfg.ok) {
            const err = new Error(cfg.reason);
            err.retryable = true;
            err.code = 'REAWAP_NOT_READY';
            throw err;
        }

        const normalizedTo = this.normalizePhoneNumber(to);
        if (!normalizedTo) {
            const err = new Error('Valid destination phone number is required');
            err.retryable = false;
            throw err;
        }

        const sendPath = process.env.REAWAP_SEND_ENDPOINT.trim();
        const url = sendPath.startsWith('http')
            ? sendPath
            : `${this.getBaseUrl()}/${sendPath.replace(/^\/+/, '')}`;

        try {
            const response = await axios.post(
                url,
                {
                    to: normalizedTo,
                    message: text,
                    text,
                },
                {
                    headers: {
                        Authorization: `Bearer ${this.getApiKey()}`,
                        'Content-Type': 'application/json',
                        Accept: 'application/json',
                        ...(otpTransactionId ? { 'X-Idempotency-Key': otpTransactionId } : {}),
                    },
                    timeout: 10000,
                }
            );
            const data = response.data || {};
            return {
                success: true,
                provider: 'reawap',
                channel: 'whatsapp',
                providerMessageId: data.id || data.messageId || data.data?.id || null,
                status: 'ACCEPTED',
                senderUsed: process.env.REAWAP_SENDER_NAME || 'SparkleApp (WhatsApp)',
                rawStatus: data.status || 'accepted',
            };
        } catch (err) {
            const norm = this.normaliseProviderError(err);
            logger.warn(`[Reawap] sendOTPMessage failed (${norm.code}): ${norm.message}`);
            const wrapped = new Error(norm.message);
            wrapped.retryable = norm.retryable;
            wrapped.code = norm.code;
            throw wrapped;
        }
    }

    verifyWebhook(req) {
        const secret = (process.env.REAWAP_WEBHOOK_SECRET || '').trim();
        if (!secret) {
            // If no webhook secret is configured yet, still verify payload shape
            return Boolean(req.body && typeof req.body === 'object' && req.body.type);
        }
        const sigHeader =
            req.headers['x-reawap-signature'] ||
            req.headers['x-webhook-signature'] ||
            req.headers['x-signature'];
        if (!sigHeader) return false;

        const raw = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(req.body || {});
        const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
        const sig = String(sigHeader).replace(/^sha256=/, '');
        if (sig.length !== expected.length) return false;
        return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    }

    normaliseProviderError(err) {
        const status = err?.response?.status;
        const msg =
            err?.response?.data?.message ||
            err?.response?.data?.error ||
            err?.message ||
            'Unknown Reawap error';
        const retryable = !status || status >= 500 || status === 429 || err?.code === 'ECONNABORTED';
        return {
            status: status || 0,
            code: status ? `HTTP_${status}` : err?.code || 'NETWORK_ERROR',
            message: String(msg).slice(0, 220),
            retryable,
        };
    }
}

module.exports = new ReawapService();
module.exports.ReawapService = ReawapService;
