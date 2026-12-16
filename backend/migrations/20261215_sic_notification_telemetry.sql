-- SIC Notification Behaviour Telemetry & Privacy-Aware Device Context Schema
-- Schema Version: 1

CREATE TABLE IF NOT EXISTS sic_notification_interaction_events (
  event_id VARCHAR(64) NOT NULL PRIMARY KEY,
  schema_version SMALLINT NOT NULL DEFAULT 1,
  notification_id VARCHAR(64) NULL,
  notification_event_type VARCHAR(64) NOT NULL,
  notification_category VARCHAR(48) NOT NULL,
  interaction_type ENUM(
    'backend_created',
    'persisted',
    'fcm_accepted',
    'device_delivered',
    'android_posted',
    'dismissed',
    'tapped',
    'inline_reply',
    'app_opened_from_notification',
    'manual_app_open'
  ) NOT NULL,
  pseudonymous_user_id VARCHAR(64) NOT NULL,
  installation_id VARCHAR(64) NULL,
  app_version VARCHAR(32) NULL,
  android_version VARCHAR(32) NULL,
  event_timestamp_utc DATETIME(3) NOT NULL,
  timezone_offset SMALLINT NULL,
  notification_posted_timestamp DATETIME(3) NULL,
  interaction_latency_ms BIGINT NULL,
  interaction_surface ENUM(
    'notification_shade',
    'in_app_centre',
    'lock_screen',
    'heads_up',
    'system',
    'unknown'
  ) NULL,
  destination_type VARCHAR(64) NULL,
  app_state ENUM('FOREGROUND', 'BACKGROUND', 'COLD_START', 'UNKNOWN') NULL,
  screen_context ENUM('active_chat', 'messages_list', 'home', 'stories', 'marketplace', 'other', 'unknown') NULL,
  audio_route_category ENUM('BLUETOOTH_AUDIO', 'WIRED_HEADPHONES', 'BUILT_IN_SPEAKER', 'OTHER_AUDIO_ROUTE', 'UNKNOWN') NULL,
  notification_volume_category ENUM('MUTED', 'LOW', 'MEDIUM', 'HIGH', 'UNKNOWN') NULL,
  network_category ENUM('WIFI', 'MOBILE_DATA', 'OFFLINE', 'LOW_CONNECTIVITY', 'UNKNOWN') NULL,
  delivery_method ENUM('fcm', 'socket_io', 'local_notification', 'in_app', 'unknown') NULL,
  delivery_outcome ENUM('accepted', 'posted', 'suppressed', 'failed', 'unknown') NULL,
  context_confidence ENUM('high', 'partial', 'low') NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sic_notif_user_time (pseudonymous_user_id, event_timestamp_utc),
  INDEX idx_sic_notif_cat_type_time (notification_category, interaction_type, event_timestamp_utc),
  INDEX idx_sic_notif_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sic_notification_daily_aggregates (
  rollup_date DATE NOT NULL,
  notification_category VARCHAR(48) NOT NULL,
  delivery_method VARCHAR(32) NOT NULL DEFAULT 'unknown',
  audio_route_category VARCHAR(32) NOT NULL DEFAULT 'UNKNOWN',
  notification_volume_category VARCHAR(16) NOT NULL DEFAULT 'UNKNOWN',
  network_category VARCHAR(24) NOT NULL DEFAULT 'UNKNOWN',
  created_count INT NOT NULL DEFAULT 0,
  posted_count INT NOT NULL DEFAULT 0,
  tapped_count INT NOT NULL DEFAULT 0,
  dismissed_count INT NOT NULL DEFAULT 0,
  inline_reply_count INT NOT NULL DEFAULT 0,
  app_open_count INT NOT NULL DEFAULT 0,
  avg_latency_ms BIGINT NULL,
  missing_signal_count INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (
    rollup_date,
    notification_category,
    delivery_method,
    audio_route_category,
    notification_volume_category,
    network_category
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
