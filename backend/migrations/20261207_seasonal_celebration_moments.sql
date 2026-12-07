-- =============================================================================
-- Sparkle SIC — Seasonal, Cultural & Celebration Moments Campaigns
-- =============================================================================

CREATE TABLE IF NOT EXISTS sic_seasonal_campaigns (
  campaign_id VARCHAR(64) NOT NULL PRIMARY KEY,
  occasion_key VARCHAR(64) NOT NULL,
  occasion_name VARCHAR(120) NOT NULL,
  occasion_category ENUM('national', 'cultural', 'christmas', 'new_year', 'religious', 'international', 'personal_milestone') NOT NULL,
  title VARCHAR(160) NOT NULL,
  body VARCHAR(500) NOT NULL,
  secondary_caption VARCHAR(255) NULL,
  media_assets_json LONGTEXT NOT NULL,
  audio_asset_ref VARCHAR(255) NULL,
  delivery_window ENUM('morning', 'afternoon', 'evening', 'midnight') NOT NULL DEFAULT 'morning',
  target_date DATE NULL,
  expires_at TIMESTAMP NULL,
  region VARCHAR(16) NOT NULL DEFAULT 'KE',
  language VARCHAR(12) NOT NULL DEFAULT 'en',
  deep_link VARCHAR(160) NOT NULL DEFAULT '/dashboard',
  attribution VARCHAR(160) NOT NULL DEFAULT 'Sparkle Design Studio',
  license VARCHAR(120) NOT NULL DEFAULT 'Sparkle Proprietary First-Party Asset',
  campaign_version INT NOT NULL DEFAULT 1,
  priority INT NOT NULL DEFAULT 50,
  status ENUM('draft', 'active', 'inactive') NOT NULL DEFAULT 'active',
  created_by CHAR(36) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_seasonal_active (status, region, target_date),
  INDEX idx_seasonal_occasion (occasion_key, campaign_version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
