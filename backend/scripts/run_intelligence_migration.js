/**
 * Executes the 20261202_user_intelligence_architecture.sql migration AND
 * provisions an RSA-4096 envelope encryption keypair if not already configured:
 * - Public key -> MySQL analytics_key_registry + frontend/src/services/intelligence/publicKey.ts
 * - Private key -> ONLY backend/.env (ANALYTICS_ADMIN_KEYRING_B64), never MySQL, never APK, never logged.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const envPath = path.join(__dirname, '../.env');
require('dotenv').config({ path: envPath });
const pool = require('../config/database');

async function ensureEnvelopeKeys() {
  let keyring = {};
  if (process.env.ANALYTICS_ADMIN_KEYRING_B64) {
    try {
      keyring = JSON.parse(Buffer.from(process.env.ANALYTICS_ADMIN_KEYRING_B64, 'base64').toString('utf8'));
    } catch {
      keyring = {};
    }
  }

  let keyId = process.env.ANALYTICS_ACTIVE_KEY_ID || 'sparkle-intel-k1';
  let keyVersion = Number(process.env.ANALYTICS_ACTIVE_KEY_VERSION || 1);
  let publicKeyPem = null;

  const [existingRows] = await pool.query(
    "SELECT key_id, key_version, public_key_pem FROM analytics_key_registry WHERE status = 'active' ORDER BY key_version DESC LIMIT 1"
  );

  if (existingRows.length > 0 && keyring[existingRows[0].key_id]) {
    keyId = existingRows[0].key_id;
    keyVersion = existingRows[0].key_version;
    publicKeyPem = existingRows[0].public_key_pem;
    console.log(`⏭  Active envelope key already provisioned: ${keyId} (v${keyVersion})`);
  } else {
    console.log('🔐 Generating RSA-4096 administrative envelope keypair...');
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 4096,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    publicKeyPem = publicKey;
    keyring[keyId] = {
      keyVersion,
      algorithm: 'RSA-OAEP-SHA256+AES-256-GCM',
      privateKeyPem: privateKey,
      createdAt: new Date().toISOString(),
    };

    const encodedKeyring = Buffer.from(JSON.stringify(keyring), 'utf8').toString('base64');
    const decryptServiceSecret =
      process.env.ANALYTICS_DECRYPT_SERVICE_SECRET || crypto.randomBytes(32).toString('hex');

    // Append/update .env WITHOUT ever printing private key material
    let envContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
    const setEnvVar = (key, val) => {
      const re = new RegExp(`^${key}=.*$`, 'm');
      if (re.test(envContent)) {
        envContent = envContent.replace(re, `${key}=${val}`);
      } else {
        envContent += `\n${key}=${val}`;
      }
    };

    setEnvVar('ANALYTICS_ACTIVE_KEY_ID', keyId);
    setEnvVar('ANALYTICS_ACTIVE_KEY_VERSION', String(keyVersion));
    setEnvVar('ANALYTICS_DECRYPT_SERVICE_SECRET', decryptServiceSecret);
    setEnvVar('ANALYTICS_ADMIN_KEYRING_B64', encodedKeyring);
    fs.writeFileSync(envPath, envContent.trimStart() + '\n', 'utf8');

    // Register public key ONLY in DB
    await pool.query(
      `INSERT INTO analytics_key_registry (key_id, key_version, algorithm, public_key_pem, status)
       VALUES (?, ?, 'RSA-OAEP-SHA256+AES-256-GCM', ?, 'active')
       ON DUPLICATE KEY UPDATE public_key_pem = VALUES(public_key_pem), status = 'active'`,
      [keyId, keyVersion, publicKeyPem]
    );
    console.log(`✅ Provisioned RSA-4096 keypair (${keyId} v${keyVersion}). Private key isolated in backend/.env.`);
  }

  // Write ONLY public key to frontend so client/APK can envelope-encrypt offline without ever touching private keys
  const publicKeyTsPath = path.join(__dirname, '../../frontend/src/services/intelligence/publicKey.ts');
  fs.mkdirSync(path.dirname(publicKeyTsPath), { recursive: true });
  const tsContent = `/**
 * Public recipient encryption key for Sparkle Authorised Administrative Analytics.
 * SECURITY: ONLY the RSA-4096 PUBLIC KEY lives here. The private decryption key
 * is never bundled into the client or APK and resides strictly in the isolated server KMS/keyring.
 */
export const ANALYTICS_PUBLIC_KEY_CONFIG = {
  keyId: ${JSON.stringify(keyId)},
  keyVersion: ${keyVersion},
  algorithm: 'RSA-OAEP-SHA256+AES-256-GCM' as const,
  publicKeyPem: ${JSON.stringify(publicKeyPem)},
};
`;
  fs.writeFileSync(publicKeyTsPath, tsContent, 'utf8');
  console.log('✅ Synced public recipient key to frontend/src/services/intelligence/publicKey.ts');
}

(async () => {
  try {
    const sqlPath = path.join(__dirname, '../migrations/20261202_user_intelligence_architecture.sql');
    const rawSql = fs.readFileSync(sqlPath, 'utf8');
    // Strip single-line SQL comments before splitting statements so header comments never swallow the first DDL
    const cleanedSql = rawSql
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');
    const statements = cleanedSql
      .split(/;\s*\r?\n|;\s*$/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    for (const stmt of statements) {
      await pool.query(stmt);
    }
    console.log(`✅ Applied ${statements.length} DDL statements for intelligence architecture.`);

    await ensureEnvelopeKeys();

    // Assign existing admin users default super_admin if no assignments exist yet
    await pool.query(`
      INSERT IGNORE INTO admin_role_assignments (user_id, analytics_role)
      SELECT user_id, CASE WHEN role = 'admin' THEN 'super_admin' ELSE 'restricted_analytics_viewer' END
      FROM users
      WHERE role IN ('admin', 'moderator')
    `);
    console.log('✅ Verified admin_role_assignments backfill.');
    process.exit(0);
  } catch (err) {
    console.error('❌ Migration failed:', err.message);
    process.exit(1);
  }
})();
