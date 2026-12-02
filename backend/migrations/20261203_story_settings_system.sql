-- =============================================================================
-- Sparkle Stories — Complete Settings, Privacy & Management System Migration
-- Additive & backwards-compatible with existing stories, close_friends & story_privacy_blocks
-- =============================================================================

CREATE TABLE IF NOT EXISTS user_story_settings (
  user_id CHAR(36) NOT NULL PRIMARY KEY,
  default_audience ENUM('public', 'followers', 'close_friends', 'custom', 'only_share_with', 'only_me') NOT NULL DEFAULT 'public',
  reply_policy ENUM('everyone', 'followers', 'close_friends', 'off') NOT NULL DEFAULT 'everyone',
  allow_reactions TINYINT(1) NOT NULL DEFAULT 1,
  allow_likes TINYINT(1) NOT NULL DEFAULT 1,
  allow_sharing TINYINT(1) NOT NULL DEFAULT 1,
  allow_resharing TINYINT(1) NOT NULL DEFAULT 1,
  allow_message_sharing TINYINT(1) NOT NULL DEFAULT 1,
  allow_external_sharing TINYINT(1) NOT NULL DEFAULT 1,
  allow_mentions TINYINT(1) NOT NULL DEFAULT 1,
  allow_mention_resharing TINYINT(1) NOT NULL DEFAULT 1,
  save_to_archive TINYINT(1) NOT NULL DEFAULT 1,
  auto_save_device TINYINT(1) NOT NULL DEFAULT 0,
  hide_view_status TINYINT(1) NOT NULL DEFAULT 0,
  notification_preferences_json LONGTEXT NULL,
  creation_preferences_json LONGTEXT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS story_audience_members (
  owner_user_id CHAR(36) NOT NULL,
  audience_type ENUM('custom', 'only_share_with') NOT NULL DEFAULT 'custom',
  member_user_id CHAR(36) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (owner_user_id, audience_type, member_user_id),
  INDEX idx_story_aud_member (member_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS muted_story_accounts (
  user_id CHAR(36) NOT NULL,
  muted_user_id CHAR(36) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, muted_user_id),
  INDEX idx_muted_story_target (muted_user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS story_settings_overrides (
  story_id CHAR(36) NOT NULL PRIMARY KEY,
  audience_type VARCHAR(32) NULL,
  custom_member_ids_json LONGTEXT NULL,
  excluded_user_ids_json LONGTEXT NULL,
  reply_policy ENUM('everyone', 'followers', 'close_friends', 'off') NULL,
  allow_reactions TINYINT(1) NULL,
  allow_likes TINYINT(1) NULL,
  allow_sharing TINYINT(1) NULL,
  allow_resharing TINYINT(1) NULL,
  allow_message_sharing TINYINT(1) NULL,
  allow_external_sharing TINYINT(1) NULL,
  allow_mentions TINYINT(1) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
