import { Capacitor } from '@capacitor/core';
import { v4 as uuidv4 } from 'uuid';
import { ANALYTICS_PUBLIC_KEY_CONFIG } from './publicKey';
import { SparkleIntelligenceNative } from './SparkleIntelligenceBridge';
import type { EncryptedBatchEnvelope, SyncPriority } from '../../types/intelligence';

const KEYSTORE_DB_NAME = 'sparkle-intel-keystore';
const KEYSTORE_STORE = 'keys';
const VAULT_DB_NAME = 'sparkle-intel-vault';
const VAULT_STORE = 'records';
const KEY_META_STORAGE = 'sparkle_intel_key_meta_v1';

export interface LocalEncryptedEnvelope {
  id: string;
  keyVersion: number;
  ivB64: string;
  ciphertextB64: string;
  updatedAt: number;
}

/**
 * Two-Layer Cryptographic Engine for Sparkle Local-First User Intelligence:
 *
 * Layer 1 (Local Device Protection):
 *  - Native Android: Delegates storage/encryption to SparkleIntelligenceCrypto (Android Keystore
 *    hardware-backed AES-256-GCM master key wrapping a random DEK inside private app filesDir).
 *  - Web/PWA: Generates a non-extractable 256-bit AES-GCM CryptoKey stored inside a dedicated
 *    IndexedDB keystore (`sparkle-intel-keystore`), completely separate from plaintext records
 *    in `sparkle-intel-vault`. Never stores plaintext keys alongside records or in localStorage.
 *
 * Layer 2 (Administrative Recipient Envelope Encryption):
 *  - Generates a fresh per-batch random 256-bit AES-GCM Data Encryption Key (DEK) + 12B IV.
 *  - Encrypts batch JSON payload, extracts 16-byte GCM authentication tag explicitly.
 *  - Wraps the DEK with the Administrative RSA-4096 PUBLIC KEY (RSA-OAEP SHA-256).
 *  - Computes SHA-256 integrity hash over ciphertext + metadata.
 *  - Private decryption key NEVER exists in client code or APK.
 */
class LocalEncryptionManager {
  private currentKeyVersion = 1;
  private memoryFallbackKeys = new Map<number, CryptoKey>();
  private memoryFallbackVault = new Map<string, LocalEncryptedEnvelope>();

  constructor() {
    try {
      const raw = localStorage.getItem(KEY_META_STORAGE);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.keyVersion === 'number' && parsed.keyVersion >= 1) {
          this.currentKeyVersion = parsed.keyVersion;
        }
      }
    } catch {
      // ignore
    }
  }

  public getKeyVersion(): number {
    return this.currentKeyVersion;
  }

  private setKeyVersion(v: number): void {
    this.currentKeyVersion = v;
    try {
      localStorage.setItem(KEY_META_STORAGE, JSON.stringify({ keyVersion: v, updatedAt: Date.now() }));
    } catch {
      // ignore
    }
  }

  // ──────────────────────────────────────────────────────────────────────────
  // LAYER 1: LOCAL DEVICE STORAGE PROTECTION
  // ──────────────────────────────────────────────────────────────────────────

  public async putEncryptedRecords(records: Array<{ id: string; data: unknown }>): Promise<void> {
    if (!records.length) return;

    if (Capacitor.isNativePlatform()) {
      await SparkleIntelligenceNative.putEncryptedRecords({
        records: records.map((r) => ({ id: r.id, payload: r.data })),
      });
      return;
    }

    const key = await this.getOrCreateWebLocalKey(this.currentKeyVersion);
    const encRecords: LocalEncryptedEnvelope[] = [];

    for (const rec of records) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encoded = new TextEncoder().encode(JSON.stringify(rec.data));
      const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

      encRecords.push({
        id: rec.id,
        keyVersion: this.currentKeyVersion,
        ivB64: bytesToBase64(iv),
        ciphertextB64: bytesToBase64(new Uint8Array(cipherBuf)),
        updatedAt: Date.now(),
      });
    }

    await this.writeVaultEnvelopes(encRecords);
  }

  public async getDecryptedRecords<T = unknown>(): Promise<Array<{ id: string; data: T }>> {
    if (Capacitor.isNativePlatform()) {
      const res = await SparkleIntelligenceNative.getEncryptedRecords();
      const items = Array.isArray(res?.records) ? res.records : [];
      return items.map((item: any) => ({ id: String(item.id), data: item.payload as T }));
    }

    const envelopes = await this.readAllVaultEnvelopes();
    const out: Array<{ id: string; data: T }> = [];

    for (const env of envelopes) {
      try {
        const key = await this.getOrCreateWebLocalKey(env.keyVersion);
        const iv = base64ToBytes(env.ivB64);
        const cipherBytes = base64ToBytes(env.ciphertextB64);
        const plainBuf = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: toArrayBuffer(iv) },
          key,
          toArrayBuffer(cipherBytes)
        );
        const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as T;
        out.push({ id: env.id, data: parsed });
      } catch {
        // Corrupt or tampered ciphertext (auth tag failure) is safely ignored
      }
    }

    return out;
  }

  public async removeEncryptedRecords(ids: string[]): Promise<void> {
    if (!ids.length) return;
    if (Capacitor.isNativePlatform()) {
      await SparkleIntelligenceNative.removeEncryptedRecords({ ids });
      return;
    }
    await this.deleteVaultEnvelopes(ids);
  }

  public async rotateLocalKey(): Promise<number> {
    if (Capacitor.isNativePlatform()) {
      const res = await SparkleIntelligenceNative.rotateLocalKey();
      this.setKeyVersion(res.keyVersion);
      return res.keyVersion;
    }

    const existing = await this.getDecryptedRecords();
    const oldVer = this.currentKeyVersion;
    const newVer = oldVer + 1;
    this.setKeyVersion(newVer);
    await this.getOrCreateWebLocalKey(newVer);

    if (existing.length > 0) {
      await this.putEncryptedRecords(existing);
    }

    // Securely delete previous key version
    this.memoryFallbackKeys.delete(oldVer);
    await this.deleteWebLocalKey(oldVer);
    return newVer;
  }

  public async purgeLocalEncryptedStore(): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      await SparkleIntelligenceNative.purgeLocalIntelligence();
      return;
    }
    this.memoryFallbackVault.clear();
    this.memoryFallbackKeys.clear();
    await deleteIndexedDatabase(VAULT_DB_NAME);
    await deleteIndexedDatabase(KEYSTORE_DB_NAME);
  }

  // ──────────────────────────────────────────────────────────────────────────
  // LAYER 2: ADMINISTRATIVE RECIPIENT ENVELOPE ENCRYPTION
  // ──────────────────────────────────────────────────────────────────────────

  public async packageAdministrativeEnvelope(params: {
    payload: unknown;
    userIntelligenceId: string;
    deviceIntelligenceId: string;
    batchSeqNo: number;
    priority: SyncPriority;
    eventCount: number;
    publicKeyOverridePem?: string;
    keyIdOverride?: string;
    keyVersionOverride?: number;
  }): Promise<EncryptedBatchEnvelope> {
    const batchId = uuidv4();
    const idempotencyKey = `${params.deviceIntelligenceId}:${params.batchSeqNo}:${batchId}`;
    const keyId = params.keyIdOverride || ANALYTICS_PUBLIC_KEY_CONFIG.keyId;
    const encryptionVersion = params.keyVersionOverride || ANALYTICS_PUBLIC_KEY_CONFIG.keyVersion;
    const publicKeyPem = params.publicKeyOverridePem || ANALYTICS_PUBLIC_KEY_CONFIG.publicKeyPem;

    // 1. Generate fresh per-batch random 256-bit DEK
    const dekBytes = crypto.getRandomValues(new Uint8Array(32));
    const aesKey = await crypto.subtle.importKey(
      'raw',
      dekBytes,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    );

    // 2. Encrypt payload using unique 12-byte nonce + 128-bit GCM authentication tag
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintextBytes = new TextEncoder().encode(JSON.stringify(params.payload));
    const encryptedBuffer = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, tagLength: 128 },
      aesKey,
      plaintextBytes
    );

    const encryptedBytes = new Uint8Array(encryptedBuffer);
    const tagLengthBytes = 16;
    const ciphertextOnly = encryptedBytes.slice(0, encryptedBytes.length - tagLengthBytes);
    const authTag = encryptedBytes.slice(encryptedBytes.length - tagLengthBytes);

    // 3. Wrap raw DEK using Administrative RSA-4096 Public Key (RSA-OAEP SHA-256)
    const rsaPubKey = await importRsaPublicKey(publicKeyPem);
    const wrappedDekBuf = await crypto.subtle.encrypt(
      { name: 'RSA-OAEP' },
      rsaPubKey,
      dekBytes
    );

    // Best-effort clear DEK bytes from memory
    dekBytes.fill(0);

    const ciphertextB64 = bytesToBase64(ciphertextOnly);
    const authTagB64 = bytesToBase64(authTag);
    const nonceB64 = bytesToBase64(iv);
    const wrappedDekB64 = bytesToBase64(new Uint8Array(wrappedDekBuf));

    // 4. Integrity SHA-256 over envelope binding ciphertext + tag + metadata
    const integrityMaterial = new TextEncoder().encode(
      `${batchId}|${params.userIntelligenceId}|${params.deviceIntelligenceId}|${params.batchSeqNo}|${keyId}|${nonceB64}|${authTagB64}|${ciphertextB64}`
    );
    const shaBuf = await crypto.subtle.digest('SHA-256', integrityMaterial);
    const payloadSha256 = Array.from(new Uint8Array(shaBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    return {
      batchId,
      idempotencyKey,
      userIntelligenceId: params.userIntelligenceId,
      deviceIntelligenceId: params.deviceIntelligenceId,
      batchSeqNo: params.batchSeqNo,
      algorithm: 'RSA-OAEP-SHA256+AES-256-GCM',
      keyId,
      encryptionVersion,
      nonceB64,
      authTagB64,
      wrappedDekB64,
      ciphertextB64,
      payloadSha256,
      priority: params.priority,
      eventCount: params.eventCount,
      schemaVersion: '1.0',
      createdAt: new Date().toISOString(),
    };
  }

  // ──────────────────────────────────────────────────────────────────────────
  // WEB INDEXEDDB NON-EXTRACTABLE KEYSTORE HELPERS
  // ──────────────────────────────────────────────────────────────────────────

  private async getOrCreateWebLocalKey(version: number): Promise<CryptoKey> {
    if (this.memoryFallbackKeys.has(version)) {
      return this.memoryFallbackKeys.get(version)!;
    }

    if (typeof indexedDB !== 'undefined') {
      try {
        const db = await openDb(KEYSTORE_DB_NAME, KEYSTORE_STORE);
        const existing = await idbGet<CryptoKey>(db, KEYSTORE_STORE, `local_dek_v${version}`);
        if (existing) {
          this.memoryFallbackKeys.set(version, existing);
          return existing;
        }
        // Non-extractable key: JS can use it to encrypt/decrypt in IndexedDB vault,
        // but CANNOT export raw key bytes to plaintext.
        const key = await crypto.subtle.generateKey(
          { name: 'AES-GCM', length: 256 },
          false,
          ['encrypt', 'decrypt']
        );
        await idbPut(db, KEYSTORE_STORE, key, `local_dek_v${version}`);
        this.memoryFallbackKeys.set(version, key);
        return key;
      } catch {
        // Fallback for restricted/private-browsing/Node test runners
      }
    }

    const memKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    this.memoryFallbackKeys.set(version, memKey);
    return memKey;
  }

  private async deleteWebLocalKey(version: number): Promise<void> {
    if (typeof indexedDB === 'undefined') return;
    try {
      const db = await openDb(KEYSTORE_DB_NAME, KEYSTORE_STORE);
      await idbDelete(db, KEYSTORE_STORE, `local_dek_v${version}`);
    } catch {
      // ignore
    }
  }

  private async writeVaultEnvelopes(items: LocalEncryptedEnvelope[]): Promise<void> {
    if (typeof indexedDB !== 'undefined') {
      try {
        const db = await openDb(VAULT_DB_NAME, VAULT_STORE);
        for (const item of items) {
          await idbPut(db, VAULT_STORE, item, item.id);
        }
        return;
      } catch {
        // fallback in test environments
      }
    }
    for (const item of items) {
      this.memoryFallbackVault.set(item.id, item);
    }
  }

  private async readAllVaultEnvelopes(): Promise<LocalEncryptedEnvelope[]> {
    if (typeof indexedDB !== 'undefined') {
      try {
        const db = await openDb(VAULT_DB_NAME, VAULT_STORE);
        return await idbGetAll<LocalEncryptedEnvelope>(db, VAULT_STORE);
      } catch {
        // fallback
      }
    }
    return Array.from(this.memoryFallbackVault.values());
  }

  private async deleteVaultEnvelopes(ids: string[]): Promise<void> {
    if (typeof indexedDB !== 'undefined') {
      try {
        const db = await openDb(VAULT_DB_NAME, VAULT_STORE);
        for (const id of ids) {
          await idbDelete(db, VAULT_STORE, id);
        }
        return;
      } catch {
        // fallback
      }
    }
    for (const id of ids) {
      this.memoryFallbackVault.delete(id);
    }
  }
}

// ── Binary / PEM Helpers ─────────────────────────────────────────────────────

async function importRsaPublicKey(pem: string): Promise<CryptoKey> {
  const b64 = pem
    .replace(/-----BEGIN PUBLIC KEY-----/g, '')
    .replace(/-----END PUBLIC KEY-----/g, '')
    .replace(/\s+/g, '');
  const der = base64ToBytes(b64);
  return crypto.subtle.importKey(
    'spki',
    toArrayBuffer(der),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt']
  );
}

function toArrayBuffer(u8: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(u8.byteLength);
  copy.set(u8);
  return copy.buffer;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function openDb(dbName: string, storeName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(storeName)) {
        req.result.createObjectStore(storeName);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGet<T>(db: IDBDatabase, store: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function idbGetAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : []);
    req.onerror = () => reject(req.error);
  });
}

function idbPut(db: IDBDatabase, store: string, value: unknown, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function idbDelete(db: IDBDatabase, store: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function deleteIndexedDatabase(dbName: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(dbName);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
}

export { LocalEncryptionManager };
export const localEncryptionService = new LocalEncryptionManager();
export default localEncryptionService;
