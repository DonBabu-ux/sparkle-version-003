// SINGLE INSTANCE GUARD (Prevents zombie processes from occupying Port 3000)
if (global.__SERVER_RUNNING__) {
  console.log("⚠️ Server already running in this process, skipping duplicate start.");
  process.exit(0);
}
global.__SERVER_RUNNING__ = true;

const express = require('express');
const { createServer } = require('http');
const cors = require('cors');
const path = require('path');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');
const compression = require('compression');
require('dotenv').config();
require('dotenv').config({ path: path.resolve(__dirname, '.env') });
// Validate the environment before anything else runs, so a missing or
// placeholder key stops the boot rather than surfacing as a mid-request
// failure (SPARKLE_IDENTITY_BLOOM_HMAC_SECRET was absent until now and
// surfaced inside accountLifecycle.test.js).
require('./utils/envGuard');

const { PORT } = require('./config/constants');
const { initDB } = require('./utils/database/init');

// Readiness gate: the server is not considered ready until database
// initialization completes. Until then, /health reports 503 so load
// balancers / orchestrator probes do not route traffic to an uninitialized
// instance.
let dbReady = false;
const momentsController = require('./controllers/moments.controller');
const apiRoutes = require('./routes/api');

const { securityHeaders, apiRateLimiter, sanitizeInput, imageLimiter, csrfProtection } = require('./middleware/security.middleware');
const logger = require('./utils/logger');
const { authMiddleware } = require('./middleware/auth.middleware');
const { startKeepAlive } = require('./utils/keep-alive');
const firebaseConfig = require('./config/firebase.config');
const { initializeSocket } = require('./socket');
const { initializeEmail } = require('./config/email');
require('./workers/notification.worker'); // Start the background notification worker
require('./workers/inactivityNotifier'); // Start marketplace inactivity worker
require('./workers/messageReminder.worker'); // Start unread-message reminder worker (Phase 1a)
require('./workers/storyDigest.worker'); // Start consolidated stories digest worker (Phase 1b)
require('./jobs/candidatePool'); // Start feed candidate pool builder
const { initMediaJobs } = require('./jobs/media-cleanup.job'); // Media lifecycle engine
initMediaJobs();
const { initResidueCleanupJobs } = require('./jobs/residue-cleanup.job'); // Hourly sweep of delete residue (orphans + leaked media bytes)
initResidueCleanupJobs();
const { initMediaHealthJob } = require('./jobs/media-health.job'); // Media health probe (dead-URL detection)
initMediaHealthJob();
require('./workers/MediaCleanupWorker').start(); // Start 10-minute ephemeral media retention worker
require('./workers/accountLifecycleWorker').start(); // Start account lifecycle worker
require('./workers/MediaBackupWorker').startWorker(); // Start async B2 media backup worker
require('./services/backup/BackupScheduler').start(); // Start backup cron scheduler (DB, integrity, reports)
require('./workers/IntelligenceDecryptWorker').start(); // Start isolated analytics decryption worker

const app = express();
// Only trust a reverse proxy when actually behind one (Render sets
// NODE_ENV=production; override with TRUST_PROXY=0|1|n). Direct exposure must
// ignore client-supplied X-Forwarded-For — otherwise IP-keyed rate limits can
// be rotated by any client.
const trustProxySetting = process.env.TRUST_PROXY ?? (process.env.NODE_ENV === 'production' ? '1' : '');
if (trustProxySetting) app.set('trust proxy', Number(trustProxySetting) || 1);


// Database Initialization
// initDB deferred to server.listen callback

// Security & Performance Middleware
// gzip JSON/HTML/CSS/JS >1KB (skips already-compressed images/media; Vary added automatically)
app.use(compression({ threshold: 1024 }));
app.use(securityHeaders);

// CORS configuration to allow credentials and specific origins
app.use(cors({
    origin: function (origin, callback) {
        const allowedOrigins = [
            'http://localhost:5173',
            'http://localhost:3000',
            'http://localhost:5174',
            'http://localhost',
            'https://localhost',
            'capacitor://localhost',
            'https://sparkleappweb.vercel.app',
            'https://sparkleappweb1.vercel.app',
            'https://sparklewebapp.vercel.app',
            'https://sparkleapp.vercel.app',
            'https://sparkle-version-003-1-f4v3.onrender.com',
            'https://sparkle-app-backup.onrender.com'
        ];

        // Allow requests with no origin (mobile apps, curl, server-to-server).
        if (!origin) return callback(null, true);

        // Exact match only. `origin.includes('localhost')` allowed any host
        // containing that substring — http://localhost.evil.com and
        // https://localhost.attacker.io both passed, and with credentials: true
        // below that is a credentialed cross-origin request from a page the
        // attacker controls, riding a logged-in user's cookies.
        // The NODE_ENV escape hatch was equally wide: NODE_ENV is unset unless
        // someone sets it, so a deploy with a typo allowed every origin with
        // credentials. Development opt-in is now an explicit variable.
        const isAllowed = allowedOrigins.indexOf(origin) !== -1;
        const devOpen = process.env.CORS_ALLOW_ALL === '1' && process.env.NODE_ENV !== 'production';

        if (isAllowed || devOpen) {
            return callback(null, true);
        }
        return callback(new Error(`CORS not allowed for origin: ${origin}`), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
    // Cache-Control is sent by the frontend's health/failover polling and by
    // several fetch() callers. Browsers reject a preflight that carries a header
    // the server has not whitelisted, so omitting it here blocks those requests
    // outright rather than merely ignoring the header.
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Cache-Control', 'Pragma', 'X-CSRF-Token', 'X-Device-Id', 'X-Admin-Session'],
    // H26 renewal adoption: without this the browser hides x-refresh-token
    // from JS on cross-origin responses and adoptServerToken() is a no-op
    // in every deployed config (UI_AUDIT P0 #21).
    exposedHeaders: ['x-refresh-token']
}));

// req.rawBody is required by the Paystack webhook for HMAC signature verification
app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());
app.use(sanitizeInput);

// CSRF for every cookie-auth mutation under /api (Bearer/no-session requests exempt)
app.use('/api', csrfProtection);

// Health checks (unauthenticated, JSON) — ops monitors use these instead of raw mysql CLI
app.get('/.well-known/assetlinks.json', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', '.well-known', 'assetlinks.json'));
});
app.get('/health', (req, res) => {
    if (!dbReady) {
        return res.status(503).json({
            status: 'initializing',
            service: 'sparkle-api',
            uptime_s: Math.round(process.uptime()),
            timestamp: new Date().toISOString()
        });
    }
    res.json({ status: 'ok', service: 'sparkle-api', uptime_s: Math.round(process.uptime()), timestamp: new Date().toISOString() });
});
app.get('/health/db', async (req, res) => {
    if (!dbReady) {
        return res.status(503).json({
            status: 'initializing',
            database: 'not_ready',
            timestamp: new Date().toISOString()
        });
    }
    const pool = require('./config/database');
    try {
        await pool.query('SELECT 1');
        res.json({ status: 'ok', database: 'connected', pool_open_connections: pool.getPoolStatus(), timestamp: new Date().toISOString() });
    } catch (error) {
        // A failed `SELECT 1` is an auth or DNS failure, and MySQL puts the
        // database username and host in that message. The status code and
        // `database: 'down'` already tell an operator what they need.
        logger.error('[health] database probe failed:', error);
        res.status(503).json({ status: 'error', database: 'down', error: 'Database query failed' });
    }
});

const { isVerified } = require('./utils/user-helpers');

// Multi-language Translation Helper
const translations = {
    en: {
        settings: "Settings",
        appearance: "Appearance & Language",
        dark_mode: "Dark Mode",
        font_size: "Font Size",
        language: "Language",
        save: "Save Changes",
        danger_zone: "Danger Zone",
        delete_account: "Delete Account"
    },
    sw: {
        settings: "Mipangilio",
        appearance: "Mwonekano na Lugha",
        dark_mode: "Modi ya Giza",
        font_size: "Ukubwa wa Maandishi",
        language: "Lugha",
        save: "Hifadhi Mabadiliko",
        danger_zone: "Eneo la Hatari",
        delete_account: "Futa Akaunti"
    },
    fr: {
        settings: "Paramètres",
        appearance: "Apparence et Langue",
        dark_mode: "Mode Sombre",
        font_size: "Taille de la Police",
        language: "Langue",
        save: "Enregistrer",
        danger_zone: "Zone de Danger",
        delete_account: "Supprimer le compte"
    }
};

// Make Firebase/Supabase config and user available to all views
app.use((req, res, next) => {
    res.locals.firebaseConfig = firebaseConfig;
    res.locals.supabaseConfig = {
        url: process.env.SUPABASE_URL || '',
        key: process.env.SUPABASE_ANON_KEY || ''
    };
    res.locals.user = req.user || null;
    res.locals.isVerified = isVerified;
    
    // Translation helper
    res.locals.t = (key) => {
        const lang = (res.locals.user && res.locals.user.language) || 'en';
        return (translations[lang] && translations[lang][key]) || (translations['en'][key] || key);
    };
    
    next();
});

// Inline SVG default image — zero HTTP requests, used as onerror fallback in all templates
const DEFAULT_IMAGE_SVG = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='400' viewBox='0 0 400 400'%3E%3Crect width='400' height='400' fill='%23f0f2f5'/%3E%3Crect x='140' y='120' width='120' height='90' rx='8' fill='%23c5c7cb'/%3E%3Ccircle cx='200' cy='280' r='40' fill='%23c5c7cb'/%3E%3Ccircle cx='170' cy='147' r='18' fill='%23f0f2f5'/%3E%3Cpath d='M140 210 l30-30 25 25 20-20 45 45H140z' fill='%23b0b3b8'/%3E%3C/svg%3E`;
app.locals.defaultImage = DEFAULT_IMAGE_SVG;

// Logging - use 'dev' format in development for less noise
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev', {
    stream: { write: message => logger.info(message.trim()) },
    skip: (req) => {
        // Skip devtools noise and repeated static image requests
        if (req.url.includes('com.chrome.devtools.json')) return true;
        if (req.url.match(/\.(jpg|jpeg|png|gif|webp|svg|ico|woff|woff2|css|js\.map)$/)) return true;
        return false;
    }
}));

// Static Files — serve with aggressive caching for images
app.use('/images', imageLimiter, express.static(path.join(__dirname, 'public', 'images'), {
    maxAge: '365d',
    immutable: true,
    etag: true,
    lastModified: true,
    setHeaders: (res) => {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
}));
app.use(express.static(path.join(__dirname, 'public'), {
    maxAge: '7d',
    etag: true,
    lastModified: true
}));
app.use('/uploads', express.static(path.join(__dirname, 'public', 'uploads'), {
    maxAge: '7d',
    etag: true
}));

// Initialize Firebase Admin (self-initializing module, v14 API)
require('./config/firebase-admin');
app.use('/uploads', (req, res) => {
    res.status(404).send('Image not found');
});

// Redirect .html requests
app.use((req, res, next) => {
    if (req.path.endsWith('.html')) {
        const newPath = req.path.slice(0, -5);
        if (newPath === '/index') {
            return res.redirect(301, '/');
        }
        return res.redirect(301, newPath);
    }
    next();
});

// API Tester & Route Debugging (Development Only)
if (process.env.NODE_ENV !== 'production') {
    const { scanRoutes } = require('./utils/route-scanner');
    const { authMiddleware } = require('./middleware/auth.middleware');

    app.get('/api/debug/routes', authMiddleware, (req, res) => {
        try {
            const routes = scanRoutes(app);
            res.json(routes);
        } catch (error) {
            console.error('[API Debug Error] Failed to scan routes:', error);
            res.status(500).json({ error: 'Failed to scan routes' });
        }
    });
}

// Diagnostic Test Route (Bypasses all middleware)
app.get('/api/ping', (req, res) => res.json({ status: 'API IS ALIVE', time: new Date().toISOString() }));

// Pool observability — auth-guarded: connection budget usage, latency percentiles,
// queue pressure and slow queries. See config/database.js for sizing policy.
const { authMiddleware: poolAuthGuard } = require('./middleware/auth.middleware');
app.get('/api/debug/pool', poolAuthGuard, (req, res) => {
    res.json({ status: 'success', ...require('./config/database').getPoolMetrics() });
});

// Identity bloom filter observability - auth guarded like the pool metrics.
// Never exposes HMAC values, raw identities or Redis credentials.
app.get('/api/debug/identity-bloom', poolAuthGuard, async (req, res) => {
    try {
        const metrics = require('./services/identityBloom/metrics');
        const filterStore = require('./services/identityBloom/filterStore');
        const redisClient = require('./services/identityBloom/redisClient');
        const outbox = require('./services/identityBloom/outbox');
        const { getConfig } = require('./services/identityBloom/config');
        const config = getConfig();

        const versions = await filterStore.resolveActiveVersions(true);
        let backlog = null;
        try { backlog = await outbox.getBacklog(); } catch (_) { backlog = null; }

        res.json({
            status: 'success',
            redis: redisClient.getHealth(),
            filters: {
                activeUsernameVersion: versions.username,
                activeEmailVersion: versions.email,
                readiness: filterStore.getReadinessSnapshot(),
                capacity: config.capacity,
                bits: config.bits,
                hashCount: config.hashCount,
                errorRate: config.errorRate,
                byteLength: config.byteLength
            },
            outbox: backlog,
            metrics: metrics.snapshot()
        });
    } catch (error) {
        res.status(500).json({ status: 'error', message: 'Failed to collect identity bloom metrics' });
    }
});

// MASTER API TRACE
app.use('/api', (req, res, next) => {
    next();
});

// Routes (Rate Limiter ENABLED for performance)
app.use('/api', apiRateLimiter, apiRoutes);

// Static files moved below API for priority
app.use(express.static(path.join(__dirname, 'public'), {
    maxAge: '1d',
    etag: true
}));

// 404 Handler
app.use((req, res) => {
    // Suppress warning logs for devtools noise
    if (!req.url.includes('com.chrome.devtools.json')) {
        logger.warn(`404 Not Found: ${req.method} ${req.url}`);
    }
    res.status(404).json({ success: false, message: 'Not Found' });
});

// Enhanced Error Handler
app.use((err, req, res, next) => {
    // CSRF failures answered first — this branch used to live in a handler
    // registered AFTER this one, so it never ran (M1 tail)
    if (err.code === 'EBADCSRFTOKEN') {
        logger.error('❌ CSRF Validation Error:', {
            url: req.url,
            method: req.method,
            ip: req.ip,
            token_in_header: req.headers['x-csrf-token'] ? 'Present' : 'Missing',
            token_in_body: req.body?._csrf ? 'Present' : 'Missing'
        });
        return res.status(403).json({
            success: false,
            message: 'Invalid security token (CSRF)',
            error: 'invalid csrf token'
        });
    }

    // Log the full error carefully
    const errorMessage = err?.stack || err?.message || err || 'Unknown Error';
    console.error('❌ Server Error:', errorMessage);

    if (res.statusCode === 500 || !err.status) {
        console.error('🔍 Error Context:', {
            url: req.originalUrl,
            method: req.method,
            // Never the body itself: plaintext passwords went straight into the
            // log on /auth/* failures. Keys and size diagnose just as well.
            bodyKeys: req.body && typeof req.body === 'object' ? Object.keys(req.body) : undefined,
            bodyBytes: req.rawBody ? req.rawBody.length : undefined,
            user: req.user?.user_id || req.user?.id,
            timestamp: new Date().toISOString()
        });
    }
    
    // Check if it's an API request
    if (req.originalUrl.startsWith('/api') || req.path.startsWith('/api')) {
            // A 4xx is the client's fault and safe to explain; a 5xx is ours and its
            // message names tables, columns and internals. The 5xx body is the same
            // in development and production, so a staging deploy cannot leak more
            // than live does.
            const isClientError = err.status && err.status < 500;
            const response = {
              success: false,
              message: isClientError ? (err.message || 'Invalid request') : 'Internal Server Error'
            };
            if (isClientError && err.code) response.code = String(err.code);
            return res.status(err.status || 500).json(response);
    }

    res.status(err.status || 500).json({
        success: false,
        message: process.env.NODE_ENV === 'development' ? err.message : 'Internal Server Error'
    });
});

// =============================================
// SERVER STARTUP / EXPORTS
// =============================================

const server = createServer(app);
initializeSocket(server);

// Initialize email service
initializeEmail();

// Bind when run directly (node server.js inside backend/) OR through the
// hosting-platform root entry (root server.js sets SPARKLE_ROOT_ENTRY=1).
// Without the flag, `require('./backend/server.js')` from root never listens.
if (require.main === module || process.env.SPARKLE_ROOT_ENTRY) {
    // Bind explicitly on 0.0.0.0 — Render requires it and its port scanner
    // connects over IPv4.
    server.listen(PORT, '0.0.0.0', () => {
        logger.info(`------------------------------------------`);
        logger.info(`🔥 Sparkle Server running on port ${PORT}`);
        logger.info(`🔌 WebSocket server initialized`);
        logger.info(`📁 Environment: ${process.env.NODE_ENV || 'development'}`);
        logger.info(`📁 Public directory: ${path.join(__dirname, 'public')}`);
        logger.info(`🏥 Health checks: /health, /health/db`);
        logger.info(`------------------------------------------`);

        // Start keep-alive service to prevent Render from sleeping
        startKeepAlive();

        // Initialize database tables and prewarm moments feed
        initDB().then(() => {
            dbReady = true;
            momentsController.prewarm();
            try {
                const { startAutoWithdrawalScheduler } = require('./services/autoWithdrawalScheduler.service');
                startAutoWithdrawalScheduler();
            } catch (err) {
                logger.warn('Failed to start auto withdrawal scheduler:', err.message);
            }
            try {
                const { startBoostScheduler } = require('./services/boostScheduler.service');
                startBoostScheduler();
            } catch (err) {
                logger.warn('Failed to start boost scheduler:', err.message);
            }
            try {
                const SessionService = require('./services/session.service');
                SessionService.resetAllPresenceOnStartup();
            } catch (err) {
                logger.warn('Failed to reset presence on startup:', err.message);
            }
            try {
                const { startWalletRecoveryScheduler } = require('./services/walletRecoveryScheduler.service');
                startWalletRecoveryScheduler();
            } catch (err) {
                logger.warn('Failed to start wallet recovery scheduler:', err.message);
            }
            try {
                require('./workers/identityBloomWorker').start();
            } catch (err) {
                logger.warn('Failed to start identity bloom worker:', err.message);
            }
        }).catch(err => logger.error('Failed to initialize database:', err));
    });
    
    let listenAttempts = 0;
    // In watch mode (node --watch) the old process gets SIGTERM but the OS
    // port linger can last 1–2s. Give it up to 10 retries × 500ms = 5s before
    // giving up. Outside watch mode (production) keep the original 5-attempt
    // cap so an already-running server is detected quickly.
    const isWatchMode = process.env.npm_lifecycle_script?.includes('--watch') ||
        process.argv.some(a => a === '--watch') ||
        typeof process.__watch === 'boolean';
    const MAX_LISTEN_ATTEMPTS = isWatchMode ? 10 : 5;
    const RETRY_INTERVAL_MS  = isWatchMode ? 500 : 1000;
    server.on('error', (e) => {
        if (e.code === 'EADDRINUSE') {
            listenAttempts += 1;
            // A previous instance shutting down can hold the port for a
            // second or two — retry briefly, but never forever. An endless
            // 1s retry loop only spams the console when another healthy
            // instance already owns the port (it will never release it).
            if (listenAttempts > MAX_LISTEN_ATTEMPTS) {
                logger.error(`Port ${PORT} is still in use after ${MAX_LISTEN_ATTEMPTS} attempts. Another server instance is already running — stop it first, then retry.`);
                logger.error(`Find the owner with: netstat -ano | findstr :${PORT}`);
                process.exit(1);
            }
            logger.error(`Port ${PORT} is in use, retrying in ${RETRY_INTERVAL_MS}ms... (attempt ${listenAttempts}/${MAX_LISTEN_ATTEMPTS})`);
            setTimeout(() => {
                server.close();
                server.listen(PORT, '0.0.0.0');
            }, RETRY_INTERVAL_MS);
        } else {
            logger.error('Server error:', e);
        }
    });
}

// GRACEFUL SHUTDOWN HANDLER
// node --watch sends SIGTERM to the old process before spawning the new one.
// We MUST close the HTTP server synchronously so the port is released before
// the new instance starts trying to bind. server.close() stops accepting new
// connections but waits for in-flight ones to drain — that's too slow for a
// watch restart. We call server.closeAllConnections() (Node ≥18) to force-drop
// keep-alive sockets immediately, then wait up to 2 s for any truly in-flight
// requests before hard-exiting. The force-exit timeout is kept short (3s) so
// the port is reliably free before node --watch retries.
const shutdown = (signal) => {
    logger.info(`🔴 ${signal} received: Closing server gracefully...`);
    // Drop keep-alive sockets immediately so the port is released fast
    // (required for node --watch restarts; harmless in production).
    if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
    }
    server.close(() => {
        logger.info('✅ Server closed. Releasing resources.');
        process.exit(0);
    });
    
    // Force exit after 3s — short enough that node --watch can rebind in time.
    setTimeout(() => {
        logger.error('⚠️ Could not close connections in time, forcing shut down.');
        process.exit(1);
    }, 3000);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// ── Crash forensics ─────────────────────────────────────────────────────────
// The backend has died silently 4+ times (no trace). JS-level handlers can't
// fire on OOM/native kills, so we leave breadcrumbs:
//  - heartbeat file: last memory snapshot every 60s (post-mortem OOM evidence)
//  - exit hook: synchronous last-words with exit code + memory
//  - uncaughtException: log full stack THEN exit (continuing leaves undefined state)
    const path2 = require('path');
    const fs2 = require('fs');
    const { resolveLogDir } = require('./utils/logDir');
    // Not backend/.logs in development: the dev script runs this file under
    // `node --watch --watch-path=.`, so a write in there restarts the server.
    const CRASH_DIR = resolveLogDir();
const mb = (n) => Math.round(n / 1024 / 1024);

const writeCrashLine = (line) => {
    try {
        if (!fs2.existsSync(CRASH_DIR)) fs2.mkdirSync(CRASH_DIR, { recursive: true });
        fs2.appendFileSync(path2.join(CRASH_DIR, 'crash.log'), `[${new Date().toISOString()}] ${line}\n`);
    } catch { /* never let logging kill the process */ }
};

const memSnapshot = () => {
    const m = process.memoryUsage();
    return `rss=${mb(m.rss)}MB heapUsed=${mb(m.heapUsed)}MB heapTotal=${mb(m.heapTotal)}MB uptime=${Math.round(process.uptime())}s`;
};

setInterval(() => {
    const rssMB = mb(process.memoryUsage().rss);
    writeCrashLine(`HEARTBEAT ${memSnapshot()} pid=${process.pid}`);
    if (rssMB > 1024) logger.warn(`⚠️ High memory: rss=${rssMB}MB (${memSnapshot()})`);
}, 60_000).unref();

process.on('exit', (code) => {
    const line = `EXIT code=${code} ${memSnapshot()} pid=${process.pid}`;
    writeCrashLine(line);
    logger.error(line);
});

// Exit on an unhandled rejection, matching uncaughtException below.
//
// This used to log and continue, on the reasoning that a rejected promise
// somewhere is survivable. It is not: the promise that rejected belongs to a
// request that is now never answered, and Express 4.22 does not forward async
// rejections to the error middleware, so nothing responds and the client hangs
// until its own timeout. Meanwhile the process keeps serving everything else,
// so the failure is invisible — exactly the "died silently" case this whole
// forensics block exists for. Render restarts the process, which is the
// correct outcome, and the breadcrumb above says why.
process.on('unhandledRejection', (reason) => {
    const detail = reason?.stack || reason?.message || String(reason);
    logger.error(`Unhandled Promise Rejection: ${detail}`);
    writeCrashLine(`unhandledRejection: ${detail}`);
    process.exit(1);
});

process.on('uncaughtException', (err) => {
    logger.error(`Uncaught Exception: ${err?.stack || err?.message || err}`);
    writeCrashLine(`uncaughtException: ${err?.stack || err?.message || err}`);
    process.exit(1);
});

module.exports = { app, server };

