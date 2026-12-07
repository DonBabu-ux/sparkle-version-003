'use strict';

const crypto = require('crypto');
const pool = require('../../config/database');
const logger = require('../../utils/logger');

const INITIAL_KENYAN_CAMPAIGNS = [
    {
        campaign_id: 'ke_jamhuri_2026_v1',
        occasion_key: 'jamhuri_day',
        occasion_name: 'Jamhuri Day',
        occasion_category: 'national',
        title: 'Happy Jamhuri Day, Kenya! 🇰🇪',
        body: 'Today we celebrate our independence, our heritage and the people who make Kenya home. Happy Jamhuri Day!',
        secondary_caption: 'Proudly Kenyan on Sparkle',
        delivery_window: 'morning',
        target_date: '2026-12-12',
        expires_at: '2026-12-12 23:59:59',
        region: 'KE',
        language: 'en',
        deep_link: '/dashboard',
        priority: 10,
        media_assets: [{ assetId: 'ke_jamhuri_card_1', style: 'kenyan_flag_heritage', mimeType: 'image/png', resolution: '720x360' }],
    },
    {
        campaign_id: 'ke_christmas_eve_2026_v1',
        occasion_key: 'christmas_eve',
        occasion_name: 'Christmas Eve',
        occasion_category: 'christmas',
        title: 'Christmas is almost here 🎄',
        body: 'The lights are glowing, the season is here, and a little joy is waiting for you. Wishing you a beautiful Christmas Eve.',
        secondary_caption: 'Warm festive wishes from Sparkle',
        delivery_window: 'evening',
        target_date: '2026-12-24',
        expires_at: '2026-12-24 23:59:59',
        region: 'KE',
        language: 'en',
        deep_link: '/dashboard',
        priority: 15,
        media_assets: [{ assetId: 'christmas_eve_card_1', style: 'festive_lights', mimeType: 'image/png', resolution: '720x360' }],
    },
    {
        campaign_id: 'ke_christmas_morning_2026_v1',
        occasion_key: 'christmas_day',
        occasion_name: 'Christmas Day',
        occasion_category: 'christmas',
        title: 'Merry Christmas from Sparkle 🎄❤️',
        body: 'May your day be filled with laughter, love and moments worth remembering. Merry Christmas!',
        secondary_caption: 'Celebrate with your circle',
        delivery_window: 'morning',
        target_date: '2026-12-25',
        expires_at: '2026-12-25 23:59:59',
        region: 'KE',
        language: 'en',
        deep_link: '/dashboard',
        priority: 10,
        media_assets: [{ assetId: 'christmas_morning_card_1', style: 'festive_african_warmth', mimeType: 'image/png', resolution: '720x360' }],
    },
    {
        campaign_id: 'ke_boxing_day_2026_v1',
        occasion_key: 'boxing_day',
        occasion_name: 'Boxing Day',
        occasion_category: 'christmas',
        title: 'The celebrations continue ✨',
        body: 'Hope your Christmas was beautiful. Enjoy the rest of the season and make another memory today.',
        secondary_caption: 'Share a Moment today',
        delivery_window: 'morning',
        target_date: '2026-12-26',
        expires_at: '2026-12-26 23:59:59',
        region: 'KE',
        language: 'en',
        deep_link: '/afterglow/create',
        priority: 25,
        media_assets: [{ assetId: 'boxing_day_card_1', style: 'festive_continuation', mimeType: 'image/png', resolution: '720x360' }],
    },
    {
        campaign_id: 'ke_nye_evening_2026_v1',
        occasion_key: 'new_years_eve',
        occasion_name: "New Year's Eve",
        occasion_category: 'new_year',
        title: 'The countdown begins! 🎆',
        body: "Another chapter is almost here. Take a moment to celebrate how far you've come.",
        secondary_caption: 'New Year Countdown on Sparkle',
        delivery_window: 'evening',
        target_date: '2026-12-31',
        expires_at: '2026-12-31 23:59:59',
        region: 'KE',
        language: 'en',
        deep_link: '/dashboard',
        priority: 12,
        media_assets: [{ assetId: 'nye_countdown_card_1', style: 'gold_black_fireworks', mimeType: 'image/png', resolution: '720x360' }],
    },
    {
        campaign_id: 'ke_nyd_morning_2027_v1',
        occasion_key: 'new_years_day',
        occasion_name: "New Year's Day",
        occasion_category: 'new_year',
        title: 'Welcome to a new chapter ✨',
        body: 'A fresh beginning, another opportunity to grow and countless moments waiting to happen. Happy New Year!',
        secondary_caption: 'Happy New Year from Sparkle',
        delivery_window: 'morning',
        target_date: '2027-01-01',
        expires_at: '2027-01-01 23:59:59',
        region: 'KE',
        language: 'en',
        deep_link: '/dashboard',
        priority: 10,
        media_assets: [{ assetId: 'nyd_sunrise_card_1', style: 'sunrise_fresh_start', mimeType: 'image/png', resolution: '720x360' }],
    },
];

class SeasonalCampaignService {
    async seedDefaultKenyanCampaigns() {
        let seeded = 0;
        for (const c of INITIAL_KENYAN_CAMPAIGNS) {
            const [res] = await pool.query(
                `INSERT IGNORE INTO sic_seasonal_campaigns (
                    campaign_id, occasion_key, occasion_name, occasion_category,
                    title, body, secondary_caption, media_assets_json,
                    delivery_window, target_date, expires_at, region, language,
                    deep_link, priority, status
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
                [
                    c.campaign_id,
                    c.occasion_key,
                    c.occasion_name,
                    c.occasion_category,
                    c.title,
                    c.body,
                    c.secondary_caption,
                    JSON.stringify(c.media_assets),
                    c.delivery_window,
                    c.target_date,
                    c.expires_at,
                    c.region,
                    c.language,
                    c.deep_link,
                    c.priority,
                ]
            );
            if (res.affectedRows > 0) seeded++;
        }
        return { seeded };
    }

    async listActiveCampaigns({ region = 'KE', language = 'en' } = {}) {
        try {
            const [rows] = await pool.query(
                `SELECT campaign_id, occasion_key, occasion_name, occasion_category,
                        title, body, secondary_caption, media_assets_json, audio_asset_ref,
                        delivery_window, target_date, expires_at, region, language,
                        deep_link, attribution, license, campaign_version, priority
                 FROM sic_seasonal_campaigns
                 WHERE status = 'active'
                   AND (region = ? OR region = 'GLOBAL')
                   AND language = ?
                   AND (expires_at IS NULL OR expires_at >= NOW())
                 ORDER BY target_date ASC, priority ASC
                 LIMIT 40`,
                [String(region).slice(0, 16), String(language).slice(0, 12)]
            );
            return rows.map((r) => ({
                ...r,
                mediaAssets: this._safeParse(r.media_assets_json),
            }));
        } catch (err) {
            logger.warn(`[SIC:Seasonal] listActiveCampaigns failed: ${err.message}`);
            return [];
        }
    }

    async listAllAdminCampaigns() {
        try {
            const [rows] = await pool.query(
                `SELECT * FROM sic_seasonal_campaigns ORDER BY target_date ASC, priority ASC LIMIT 100`
            );
            return rows.map((r) => ({
                ...r,
                mediaAssets: this._safeParse(r.media_assets_json),
            }));
        } catch (err) {
            logger.warn(`[SIC:Seasonal] listAllAdminCampaigns failed: ${err.message}`);
            return [];
        }
    }

    async upsertCampaign(payload = {}, actorId = null) {
        const campaignId = payload.campaign_id || `camp_${crypto.randomUUID().slice(0, 12)}`;
        const allowedCats = new Set(['national', 'cultural', 'christmas', 'new_year', 'religious', 'international', 'personal_milestone']);
        const cat = allowedCats.has(payload.occasion_category) ? payload.occasion_category : 'cultural';
        const win = ['morning', 'afternoon', 'evening', 'midnight'].includes(payload.delivery_window)
            ? payload.delivery_window
            : 'morning';
        const status = ['draft', 'active', 'inactive'].includes(payload.status) ? payload.status : 'draft';

        if (!payload.occasion_key || !payload.occasion_name || !payload.title || !payload.body) {
            const err = new Error('occasion_key, occasion_name, title, and body are required');
            err.status = 400;
            throw err;
        }

        await pool.query(
            `INSERT INTO sic_seasonal_campaigns (
                campaign_id, occasion_key, occasion_name, occasion_category,
                title, body, secondary_caption, media_assets_json, audio_asset_ref,
                delivery_window, target_date, expires_at, region, language,
                deep_link, attribution, license, campaign_version, priority, status, created_by
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
                occasion_name = VALUES(occasion_name),
                occasion_category = VALUES(occasion_category),
                title = VALUES(title),
                body = VALUES(body),
                secondary_caption = VALUES(secondary_caption),
                media_assets_json = VALUES(media_assets_json),
                delivery_window = VALUES(delivery_window),
                target_date = VALUES(target_date),
                expires_at = VALUES(expires_at),
                region = VALUES(region),
                language = VALUES(language),
                deep_link = VALUES(deep_link),
                campaign_version = campaign_version + 1,
                priority = VALUES(priority),
                status = VALUES(status)`,
            [
                campaignId,
                String(payload.occasion_key).slice(0, 64),
                String(payload.occasion_name).slice(0, 120),
                cat,
                String(payload.title).slice(0, 160),
                String(payload.body).slice(0, 500),
                payload.secondary_caption ? String(payload.secondary_caption).slice(0, 255) : null,
                JSON.stringify(Array.isArray(payload.mediaAssets) ? payload.mediaAssets : []),
                payload.audio_asset_ref || null,
                win,
                payload.target_date || null,
                payload.expires_at || null,
                String(payload.region || 'KE').slice(0, 16),
                String(payload.language || 'en').slice(0, 12),
                String(payload.deep_link || '/dashboard').slice(0, 160),
                String(payload.attribution || 'Sparkle Design Studio').slice(0, 160),
                String(payload.license || 'Sparkle Proprietary First-Party Asset').slice(0, 120),
                Number(payload.campaign_version) || 1,
                Number(payload.priority) || 50,
                status,
                actorId,
            ]
        );
        return { campaign_id: campaignId, status };
    }

    async updateCampaignStatus(campaignId, status) {
        if (!['draft', 'active', 'inactive'].includes(status)) {
            const err = new Error('Invalid campaign status');
            err.status = 400;
            throw err;
        }
        const [res] = await pool.query('UPDATE sic_seasonal_campaigns SET status = ? WHERE campaign_id = ?', [status, campaignId]);
        if (res.affectedRows === 0) {
            const err = new Error('Campaign not found');
            err.status = 404;
            throw err;
        }
        return { campaign_id: campaignId, status };
    }

    _safeParse(raw) {
        try {
            return JSON.parse(raw || '[]');
        } catch {
            return [];
        }
    }
}

module.exports = new SeasonalCampaignService();
module.exports.SeasonalCampaignService = SeasonalCampaignService;
module.exports.INITIAL_KENYAN_CAMPAIGNS = INITIAL_KENYAN_CAMPAIGNS;
