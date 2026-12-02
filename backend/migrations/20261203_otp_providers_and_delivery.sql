-- =============================================================================
-- Sparkle OTP Multi-Provider Routing & Delivery Tracking Schema
-- Zero plaintext OTPs, zero provider secrets stored in DB.
-- =============================================================================

CREATE TABLE IF NOT EXISTS otp_provider_config (
  config_key VARCHAR(48) NOT NULL PRIMARY KEY,
  primary_provider ENUM('infobip', 'reawap') NOT NULL DEFAULT 'infobip',
  routing_mode ENUM('infobip_primary', 'reawap_primary', 'auto_fallback', 'test') NOT NULL DEFAULT 'infobip_primary',
  reawap_enabled TINYINT(1) NOT NULL DEFAULT 1,
  infobip_enabled TINYINT(1) NOT NULL DEFAULT 1,
  sms_sender_id VARCHAR(32) NOT NULL DEFAULT 'SparkleApp',
  sender_id_status ENUM('pending_registration', 'approved', 'rejected', 'unverified') NOT NULL DEFAULT 'pending_registration',
  updated_by CHAR(36) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO otp_provider_config (config_key, primary_provider, routing_mode, reawap_enabled, infobip_enabled, sms_sender_id, sender_id_status)
VALUES ('default', 'infobip', 'infobip_primary', 1, 1, 'SparkleApp', 'pending_registration');

CREATE TABLE IF NOT EXISTS otp_delivery_logs (
  delivery_id CHAR(36) NOT NULL PRIMARY KEY,
  otp_transaction_id CHAR(36) NOT NULL,
  provider VARCHAR(32) NOT NULL,
  channel ENUM('sms', 'whatsapp', 'email') NOT NULL DEFAULT 'sms',
  provider_message_id VARCHAR(128) NULL,
  webhook_event_id VARCHAR(128) NULL,
  recipient_masked VARCHAR(32) NOT NULL,
  sender_id_requested VARCHAR(32) NULL,
  delivery_status ENUM('QUEUED', 'ACCEPTED', 'SENT', 'DELIVERED', 'FAILED', 'REJECTED', 'UNKNOWN') NOT NULL DEFAULT 'QUEUED',
  attempt_number TINYINT NOT NULL DEFAULT 1,
  failure_reason VARCHAR(255) NULL,
  provider_response_meta VARCHAR(500) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE INDEX uq_otp_webhook_event (webhook_event_id),
  INDEX idx_otp_tx (otp_transaction_id),
  INDEX idx_otp_provider_status (provider, delivery_status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
