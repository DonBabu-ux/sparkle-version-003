-- Migration: Add backup fields to media_registry
-- Run: node backend/scripts/run_migration.js or via your migration runner
-- Safe to run multiple times (uses IF NOT EXISTS)

ALTER TABLE media_registry
    ADD COLUMN IF NOT EXISTS source_feature VARCHAR(64) DEFAULT NULL COMMENT 'Feature that created this asset (story, post, reel, etc)' AFTER category,
    ADD COLUMN IF NOT EXISTS backup_status ENUM('pending','processing','completed','failed','skipped') DEFAULT 'pending' COMMENT 'B2 backup state' AFTER b2_backup_synced,
    ADD COLUMN IF NOT EXISTS backup_provider VARCHAR(32) DEFAULT NULL COMMENT 'Backup destination provider (always b2)' AFTER backup_status,
    ADD COLUMN IF NOT EXISTS backup_object_key VARCHAR(512) DEFAULT NULL COMMENT 'B2 object key of backup copy' AFTER backup_provider,
    ADD COLUMN IF NOT EXISTS backup_checksum VARCHAR(64) DEFAULT NULL COMMENT 'SHA-256 of the backed-up file' AFTER backup_object_key;

-- Backfill backup_status from legacy b2_backup_synced flag
UPDATE media_registry SET backup_status = 'completed' WHERE b2_backup_synced = 1 AND backup_status IS NULL;
UPDATE media_registry SET backup_status = 'pending'   WHERE (b2_backup_synced = 0 OR b2_backup_synced IS NULL) AND backup_status IS NULL;

-- Add moment, voice, highlight to category enum if not present
-- (MySQL doesn't have IF NOT EXISTS for ENUM values — safe to re-run as it won't duplicate)
ALTER TABLE media_registry
    MODIFY COLUMN category ENUM(
        'story','post','reel','confession','profile','message',
        'temporary','system','marketplace','moment','voice','highlight'
    ) DEFAULT 'temporary';

-- Index for backup queue queries
CREATE INDEX IF NOT EXISTS idx_media_backup_status
    ON media_registry (backup_status, storage_provider);

CREATE INDEX IF NOT EXISTS idx_media_source_feature
    ON media_registry (source_feature);
