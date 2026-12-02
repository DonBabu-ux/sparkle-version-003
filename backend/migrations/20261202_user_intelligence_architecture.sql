-- Migration: Local-First Encrypted User Intelligence, Predictive Analytics & Secure Sync
-- Safe & idempotent

CREATE TABLE IF NOT EXISTS user_intelligence_identities (
    user_intelligence_id CHAR(36) PRIMARY KEY,
    user_id CHAR(36) NOT NULL UNIQUE,
    consent_analytics TINYINT(1) NOT NULL DEFAULT 1,
    consent_personalization TINYINT(1) NOT NULL DEFAULT 1,
    consent_cross_device_sync TINYINT(1) NOT NULL DEFAULT 1,
    consent_usage_awareness TINYINT(1) NOT NULL DEFAULT 0,
    retention_days INT NOT NULL DEFAULT 90,
    last_sync_at TIMESTAMP NULL,
    deleted_at TIMESTAMP NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_uii_user (user_id)
);

CREATE TABLE IF NOT EXISTS device_intelligence_registrations (
    device_intelligence_id CHAR(36) PRIMARY KEY,
    user_intelligence_id CHAR(36) NOT NULL,
    user_id CHAR(36) NOT NULL,
    platform VARCHAR(32) NOT NULL DEFAULT 'web',
    device_label VARCHAR(128) DEFAULT NULL,
    key_version INT NOT NULL DEFAULT 1,
    last_seq_no BIGINT NOT NULL DEFAULT 0,
    last_sync_at TIMESTAMP NULL,
    revoked_at TIMESTAMP NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_dir_uii (user_intelligence_id),
    INDEX idx_dir_user (user_id)
);

CREATE TABLE IF NOT EXISTS analytics_key_registry (
    key_id VARCHAR(64) PRIMARY KEY,
    key_version INT NOT NULL,
    algorithm VARCHAR(64) NOT NULL DEFAULT 'RSA-OAEP-SHA256+AES-256-GCM',
    public_key_pem TEXT NOT NULL,
    status ENUM('active','rotate_decrypt_only','retired') NOT NULL DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    rotated_at TIMESTAMP NULL
);

CREATE TABLE IF NOT EXISTS analytics_encrypted_batches (
    batch_id CHAR(36) PRIMARY KEY,
    idempotency_key VARCHAR(128) NOT NULL UNIQUE,
    user_intelligence_id CHAR(36) NOT NULL,
    device_intelligence_id CHAR(36) NOT NULL,
    batch_seq_no BIGINT NOT NULL,
    key_id VARCHAR(64) NOT NULL,
    encryption_version INT NOT NULL DEFAULT 1,
    algorithm VARCHAR(64) NOT NULL DEFAULT 'RSA-OAEP-SHA256+AES-256-GCM',
    nonce_b64 VARCHAR(64) NOT NULL,
    auth_tag_b64 VARCHAR(64) NOT NULL,
    wrapped_dek_b64 TEXT NOT NULL,
    ciphertext_blob LONGTEXT NOT NULL,
    payload_sha256 CHAR(64) NOT NULL,
    event_count_hint INT NOT NULL DEFAULT 0,
    priority ENUM('health','summary','recent','archive') NOT NULL DEFAULT 'recent',
    schema_version VARCHAR(16) NOT NULL DEFAULT '1.0',
    ingestion_status ENUM('queued','decrypted','failed','purged') NOT NULL DEFAULT 'queued',
    failure_reason VARCHAR(255) DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    decrypted_at TIMESTAMP NULL,
    UNIQUE KEY uq_aeb_device_seq (device_intelligence_id, batch_seq_no),
    INDEX idx_aeb_status (ingestion_status, created_at),
    INDEX idx_aeb_uii (user_intelligence_id)
);

CREATE TABLE IF NOT EXISTS analytics_daily_rollups (
    rollup_date DATE PRIMARY KEY,
    dau INT NOT NULL DEFAULT 0,
    total_sessions INT NOT NULL DEFAULT 0,
    avg_session_sec FLOAT NOT NULL DEFAULT 0,
    total_events INT NOT NULL DEFAULT 0,
    notif_delivered INT NOT NULL DEFAULT 0,
    notif_opened INT NOT NULL DEFAULT 0,
    msg_responses INT NOT NULL DEFAULT 0,
    avg_msg_response_sec FLOAT NOT NULL DEFAULT 0,
    post_opens INT NOT NULL DEFAULT 0,
    post_likes INT NOT NULL DEFAULT 0,
    post_comments INT NOT NULL DEFAULT 0,
    post_shares INT NOT NULL DEFAULT 0,
    reel_views INT NOT NULL DEFAULT 0,
    reel_completions INT NOT NULL DEFAULT 0,
    story_views INT NOT NULL DEFAULT 0,
    story_completions INT NOT NULL DEFAULT 0,
    offline_events INT NOT NULL DEFAULT 0,
    wifi_events INT NOT NULL DEFAULT 0,
    mobile_events INT NOT NULL DEFAULT 0,
    charging_events INT NOT NULL DEFAULT 0,
    low_battery_events INT NOT NULL DEFAULT 0,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS analytics_feature_metrics (
    metric_date DATE NOT NULL,
    feature_name VARCHAR(64) NOT NULL,
    visits INT NOT NULL DEFAULT 0,
    total_duration_sec BIGINT NOT NULL DEFAULT 0,
    completions INT NOT NULL DEFAULT 0,
    abandonments INT NOT NULL DEFAULT 0,
    failed_interactions INT NOT NULL DEFAULT 0,
    avg_load_ms FLOAT NOT NULL DEFAULT 0,
    PRIMARY KEY (metric_date, feature_name)
);

CREATE TABLE IF NOT EXISTS analytics_navigation_transitions (
    metric_date DATE NOT NULL,
    from_screen VARCHAR(64) NOT NULL,
    to_screen VARCHAR(64) NOT NULL,
    transition_count INT NOT NULL DEFAULT 0,
    PRIMARY KEY (metric_date, from_screen, to_screen)
);

CREATE TABLE IF NOT EXISTS analytics_device_telemetry (
    metric_date DATE NOT NULL,
    perf_class VARCHAR(32) NOT NULL DEFAULT 'unknown',
    network_type VARCHAR(32) NOT NULL DEFAULT 'unknown',
    battery_bucket VARCHAR(32) NOT NULL DEFAULT 'unknown',
    is_charging TINYINT(1) NOT NULL DEFAULT 0,
    sample_count INT NOT NULL DEFAULT 0,
    avg_latency_ms FLOAT NOT NULL DEFAULT 0,
    failed_requests INT NOT NULL DEFAULT 0,
    PRIMARY KEY (metric_date, perf_class, network_type, battery_bucket, is_charging)
);

CREATE TABLE IF NOT EXISTS analytics_user_profiles_summary (
    user_intelligence_id CHAR(36) PRIMARY KEY,
    device_count INT NOT NULL DEFAULT 1,
    avg_session_sec FLOAT NOT NULL DEFAULT 0,
    total_sessions INT NOT NULL DEFAULT 0,
    preferred_hour_utc TINYINT DEFAULT NULL,
    top_features_json JSON,
    prediction_snapshot_json JSON,
    battery_low_ratio FLOAT NOT NULL DEFAULT 0,
    wifi_ratio FLOAT NOT NULL DEFAULT 0,
    last_active_at TIMESTAMP NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS admin_role_assignments (
    user_id CHAR(36) PRIMARY KEY,
    analytics_role ENUM('super_admin','analytics_admin','restricted_analytics_viewer','security_auditor') NOT NULL,
    granted_by CHAR(36) DEFAULT NULL,
    granted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS analytics_decryption_audit_log (
    audit_id CHAR(36) PRIMARY KEY,
    actor_id VARCHAR(64) NOT NULL,
    actor_role VARCHAR(64) NOT NULL,
    operation ENUM('batch_decrypt','key_rotate','individual_profile_view','retention_purge','consent_erasure') NOT NULL,
    target_id VARCHAR(64) DEFAULT NULL,
    key_id VARCHAR(64) DEFAULT NULL,
    purpose VARCHAR(255) DEFAULT NULL,
    status ENUM('allowed','denied','failed') NOT NULL,
    reason VARCHAR(255) DEFAULT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_adal_created (created_at),
    INDEX idx_adal_actor (actor_id)
);
