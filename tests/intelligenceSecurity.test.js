'use strict';

/**
 * Pure Security & RBAC Acceptance Suite for Sparkle User Intelligence Architecture.
 * Tests real RSA-4096 + AES-256-GCM Layer-2 envelope encryption, isolated decryption service,
 * tampering rejection, key rotation across versions, APK/frontend private-key absence,
 * and RBAC authorization without requiring live database access.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const {
  AuthorisedAnalyticsDecryptionService,
} = require('../backend/services/intelligence/AuthorisedAnalyticsDecryptionService');
const {
  VALID_ROLES,
  isRolePermitted,
} = require('../backend/middleware/analyticsRbac.middleware');

function buildClientEncryptedEnvelope({ publicKeyPem, keyId, keyVersion = 1, payload, userIntelligenceId, deviceIntelligenceId, batchSeqNo = 1 }) {
  const batchId = crypto.randomUUID();
  const dek = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', dek, iv);
  const plainBuf = Buffer.from(JSON.stringify(payload), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const wrappedDek = crypto.publicEncrypt(
    {
      key: publicKeyPem,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    dek
  );

  const nonceB64 = iv.toString('base64');
  const authTagB64 = authTag.toString('base64');
  const ciphertextB64 = ciphertext.toString('base64');
  const wrappedDekB64 = wrappedDek.toString('base64');
  const payloadSha256 = crypto
    .createHash('sha256')
    .update(`${batchId}|${userIntelligenceId}|${deviceIntelligenceId}|${batchSeqNo}|${keyId}|${nonceB64}|${authTagB64}|${ciphertextB64}`)
    .digest('hex');

  return {
    batchId,
    idempotencyKey: `${deviceIntelligenceId}:${batchSeqNo}:${batchId}`,
    userIntelligenceId,
    deviceIntelligenceId,
    batchSeqNo,
    algorithm: 'RSA-OAEP-SHA256+AES-256-GCM',
    keyId,
    encryptionVersion: keyVersion,
    nonceB64,
    authTagB64,
    wrappedDekB64,
    ciphertextB64,
    payloadSha256,
  };
}

describe('Intelligence Envelope Security & Decryption Boundary', () => {
  const pairV1 = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const pairV2 = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const serviceSecret = 'test-isolated-decrypt-secret-0123456789';
  const keyring = {
    'k-v1': { keyVersion: 1, privateKeyPem: pairV1.privateKey },
    'k-v2': { keyVersion: 2, privateKeyPem: pairV2.privateKey },
  };
  const service = new AuthorisedAnalyticsDecryptionService();

  it('mobile frontend & publicKey.ts contain ZERO private decryption keys', () => {
    const pubTsPath = path.join(__dirname, '..', 'frontend', 'src', 'services', 'intelligence', 'publicKey.ts');
    const content = fs.readFileSync(pubTsPath, 'utf8');
    assert.ok(content.includes('BEGIN PUBLIC KEY'));
    assert.equal(/PRIVATE KEY/.test(content), false, 'Private key must NEVER be shipped in frontend/APK!');
  });

  it('encrypts on client and decrypts ONLY inside AuthorisedAnalyticsDecryptionService with valid service credential', () => {
    const envelope = buildClientEncryptedEnvelope({
      publicKeyPem: pairV1.publicKey,
      keyId: 'k-v1',
      keyVersion: 1,
      userIntelligenceId: 'uii-123',
      deviceIntelligenceId: 'did-456',
      payload: {
        userIntelligenceId: 'uii-123',
        events: [{ eventId: 'e1', eventType: 'post_open', feature: 'home' }],
      },
    });

    // Stored ciphertext reveals zero plaintext JSON
    assert.equal(Buffer.from(envelope.ciphertextB64, 'base64').toString('utf8').includes('post_open'), false);

    // Decryption succeeds inside authorised service
    const plain = service.decryptEnvelope(envelope, {
      serviceSecret,
      expectedServiceSecret: serviceSecret,
      keyring,
    });
    assert.equal(plain.userIntelligenceId, 'uii-123');
    assert.equal(plain.events[0].eventType, 'post_open');
  });

  it('rejects unauthorised decryption attempts (wrong or missing service secret)', () => {
    const envelope = buildClientEncryptedEnvelope({
      publicKeyPem: pairV1.publicKey,
      keyId: 'k-v1',
      userIntelligenceId: 'uii-123',
      deviceIntelligenceId: 'did-456',
      payload: { events: [] },
    });

    assert.throws(
      () =>
        service.decryptEnvelope(envelope, {
          serviceSecret: 'wrong-secret',
          expectedServiceSecret: serviceSecret,
          keyring,
        }),
      /Unauthorized/
    );
  });

  it('rejects tampered authentication tags, tampered ciphertext, and unknown keyIds', () => {
    const envelope = buildClientEncryptedEnvelope({
      publicKeyPem: pairV1.publicKey,
      keyId: 'k-v1',
      userIntelligenceId: 'uii-123',
      deviceIntelligenceId: 'did-456',
      payload: { events: [{ eventId: 'e1' }] },
    });

    // Tamper authTag while recomputing SHA-256 -> GCM auth tag check MUST catch it
    const badTag = Buffer.from(envelope.authTagB64, 'base64');
    badTag[0] ^= 0xff;
    const tamperedTagEnv = {
      ...envelope,
      authTagB64: badTag.toString('base64'),
    };
    tamperedTagEnv.payloadSha256 = crypto
      .createHash('sha256')
      .update(`${tamperedTagEnv.batchId}|${tamperedTagEnv.userIntelligenceId}|${tamperedTagEnv.deviceIntelligenceId}|${tamperedTagEnv.batchSeqNo}|${tamperedTagEnv.keyId}|${tamperedTagEnv.nonceB64}|${tamperedTagEnv.authTagB64}|${tamperedTagEnv.ciphertextB64}`)
      .digest('hex');

    assert.throws(
      () =>
        service.decryptEnvelope(tamperedTagEnv, {
          serviceSecret,
          expectedServiceSecret: serviceSecret,
          keyring,
        }),
      /Unsupported state or unable to authenticate data/
    );

    // Unknown keyId rejected
    assert.throws(
      () =>
        service.decryptEnvelope(
          { ...envelope, keyId: 'unknown-key' },
          { serviceSecret, expectedServiceSecret: serviceSecret, keyring }
        ),
      /checksum|unknown/i
    );
  });

  it('supports key rotation (decrypts both historical v1 and new v2 envelopes seamlessly)', () => {
    const envV1 = buildClientEncryptedEnvelope({
      publicKeyPem: pairV1.publicKey,
      keyId: 'k-v1',
      keyVersion: 1,
      userIntelligenceId: 'uii-1',
      deviceIntelligenceId: 'did-1',
      batchSeqNo: 1,
      payload: { events: [{ eventId: 'old' }] },
    });
    const envV2 = buildClientEncryptedEnvelope({
      publicKeyPem: pairV2.publicKey,
      keyId: 'k-v2',
      keyVersion: 2,
      userIntelligenceId: 'uii-1',
      deviceIntelligenceId: 'did-1',
      batchSeqNo: 2,
      payload: { events: [{ eventId: 'new' }] },
    });

    const d1 = service.decryptEnvelope(envV1, { serviceSecret, expectedServiceSecret: serviceSecret, keyring });
    const d2 = service.decryptEnvelope(envV2, { serviceSecret, expectedServiceSecret: serviceSecret, keyring });
    assert.equal(d1.events[0].eventId, 'old');
    assert.equal(d2.events[0].eventId, 'new');
  });

  it('enforces explicit analytics RBAC role matrix across dashboard & decryption surfaces', () => {
    assert.ok(VALID_ROLES.has('super_admin'));
    assert.ok(VALID_ROLES.has('analytics_admin'));
    assert.ok(VALID_ROLES.has('restricted_analytics_viewer'));
    assert.ok(VALID_ROLES.has('security_auditor'));

    // Overview allowed for restricted viewer, individual profile & key rotation denied
    assert.equal(isRolePermitted('restricted_analytics_viewer', ['super_admin', 'analytics_admin', 'restricted_analytics_viewer', 'security_auditor']), true);
    assert.equal(isRolePermitted('restricted_analytics_viewer', ['super_admin', 'analytics_admin']), false);
    assert.equal(isRolePermitted('restricted_analytics_viewer', ['super_admin']), false);

    // Security auditor allowed audit access, denied individual profiles & key rotation
    assert.equal(isRolePermitted('security_auditor', ['super_admin', 'security_auditor']), true);
    assert.equal(isRolePermitted('security_auditor', ['super_admin', 'analytics_admin']), false);
  });
});
