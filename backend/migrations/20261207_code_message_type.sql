-- =============================================================================
-- Sparkle — Structured Code Message support
-- Extends messages.type ENUM with 'code_message' (additive, zero data loss)
-- =============================================================================

ALTER TABLE messages
  MODIFY COLUMN type ENUM(
    'text',
    'image',
    'video',
    'voice_note',
    'audio',
    'document',
    'location',
    'contact',
    'attachment',
    'post_share',
    'system',
    'call',
    'marketplace_listing',
    'story_reply',
    'code_message'
  ) DEFAULT 'text';
