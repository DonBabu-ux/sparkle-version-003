'use strict';

/**
 * Contract test for the notification worker's job sizing.
 *
 * A batch is delivered sequentially at ~0.8s per recipient on the shared DB
 * host (measured: a dedupe read, an INSERT and a device-token read). BullMQ
 * declares a job stalled once it outlives its lock, and a stalled job is
 * re-queued while the original worker may still be running — so the
 * notification is delivered twice. The sizing below is what keeps an honest
 * batch inside its lock.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SERVICE = path.join(ROOT, 'backend/services/notification.service.js');
const WORKER = path.join(ROOT, 'backend/workers/notification.worker.js');

// The measured per-recipient cost, rounded up for headroom.
const PER_RECIPIENT_MS = 1000;

const sourceOf = (file) => fs.readFileSync(file, 'utf8');

const defaultOf = (src, name) => {
  const m = src.match(new RegExp(`parseInt\\(process\\.env\\.${name}\\s*\\|\\|\\s*'(\\d+)'`, 'i'));
  assert.ok(m, `${name} is not read from the environment with a numeric default`);
  return Number(m[1]);
};

test('the notification batch size is bounded', () => {
  const batch = defaultOf(sourceOf(SERVICE), 'NOTIFICATION_BATCH_SIZE');
  assert.ok(batch <= 100, `BATCH_SIZE is ${batch}; a larger batch cannot finish inside one lock`);
});

test('the worker lock comfortably outlives one full batch', () => {
  const batch = defaultOf(sourceOf(SERVICE), 'NOTIFICATION_BATCH_SIZE');
  const lock = defaultOf(sourceOf(WORKER), 'NOTIFICATION_WORKER_LOCK_MS');
  const budget = batch * PER_RECIPIENT_MS;
  assert.ok(lock > budget,
    `lock (${lock}ms) must exceed one batch's worst-case runtime (${batch} recipients x ${PER_RECIPIENT_MS}ms = ${budget}ms)`);
  // Leave real headroom rather than scraping under the wire.
  assert.ok(lock >= budget * 2,
    `lock (${lock}ms) is too close to the ${budget}ms batch budget — a busy host would still trip the stall`);
});

test('the stalled check runs more often than the lock, so a dead worker is retried promptly', () => {
  const interval = defaultOf(sourceOf(WORKER), 'NOTIFICATION_STALLED_INTERVAL_MS');
  const lock = defaultOf(sourceOf(WORKER), 'NOTIFICATION_WORKER_LOCK_MS');
  assert.ok(interval < lock,
    `stalledInterval (${interval}ms) should be shorter than the lock (${lock}ms), or a crashed worker is never retried`);
});