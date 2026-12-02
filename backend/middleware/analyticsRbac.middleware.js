'use strict';

const crypto = require('crypto');
const pool = require('../config/database');
const logger = require('../utils/logger');

const VALID_ROLES = new Set([
    'super_admin',
    'analytics_admin',
    'restricted_analytics_viewer',
    'security_auditor',
]);

/**
 * Resolves explicit analytics role from `admin_role_assignments`.
 * Falls back conservatively (moderator -> restricted_analytics_viewer,
 * admin without explicit override -> analytics_admin — NOT super_admin unless granted or default admin).
 */
async function resolveAnalyticsRole(userId, baseRole) {
    try {
        const [rows] = await pool.query(
            'SELECT analytics_role FROM admin_role_assignments WHERE user_id = ? LIMIT 1',
            [userId]
        );
        if (rows[0]?.analytics_role && VALID_ROLES.has(rows[0].analytics_role)) {
            return rows[0].analytics_role;
        }
    } catch (e) {
        logger.warn('[AnalyticsRBAC] Role lookup fallback:', e.message);
    }
    return baseRole === 'admin' ? 'analytics_admin' : 'restricted_analytics_viewer';
}

function isRolePermitted(role, allowedRoles) {
    return Array.isArray(allowedRoles) && allowedRoles.includes(role);
}

function requireAnalyticsRole(allowedRoles) {
    const allowedSet = new Set(allowedRoles);
    return async (req, res, next) => {
        const userId = req.user?.userId || req.user?.user_id;
        const baseRole = req.user?.role;
        if (!userId) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        const role = await resolveAnalyticsRole(userId, baseRole);
        req.analyticsRole = role;

        if (!allowedSet.has(role)) {
            await pool.query(
                `INSERT INTO analytics_decryption_audit_log (audit_id, actor_id, actor_role, operation, status, reason)
                 VALUES (?, ?, ?, 'individual_profile_view', 'denied', ?)`,
                [
                    crypto.randomUUID(),
                    userId,
                    role,
                    `Access denied to ${req.originalUrl}; allowed=${Array.from(allowedSet).join(',')}`,
                ]
            ).catch(() => {});

            return res.status(403).json({
                error: 'Insufficient analytics role permission',
                requiredRoles: Array.from(allowedSet),
                currentRole: role,
            });
        }
        next();
    };
}

module.exports = {
    VALID_ROLES,
    resolveAnalyticsRole,
    isRolePermitted,
    requireAnalyticsRole,
};
