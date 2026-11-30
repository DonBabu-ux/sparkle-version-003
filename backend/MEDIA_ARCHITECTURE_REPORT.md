# Sparkle — Media Storage & Backup Architecture Report
*Generated: 2026-11-30*

## Implemented Components

### Storage Layer

| File | Status | Purpose |
|------|--------|---------|
| `services/storage/MediaRouter.js` | ✅ NEW | Feature-based provider routing |
| `services/storage/StorageManager.js` | ✅ UPDATED | Added `getAdapterForFeature()`, `getProviderForFeature()` |
| `services/storage/StorageProvider.interface.js` | ✅ UPDATED | Full unified interface |
| `services/storage/CloudinaryAdapter.js` | ✅ UPDATED | Parses `CLOUDINARY_URL`, full interface |
| `services/storage/CloudflareR2Adapter.js` | ✅ UPDATED | Multipart upload support |
| `services/storage/BackblazeB2Adapter.js` | ✅ UPDATED | Streaming multipart, never loads whole file |

### Routing Policy (Server-Side Only)

| Feature | Provider | Category |
|---------|----------|----------|
| `story`, `story_image`, `story_video` | **Cloudinary** | story |
| `moment` | **Cloudinary** | moment |
| `message`, `message_image`, `message_video`, `message_audio`, `voice`, `message_attachment` | **Cloudinary** | message |
| `post` | **R2** | post |
| `reel` | **R2** | reel |
| `profile`, `avatar` | **R2** | profile |
| `cover` | **R2** | profile |
| `marketplace`, `marketplace_image`, `marketplace_video` | **R2** | marketplace |
| `explore`, `general`, `confession` | **R2** | varies |
| B2 | **Backup only** | — never direct upload |

### Upload Middleware (`middleware/upload.middleware.js`)

| Export | Storage | Limit |
|--------|---------|-------|
| `storiesUpload` | Cloudinary `sparkle_stories` | 25 MB |
| `momentsUpload` | Cloudinary `sparkle_moments_hd` (video) | 100 MB |
| `messageUpload` | Cloudinary `sparkle_messages` | 25 MB |
| `voiceUpload` | Cloudinary `sparkle_voice_messages` (raw) | 10 MB |
| `postUpload` | R2 `post` category | 25 MB |
| `reelsUpload` | R2 `reel` category | 200 MB |
| `profileUpload` | R2 `profile` category | 10 MB |
| `coverUpload` | R2 `cover` category | 10 MB |
| `marketplaceUpload` | R2 `marketplace` category | 10 MB |
| `createFeatureUpload(feature)` | Auto-routed | Configurable |

### Backup Services

| File | Status | Purpose |
|------|--------|---------|
| `services/backup/MediaBackupQueue.js` | ✅ NEW | BullMQ queue — enqueues async B2 backup jobs |
| `workers/MediaBackupWorker.js` | ✅ NEW | BullMQ worker — downloads from primary → uploads to B2 |
| `services/backup/DatabaseBackupService.js` | ✅ NEW | mysql2-based DB dump → gzip → AES-256-GCM → B2 |
| `services/backup/BackupScheduler.js` | ✅ NEW | node-cron scheduler (4 jobs) |
| `services/backup/RestoreService.js` | ✅ NEW | Media + DB recovery from B2 |

### Cron Schedule

| Time (UTC) | Job |
|-----------|-----|
| Every 5 min | Process pending backup queue |
| Daily 2am | Full database backup to B2 |
| Daily 6am | Integrity check on recent backups |
| Weekly Mon 9am | Storage usage report to Telegram |

### Telegram Bot Commands (added to existing bot)

| Command | Action |
|---------|--------|
| `/storage_status` | Provider health & asset counts |
| `/backup_status` | Queue metrics (waiting/active/failed) |
| `/backup_history` | Last 10 completed backup jobs |
| `/backup_failures` | Failed jobs needing attention |
| `/backup_now` | Trigger pending media backups |
| `/database_backup` | Trigger immediate DB backup |
| `/backup_integrity` | Verify recent backups on B2 |
| `/storage_report` | Full usage report |
| `/restore_status` | Active restore jobs |
| `/restore_help` | Recovery guide |

### Database Changes

| Column | Type | Purpose |
|--------|------|---------|
| `source_feature` | VARCHAR(64) | Feature that created asset |
| `backup_status` | ENUM | pending / processing / completed / failed / skipped |
| `backup_provider` | VARCHAR(32) | Always 'b2' |
| `backup_object_key` | VARCHAR(512) | B2 object path |
| `backup_checksum` | VARCHAR(64) | SHA-256 of backup file |

**1,732 existing rows** backfilled: b2_backup_synced=1 → backup_status='completed'

### Admin API (`/api/admin/backup/*`)

```
GET  /status              — Queue metrics + registry stats
GET  /failures            — Failed backup jobs
GET  /history             — Recent completed jobs
POST /retry-failed        — Retry all failed jobs
POST /trigger             — Enqueue pending media backups
POST /database            — Trigger DB backup job
POST /integrity           — Run integrity check
POST /restore/:assetId    — Restore media asset from B2
POST /db-inspect          — Decrypt + inspect DB backup file
GET  /restore-help        — Recovery instructions
GET  /provider-health     — All 3 provider health checks
```

### Environment Variables Added

| Variable | Value | Notes |
|----------|-------|-------|
| `BACKUP_ENCRYPTION_KEY` | 64-char hex | AES-256-GCM for DB backups — in `.env` only, never committed |

---

## Backup Flow

```
User Upload → Correct Provider (Cloudinary or R2)
           ↓ async (non-blocking)
   MediaBackupQueue.enqueueBackup()
           ↓ BullMQ + Redis (survives restarts)
   MediaBackupWorker
     1. Download from source (streamed)
     2. Compute SHA-256
     3. Upload to B2 (multipart if >50 MB)
     4. Verify on B2 (headObject)
     5. Update media_registry backup_status='completed'
     6. Telegram notification on fail (after 5 retries)
```

---

## Test Results (Routing Smoke Test)

```
19/19 feature routing tests PASS
✅ Unknown feature throws correctly
✅ Category mapping correct
✅ Cloudinary folder mapping correct
✅ All 7 new modules import without error
```

---

## Outstanding Work

| Item | Priority |
|------|----------|
| Run E2E upload test: story upload → verify `media_registry.storage_provider='cloudinary'` | P0 |
| Run E2E upload test: post upload → verify `storage_provider='r2'` | P0 |
| Verify B2 backup job appears in queue after upload | P0 |
| Test DB backup + decrypt cycle | P1 |
| Test Telegram `/backup_status` command | P1 |
| Run actual restore from B2 backup | P1 |
| Update existing controllers that hardcode `storage='r2'` for messages/stories | P2 |

## APK Impact

**No new APK required** — all changes are backend-only.
The frontend upload API (`POST /api/upload`, `POST /api/upload/message`) is unchanged.
Provider selection happens server-side and is transparent to the client.
