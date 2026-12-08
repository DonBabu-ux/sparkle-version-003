-- =============================================================================
-- Sparkle — Security & Message Control Centre
-- Shared conversation security settings + authoritative security event log
-- =============================================================================

CREATE TABLE IF NOT EXISTS chat_security_controls (
  conversation_id CHAR(36) NOT NULL PRIMARY KEY,
  allow_forward TINYINT(1) NOT NULL DEFAULT 1,
  export_protection TINYINT(1) NOT NULL DEFAULT 0,
  allow_media_saving TINYINT(1) NOT NULL DEFAULT 1,
  allow_media_sharing TINYINT(1) NOT NULL DEFAULT 1,
  screenshot_protection TINYINT(1) NOT NULL DEFAULT 0,
  screen_recording_protection TINYINT(1) NOT NULL DEFAULT 0,
  content_protection TINYINT(1) NOT NULL DEFAULT 0,
  protected_media_viewing TINYINT(1) NOT NULL DEFAULT 0,
  version INT NOT NULL DEFAULT 1,
  updated_by CHAR(36) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_security_events (
  event_id CHAR(36) NOT NULL PRIMARY KEY,
  conversation_id CHAR(36) NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  setting_key VARCHAR(64) NOT NULL,
  actor_user_id CHAR(36) NULL,
  actor_name VARCHAR(120) NULL,
  previous_value VARCHAR(64) NULL,
  new_value VARCHAR(64) NULL,
  title VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  learn_more_topic VARCHAR(64) NULL,
  idempotency_key VARCHAR(128) NULL,
  system_message_id CHAR(36) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cse_idempotency (idempotency_key),
  INDEX idx_cse_conv_created (conversation_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
