// tests/email-verification.test.js
// Email verification behaviour: code acceptance, expiry, single-use codes, the
// one-time reward, and the resend cooldown/rate limits. Real controller with a
// fake safeQuery and a stubbed email sender — no live DB, no live SMTP, and no
// need to read a real inbox to know what the code was.
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-email-verify';

// sendEmail is destructured by the controller at module load, so the stub has
// to be in place before auth.controller is required.
const emailConfig = require('../backend/config/email');
const originalSendEmail = emailConfig.sendEmail;
let sentEmails = [];
emailConfig.sendEmail = async (options) => { sentEmails.push(options); return { success: true }; };

const pool = require('../backend/config/database');

// verifyEmail/resendVerification reach the database through query() -> safeQuery,
// NOT through pool.query: safeQuery closes over a bound `originalQuery`
// (config/database.js:471) so patching pool.query never intercepts it.
//
// utils/database/query destructures safeQuery at module load, so the dispatcher
// has to be in place BEFORE that require happens (i.e. before auth.controller is
// required) — and each test swaps the router behind it, because the destructured
// reference is fixed once taken.
let currentRouter = null;
pool.safeQuery = async (sql, params = []) => {
  if (!currentRouter) throw new Error('fake DB not installed for this test');
  return currentRouter(String(sql).replace(/\s+/g, ' ').trim(), params);
};

const authController = require('../backend/controllers/auth.controller');

const mockRes = () => ({
  statusCode: 200, body: null,
  status(code) { this.statusCode = code; return this; },
  json(payload) { this.body = payload; return this; },
});

const installFakePool = (impl) => {
  currentRouter = impl;
  return { restore: () => { currentRouter = null; } };
};

const USER = { user_id: 'u-1', name: 'Kim', email: 'kim@campus.edu', email_verified: 0, sparkle_points: 40 };

/**
 * A router over the statements verifyEmail / resendVerification issue. `db`
 * is mutated so a test can prove a write actually landed.
 */
function makeRouter(db) {
  return (sql, params) => {
    if (/^SELECT email FROM users WHERE user_id/.test(sql)) {
      return [{ email: USER.email }];
    }
    if (/^SELECT \* FROM email_verifications/.test(sql)) {
      const v = db.verification;
      if (!v) return [];
      // Mirror the query's own predicates — expiry and single-use are enforced
      // by `expires_at > NOW() AND verified_at IS NULL` in SQL, not in JS, so
      // the stand-in for the database has to apply them for those cases to show.
      if (v.verified_at !== null && v.verified_at !== undefined) return [];
      if (!(new Date(v.expires_at) > new Date())) return [];
      return [{ ...v }];
    }
    if (/^UPDATE email_verifications SET verified_at/.test(sql)) {
      db.verificationVerified = params[0];
      return { affectedRows: 1 };
    }
    if (/^UPDATE users SET email_verified = 1/.test(sql)) {
      db.emailVerifiedFor = params[0];
      db.emailVerified = true;
      return { affectedRows: 1 };
    }
    if (/^INSERT IGNORE INTO email_verification_rewards/.test(sql)) {
      // affectedRows 0 models the UNIQUE(user_id) constraint rejecting a second award.
      return [{ affectedRows: db.rewardInserted ? 0 : 1 }];
    }
    if (/^UPDATE users SET sparkle_points/.test(sql)) {
      db.pointsAwardedTo = params[1];
      db.pointsAwarded = params[0];
      return { affectedRows: 1 };
    }
    if (/^SELECT user_id, name, username, email, email_verified/.test(sql)) {
      return [{ ...USER, email_verified: db.emailVerified ? 1 : 0 }];
    }
    if (/^SELECT user_id, name, email_verified, phone_number FROM users WHERE email/.test(sql)) {
      return [{ user_id: USER.user_id, name: USER.name, email_verified: db.emailVerified ? 1 : 0, phone_number: null }];
    }
    if (/TIMESTAMPDIFF\(SECOND, created_at, NOW\(\)\)/.test(sql)) {
      return db.elapsed === null ? [] : [{ elapsed: db.elapsed }];
    }
    if (/^SELECT COUNT\(\*\) as count FROM verification_requests/.test(sql)) {
      return [{ count: db.resendCount || 0 }];
    }
    if (/^INSERT INTO verification_requests/.test(sql)) {
      db.requestLogged = true;
      return { affectedRows: 1 };
    }
    if (/^INSERT INTO email_verifications .* ON DUPLICATE KEY UPDATE/.test(sql)) {
      db.verification = {
        verification_id: params[0],
        user_id: params[1],
        email: params[2],
        code: params[3],
        expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000),
        verified_at: null,
      };
      db.resendCode = params[3];
      return { affectedRows: 1 };
    }
    if (/^INSERT INTO email_verifications/.test(sql)) {
      db.seeded = params;
      return { affectedRows: 1 };
    }
    // Referral qualification and anything else: non-fatal by design.
    return [];
  };
}

const validVerification = (over = {}) => ({
  verification_id: 'v-1',
  user_id: USER.user_id,
  email: USER.email,
  code: '123456',
  expires_at: new Date(Date.now() + 15 * 60 * 1000),
  verified_at: null,
  ...over,
});

describe('verifyEmail', () => {
  let fake;
  beforeEach(() => {
    sentEmails = [];
  });
  afterEach(() => fake?.restore());

  it('verifies the account, awards the one-time bonus and sends a welcome mail', async () => {
    const db = { verification: validVerification() };
    fake = installFakePool(makeRouter(db));

    const res = mockRes();
    await authController.verifyEmail(
      { body: { email: USER.email, code: '123456' }, user: null },
      res,
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.status, 'success');
    assert.equal(db.emailVerifiedFor, USER.user_id);
    assert.equal(db.verificationVerified, 'v-1');
    assert.equal(db.pointsAwardedTo, USER.user_id);
    assert.equal(db.pointsAwarded, 25);
    assert.equal(res.body.reward?.awarded, true);
    // Welcome mail goes to the address that was just verified.
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, USER.email);
    assert.equal(sentEmails[0].templateName, 'welcome');
  });

  it('rejects an expired code and verifies nothing', async () => {
    const db = { verification: validVerification({ expires_at: new Date(Date.now() - 1000) }) };
    fake = installFakePool(makeRouter(db));

    const res = mockRes();
    await authController.verifyEmail(
      { body: { email: USER.email, code: '123456' }, user: null },
      res,
    );

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.status, 'error');
    assert.equal(db.emailVerified, undefined, 'must not mark the account verified');
    assert.equal(db.pointsAwardedTo, undefined, 'must not award points');
    assert.equal(sentEmails.length, 0);
  });

  it('rejects a code that was already used', async () => {
    // verified_at is set, so the SELECT in the controller filters it out and no
    // row comes back — the second attempt fails exactly like a wrong code.
    const db = { verification: null };
    fake = installFakePool(makeRouter(db));

    const res = mockRes();
    await authController.verifyEmail(
      { body: { email: USER.email, code: '123456' }, user: null },
      res,
    );

    assert.equal(res.statusCode, 400);
    assert.equal(db.emailVerified, undefined);
  });

  it('awards the bonus only once even across two valid codes', async () => {
    // First verification: the reward INSERT reports affectedRows 1.
    let db = { verification: validVerification(), rewardInserted: false };
    fake = installFakePool(makeRouter(db));
    let res = mockRes();
    await authController.verifyEmail({ body: { email: USER.email, code: '123456' }, user: null }, res);
    assert.equal(res.body.reward?.awarded, true);
    fake.restore();

    // Second verification: INSERT IGNORE hits the UNIQUE constraint (affectedRows 0).
    db = { verification: validVerification({ verification_id: 'v-2' }), rewardInserted: true };
    fake = installFakePool(makeRouter(db));
    res = mockRes();
    await authController.verifyEmail({ body: { email: USER.email, code: '654321' }, user: null }, res);

    assert.equal(res.body.reward?.awarded, false, 'second verification must not pay again');
    assert.equal(db.pointsAwardedTo, undefined, 'points must not be credited twice');
  });

  it('falls back to the signed-in user\'s address when the body omits it', async () => {
    const db = { verification: validVerification() };
    fake = installFakePool(makeRouter(db));

    const res = mockRes();
    await authController.verifyEmail({ body: { code: '123456' }, user: { user_id: USER.user_id } }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(db.emailVerifiedFor, USER.user_id);
    assert.equal(sentEmails[0].to, USER.email, 'resolved the address from the session');
  });

  it('rejects a missing code before touching the database', async () => {
    const db = {};
    fake = installFakePool(makeRouter(db));

    const res = mockRes();
    await authController.verifyEmail({ body: { email: USER.email }, user: null }, res);

    assert.equal(res.statusCode, 400);
    assert.equal(db.emailVerifiedFor, undefined);
  });
});

describe('resendVerification', () => {
  let fake;
  beforeEach(() => { sentEmails = []; });
  afterEach(() => fake?.restore());

  it('enforces a 60s cooldown between resends', async () => {
    const db = { elapsed: 20 };
    fake = installFakePool(makeRouter(db));

    const res = mockRes();
    await authController.resendVerification({ body: { email: USER.email }, user: null }, res);

    assert.equal(res.statusCode, 429);
    assert.match(res.body.message, /wait 40s/);
    assert.equal(sentEmails.length, 0, 'no mail sent while cooling down');
  });

  it('enforces 3 resends per hour', async () => {
    const db = { elapsed: 120, resendCount: 3 };
    fake = installFakePool(makeRouter(db));

    const res = mockRes();
    await authController.resendVerification({ body: { email: USER.email }, user: null }, res);

    assert.equal(res.statusCode, 429);
    assert.match(res.body.message, /3 times per hour/);
    assert.equal(db.requestLogged, undefined, 'an exhausted quota must not log another request');
  });

  it('issues a new 24h code once the cooldown and quota allow', async () => {
    const db = { elapsed: 120, resendCount: 1 };
    fake = installFakePool(makeRouter(db));

    // This suite asserts the production fallback APP_URL
    // (auth.controller.js: `process.env.APP_URL || 'https://sparklewebapp.vercel.app'`),
    // so pin the variable: a developer's backend/.env sets APP_URL to the local
    // dev origin, and the test must not care which machine runs it.
    const appUrlBackup = process.env.APP_URL;
    delete process.env.APP_URL;
    try {
      const res = mockRes();
      await authController.resendVerification({ body: { email: USER.email }, user: null }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.cooldown, 60);
      assert.equal(db.requestLogged, true);
      assert.equal(db.verification.user_id, USER.user_id);
      assert.equal(db.resendCode.length, 6, 'a fresh 6-digit code was stored');
      assert.equal(sentEmails.length, 1);
      assert.equal(sentEmails[0].templateName, 'verify-email');
      // The link the user clicks must carry the address and the code.
      assert.equal(
        sentEmails[0].templateData.verifyUrl,
        `https://sparklewebapp.vercel.app/verify-email#email=${encodeURIComponent(USER.email)}&code=${db.resendCode}`,
      );
    } finally {
      if (appUrlBackup === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = appUrlBackup;
    }
  });

  it('refuses to resend to an already verified address', async () => {
    const db = { elapsed: 120, resendCount: 0, emailVerified: true };
    fake = installFakePool(makeRouter(db));

    const res = mockRes();
    await authController.resendVerification({ body: { email: USER.email }, user: null }, res);

    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /already verified/);
    assert.equal(sentEmails.length, 0);
  });
});