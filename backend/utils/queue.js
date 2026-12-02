const { Queue, Worker, QueueEvents } = require('bullmq');
const IORedis = require('ioredis');
const logger = require('./logger');

// NOTE: Queue disabling via DISABLE_QUEUE removed – Redis will be enabled when REDIS_URL is set.

// Redis configuration (Production-Ready)
const redisUrl = process.env.REDIS_URL || process.env.UPSTASH_REDIS_TCP_URL;
let connection = null;

if (redisUrl) {
  try {
    connection = new IORedis(redisUrl, {
      maxRetriesPerRequest: null,
      connectTimeout: parseInt(process.env.REDIS_CONNECT_TIMEOUT || '20000', 10),
      keepAlive: 30000,
      enableReadyCheck: false,
      tls: redisUrl.startsWith('rediss://') ? { rejectUnauthorized: false, servername: new URL(redisUrl).hostname } : undefined,
      // Exponential backoff retry strategy
      retryStrategy(times) {
        const delay = Math.min(times * 500, 15000);
        if (times % 10 === 0) {
          logger.warn(`Redis connection retry attempt ${times}. Delay: ${delay}ms`);
        }
        return delay;
      },
      reconnectOnError(err) {
        const targetError = 'READONLY';
        if (err.message.includes(targetError)) {
          return true;
        }
        return false;
      }
    });
    // Attach error listener to avoid uncaught exceptions
    // Transient network conditions (idle sleep/reset, DNS flaps) are self-
    // healing via retryStrategy — warn instead of error.
    const TRANSIENT = /ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|socket hang up/i;
    let lastRateLimitLog = 0;
    connection.on('error', (err) => {
      const msg = err.message || String(err);
      if (/rate.?limit|max requests/i.test(msg)) {
        const now = Date.now();
        if (now - lastRateLimitLog > 60000) {
          lastRateLimitLog = now;
          logger.warn('Redis Queue Connection: Upstash rate-limited — throttling retries.');
        }
        return;
      }
      if (TRANSIENT.test(msg)) logger.warn('Redis Queue Connection: reconnecting —', msg);
      else logger.error('Redis Queue Connection Error:', msg);
    });
  } catch (err) {
    logger.error('Failed to initialize Redis Queue connection:', err.message);
    connection = null;
  }
} else {
  logger.warn('REDIS_URL or UPSTASH_REDIS_TCP_URL missing. Queues are DISABLED.');
}

let notificationQueue = null;

if (connection) {
  notificationQueue = new Queue('notifications', {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 1000,
      },
      removeOnComplete: true,
      removeOnFail: 1000,
    },
  });
}

module.exports = {
  notificationQueue,
  connection,
};
