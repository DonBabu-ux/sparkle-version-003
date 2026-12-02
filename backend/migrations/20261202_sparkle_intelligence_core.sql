-- =============================================================================
-- Sparkle Intelligence Core (SIC) Schema Extensions
-- Built ON TOP of 20261202_user_intelligence_architecture.sql
-- Zero raw message text, zero plaintext user PII in prediction logs.
-- =============================================================================

CREATE TABLE IF NOT EXISTS sic_model_registry (
  model_id VARCHAR(64) NOT NULL PRIMARY KEY,
  domain VARCHAR(48) NOT NULL DEFAULT 'global',
  version VARCHAR(32) NOT NULL,
  status ENUM('active', 'canary', 'retired', 'rolled_back') NOT NULL DEFAULT 'active',
  weights_json LONGTEXT NOT NULL,
  baseline_brier DECIMAL(6,4) NULL,
  baseline_accuracy DECIMAL(6,4) NULL,
  notes VARCHAR(255) NULL,
  activated_by CHAR(36) NULL,
  activated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sic_model_domain_status (domain, status, activated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sic_prediction_logs (
  prediction_id CHAR(36) NOT NULL PRIMARY KEY,
  domain ENUM('feed', 'reels', 'stories', 'notifications', 'messaging', 'discovery', 'marketplace', 'session', 'retention') NOT NULL,
  model_version VARCHAR(32) NOT NULL DEFAULT 'sic-v1.0.0',
  user_intelligence_id CHAR(36) NULL,
  target_ref VARCHAR(128) NULL,
  predicted_prob DECIMAL(6,4) NOT NULL,
  confidence DECIMAL(6,4) NOT NULL DEFAULT 0.1500,
  device_class VARCHAR(32) NOT NULL DEFAULT 'unknown',
  network_type VARCHAR(32) NOT NULL DEFAULT 'unknown',
  experiment_variant VARCHAR(64) NULL,
  context_json LONGTEXT NULL,
  outcome TINYINT(1) NULL,
  outcome_type VARCHAR(48) NULL,
  outcome_value DECIMAL(10,4) NULL,
  outcome_recorded_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sic_pred_domain_date (domain, created_at),
  INDEX idx_sic_pred_user_date (user_intelligence_id, created_at),
  INDEX idx_sic_pred_outcome (domain, outcome, created_at),
  INDEX idx_sic_pred_target (user_intelligence_id, domain, target_ref)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sic_experiments (
  experiment_key VARCHAR(64) NOT NULL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  hypothesis TEXT NOT NULL,
  target_feature VARCHAR(64) NOT NULL,
  audience_filter_json LONGTEXT NULL,
  variants_json LONGTEXT NOT NULL,
  primary_metric VARCHAR(64) NOT NULL,
  secondary_metrics_json LONGTEXT NULL,
  guardrail_metrics_json LONGTEXT NULL,
  status ENUM('draft', 'active', 'paused', 'rolled_back', 'completed') NOT NULL DEFAULT 'draft',
  rollback_reason VARCHAR(255) NULL,
  created_by CHAR(36) NULL,
  updated_by CHAR(36) NULL,
  started_at TIMESTAMP NULL,
  ended_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_sic_exp_status (status, target_feature)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sic_experiment_assignments (
  experiment_key VARCHAR(64) NOT NULL,
  user_intelligence_id CHAR(36) NOT NULL,
  variant_key VARCHAR(48) NOT NULL,
  assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (experiment_key, user_intelligence_id),
  INDEX idx_sic_exp_assign_variant (experiment_key, variant_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sic_experiment_metrics (
  metric_date DATE NOT NULL,
  experiment_key VARCHAR(64) NOT NULL,
  variant_key VARCHAR(48) NOT NULL,
  exposures INT NOT NULL DEFAULT 0,
  conversions INT NOT NULL DEFAULT 0,
  guardrail_breaches INT NOT NULL DEFAULT 0,
  metric_sums_json LONGTEXT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (metric_date, experiment_key, variant_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sic_insights (
  insight_id CHAR(36) NOT NULL PRIMARY KEY,
  category VARCHAR(48) NOT NULL,
  affected_feature VARCHAR(64) NOT NULL,
  observation TEXT NOT NULL,
  supporting_data_json LONGTEXT NOT NULL,
  confidence_score DECIMAL(5,4) NOT NULL DEFAULT 0.5000,
  recommended_action TEXT NOT NULL,
  expected_benefit VARCHAR(255) NULL,
  guardrail_risks VARCHAR(255) NULL,
  status ENUM('pending', 'approved', 'dismissed', 'implemented') NOT NULL DEFAULT 'pending',
  reviewed_by CHAR(36) NULL,
  reviewed_at TIMESTAMP NULL,
  review_note VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sic_insights_status (status, created_at),
  INDEX idx_sic_insights_feature (affected_feature, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sic_monetisation_aggregates (
  metric_date DATE NOT NULL,
  feature_name VARCHAR(64) NOT NULL,
  unique_users INT NOT NULL DEFAULT 0,
  transactions_count INT NOT NULL DEFAULT 0,
  volume_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  currency VARCHAR(8) NOT NULL DEFAULT 'KES',
  retention_7d_rate DECIMAL(6,4) NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (metric_date, feature_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sic_ux_issues (
  issue_date DATE NOT NULL,
  feature_name VARCHAR(64) NOT NULL,
  issue_type ENUM('technical_failure', 'slow_screen', 'workflow_abandonment', 'repeated_retry', 'benign_dismissal') NOT NULL,
  device_class VARCHAR(32) NOT NULL DEFAULT 'unknown',
  network_type VARCHAR(32) NOT NULL DEFAULT 'unknown',
  occurrence_count INT NOT NULL DEFAULT 0,
  avg_duration_ms INT NOT NULL DEFAULT 0,
  severity ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'low',
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (issue_date, feature_name, issue_type, device_class, network_type),
  INDEX idx_sic_ux_severity (severity, issue_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO sic_model_registry (model_id, domain, version, status, weights_json, baseline_brier, baseline_accuracy, notes)
VALUES (
  'sic-global-v1.0.0',
  'global',
  'sic-v1.0.0',
  'active',
  '{"priorStrength":5,"diversityPenaltyWeight":0.22,"lowDataVideoPenalty":0.35,"freshnessLambda":0.10,"discoveryExploreRate":0.10,"notifFatigueCutoff":0.78}',
  0.2100,
  0.7200,
  'Initial explainable Beta-Binomial + Bayesian-smoothed SIC runtime scoring weights'
);
