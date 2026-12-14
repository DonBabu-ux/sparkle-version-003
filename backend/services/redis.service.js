const { Redis } = require('@upstash/redis');
const IORedis = require('ioredis');
const logger = require('../utils/logger');
const dns = require('dns');
const zlib = require('zlib');

// Force IPv4 resolution to fix Node 18+ "fetch failed" issues with Upstash
dns.setDefaultResultOrder('ipv4first');

// ── L1 in-process write-through cache ──────────────────────────────────────────
// Upstash REST costs ~450-800ms per round-trip from this server. A short-lived
// in-process cache removes that floor for hot keys:
//   * get/mget results are cached for REDIS_L1_TTL_MS (default 3s)
//   * set() writes THROUGH to L1 (so read-after-write in this process is instant)
//   * every mutator (del/incr/sadd/hset/lpush/ltrim) invalidates its key
// TTL is intentionally tiny: with multiple instances, other nodes' writes are
// invisible to this map for at most the TTL. Set REDIS_L1_TTL_MS=0 to disable.
const L1_DEFAULT_TTL_MS = 3000;
const L1_MAX_ENTRIES = 5000;

// ── Per-key L1 TTL overrides ────────────────────────────────────────────────
// The feed page cache is a large value on a bandwidth-limited cache link
// (~30KB/s measured): re-reading the whole remaining-page list on every scroll
// costs 0.25s at 60 posts and 1-2s at 137. Keeping it in the in-process cache
// for longer turns most scrolls into a local read.
//
// The feed cache is keyed per user AND per device, so it is read by exactly
// one client; a longer local TTL cannot leak another user's data. The feed's
// session keys (seen set, batch cursor, refresh counter) are written by that
// same device only, and every write goes through L1, so the local copy stays
// current.
const L1_TTL_OVERRIDES = [
    { prefix: 'feed_cache:', ttlMs: 60000 },
    { prefix: 'feed_cache_pos:', ttlMs: 60000 },
    { prefix: 'feed_cache_raw:', ttlMs: 60000 },
    { prefix: 'seen:', ttlMs: 60000 },
    { prefix: 'batch_offset:', ttlMs: 60000 },
    { prefix: 'refresh_count:', ttlMs: 60000 },
];

// ── Native TCP adapter (REDIS_CACHE_URL) ─────────────────────────────────────
// The Upstash REST client auto-serializes: strings are stored raw, everything
// else JSON.stringify'd; reads try-JSON.parse with raw-string fallback. The
// adapter below replicates that byte-for-byte over ioredis so callers (and L1)
// see identical shapes on either provider — verified against a live endpoint.

/** Try-JSON.parse with raw fallback (matches REST client decode). */
function tryParse(v) {
    if (typeof v !== 'string') return v;
    try { return JSON.parse(v); } catch (e) { return v; }
}

/** Strings raw, non-strings JSON (matches REST client encode). */
function encode(v) {
    return typeof v === 'string' ? v : JSON.stringify(v);
}

// ── Large-value compression ─────────────────────────────────────────────────
// The managed cache endpoint (Layerbase, measured from this host) sustains only
// ~30KB/s on bulk reads: a 1KB GET costs ~250ms (RTT-bound) while a 99KB GET
// costs 9-15s (bandwidth-bound). The feed's candidate pool is a ~99KB JSON
// blob, so every feed regeneration paid a 9-15s GET before it could score a
// single post.
//
// Gzip takes that same blob to ~13KB (the pool is highly repetitive JSON),
// which turns the 9-15s read into ~500ms. The marker below keeps the
// compressed form distinguishable from a plain string, and every read path
// falls back to the raw value when the marker is absent — so values written
// before this change (and values written by other processes) still read back
// correctly.
const COMPRESS_MARKER = '\u0001gz:';
const COMPRESS_THRESHOLD_BYTES = 2048;

/** Compress a value for storage when it is large enough to be worth it. */
function encodeCompressed(v) {
    if (v === null || v === undefined) return v;
    if (typeof v !== 'string' && typeof v !== 'object') return v;
    let raw;
    try {
        // Always a JSON document, so decompression restores the exact original
        // type. A bare string would be ambiguous: JSON.parse("123") yields a
        // number, not the string "123".
        raw = JSON.stringify(v);
    } catch (e) {
        return v;
    }
    if (typeof raw !== 'string' || Buffer.byteLength(raw) < COMPRESS_THRESHOLD_BYTES) return v;
    try {
        const packed = zlib.gzipSync(Buffer.from(raw, 'utf8'));
        // Only worth it if the compressed form is actually smaller.
        if (packed.length >= raw.length) return v;
        return COMPRESS_MARKER + packed.toString('base64');
    } catch (e) {
        return v;
    }
}

/** Restore a value written by encodeCompressed. */
function decodeCompressed(v) {
    if (typeof v !== 'string' || !v.startsWith(COMPRESS_MARKER)) return v;
    try {
        const packed = Buffer.from(v.slice(COMPRESS_MARKER.length), 'base64');
        const raw = zlib.gunzipSync(packed).toString('utf8');
        return tryParse(raw);
    } catch (e) {
        return v;
    }
}

/**
 * Storage form of a value: compressed when it is large, otherwise the plain
 * string/JSON encoding the providers expect.
 */
function encodeForStorage(value) {
    const compressed = encodeCompressed(value);
    if (compressed !== value) return compressed;
    return encode(value);
}

/**
 * Wrap the Upstash REST client so it stores and returns values in the same
 * shape as the TCP adapter — including the compressed form for large values.
 *
 * The REST client serializes strings raw and everything else as JSON, so a
 * compressed value (a string) is stored verbatim and comes back as a string
 * that decodeCompressed recognises.
 */
function makeRestClient(restClient) {
    return {
        get: async (key) => decodeCompressed(await restClient.get(key)),
        mget: async (...keys) => (await restClient.mget(...keys)).map((v) => decodeCompressed(v)),
        set: (key, value, options = {}) => restClient.set(key, encodeForStorage(value), options),
        del: (...keys) => restClient.del(...keys),
        incr: (key) => restClient.incr(key),
        expire: (key, seconds) => restClient.expire(key, seconds),
        sadd: (key, ...members) => restClient.sadd(key, ...members),
        smembers: async (key) => (await restClient.smembers(key)).map((v) => tryParse(v)),
        hgetall: async (key) => {
            const o = await restClient.hgetall(key);
            if (!o || Object.keys(o).length === 0) return null;
            const out = {};
            for (const [f, v] of Object.entries(o)) out[f] = tryParse(v);
            return out;
        },
        hincrbyfloat: (key, field, value) => restClient.hincrbyfloat(key, field, value),
        hset: (key, value) => restClient.hset(key, value),
        lpush: (key, ...members) => restClient.lpush(key, ...members),
        lrange: async (key, start, stop) => (await restClient.lrange(key, start, stop)).map((v) => tryParse(v)),
        ltrim: (key, start, stop) => restClient.ltrim(key, start, stop),
        disconnect: () => (typeof restClient.disconnect === 'function' ? restClient.disconnect() : undefined),
    };
}

/**
 * Wrap an ioredis client with the method signatures the REST client exposes
 * (set with {ex,nx} options object, try-parsed reads, null hgetall on miss).
 * Fails fast when disconnected (enableOfflineQueue: false) so callers fall back
 * to stale L1 / their own error paths instead of buffering for seconds.
 */
function makeTcpClient(url) {
    let servername;
    try {
        servername = new URL(url).hostname;
    } catch (_) {}
    const isTls = typeof url === 'string' && url.startsWith('rediss://');
    const io = new IORedis(url, {
        // Managed Redis endpoints (Aiven, Layerbase, Redis Cloud, etc.) do TLS handshakes that
        // routinely exceed 5s on flaky networks — 20s matches utils/queue.js's default
        // and avoids a spurious ETIMEDOUT on every reconnect.
        connectTimeout: parseInt(process.env.REDIS_CONNECT_TIMEOUT || '20000', 10),
        maxRetriesPerRequest: 1,
        enableOfflineQueue: true,
        // A connection can stay open while the endpoint stops answering, and
        // ioredis has no per-command deadline of its own: the request then
        // hangs until the client gives up. The feed was observed stuck for
        // >120s on a command against this endpoint. Every command now fails
        // fast instead, and the callers fall back to their stale/local copies.
        commandTimeout: parseInt(process.env.REDIS_COMMAND_TIMEOUT_MS || '10000', 10),
        // Managed providers (Layerbase et al.) route TLS by SNI — the handshake
        // is rejected unless the database hostname is sent as the TLS servername.
        tls: isTls ? { servername } : undefined,
        retryStrategy(times) {
            return Math.min(times * 500, 15000);
        },
    });
    // Transient network conditions (managed-Redis idle sleep/reset, local DNS
// flaps during reconnect) are self-healing — warn, not error, so operators
// aren't paged for a reconnect that succeeds on its own.
const TRANSIENT = /ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|socket hang up/i;
io.on('error', (err) => {
    const msg = err.message || String(err);
    if (TRANSIENT.test(msg)) logger.warn('Redis Service (TCP): reconnecting —', msg);
    else logger.error('Redis Service (TCP):', msg);
});
    io.on('ready', () => logger.info('Redis Service (TCP): connected'));
    return {
        get: (key) => io.get(key).then((raw) => decodeCompressed(tryParse(raw))),
        mget: (...keys) => io.mget(...keys).then((arr) => arr.map((raw) => decodeCompressed(tryParse(raw)))),
        set: (key, value, options = {}) => {
            const args = [key, encodeForStorage(value)];
            const opts = {};
            for (const [k, v] of Object.entries(options || {})) opts[k.toLowerCase()] = v;
            if (opts.ex) args.push('EX', opts.ex);
            else if (opts.px) args.push('PX', opts.px);
            if (opts.nx) args.push('NX');
            return io.set(...args);
        },
        del: (key) => io.del(key),
        incr: (key) => io.incr(key),
        expire: (key, seconds) => io.expire(key, seconds),
        sadd: (key, ...members) => io.sadd(key, ...members.map(encode)),
        smembers: (key) => io.smembers(key).then((arr) => arr.map(tryParse)),
        // ioredis returns {} on a missing hash; REST returns null — match REST.
        hgetall: (key) => io.hgetall(key).then((o) => {
            if (!o || Object.keys(o).length === 0) return null;
            const out = {};
            for (const [f, v] of Object.entries(o)) out[f] = tryParse(v);
            return out;
        }),
        hincrbyfloat: (key, field, value) => io.hincrbyfloat(key, field, value),
        hset: (key, field, value) => io.hset(key, field, encode(value)),
        lpush: (key, ...members) => io.lpush(key, ...members.map(encode)),
        lrange: (key, start, stop) => io.lrange(key, start, stop).then((arr) => arr.map(tryParse)),
        ltrim: (key, start, stop) => io.ltrim(key, start, stop),
        disconnect: () => io.disconnect(),
    };
}

/**
 * Production-ready Redis Service using Upstash REST Client.
 * Handles caching, OTP storage, and session persistence with graceful fallbacks.
 */
class RedisService {
    constructor() {
        this.client = null;
        this.isEnabled = false;
        this.l1 = new Map();        // l1Key -> { v, exp }
        this.l1Deps = new Map();    // baseKey -> Set<l1Key> (for targeted invalidation)
        const ttl = Number(process.env.REDIS_L1_TTL_MS);
        this.l1TtlMs = Number.isFinite(ttl) ? ttl : L1_DEFAULT_TTL_MS;
        this.initialize();
    }

    initialize() {
        // Enable Redis if ENABLE_REDIS_CACHE is true, regardless of DISABLE_QUEUE which only disables queue workers
        const enableCache = process.env.ENABLE_REDIS_CACHE === 'true';
        if (!enableCache) {
            logger.warn('Redis Service: Caching disabled via ENABLE_REDIS_CACHE flag.');
            this.isEnabled = false;
            this.client = null;
            return;
        }

        if (process.env.DISABLE_QUEUE === 'true') {
            logger.warn('Redis Service: Disabled via DISABLE_QUEUE flag.');
            this.isEnabled = false;
            this.client = null;
            return;
        }
        try {
            // REDIS_CACHE_URL: native TCP endpoint (rediss://...), any
            // Redis-compatible provider (Redis Cloud, Upstash TCP, ...).
            // Takes precedence over the Upstash REST credentials.
            const tcpUrl = process.env.REDIS_CACHE_URL;
            if (tcpUrl) {
                this.client = makeTcpClient(tcpUrl);
                this.isEnabled = true;
                logger.info(`Redis Service: Initialized successfully (native TCP, L1 ${this.l1TtlMs}ms)`);
                return;
            }

            const url = process.env.UPSTASH_REDIS_REST_URL;
            const token = process.env.UPSTASH_REDIS_REST_TOKEN;

            if (!url || !token) {
                logger.warn('Redis Service: UPSTASH_REDIS_REST_URL or TOKEN missing. Redis is DISABLED.');
                this.isEnabled = false;
                this.client = null;
                return;
            }

            try {
                this.client = makeRestClient(new Redis({
                    url: url,
                    token: token,
                }));
                this.isEnabled = true;
                logger.info(`Redis Service: Initialized successfully (REST API, L1 ${this.l1TtlMs}ms)`);
            } catch (err) {
                logger.error('Redis Service: Initialization failed (likely allowlist issue):', err.message);
                this.isEnabled = false;
                this.client = null;
            }
        } catch (error) {
            logger.error('Redis Service: Initialization failed:', error);
            this.isEnabled = false;
        }
    }

    // ── L1 helpers ───────────────────────────────────────────────────────────

    /** Fresh L1 value or undefined (miss). */
    _l1Read(l1k) {
        if (this.l1TtlMs <= 0) return undefined;
        const e = this.l1.get(l1k);
        if (!e || e.exp <= Date.now()) return undefined;
        return e.v;
    }

    /** Value even if expired (used as stale fallback when Upstash is unreachable). */
    _l1Stale(l1k) {
        if (this.l1TtlMs <= 0) return undefined;
        const e = this.l1.get(l1k);
        return e ? e.v : undefined;
    }

    /** Effective local TTL for a key (global TTL unless overridden). */
    _l1TtlFor(key) {
        for (const o of L1_TTL_OVERRIDES) {
            if (key.startsWith(o.prefix)) return o.ttlMs;
        }
        return this.l1TtlMs;
    }

    _l1Write(l1k, baseKey, v) {
        if (this.l1TtlMs <= 0 || v === undefined) return;
        if (this.l1.size >= L1_MAX_ENTRIES) this._l1Prune();
        this.l1.set(l1k, { v, exp: Date.now() + this._l1TtlFor(l1k) });
        let s = this.l1Deps.get(baseKey);
        if (!s) this.l1Deps.set(baseKey, (s = new Set()));
        s.add(l1k);
    }

    _l1Invalidate(baseKey) {
        if (this.l1TtlMs <= 0) return;
        const s = this.l1Deps.get(baseKey);
        if (s) {
            for (const k of s) this.l1.delete(k);
            this.l1Deps.delete(baseKey);
        }
        this.l1.delete(baseKey);
    }

    _l1Prune() {
        const now = Date.now();
        for (const [k, e] of this.l1) {
            if (e.exp <= now) this.l1.delete(k);
        }
        if (this.l1.size >= L1_MAX_ENTRIES) {
            // Hard cap: correctness is preserved (cold reads repopulate).
            this.l1.clear();
            this.l1Deps.clear();
        }
    }

    // ── Public API ───────────────────────────────────────────────────────────

    /**
     * Get a value from Redis
     */
    async get(key) {
        if (!this.isEnabled) return null;
        const fresh = this._l1Read(key);
        if (fresh !== undefined) return fresh;
        try {
            const val = await this.client.get(key);
            this._l1Write(key, key, val);
            return val;
        } catch (error) {
            logger.error(`Redis Get Error [${key}]:`, error.message);
            const stale = this._l1Stale(key);
            return stale !== undefined ? stale : null;
        }
    }

    /**
     * Get multiple values from Redis (Optimized Batching)
     */
    async mget(...keys) {
        if (!this.isEnabled) return keys.map(() => null);
        const cached = keys.map(k => this._l1Read(k));
        if (cached.every(v => v !== undefined)) return cached;
        try {
            const vals = await this.client.mget(...keys);
            const arr = Array.isArray(vals) ? vals : [vals];
            keys.forEach((k, i) => this._l1Write(k, k, arr[i]));
            return keys.map((k, i) => (arr[i] !== undefined ? arr[i] : null));
        } catch (error) {
            logger.error(`Redis MGet Error [${keys.length} keys]:`, error.message);
            return keys.map(k => {
                const stale = this._l1Stale(k);
                return stale !== undefined ? stale : null;
            });
        }
    }

    /**
     * Set a value in Redis with optional TTL (seconds) and options (like NX)
     */
    async set(key, value, ttlOrOptions = null, maybeNx = null) {
        if (!this.isEnabled) return "DISABLED"; // Return truthy so locks don't fail when disabled
        try {
            let options = {};
            if (typeof ttlOrOptions === 'number') {
                options.ex = ttlOrOptions;
            } else if (ttlOrOptions && typeof ttlOrOptions === 'object') {
                options = ttlOrOptions;
            }

            if (maybeNx === 'NX' || (ttlOrOptions === 'NX')) {
                options.nx = true;
            }

            // Write THROUGH to L1 before the round-trip. Every mutator above
            // invalidates L1 synchronously; set() used to wait for the remote
            // write to land, which left the previous value readable in L1 for
            // the whole round-trip. With a fire-and-forget write that gap
            // served stale data to the next request (the feed returned the
            // same page twice).
            this._l1Invalidate(key);
            this._l1Write(key, key, value);

            const res = await this.client.set(key, value, options);
            // Truthy res ("OK") = write committed (NX success included).
            // NX failure returns null/undefined — the optimistic L1 entry must
            // go, otherwise another caller would read a value that was never
            // written (e.g. a lock that was not actually acquired).
            if (!res && options.nx) {
                this._l1Invalidate(key);
            }
            return res;
        } catch (error) {
            const msg = error.message || (typeof error === 'string' ? error : JSON.stringify(error));
            logger.error(`Redis Set Error [${key}]: ${msg}`);
            this._l1Invalidate(key);
            return null;
        }
    }

    /**
     * Set a key only if it does not exist, and report WHY it did not write.
     *
     * `set()` cannot distinguish "the key is already there" (null) from "the
     * cache could not be reached" (null as well). A caller that treats both
     * as "someone else holds it" turns a cache outage into a user-visible
     * error — the feed answered 429 while the cache was simply unreachable.
     *
     * @returns {{ acquired: boolean, reason: 'ok'|'held'|'error'|'disabled' }}
     */
    async setNx(key, value, ttlSeconds) {
        if (!this.isEnabled) return { acquired: true, reason: 'disabled' };
        try {
            const res = await this.client.set(key, value, { ex: ttlSeconds, nx: true });
            if (res) {
                this._l1Invalidate(key);
                this._l1Write(key, key, value);
                return { acquired: true, reason: 'ok' };
            }
            return { acquired: false, reason: 'held' };
        } catch (error) {
            const msg = error.message || (typeof error === 'string' ? error : JSON.stringify(error));
            logger.error(`Redis Set NX Error [${key}]: ${msg}`);
            this._l1Invalidate(key);
            return { acquired: false, reason: 'error' };
        }
    }

    /**
     * Delete a key
     */
    async del(key) {
        if (!this.isEnabled) return null;
        this._l1Invalidate(key);
        try {
            return await this.client.del(key);
        } catch (error) {
            logger.error(`Redis Del Error [${key}]:`, error.message);
            return null;
        }
    }

    /**
     * Increment a value (useful for rate limiting)
     */
    async incr(key) {
        if (!this.isEnabled) return 0;
        this._l1Invalidate(key);
        try {
            return await this.client.incr(key);
        } catch (error) {
            logger.error(`Redis Incr Error [${key}]:`, error.message);
            return 0;
        }
    }

    /**
     * Set expiration on a key
     */
    async expire(key, seconds) {
        if (!this.isEnabled) return null;
        try {
            return await this.client.expire(key, seconds);
        } catch (error) {
            logger.error(`Redis Expire Error [${key}]:`, error.message);
            return null;
        }
    }
    /**
     * Add to a Set (for seen videos)
     */
    async sadd(key, ...members) {
        if (!this.isEnabled) return 0;
        // Set membership changed: any cached smembers/list view of this key is stale.
        this._l1Invalidate(key);
        try {
            return await this.client.sadd(key, ...members);
        } catch (error) {
            logger.error(`Redis SAdd Error [${key}]:`, error.message);
            return 0;
        }
    }

    /**
     * Get all members of a Set
     */
    async smembers(key) {
        if (!this.isEnabled) return [];
        const l1k = `smembers:${key}`;
        const fresh = this._l1Read(l1k);
        if (fresh !== undefined) return fresh;
        try {
            const val = await this.client.smembers(key);
            this._l1Write(l1k, key, val);
            return val;
        } catch (error) {
            logger.error(`Redis SMembers Error [${key}]:`, error.message);
            const stale = this._l1Stale(l1k);
            return stale !== undefined ? stale : [];
        }
    }

    /**
     * Hash Operations
     */
    async hgetall(key) {
        if (!this.isEnabled) return null;
        const l1k = `hgetall:${key}`;
        const fresh = this._l1Read(l1k);
        if (fresh !== undefined) return fresh;
        try {
            const val = await this.client.hgetall(key);
            this._l1Write(l1k, key, val);
            return val;
        } catch (error) {
            logger.error(`Redis HGetAll Error [${key}]:`, error.message);
            const stale = this._l1Stale(l1k);
            return stale !== undefined ? stale : null;
        }
    }

    async hincrbyfloat(key, field, value) {
        if (!this.isEnabled) return 0;
        this._l1Invalidate(key);
        try {
            return await this.client.hincrbyfloat(key, field, value);
        } catch (error) {
            logger.error(`Redis HIncrByFloat Error [${key}][${field}]:`, error.message);
            return 0;
        }
    }

    async hset(key, field, value) {
        if (!this.isEnabled) return null;
        this._l1Invalidate(key);
        try {
            // Upstash hset takes an object or multiple field/value arguments.
            // Using object format: { [field]: value }
            return await this.client.hset(key, { [field]: value });
        } catch (error) {
            logger.error(`Redis HSet Error [${key}][${field}]:`, error.message);
            return null;
        }
    }


    /**
     * List Operations
     */
    async lpush(key, ...members) {
        if (!this.isEnabled) return 0;
        this._l1Invalidate(key);
        try {
            return await this.client.lpush(key, ...members);
        } catch (error) {
            logger.error(`Redis LPush Error [${key}]:`, error.message);
            return 0;
        }
    }

    async lrange(key, start, stop) {
        if (!this.isEnabled) return [];
        const l1k = `lrange:${key}:${start}:${stop}`;
        const fresh = this._l1Read(l1k);
        if (fresh !== undefined) return fresh;
        try {
            const val = await this.client.lrange(key, start, stop);
            this._l1Write(l1k, key, val);
            return val;
        } catch (error) {
            logger.error(`Redis LRange Error [${key}]:`, error.message);
            const stale = this._l1Stale(l1k);
            return stale !== undefined ? stale : [];
        }
    }

    async ltrim(key, start, stop) {
        if (!this.isEnabled) return null;
        this._l1Invalidate(key);
        try {
            return await this.client.ltrim(key, start, stop);
        } catch (error) {
            logger.error(`Redis LTrim Error [${key}]:`, error.message);
            return null;
        }
    }
}

// Export a singleton instance
module.exports = new RedisService();
