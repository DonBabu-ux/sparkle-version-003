-- =============================================================================
-- Sparkle — Advanced Chat Content Protection & Timed Messaging Restrictions
-- =============================================================================

CREATE TABLE IF NOT EXISTS chat_content_protection (
  conversation_id CHAR(36) NOT NULL PRIMARY KEY,
  enabled TINYINT(1) NOT NULL DEFAULT 0,
  updated_by CHAR(36) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_restrictions (
  restriction_id CHAR(36) NOT NULL PRIMARY KEY,
  conversation_id CHAR(36) NOT NULL,
  restricted_user_id CHAR(36) NOT NULL,
  restricted_by_user_id CHAR(36) NOT NULL,
  restriction_type ENUM('messaging_timed') NOT NULL DEFAULT 'messaging_timed',
  duration_seconds INT NOT NULL,
  started_at DATETIME NOT NULL,
  expires_at DATETIME NOT NULL,
  ended_at DATETIME NULL,
  status ENUM('ACTIVE', 'EXPIRED', 'CANCELLED') NOT NULL DEFAULT 'ACTIVE',
  start_notified TINYINT(1) NOT NULL DEFAULT 0,
  end_notified TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_cr_conv_user_status (conversation_id, restricted_user_id, status, expires_at),
  INDEX idx_cr_expiry_sweep (status, expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
