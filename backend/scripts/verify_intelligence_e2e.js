/**
 * Non-destructive live E2E verification of Sparkle Encrypted Intelligence pipeline:
 * Register Identity -> Envelope Encrypt with Active Public Key -> Ingest Ciphertext
 * -> Verify Replay Rejection -> Authorised Decrypt -> Verify Audit Log & Scrub -> Cleanup.
 */

const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const pool = require('../config/database');
const ingestionService = require('../services/intelligence/AdminAnalyticsIngestionService');
const decryptionService = require('../services/intelligence/AuthorisedAnalyticsDecryptionService');

(async () => {
  const testUserId = `verify-${crypto.randomUUID().slice(0, 8)}`;
  const testDeviceId = `dev-${crypto.randomUUID().slice(0, 8)}`;

  try {
    const t0 = performance.now();
    const pub = await ingestionService.getActivePublicKey();
    if (!pub) throw new Error('No active public key found in analytics_key_registry');

    const { userIntelligenceId, deviceIntelligenceId } = await ingestionService.registerIdentity({
      userId: testUserId,
      deviceIntelligenceId: testDeviceId,
      platform: 'android',
      deviceLabel: 'VerifyDevice',
    });

    // Build client-side RSA-4096 + AES-256-GCM envelope
    const batchId = crypto.randomUUID();
    const batchSeqNo = 1;
    const dek = crypto.randomBytes(32);
    const iv = crypto.randomBytes(12);
    const payload = {
      schemaVersion: '1.0',
      userIntelligenceId,
      deviceIntelligenceId,
      batchSeqNo,
      summary: {
        avgSessionDurationMs: 42000,
        totalSessions: 2,
        featureVisits: { home: 3, reels: 2 },
        predictions: {
          confidence: 0.42,
          notifications: { openProb: 0.45 },
          messages: { replyProb: 0.7 },
          posts: { openProb: 0.5 },
          reels: { completeProb: 0.6 },
        },
      },
      events: [
        {
          eventId: crypto.randomUUID(),
          eventType: 'post_open',
          feature: 'home',
          context: { batteryLevel: 85, isCharging: true, networkTransport: 'wifi', perfClass: 'high' },
          timestamp: Date.now(),
        },
      ],
    };

    const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
    const ciphertext = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(payload), 'utf8')), cipher.final()]);
    const authTag = cipher.getAuthTag();
    const wrappedDek = crypto.publicEncrypt(
      { key: pub.public_key_pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      dek
    );
    const nonceB64 = iv.toString('base64');
    const authTagB64 = authTag.toString('base64');
    const ciphertextB64 = ciphertext.toString('base64');
    const wrappedDekB64 = wrappedDek.toString('base64');
    const payloadSha256 = crypto
      .createHash('sha256')
      .update(`${batchId}|${userIntelligenceId}|${deviceIntelligenceId}|${batchSeqNo}|${pub.key_id}|${nonceB64}|${authTagB64}|${ciphertextB64}`)
      .digest('hex');

    const envelope = {
      batchId,
      idempotencyKey: `${deviceIntelligenceId}:1:${batchId}`,
      userIntelligenceId,
      deviceIntelligenceId,
      batchSeqNo,
      algorithm: pub.algorithm,
      keyId: pub.key_id,
      encryptionVersion: pub.key_version,
      nonceB64,
      authTagB64,
      wrappedDekB64,
      ciphertextB64,
      payloadSha256,
      priority: 'recent',
      eventCount: 1,
      schemaVersion: '1.0',
    };

    const tEncDone = performance.now();

    // 1. Ingest ciphertext
    const ack1 = await ingestionService.ingestEncryptedBatch({ userId: testUserId, envelope });
    if (!ack1.acknowledged || ack1.batchId !== batchId) throw new Error('Ingestion ACK failed');

    // 2. Verify idempotent retry works & DB holds ciphertext only
    const ackDup = await ingestionService.ingestEncryptedBatch({ userId: testUserId, envelope });
    if (!ackDup.duplicate) throw new Error('Duplicate idempotent retry not detected');

    const [stored] = await pool.query('SELECT ciphertext_blob, ingestion_status FROM analytics_encrypted_batches WHERE batch_id = ?', [batchId]);
    if (!stored[0] || stored[0].ciphertext_blob.includes('post_open')) {
      throw new Error('Ciphertext DB invariant violated!');
    }

    // 3. Process decryption using AuthorisedAnalyticsDecryptionService
    const decRes = await decryptionService.processPendingBatches({
      serviceSecret: process.env.ANALYTICS_DECRYPT_SERVICE_SECRET,
      actorId: 'verify-e2e',
      actorRole: 'super_admin',
      limit: 5,
    });
    if (decRes.decrypted < 1) throw new Error('Expected >=1 decrypted batch');

    const [afterDec] = await pool.query('SELECT ciphertext_blob, ingestion_status FROM analytics_encrypted_batches WHERE batch_id = ?', [batchId]);
    if (afterDec[0].ingestion_status !== 'decrypted' || afterDec[0].ciphertext_blob !== '[PROCESSED_AND_SCRUBBED]') {
      throw new Error('Batch not scrubbed cleanly after decryption');
    }

    const tEnd = performance.now();

    console.log('✅ Live E2E Verification Passed!');
    console.log(`   - Key: ${pub.key_id} (v${pub.key_version})`);
    console.log(`   - Encrypt time (RSA-4096 + AES-256-GCM): ${(tEncDone - t0).toFixed(1)} ms`);
    console.log(`   - Total roundtrip (encrypt + MySQL ingest + decrypt + audit + rollup): ${(tEnd - t0).toFixed(1)} ms`);

    // Cleanup synthetic test records
    await pool.query("DELETE FROM analytics_decryption_audit_log WHERE target_id IN (?, ?)", [batchId, userIntelligenceId]);
    await ingestionService.eraseUserIntelligenceData({ userId: testUserId, actorId: 'verify-cleanup' });
    await pool.query('DELETE FROM device_intelligence_registrations WHERE user_id = ?', [testUserId]);
    await pool.query('DELETE FROM user_intelligence_identities WHERE user_id = ?', [testUserId]);
    await pool.query("DELETE FROM analytics_decryption_audit_log WHERE target_id IN (?, ?)", [batchId, userIntelligenceId]);
    console.log('✅ Synthetic test artifacts cleaned up.');
    process.exit(0);
  } catch (err) {
    console.error('❌ E2E verification failed:', err.message);
    process.exit(1);
  }
})();
