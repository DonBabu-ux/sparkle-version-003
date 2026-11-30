'use strict';
/**
 * Telegram Bot Super Admin Service for Sparkle
 * 
 * Provides an interactive UI via Inline Keyboards and Callback Queries:
 * - 👥 User Management: search, list, inspect, verify, suspend, activate, delete
 * - 📸 Media Inspector: browse Posts, Reels, Marketplace one-by-one with full metadata
 *   (author info, timestamps, engagement, CDN preview link) and 1-click takedown/delete
 * - 📦 Marketplace Management: inspect listings, delist, inspect seller
 * - 🛡️ Moderation: resolve pending reports, review verification requests & grant badges
 * - 📊 Real-time Infrastructure & Storage metrics (R2, B2, Redis, DB)
 */
const https = require('https');
const pool = require('../config/database');
const storageManager = require('./storage/StorageManager');
const logger = require('../utils/logger');

function escapeHtml(str) {
    if (!str && str !== 0) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function formatRelativeTime(date) {
    if (!date) return 'N/A';
    const d = new Date(date);
    if (isNaN(d.getTime())) return String(date);
    const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
    if (diffSec < 60) return `${Math.max(1, diffSec)}s ago`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 30) return `${diffDays}d ago`;
    return d.toISOString().slice(0, 10);
}

class TelegramBotService {
    constructor() {
        this.token = process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_API || '';
        this.adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID || process.env.TELEGRAM_ADMIN_ID || '';
    }

    /**
     * Low-level Telegram Bot API request helper
     */
    async apiCall(method, params = {}) {
        if (!this.token) return { ok: false, error: 'No token' };
        const payload = JSON.stringify(params);

        return new Promise((resolve) => {
            const req = https.request({
                hostname: 'api.telegram.org',
                path: `/bot${this.token}/${method}`,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(payload)
                }
            }, (res) => {
                let data = '';
                res.on('data', c => data += c);
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        resolve(json);
                    } catch (e) {
                        resolve({ ok: false, error: e.message });
                    }
                });
            });

            req.on('error', (err) => {
                logger.error(`[TelegramBot] apiCall ${method} error: ${err.message}`);
                resolve({ ok: false, error: err.message });
            });

            req.write(payload);
            req.end();
        });
    }

    async sendMessage(chatId, text, options = {}) {
        const res = await this.apiCall('sendMessage', {
            chat_id: chatId,
            text,
            parse_mode: 'HTML',
            disable_web_page_preview: options.disable_web_page_preview ?? false,
            ...options
        });
        return res.ok ? res.result : false;
    }

    async editMessageText(chatId, messageId, text, options = {}) {
        const res = await this.apiCall('editMessageText', {
            chat_id: chatId,
            message_id: messageId,
            text,
            parse_mode: 'HTML',
            disable_web_page_preview: options.disable_web_page_preview ?? false,
            ...options
        });
        return res.ok ? res.result : false;
    }

    async answerCallbackQuery(callbackQueryId, text = '', showAlert = false) {
        return this.apiCall('answerCallbackQuery', {
            callback_query_id: callbackQueryId,
            text,
            show_alert: showAlert
        });
    }

    async sendAdminAlert(message) {
        if (!this.token || !this.adminChatId) return false;
        return this.sendMessage(this.adminChatId, message, { parse_mode: 'Markdown' });
    }

    // Aliases used by backup services
    async sendAdminMessage(message) { return this.sendAdminAlert(message); }
    async sendAlert(message)        { return this.sendAdminAlert(message); }

    // ─────────────────────────────────────────────────────────────────────────────
    // 👑 1. MAIN SUPER ADMIN DASHBOARD
    // ─────────────────────────────────────────────────────────────────────────────

    async sendMainMenu(chatId, messageId = null) {
        const [userCount] = await pool.query('SELECT COUNT(*) as total, SUM(is_seed=0) as real_cnt FROM users');
        const [postCount] = await pool.query('SELECT COUNT(*) as total FROM posts');
        const [reelCount] = await pool.query('SELECT COUNT(*) as total FROM moments WHERE deleted_at IS NULL');
        const [reportCount] = await pool.query("SELECT COUNT(*) as total FROM post_reports WHERE status = 'pending'").catch(() => [[{ total: 0 }]]);

        const text = 
            `👑 <b>SPARKLE SUPER ADMIN CONSOLE</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━\n` +
            `⚡ <b>Environment:</b> Production Primary\n` +
            `👥 <b>Users:</b> ${userCount[0]?.total || 0} (${userCount[0]?.real_cnt || 0} real)\n` +
            `📸 <b>Posts:</b> ${postCount[0]?.total || 0}  |  🎬 <b>Reels:</b> ${reelCount[0]?.total || 0}\n` +
            `⚠️ <b>Pending Reports:</b> ${reportCount[0]?.total || 0}\n\n` +
            `<i>Select an administrative module below to manage live data:</i>`;

        const replyMarkup = {
            inline_keyboard: [
                [
                    { text: '👥 User Management', callback_data: 'u:l:0:all' },
                    { text: '📸 Media Inspector', callback_data: 'med:reels:0' }
                ],
                [
                    { text: '🎬 Browse Reels', callback_data: 'med:reels:0' },
                    { text: '📸 Browse Posts', callback_data: 'med:posts:0' }
                ],
                [
                    { text: '📦 Marketplace', callback_data: 'mkt:0' },
                    { text: '🛡️ Moderation & Reports', callback_data: 'rep:0' }
                ],
                [
                    { text: '⭐️ Verification Requests', callback_data: 'vrf:0' },
                    { text: '📊 System & Storage Stats', callback_data: 'sys:s' }
                ],
                [
                    { text: '🔍 Search by Username', callback_data: 'act:prompt_search' },
                    { text: '🔄 Refresh Dashboard', callback_data: 'm:m' }
                ]
            ]
        };

        if (messageId) {
            return this.editMessageText(chatId, messageId, text, { reply_markup: replyMarkup });
        }
        return this.sendMessage(chatId, text, { reply_markup: replyMarkup });
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 👥 2. USER MANAGEMENT
    // ─────────────────────────────────────────────────────────────────────────────

    async renderUsersList(chatId, messageId, page = 0, filter = 'all') {
        const pageSize = 5;
        const offset = Math.max(0, parseInt(page, 10)) * pageSize;

        let whereClause = '1=1';
        if (filter === 'real') whereClause = 'is_seed = 0';
        if (filter === 'suspended') whereClause = "account_status = 'suspended'";
        if (filter === 'verified') whereClause = 'is_verified = 1';

        const [users] = await pool.query(
            `SELECT user_id, name, username, email, campus, account_status, is_verified, is_seed, joined_at 
             FROM users WHERE ${whereClause} 
             ORDER BY joined_at DESC LIMIT ? OFFSET ?`,
            [pageSize, offset]
        );

        const [totalCount] = await pool.query(`SELECT COUNT(*) as cnt FROM users WHERE ${whereClause}`);
        const total = totalCount[0]?.cnt || 0;
        const totalPages = Math.ceil(total / pageSize) || 1;
        const currentPage = Math.floor(offset / pageSize) + 1;

        let text = 
            `👥 <b>USER MANAGEMENT (${filter.toUpperCase()})</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━\n` +
            `Showing <b>${users.length}</b> of <b>${total}</b> users (Page ${currentPage}/${totalPages})\n\n`;

        const keyboard = [];

        for (const u of users) {
            const statusIcon = u.account_status === 'suspended' ? '🔴 Suspended' : (u.account_status === 'terminated' ? '⚫ Terminated' : '🟢 Active');
            const badge = u.is_verified ? '⭐️' : '';
            const type = u.is_seed ? '🤖 Seed' : '👤 Real';
            text += `• <b>${escapeHtml(u.name || 'No Name')}</b> (@${escapeHtml(u.username)}) ${badge}\n`;
            text += `  Status: ${statusIcon} | ${type} | Joined: ${formatRelativeTime(u.joined_at)}\n\n`;

            keyboard.push([
                { text: `Inspect @${u.username}`, callback_data: `u:v:${u.user_id}` }
            ]);
        }

        // Pagination row
        const navRow = [];
        if (page > 0) {
            navRow.push({ text: '◀️ Prev', callback_data: `u:l:${page - 1}:${filter}` });
        }
        navRow.push({ text: `Page ${currentPage}/${totalPages}`, callback_data: 'noop' });
        if (offset + pageSize < total) {
            navRow.push({ text: 'Next ▶️', callback_data: `u:l:${page + 1}:${filter}` });
        }
        keyboard.push(navRow);

        // Filter row
        keyboard.push([
            { text: filter === 'all' ? '• All •' : 'All', callback_data: 'u:l:0:all' },
            { text: filter === 'real' ? '• Real Only •' : 'Real', callback_data: 'u:l:0:real' },
            { text: filter === 'suspended' ? '• Suspended •' : 'Suspended', callback_data: 'u:l:0:suspended' },
            { text: filter === 'verified' ? '• Verified •' : 'Verified', callback_data: 'u:l:0:verified' }
        ]);

        keyboard.push([{ text: '🔙 Main Menu', callback_data: 'm:m' }]);

        return this.editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
    }

    async renderUserCard(chatId, messageId, userId) {
        const [rows] = await pool.query(
            `SELECT user_id, name, username, email, phone_number, campus, major, 
                    account_status, is_verified, is_seed, joined_at, avatar_url, bio,
                    suspended_at, suspension_reason
             FROM users WHERE user_id = ?`,
            [userId]
        );

        if (rows.length === 0) {
            return this.editMessageText(chatId, messageId, `❌ User not found.`, {
                reply_markup: { inline_keyboard: [[{ text: '🔙 Back to Users', callback_data: 'u:l:0:all' }]] }
            });
        }

        const u = rows[0];
        const [posts] = await pool.query('SELECT COUNT(*) as cnt FROM posts WHERE user_id = ?', [userId]);
        const [moments] = await pool.query('SELECT COUNT(*) as cnt FROM moments WHERE user_id = ? AND deleted_at IS NULL', [userId]);
        const [sparks] = await pool.query('SELECT COUNT(*) as cnt FROM sparks s JOIN posts p ON s.post_id = p.post_id WHERE p.user_id = ?', [userId]);

        const isSuspended = u.account_status === 'suspended';
        const isVerified = Boolean(u.is_verified);

        let text = 
            `👤 <b>USER PROFILE: ${escapeHtml(u.name || 'Unknown')}</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━\n` +
            `🆔 <b>ID:</b> <code>${u.user_id}</code>\n` +
            `🏷️ <b>Username:</b> @${escapeHtml(u.username)}\n` +
            `📧 <b>Email:</b> ${escapeHtml(u.email || 'N/A')}\n` +
            `📱 <b>Phone:</b> ${escapeHtml(u.phone_number || 'N/A')}\n` +
            `🏫 <b>Campus:</b> ${escapeHtml(u.campus || 'Not specified')}\n` +
            `🎓 <b>Major:</b> ${escapeHtml(u.major || 'N/A')}\n\n` +
            `⭐️ <b>Verified:</b> ${isVerified ? '✅ YES (Official Badge)' : '❌ NO'}\n` +
            `🟢 <b>Account Status:</b> <code>${u.account_status.toUpperCase()}</code>\n` +
            `🤖 <b>Type:</b> ${u.is_seed ? 'Seeded Account (System)' : 'Genuine Real User'}\n` +
            `📅 <b>Joined:</b> ${formatRelativeTime(u.joined_at)} (${new Date(u.joined_at).toLocaleDateString()})\n\n` +
            `📊 <b>User Content & Engagement:</b>\n` +
            `• Posts: <b>${posts[0]?.cnt || 0}</b>\n` +
            `• Reels / Moments: <b>${moments[0]?.cnt || 0}</b>\n` +
            `• Sparks Received: <b>${sparks[0]?.cnt || 0}</b>\n`;

        if (isSuspended) {
            text += `\n⚠️ <b>Suspended At:</b> ${formatRelativeTime(u.suspended_at)}\n` +
                    `Reason: <i>${escapeHtml(u.suspension_reason || 'Administrative action')}</i>\n`;
        }

        if (u.avatar_url) {
            text += `\n🖼️ <a href="${u.avatar_url}">View Avatar Image</a>`;
        }

        const keyboard = [
            [
                { text: isVerified ? '❌ Revoke Verification' : '⭐️ Verify User (Badge)', callback_data: `u:act:${isVerified ? 'unv' : 'ver'}:${u.user_id}` },
                { text: isSuspended ? '▶️ Unsuspend (Activate)' : '⏸️ Suspend Account', callback_data: `u:act:${isSuspended ? 'act' : 'sus'}:${u.user_id}` }
            ],
            [
                { text: '🗑️ Terminate / Delete User', callback_data: `u:act:del:${u.user_id}` },
                { text: '📸 View User Media', callback_data: `u:med:${u.user_id}:0` }
            ],
            [
                { text: '◀️ Back to Users List', callback_data: 'u:l:0:all' },
                { text: '🏠 Main Menu', callback_data: 'm:m' }
            ]
        ];

        return this.editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
    }

    async handleUserAction(chatId, messageId, action, userId) {
        if (action === 'ver') {
            await pool.query('UPDATE users SET is_verified = 1 WHERE user_id = ?', [userId]);
            await this.answerCallbackQuery(null, 'User successfully verified with badge! ⭐️');
        } else if (action === 'unv') {
            await pool.query('UPDATE users SET is_verified = 0 WHERE user_id = ?', [userId]);
            await this.answerCallbackQuery(null, 'Verification badge revoked.');
        } else if (action === 'sus') {
            await pool.query(
                "UPDATE users SET account_status = 'suspended', suspended_at = NOW(), suspension_reason = 'Admin Telegram console' WHERE user_id = ?",
                [userId]
            );
            await this.answerCallbackQuery(null, 'Account suspended ⏸️');
        } else if (action === 'act') {
            await pool.query(
                "UPDATE users SET account_status = 'active', suspended_at = NULL, suspension_reason = NULL WHERE user_id = ?",
                [userId]
            );
            await this.answerCallbackQuery(null, 'Account activated 🟢');
        } else if (action === 'del') {
            await pool.query(
                "UPDATE users SET account_status = 'terminated', deleted_at = NOW() WHERE user_id = ?",
                [userId]
            );
            await this.answerCallbackQuery(null, 'Account terminated & marked deleted 🗑️');
        }

        return this.renderUserCard(chatId, messageId, userId);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 📸 3. MEDIA INSPECTOR (ONE BY ONE)
    // ─────────────────────────────────────────────────────────────────────────────

    async renderMediaInspector(chatId, messageId, type = 'reels', offset = 0, authorFilter = null) {
        offset = Math.max(0, parseInt(offset, 10) || 0);

        let query = '';
        let countQuery = '';
        const params = [];

        if (type === 'reels') {
            countQuery = authorFilter 
                ? 'SELECT COUNT(*) as cnt FROM moments WHERE deleted_at IS NULL AND user_id = ?'
                : 'SELECT COUNT(*) as cnt FROM moments WHERE deleted_at IS NULL';
            query = 
                `SELECT m.moment_id as id, m.user_id, m.media_url, m.video_url, m.thumbnail_url, 
                        m.caption as content, m.created_at, m.like_count, m.comment_count, m.view_count,
                        u.username, u.name, u.is_verified, u.account_status, 'reel' as media_kind
                 FROM moments m JOIN users u ON m.user_id = u.user_id 
                 WHERE m.deleted_at IS NULL ${authorFilter ? 'AND m.user_id = ?' : ''}
                 ORDER BY m.created_at DESC LIMIT 1 OFFSET ?`;
            if (authorFilter) { params.push(authorFilter); }
            params.push(offset);
        } else if (type === 'posts') {
            countQuery = authorFilter
                ? "SELECT COUNT(*) as cnt FROM posts WHERE media_url IS NOT NULL AND media_url != '' AND user_id = ?"
                : "SELECT COUNT(*) as cnt FROM posts WHERE media_url IS NOT NULL AND media_url != ''";
            query = 
                `SELECT p.post_id as id, p.user_id, p.media_url, p.media_url as video_url, null as thumbnail_url,
                        p.content, p.created_at, p.spark_count as like_count, p.comment_count, p.view_count,
                        u.username, u.name, u.is_verified, u.account_status, 'post' as media_kind
                 FROM posts p JOIN users u ON p.user_id = u.user_id 
                 WHERE p.media_url IS NOT NULL AND p.media_url != '' ${authorFilter ? 'AND p.user_id = ?' : ''}
                 ORDER BY p.created_at DESC LIMIT 1 OFFSET ?`;
            if (authorFilter) { params.push(authorFilter); }
            params.push(offset);
        } else if (type === 'market') {
            countQuery = authorFilter
                ? 'SELECT COUNT(*) as cnt FROM marketplace_listings WHERE seller_id = ?'
                : 'SELECT COUNT(*) as cnt FROM marketplace_listings';
            query = 
                `SELECT l.listing_id as id, l.seller_id as user_id, l.image_url as media_url, l.image_url as video_url, null as thumbnail_url,
                        CONCAT(l.title, ' - KES ', l.price) as content, l.created_at, l.likes_count as like_count, 0 as comment_count, l.view_count,
                        u.username, u.name, u.is_verified, u.account_status, 'market' as media_kind
                 FROM marketplace_listings l JOIN users u ON l.seller_id = u.user_id 
                 ${authorFilter ? 'WHERE l.seller_id = ?' : ''}
                 ORDER BY l.created_at DESC LIMIT 1 OFFSET ?`;
            if (authorFilter) { params.push(authorFilter); }
            params.push(offset);
        }

        const [countRes] = await pool.query(countQuery, authorFilter ? [authorFilter] : []);
        const total = countRes[0]?.cnt || 0;

        if (total === 0 || offset >= total) {
            const emptyText = 
                `📸 <b>MEDIA INSPECTOR (${type.toUpperCase()})</b>\n\n` +
                `<i>No media found under this filter.</i>`;
            const emptyMarkup = {
                inline_keyboard: [
                    [
                        { text: '🎬 Browse Reels', callback_data: 'med:reels:0' },
                        { text: '📸 Browse Posts', callback_data: 'med:posts:0' },
                        { text: '📦 Market', callback_data: 'med:market:0' }
                    ],
                    [{ text: '🏠 Main Menu', callback_data: 'm:m' }]
                ]
            };
            return this.editMessageText(chatId, messageId, emptyText, { reply_markup: emptyMarkup });
        }

        const [rows] = await pool.query(query, params);
        const item = rows[0];

        const kindBadge = item.media_kind === 'reel' ? '🎬 REEL (MOMENT)' : (item.media_kind === 'post' ? '📸 POST IMAGE' : '📦 MARKETPLACE ITEM');
        const badge = item.is_verified ? '⭐️' : '';
        const previewUrl = item.thumbnail_url || item.media_url || item.video_url;

        let text = 
            `<b>${kindBadge}</b> [#${offset + 1} of ${total}]\n` +
            `━━━━━━━━━━━━━━━━━━━━\n` +
            `👤 <b>Author:</b> ${escapeHtml(item.name || 'Unknown')} (@${escapeHtml(item.username)}) ${badge}\n` +
            `🆔 <b>User ID:</b> <code>${item.user_id}</code>\n` +
            `⏱️ <b>Time:</b> ${formatRelativeTime(item.created_at)} (${new Date(item.created_at).toLocaleString()})\n\n` +
            `📝 <b>Caption / Content:</b>\n` +
            `<i>${escapeHtml((item.content || '').slice(0, 200)) || '(No text)'}</i>\n\n` +
            `📊 <b>Engagement:</b> ❤️ ${item.like_count || 0}  |  💬 ${item.comment_count || 0}  |  👁️ ${item.view_count || 0}\n\n` +
            `🌐 <b>Media Link:</b> <a href="${escapeHtml(previewUrl)}">Open Media Preview in Browser</a>\n` +
            `🔑 <b>Record ID:</b> <code>${item.id}</code>`;

        const keyboard = [];

        // Prev / Next Row
        const navRow = [];
        if (offset > 0) {
            navRow.push({ text: '◀️ Prev', callback_data: `med:${type}:${offset - 1}` });
        }
        navRow.push({ text: `#${offset + 1} / ${total}`, callback_data: 'noop' });
        if (offset + 1 < total) {
            navRow.push({ text: 'Next ▶️', callback_data: `med:${type}:${offset + 1}` });
        }
        keyboard.push(navRow);

        // Action row
        keyboard.push([
            { text: '🗑️ Delete / Takedown', callback_data: `med:del:${item.media_kind}:${item.id}:${offset}` },
            { text: `👤 Inspect @${item.username}`, callback_data: `u:v:${item.user_id}` }
        ]);

        // Filter switch row
        keyboard.push([
            { text: type === 'reels' ? '• Reels (1k) •' : 'Reels', callback_data: 'med:reels:0' },
            { text: type === 'posts' ? '• Posts (500) •' : 'Posts', callback_data: 'med:posts:0' },
            { text: type === 'market' ? '• Market •' : 'Market', callback_data: 'med:market:0' }
        ]);

        keyboard.push([{ text: '🏠 Back to Admin Menu', callback_data: 'm:m' }]);

        return this.editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
    }

    async handleMediaDelete(chatId, messageId, kind, mediaId, currentOffset) {
        if (kind === 'reel') {
            await pool.query('UPDATE moments SET deleted_at = NOW() WHERE moment_id = ?', [mediaId]);
        } else if (kind === 'post') {
            await pool.query("UPDATE posts SET status = 'deleted' WHERE post_id = ?", [mediaId]);
        } else if (kind === 'market') {
            await pool.query("UPDATE marketplace_listings SET status = 'deleted' WHERE listing_id = ?", [mediaId]);
        }

        await this.answerCallbackQuery(null, `Deleted ${kind} [${mediaId.slice(0, 8)}] 🗑️`, true);
        const nextOffset = Math.max(0, parseInt(currentOffset, 10));
        return this.renderMediaInspector(chatId, messageId, kind === 'reel' ? 'reels' : (kind === 'post' ? 'posts' : 'market'), nextOffset);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 📦 4. MARKETPLACE INSPECTOR
    // ─────────────────────────────────────────────────────────────────────────────

    async renderMarketInspector(chatId, messageId, offset = 0) {
        return this.renderMediaInspector(chatId, messageId, 'market', offset);
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 🛡️ 5. MODERATION & REPORTS
    // ─────────────────────────────────────────────────────────────────────────────

    async renderReportsInspector(chatId, messageId, offset = 0) {
        offset = Math.max(0, parseInt(offset, 10) || 0);

        const [reports] = await pool.query(
            `SELECT r.report_id, r.post_id, r.reporter_id, r.reason, r.status, r.created_at,
                    p.content, p.media_url, p.user_id as author_id,
                    u.username as reporter_username,
                    a.username as author_username, a.name as author_name
             FROM post_reports r
             LEFT JOIN posts p ON r.post_id = p.post_id
             LEFT JOIN users u ON r.reporter_id = u.user_id
             LEFT JOIN users a ON p.user_id = a.user_id
             WHERE r.status = 'pending'
             ORDER BY r.created_at DESC LIMIT 1 OFFSET ?`,
            [offset]
        );

        const [totalCount] = await pool.query("SELECT COUNT(*) as cnt FROM post_reports WHERE status = 'pending'");
        const total = totalCount[0]?.cnt || 0;

        if (reports.length === 0) {
            const text = 
                `🛡️ <b>CONTENT MODERATION & REPORTS</b>\n` +
                `━━━━━━━━━━━━━━━━━━━━\n` +
                `✅ <b>Zero Pending Reports!</b>\nAll flagged content has been reviewed and resolved.`;
            return this.editMessageText(chatId, messageId, text, {
                reply_markup: { inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'm:m' }]] }
            });
        }

        const rep = reports[0];
        let text = 
            `🛡️ <b>CONTENT REPORT [#${offset + 1} of ${total}]</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━\n` +
            `🚨 <b>Reason:</b> <code>${escapeHtml(rep.reason || 'Inappropriate content')}</code>\n` +
            `⏱️ <b>Reported:</b> ${formatRelativeTime(rep.created_at)}\n` +
            `👤 <b>Reported By:</b> @${escapeHtml(rep.reporter_username || 'anonymous')}\n\n` +
            `📄 <b>Target Post:</b>\n` +
            `Author: <b>${escapeHtml(rep.author_name || 'Author')}</b> (@${escapeHtml(rep.author_username || 'user')})\n` +
            `Content: <i>${escapeHtml((rep.content || '').slice(0, 150)) || '(No text)'}</i>\n`;

        if (rep.media_url) {
            text += `🖼️ <a href="${rep.media_url}">View Post Media Preview</a>\n`;
        }

        const keyboard = [
            [
                { text: '🗑️ Takedown Post', callback_data: `rep:act:del:${rep.report_id}:${offset}` },
                { text: '✅ Dismiss Report', callback_data: `rep:act:dis:${rep.report_id}:${offset}` }
            ],
            [
                { text: `⏸️ Suspend Author (@${rep.author_username})`, callback_data: `u:act:sus:${rep.author_id}` }
            ]
        ];

        const navRow = [];
        if (offset > 0) navRow.push({ text: '◀️ Prev', callback_data: `rep:${offset - 1}` });
        navRow.push({ text: `#${offset + 1} / ${total}`, callback_data: 'noop' });
        if (offset + 1 < total) navRow.push({ text: 'Next ▶️', callback_data: `rep:${offset + 1}` });
        keyboard.push(navRow);
        keyboard.push([{ text: '🏠 Main Menu', callback_data: 'm:m' }]);

        return this.editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
    }

    async handleReportAction(chatId, messageId, action, reportId, currentOffset) {
        if (action === 'del') {
            const [rows] = await pool.query('SELECT post_id FROM post_reports WHERE report_id = ?', [reportId]);
            if (rows.length > 0 && rows[0].post_id) {
                await pool.query("UPDATE posts SET status = 'deleted' WHERE post_id = ?", [rows[0].post_id]);
            }
            await pool.query("UPDATE post_reports SET status = 'resolved', resolved_at = NOW() WHERE report_id = ?", [reportId]);
            await this.answerCallbackQuery(null, 'Post removed and report resolved! 🗑️', true);
        } else if (action === 'dis') {
            await pool.query("UPDATE post_reports SET status = 'dismissed', resolved_at = NOW() WHERE report_id = ?", [reportId]);
            await this.answerCallbackQuery(null, 'Report dismissed as safe ✅');
        }

        return this.renderReportsInspector(chatId, messageId, Math.max(0, parseInt(currentOffset, 10) - 1));
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // ⭐️ 6. VERIFICATION REQUESTS
    // ─────────────────────────────────────────────────────────────────────────────

    async renderVerificationInspector(chatId, messageId, offset = 0) {
        offset = Math.max(0, parseInt(offset, 10) || 0);

        const [requests] = await pool.query(
            `SELECT v.request_id, v.user_id, v.type, v.requested_at, v.status, v.id_document_url,
                    u.username, u.name, u.email, u.campus
             FROM verification_requests v
             JOIN users u ON v.user_id = u.user_id
             WHERE v.status = 'pending'
             ORDER BY v.requested_at DESC LIMIT 1 OFFSET ?`,
            [offset]
        );

        const [totalCount] = await pool.query("SELECT COUNT(*) as cnt FROM verification_requests WHERE status = 'pending'");
        const total = totalCount[0]?.cnt || 0;

        if (requests.length === 0) {
            const text = 
                `⭐️ <b>OFFICIAL VERIFICATION REQUESTS</b>\n` +
                `━━━━━━━━━━━━━━━━━━━━\n` +
                `✅ <b>No Pending Verification Requests!</b>\nAll student & creator applications are up to date.`;
            return this.editMessageText(chatId, messageId, text, {
                reply_markup: { inline_keyboard: [[{ text: '🏠 Main Menu', callback_data: 'm:m' }]] }
            });
        }

        const vrf = requests[0];
        let text = 
            `⭐️ <b>VERIFICATION REQUEST [#${offset + 1} of ${total}]</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━\n` +
            `👤 <b>Applicant:</b> ${escapeHtml(vrf.name || 'Unknown')} (@${escapeHtml(vrf.username)})\n` +
            `📧 <b>Email:</b> ${escapeHtml(vrf.email || 'N/A')}\n` +
            `🏫 <b>Campus:</b> ${escapeHtml(vrf.campus || 'Not specified')}\n` +
            `🏷️ <b>Category:</b> <code>${escapeHtml(vrf.type || 'Student')}</code>\n` +
            `⏱️ <b>Submitted:</b> ${formatRelativeTime(vrf.requested_at)}\n`;

        if (vrf.id_document_url) {
            text += `\n📄 <a href="${vrf.id_document_url}">Open Uploaded ID Document</a>`;
        }

        const keyboard = [
            [
                { text: '⭐️ Approve & Grant Badge', callback_data: `vrf:act:app:${vrf.request_id}:${vrf.user_id}:${offset}` },
                { text: '❌ Reject Request', callback_data: `vrf:act:rej:${vrf.request_id}:${vrf.user_id}:${offset}` }
            ],
            [
                { text: `👤 Inspect Profile (@${vrf.username})`, callback_data: `u:v:${vrf.user_id}` }
            ]
        ];

        const navRow = [];
        if (offset > 0) navRow.push({ text: '◀️ Prev', callback_data: `vrf:${offset - 1}` });
        navRow.push({ text: `#${offset + 1} / ${total}`, callback_data: 'noop' });
        if (offset + 1 < total) navRow.push({ text: 'Next ▶️', callback_data: `vrf:${offset + 1}` });
        keyboard.push(navRow);
        keyboard.push([{ text: '🏠 Main Menu', callback_data: 'm:m' }]);

        return this.editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
    }

    async handleVerificationAction(chatId, messageId, action, requestId, userId, currentOffset) {
        if (action === 'app') {
            await pool.query('UPDATE users SET is_verified = 1 WHERE user_id = ?', [userId]);
            await pool.query("UPDATE verification_requests SET status = 'approved', reviewed_at = NOW() WHERE request_id = ?", [requestId]);
            await this.answerCallbackQuery(null, 'Approved! Badge granted to user ⭐️', true);
        } else if (action === 'rej') {
            await pool.query("UPDATE verification_requests SET status = 'rejected', reviewed_at = NOW() WHERE request_id = ?", [requestId]);
            await this.answerCallbackQuery(null, 'Verification request rejected ❌');
        }

        return this.renderVerificationInspector(chatId, messageId, Math.max(0, parseInt(currentOffset, 10) - 1));
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 📊 7. SYSTEM & STORAGE STATS
    // ─────────────────────────────────────────────────────────────────────────────

    async renderSystemStats(chatId, messageId) {
        const health = await storageManager.healthCheckAll();
        const [regStats] = await pool.query(
            'SELECT storage_provider, count(*) as count, SUM(file_size_bytes)/(1024*1024) as mb FROM media_registry GROUP BY storage_provider'
        );
        const [b2Stats] = await pool.query('SELECT count(*) as b2_synced FROM media_registry WHERE b2_backup_synced = 1');
        const [postStats] = await pool.query('SELECT count(*) as cnt FROM posts WHERE is_seed = 0');
        const [reelStats] = await pool.query('SELECT count(*) as cnt FROM moments WHERE deleted_at IS NULL');

        let text = 
            `📊 <b>SPARKLE SYSTEM & STORAGE STATUS</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━\n` +
            `⚡ <b>Storage Engines:</b>\n` +
            `• Cloudflare R2: ${health.r2?.ok ? '🟢 ONLINE (Primary CDN)' : '🔴 Offline'}\n` +
            `• Backblaze B2: ${health.b2?.ok ? '🟢 ONLINE (Disaster Backup Tier)' : '⚠️ ' + (health.b2?.error || 'Unconfigured')}\n` +
            `• Cloudinary: ${health.cloudinary?.ok ? '🟡 Active (Legacy fallback)' : '⚪ Inactive'}\n\n` +
            `📦 <b>Media Storage Footprint:</b>\n`;

        for (const r of regStats) {
            text += `• ${r.storage_provider.toUpperCase()}: <b>${r.count}</b> assets (${Math.round(r.mb || 0)} MB)\n`;
        }
        text += `• B2 Redundant Backups: <b>${b2Stats[0]?.b2_synced || 0}</b> assets synced\n\n` +
                `📱 <b>Live Content Inventory:</b>\n` +
                `• Real User Posts: <b>${postStats[0]?.cnt || 0}</b>\n` +
                `• Live Active Reels: <b>${reelStats[0]?.cnt || 0}</b>\n` +
                `• Storage Public CDN: <code>${process.env.R2_PUBLIC_DOMAIN || 'r2.dev'}</code>\n` +
                `• Alwaysdata DB Pool: 🟢 Connected`;

        const keyboard = [
            [{ text: '🔄 Refresh Metrics', callback_data: 'sys:s' }],
            [{ text: '🏠 Back to Admin Menu', callback_data: 'm:m' }]
        ];

        return this.editMessageText(chatId, messageId, text, { reply_markup: { inline_keyboard: keyboard } });
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 🔍 8. USER SEARCH HELPER
    // ─────────────────────────────────────────────────────────────────────────────

    async handleSearch(chatId, query) {
        query = (query || '').trim().replace(/^@/, '');
        if (!query) {
            return this.sendMessage(chatId, '❌ Please enter a username, name, or email to search. Example: <code>user: john</code>');
        }

        const [users] = await pool.query(
            `SELECT user_id, name, username, email, account_status, is_verified 
             FROM users 
             WHERE username LIKE ? OR name LIKE ? OR email LIKE ? OR user_id = ?
             LIMIT 5`,
            [`%${query}%`, `%${query}%`, `%${query}%`, query]
        );

        if (users.length === 0) {
            return this.sendMessage(chatId, `🔍 No users matching "<b>${escapeHtml(query)}</b>".`);
        }

        if (users.length === 1) {
            // Directly open user card
            const msg = await this.sendMessage(chatId, 'Loading user...');
            return this.renderUserCard(chatId, msg.message_id, users[0].user_id);
        }

        let text = `🔍 <b>Search results for "${escapeHtml(query)}":</b>\n\n`;
        const keyboard = [];
        for (const u of users) {
            const badge = u.is_verified ? '⭐️' : '';
            text += `• <b>${escapeHtml(u.name || 'Unknown')}</b> (@${escapeHtml(u.username)}) ${badge}\n`;
            keyboard.push([{ text: `Inspect @${u.username}`, callback_data: `u:v:${u.user_id}` }]);
        }
        keyboard.push([{ text: '🏠 Main Menu', callback_data: 'm:m' }]);

        return this.sendMessage(chatId, text, { reply_markup: { inline_keyboard: keyboard } });
    }

    // ─────────────────────────────────────────────────────────────────────────────
    // 🔀 9. CENTRAL DISPATCHERS (MESSAGES & CALLBACK QUERIES)
    // ─────────────────────────────────────────────────────────────────────────────

    async handleMessage(msg) {
        const chatId = msg.chat?.id;
        const text = (msg.text || '').trim();

        if (text.startsWith('/start') || text.startsWith('/menu') || text.startsWith('/admin')) {
            return this.sendMainMenu(chatId);
        }
        if (text.startsWith('/users')) {
            const sent = await this.sendMessage(chatId, 'Loading users...');
            return this.renderUsersList(chatId, sent.message_id, 0, 'all');
        }
        if (text.startsWith('/reels')) {
            const sent = await this.sendMessage(chatId, 'Loading reels...');
            return this.renderMediaInspector(chatId, sent.message_id, 'reels', 0);
        }
        if (text.startsWith('/posts')) {
            const sent = await this.sendMessage(chatId, 'Loading posts...');
            return this.renderMediaInspector(chatId, sent.message_id, 'posts', 0);
        }
        if (text.startsWith('/stats') || text.startsWith('/status')) {
            const sent = await this.sendMessage(chatId, 'Loading system stats...');
            return this.renderSystemStats(chatId, sent.message_id);
        }
        if (text.startsWith('/media_status') || text.startsWith('/migration_status') || 
            text.startsWith('/migration_report') || text.startsWith('/failed_migrations') || 
            text.startsWith('/storage_usage')) {
            return this.handleCommand(text, chatId);
        }
        if (text.toLowerCase().startsWith('user:') || text.startsWith('/user ')) {
            const q = text.replace(/^user:\s*|^\/user\s+/i, '');
            return this.handleSearch(chatId, q);
        }
        if (text.toLowerCase().startsWith('search:') || text.startsWith('/search ')) {
            const q = text.replace(/^search:\s*|^\/search\s+/i, '');
            return this.handleSearch(chatId, q);
        }

        // Default: display menu
        return this.sendMainMenu(chatId);
    }

    async handleCallbackQuery(cb) {
        const chatId = cb.message?.chat?.id || cb.from?.id;
        const messageId = cb.message?.message_id;
        const data = cb.data || '';

        // Acknowledge callback immediately to dismiss Telegram client spinner
        this.answerCallbackQuery(cb.id);

        if (data === 'noop') return;
        if (data === 'm:m') return this.sendMainMenu(chatId, messageId);

        // User list: u:l:<page>:<filter>
        if (data.startsWith('u:l:')) {
            const [, , page, filter] = data.split(':');
            return this.renderUsersList(chatId, messageId, page, filter || 'all');
        }

        // View user: u:v:<userId>
        if (data.startsWith('u:v:')) {
            const userId = data.slice(4);
            return this.renderUserCard(chatId, messageId, userId);
        }

        // User action: u:act:<action>:<userId>
        if (data.startsWith('u:act:')) {
            const [, , action, userId] = data.split(':');
            return this.handleUserAction(chatId, messageId, action, userId);
        }

        // View user media: u:med:<userId>:<offset>
        if (data.startsWith('u:med:')) {
            const [, , userId, offset] = data.split(':');
            return this.renderMediaInspector(chatId, messageId, 'reels', offset, userId);
        }

        // Media inspector: med:<type>:<offset>
        if (data.startsWith('med:')) {
            const parts = data.split(':');
            if (parts[1] === 'del') {
                // med:del:<kind>:<id>:<offset>
                const [, , kind, id, offset] = parts;
                return this.handleMediaDelete(chatId, messageId, kind, id, offset);
            }
            const [, type, offset] = parts;
            return this.renderMediaInspector(chatId, messageId, type, offset);
        }

        // Marketplace: mkt:<offset>
        if (data.startsWith('mkt:')) {
            const offset = data.slice(4);
            return this.renderMarketInspector(chatId, messageId, offset);
        }

        // Reports: rep:<offset> or rep:act:<action>:<id>:<offset>
        if (data.startsWith('rep:')) {
            const parts = data.split(':');
            if (parts[1] === 'act') {
                const [, , action, id, offset] = parts;
                return this.handleReportAction(chatId, messageId, action, id, offset);
            }
            const offset = parts[1];
            return this.renderReportsInspector(chatId, messageId, offset);
        }

        // Verifications: vrf:<offset> or vrf:act:<action>:<id>:<userId>:<offset>
        if (data.startsWith('vrf:')) {
            const parts = data.split(':');
            if (parts[1] === 'act') {
                const [, , action, reqId, userId, offset] = parts;
                return this.handleVerificationAction(chatId, messageId, action, reqId, userId, offset);
            }
            const offset = parts[1];
            return this.renderVerificationInspector(chatId, messageId, offset);
        }

        // System stats: sys:s
        if (data === 'sys:s') {
            return this.renderSystemStats(chatId, messageId);
        }

        // Search prompt:
        if (data === 'act:prompt_search') {
            return this.sendMessage(chatId, '🔍 <b>Search Users:</b>\nType <code>user: username</code> or <code>/user username</code> to find and manage any user.');
        }

        // Fallback to menu
        return this.sendMainMenu(chatId, messageId);
    }

    /**
     * Get aggregate media status for /media_status command
     */
    async getMediaStatus() {
        const health = await storageManager.healthCheckAll();
        const [counts] = await pool.query(
            'SELECT storage_provider, count(*) as count FROM media_registry GROUP BY storage_provider'
        );

        let msg = `*Sparkle Media Infrastructure Status*\n\n`;
        msg += `*Storage Providers:*\n`;
        msg += `• Cloudflare R2: ${health.r2?.ok ? '✅ Online' : '❌ Offline'}\n`;
        msg += `• Backblaze B2: ${health.b2?.ok ? '✅ Online' : '⚠️ ' + (health.b2?.error || 'Unconfigured')}\n`;
        msg += `• Cloudinary: ${health.cloudinary?.ok ? '✅ Online' : '⚠️ Offline'}\n\n`;

        msg += `*Media Registry Distribution:*\n`;
        for (const c of counts) {
            msg += `• ${c.storage_provider}: ${c.count} assets\n`;
        }

        return msg;
    }

    /**
     * Get migration status for /migration_status command
     */
    async getMigrationStatus() {
        const [stats] = await pool.query(`
            SELECT 
                migration_status, 
                count(*) as count,
                COALESCE(SUM(file_size_bytes), 0) as total_bytes
            FROM media_registry 
            GROUP BY migration_status
        `);

        let msg = `*Sparkle Media Migration Status*\n\n`;
        let total = 0;
        let totalBytes = 0;

        for (const s of stats) {
            total += s.count;
            totalBytes += Number(s.total_bytes);
            const mb = (Number(s.total_bytes) / (1024 * 1024)).toFixed(2);
            msg += `• *${s.migration_status}*: ${s.count} items (${mb} MB)\n`;
        }

        const totalMb = (totalBytes / (1024 * 1024)).toFixed(2);
        msg += `\n*Total Assets*: ${total} (${totalMb} MB)`;
        return msg;
    }

    /**
     * Get failed migrations list for /failed_migrations command
     */
    async getFailedMigrations(limit = 10) {
        const [rows] = await pool.query(
            `SELECT media_id, cloudinary_public_id, migration_error, updated_at 
             FROM media_registry 
             WHERE migration_status = 'failed' 
             ORDER BY updated_at DESC LIMIT ?`,
            [limit]
        );

        if (rows.length === 0) {
            return `*No failed media migrations found.* All records clean.`;
        }

        let msg = `*Failed Media Migrations (Last ${rows.length}):*\n\n`;
        for (const r of rows) {
            msg += `• ID: \`${r.media_id}\`\n  PublicId: \`${r.cloudinary_public_id}\`\n  Error: ${r.migration_error || 'Unknown'}\n\n`;
        }
        return msg;
    }

    /**
     * Process incoming Telegram webhook/update command
     */
    async handleCommand(text, chatId) {
        const cmd = text.trim().split(' ')[0].toLowerCase();
        const args = text.trim().split(' ').slice(1);
        let reply = '';

        switch (cmd) {
            case '/media_status':
            case '/storage_status':
                reply = await this.getMediaStatus();
                break;
            case '/migration_status':
            case '/migration_report':
                reply = await this.getMigrationStatus();
                break;
            case '/failed_migrations':
                reply = await this.getFailedMigrations();
                break;
            case '/storage_usage':
                reply = await this.getMediaStatus();
                break;

            // ── Backup commands ──────────────────────────────────────────────
            case '/backup_status': {
                try {
                    const MediaBackupQueue = require('./backup/MediaBackupQueue');
                    const metrics = await MediaBackupQueue.getQueueMetrics();
                    if (metrics.disabled) {
                        reply = '⚠️ Backup queue is disabled (Redis unavailable)';
                    } else {
                        reply =
                            `📊 *Backup Queue Status*\n` +
                            `⏳ Waiting: ${metrics.waiting}\n` +
                            `⚙️ Active: ${metrics.active}\n` +
                            `✅ Completed: ${metrics.completed}\n` +
                            `❌ Failed: ${metrics.failed}\n` +
                            `🔄 Delayed: ${metrics.delayed}`;
                    }
                } catch (err) {
                    reply = `❌ Error: ${err.message}`;
                }
                break;
            }
            case '/backup_history': {
                try {
                    const MediaBackupQueue = require('./backup/MediaBackupQueue');
                    const jobs = await MediaBackupQueue.getCompletedJobs(10);
                    if (!jobs.length) {
                        reply = '📭 No completed backup jobs yet';
                    } else {
                        reply = `✅ *Last ${jobs.length} Completed Backups*\n` +
                            jobs.map((j) =>
                                `• \`${j.data?.assetId?.substring(0, 8)}…\` from ${j.data?.sourceProvider} (${new Date(j.finishedOn).toISOString().split('T')[0]})`
                            ).join('\n');
                    }
                } catch (err) {
                    reply = `❌ Error: ${err.message}`;
                }
                break;
            }
            case '/backup_failures': {
                try {
                    const MediaBackupQueue = require('./backup/MediaBackupQueue');
                    const jobs = await MediaBackupQueue.getFailedJobs(10);
                    if (!jobs.length) {
                        reply = '✅ No failed backup jobs';
                    } else {
                        reply = `❌ *${jobs.length} Failed Backup Jobs*\n` +
                            jobs.map((j) =>
                                `• Asset \`${j.data?.assetId?.substring(0, 8)}…\` — ${j.failedReason?.substring(0, 80)}`
                            ).join('\n');
                    }
                } catch (err) {
                    reply = `❌ Error: ${err.message}`;
                }
                break;
            }
            case '/backup_now':
            case '/media_backup': {
                try {
                    const BackupScheduler = require('./backup/BackupScheduler');
                    reply = '⏳ Triggering pending media backups…';
                    await this.sendMessage(chatId, reply, { parse_mode: 'Markdown' });
                    await BackupScheduler.triggerPendingBackups();
                    reply = '✅ Pending media backup queue triggered';
                } catch (err) {
                    reply = `❌ Error: ${err.message}`;
                }
                break;
            }
            case '/database_backup': {
                try {
                    const MediaBackupQueue = require('./backup/MediaBackupQueue');
                    reply = '⏳ Database backup queued…';
                    await this.sendMessage(chatId, reply, { parse_mode: 'Markdown' });
                    const jobId = await MediaBackupQueue.enqueueDatabaseBackup();
                    reply = `✅ Database backup job queued: \`${jobId}\``;
                } catch (err) {
                    reply = `❌ Error: ${err.message}`;
                }
                break;
            }
            case '/restore_status': {
                try {
                    const RestoreService = require('./backup/RestoreService');
                    const status = await RestoreService.listActiveRestores();
                    reply = `🔄 *Restore Status*\n${status.message}`;
                } catch (err) {
                    reply = `❌ Error: ${err.message}`;
                }
                break;
            }
            case '/restore_help': {
                try {
                    const RestoreService = require('./backup/RestoreService');
                    reply = RestoreService.getRecoveryInstructions()
                        .split('\n').slice(0, 20).join('\n'); // first 20 lines for Telegram
                } catch (err) {
                    reply = `❌ Error: ${err.message}`;
                }
                break;
            }
            case '/backup_integrity': {
                try {
                    const BackupScheduler = require('./backup/BackupScheduler');
                    reply = '⏳ Running integrity check on recent backups…';
                    await this.sendMessage(chatId, reply, { parse_mode: 'Markdown' });
                    await BackupScheduler.triggerIntegrityCheck();
                    reply = '✅ Integrity check complete — check Telegram for results';
                } catch (err) {
                    reply = `❌ Error: ${err.message}`;
                }
                break;
            }
            case '/storage_report': {
                try {
                    const BackupScheduler = require('./backup/BackupScheduler');
                    reply = '⏳ Generating storage report…';
                    await this.sendMessage(chatId, reply, { parse_mode: 'Markdown' });
                    await BackupScheduler.triggerStorageReport();
                    reply = '✅ Report sent above';
                } catch (err) {
                    reply = `❌ Error: ${err.message}`;
                }
                break;
            }

            default:
                reply =
                    `*Sparkle Admin Bot Commands:*\n\n` +
                    `📊 *Storage*\n` +
                    `/storage_status — Provider health & asset counts\n` +
                    `/storage_usage — Current usage summary\n` +
                    `/storage_report — Full weekly report (on demand)\n\n` +
                    `💾 *Backups*\n` +
                    `/backup_status — Queue metrics (waiting/active/failed)\n` +
                    `/backup_history — Last 10 completed backup jobs\n` +
                    `/backup_failures — Failed jobs needing attention\n` +
                    `/backup_now — Trigger pending media backups\n` +
                    `/database_backup — Trigger immediate DB backup\n` +
                    `/backup_integrity — Verify recent backups on B2\n\n` +
                    `🔄 *Recovery*\n` +
                    `/restore_status — Active restore jobs\n` +
                    `/restore_help — Recovery instructions\n\n` +
                    `📡 *Migration*\n` +
                    `/migration_status — Cloudinary→R2 migration\n` +
                    `/failed_migrations — Failed migration assets`;
        }

        await this.sendMessage(chatId, reply, { parse_mode: 'Markdown' });
    }

    /**
     * Ingest media from Telegram into Cloudflare R2
     * Downloads file from Telegram and uploads it directly to R2.
     */
    async ingestMediaFromTelegram(fileId, { category = 'general', ownerId, mediaService }) {
        if (!this.token) {
            throw new Error('Telegram bot token not configured');
        }

        // 1. Get file path from Telegram
        const fileInfo = await new Promise((resolve, reject) => {
            https.get(`https://api.telegram.org/bot${this.token}/getFile?file_id=${fileId}`, (res) => {
                let data = '';
                res.on('data', c => data += c);
                res.on('end', () => {
                    try {
                        const json = JSON.parse(data);
                        if (json.ok) resolve(json.result);
                        else reject(new Error(json.description || 'Failed to get file info'));
                    } catch (parseErr) {
                        reject(new Error('Invalid JSON response from Telegram getFile'));
                    }
                });
            }).on('error', reject);
        });

        const downloadUrl = `https://api.telegram.org/file/bot${this.token}/${fileInfo.file_path}`;
        const ext = (fileInfo.file_path.split('.').pop() || 'bin').toLowerCase();

        // 2. Stream into Buffer
        const buffer = await new Promise((resolve, reject) => {
            https.get(downloadUrl, (res) => {
                if (res.statusCode !== 200) {
                    res.resume();
                    return reject(new Error(`Failed to download telegram file: ${res.statusCode}`));
                }
                const chunks = [];
                res.on('data', c => chunks.push(c));
                res.on('end', () => resolve(Buffer.concat(chunks)));
            }).on('error', reject);
        });

        // 3. Upload to Cloudflare R2
        const uploadResult = await storageManager.uploadActiveMedia({
            body: buffer,
            category,
            ext,
            ownerId
        });

        // 4. Register in media_registry if mediaService provided
        if (mediaService) {
            const mediaId = await mediaService.registerMedia({
                ownerId,
                category,
                storageProvider: 'r2',
                objectKey: uploadResult.key,
                bucketName: uploadResult.bucket,
                secureUrl: uploadResult.publicUrl,
                fileSizeBytes: buffer.length,
                hashChecksum: uploadResult.sha256
            });
            return { mediaId, ...uploadResult };
        }

        return uploadResult;
    }
}

module.exports = new TelegramBotService();
