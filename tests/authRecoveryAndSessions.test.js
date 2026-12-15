const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const emailService = require('../backend/services/email.service');
const authRoutes = require('../backend/routes/api/auth.routes');
const securityRoutes = require('../backend/routes/api/security.routes');

describe('EmailService observability & OTP safety', () => {
  it('masks recipient email and returns requestId without throwing on template failure', async () => {
    const res = await emailService.send({
      to: 'student@campus.edu',
      subject: 'Test',
      templateName: 'nonexistent-template-xyz',
      templateData: { code: '999888' },
      userId: 'u-1',
      purpose: 'test',
    });

    assert.equal(res.accepted, false);
    assert.equal(res.templateFailed, true);
    assert.equal(res.maskedRecipient, 'st***@campus.edu');
    assert.ok(res.requestId);
    assert.equal(JSON.stringify(res).includes('999888'), false);
  });
});

describe('Auth & Security recovery route wiring', () => {
  it('registers /reset-password-backup-code on auth router', () => {
    const paths = authRoutes.stack
      .filter((layer) => layer.route)
      .map((layer) => layer.route.path);
    assert.ok(paths.includes('/reset-password-backup-code'));
    assert.ok(paths.includes('/forgot-password'));
    assert.ok(paths.includes('/verify-email'));
  });

  it('registers /recovery-codes/revoke and /pin/reset-token on security router', () => {
    const paths = securityRoutes.stack
      .filter((layer) => layer.route)
      .map((layer) => layer.route.path);
    assert.ok(paths.includes('/recovery-codes/generate'));
    assert.ok(paths.includes('/recovery-codes/revoke'));
    assert.ok(paths.includes('/pin/reset-token'));
  });
});
