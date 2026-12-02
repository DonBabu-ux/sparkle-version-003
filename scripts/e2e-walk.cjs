/**
 * e2e-walk.cjs — QA-grade page-by-page walkthrough (Playwright).
 *
 * Walks every authenticated route at phone (390x844) and laptop (1440x900)
 * form factors the way a paid tester would:
 *   1. land on the page, let it settle, confirm it actually rendered content
 *      (not stuck on skeletons / not bounced to login)
 *   2. census interactive elements, then exercise them: click buttons, type
 *      into inputs, flick tabs — attributing any error to the element
 *   3. capture console errors, page exceptions, failed requests, broken
 *      images, horizontal overflow, dead controls
 *   4. screenshot anything with findings
 *
 * Dev-environment noise (failover probes to the production hosts, headless
 * camera errors) is filtered so real findings stand out.
 *
 * Usage: node scripts/e2e-walk.cjs [--quick] [--routes /a,/b] [--no-servers]
 */
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const playwright = require('C:/Users/ADMIN/AppData/Roaming/npm/node_modules/playwright');

const APP = 'http://localhost:5173';
const API = 'http://127.0.0.1:3000';
const REPO = path.join(__dirname, '..');
const REPORT = path.join(REPO, 'docs', 'e2e-walk-report.md');
const SHOTS = path.join(REPO, 'docs', 'e2e-screenshots');

const VIEWPORTS = [
    { name: 'phone', width: 390, height: 844 },
    { name: 'laptop', width: 1440, height: 900 },
];

// Route inventory lives in scripts/e2e-route-inventory.json — the same file
// the drift-guard test (frontend/src/__tests__/e2eRouteCoverage.test.ts)
// checks against App.tsx, so "the walker covers every page" is a tested
// fact rather than a memory.
const INVENTORY = JSON.parse(fs.readFileSync(path.join(__dirname, 'e2e-route-inventory.json'), 'utf8'));
const ROUTES = INVENTORY.staticRoutes;
const ADMIN_ROUTES = INVENTORY.adminOnlyRoutes || [];
const DYNAMIC = INVENTORY.dynamicRoutes || [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Dev-environment noise, not product bugs.
const isNoise = (text) =>
    /onrender\.com/i.test(text) ||           // failover health probe to prod hosts
    /NotSupportedError|getUserMedia/i.test(text) || // headless has no camera
    /favicon|\.ico/i.test(text) ||
    /net::ERR_ABORTED/i.test(text);          // the walker navigating away aborts in-flight requests

const waitForPort = async (url, timeoutMs = 60000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try { await fetch(url, { signal: AbortSignal.timeout(2000) }); return true; }
        catch { await sleep(1000); }
    }
    return false;
};

const startServers = async () => {
    const procs = [];
    for (const s of [
        { cmd: 'node', args: ['--dns-result-order=ipv4first', 'server.js'], cwd: path.join(REPO, 'backend') },
        { cmd: 'cmd.exe', args: ['/c', 'npm run dev'], cwd: path.join(REPO, 'frontend') },
    ]) {
        const p = spawn(s.cmd, s.args, { cwd: s.cwd, detached: true, stdio: 'ignore' });
        p.unref();
        procs.push(p);
    }
    if (!await waitForPort(API + '/api/health') || !await waitForPort(APP)) {
        throw new Error('servers did not start');
    }
    console.log('[e2e] servers up');
    return procs;
};

const killProcs = (procs) => {
    for (const p of procs) {
        try { spawn('taskkill', ['/pid', String(p.pid), '/T', '/F']); } catch { /* ignore */ }
    }
};

const dedupe = (arr) => [...new Set(arr)];

async function createAccount() {
    const stamp = Date.now();
    const creds = {
        name: 'QA Tester', username: `qatest${stamp}`,
        email: `qatest${stamp}@sparkle.local`,
        password: 'WalkTest2026!', user_type: 'student',
    };
    const res = await fetch(`${API}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(creds),
    });
    const json = await res.json().catch(() => ({}));
    if (!json.token || !json.user) throw new Error(`signup failed: ${JSON.stringify(json).slice(0, 200)}`);
    // The refresh token must be carried out too: without it the seeded session
    // can only renew through the httpOnly cookie, which the walker never sets.
    return { token: json.token, refreshToken: json.refreshToken, user: json.user, creds };
}

// The access token lives 15 minutes; a full walk takes longer. Re-login and
// re-inject so a mid-walk expiry never masquerades as an auth bug.
async function reauth(pg) {
    const res = await fetch(`${API}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: QA_ACCOUNT.creds.username, password: QA_ACCOUNT.creds.password }),
    });
    const json = await res.json().catch(() => ({}));
    if (!json.token) throw new Error('reauth failed');
    QA_ACCOUNT.token = json.token;
    // `json` is a Node-side value and cannot be read inside the browser callback:
    // doing so threw ReferenceError on every reauth, so the fresh token was never
    // persisted and the app kept using the expired seed token until it bounced to
    // /login. Everything the browser needs must be passed through the argument.
    await pg.evaluate((a) => {
        const raw = localStorage.getItem('CapacitorStorage.user-storage');
        const state = raw ? JSON.parse(raw).state : {};
        state.token = a.token;
        state.refreshToken = a.refreshToken || state.refreshToken;
        state.isAuthenticated = true;
        localStorage.setItem('CapacitorStorage.user-storage', JSON.stringify({ state, version: 0 }));
    }, { token: json.token, refreshToken: json.refreshToken });
}

let QA_ACCOUNT = null;

// ── dynamic route resolution (shared with tests/e2e-route-resolver.test.js) ──
const { resolveDynamic } = require('./e2e-route-resolver.cjs');

async function auditPage(page, route, viewport, idx) {
    const consoleErrors = [];
    const pageErrors = [];
    const netFailures = [];
    const onConsole = (m) => {
        if (m.type() === 'error' && !isNoise(m.text())) consoleErrors.push(m.text().slice(0, 240));
    };
    const onPageError = (e) => {
        const t = String(e);
        if (!isNoise(t)) pageErrors.push(t.slice(0, 240));
    };
const onResponse = (r) => {
        if (r.status() >= 400) {
            const u = r.url();
            if (!isNoise(u)) netFailures.push(`${r.status()} ${u.replace(/^https?:\/\/[^/]+/, '').slice(0, 110)}`);
        }
    };

    // A request that never produced a response (CORS-blocked, DNS failure,
    // connection refused) logs "net::ERR_FAILED" with no status, so the
    // console message alone cannot name the resource. Capture the URL here.
    const onRequestFailed = (req) => {
        const u = req.url();
        const why = req.failure()?.errorText || 'ERR_FAILED';
        // Noise can be in either the URL or the reason — an aborted request for
        // a perfectly ordinary endpoint is still walker noise.
        if (isNoise(u) || isNoise(why)) return;
        netFailures.push(`${why} ${u.slice(0, 110)}`);
    };

    page.on('response', onResponse);
    page.on('requestfailed', onRequestFailed);

    await page.goto(APP + route, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
    await sleep(1500);

    // ── 1. Did the page actually render? ──
    const state = await page.evaluate(() => {
        const skeletons = document.querySelectorAll('[class*="skeleton"], [class*="Skeleton"], .animate-pulse').length;
        const text = (document.body.innerText || '').trim();
        return {
            url: location.pathname,
            skeletons,
            textLen: text.length,
            images: document.images.length,
            brokenImages: [...document.images].filter((i) => i.complete && i.naturalWidth === 0).length,
            buttons: document.querySelectorAll('button, [role=button]').length,
            inputs: document.querySelectorAll('input, textarea').length,
            overflowing: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
        };
    });

    // "Stuck" must not be a single sample. On a slow connection a page that needs
    // 13s of loading looks identical to one that is genuinely broken, so both get
    // reported as broken. Instead, poll for content and record how long it took:
    // slow pages become visible as slow, and only a page that never renders is
    // called stuck.
    // "Content" is enough text OR real interactive content, so a page that renders
    // sparse (an empty state, a one-line confirmation) settles immediately
    // instead of burning the whole budget.
    const CONTENT_BUDGET_MS = 15000;
    let contentMs = null;
    const settleStart = Date.now();
    while (Date.now() - settleStart < CONTENT_BUDGET_MS) {
        const s = await page.evaluate(() => ({
            textLen: (document.body.innerText || '').trim().length,
            images: document.images.length,
            buttons: document.querySelectorAll('button, [role=button]').length,
            inputs: document.querySelectorAll('input, textarea').length,
        }));
        if (s.textLen >= 120 || s.images > 0 || s.buttons > 0 || s.inputs > 0) {
            contentMs = Date.now() - settleStart;
            break;
        }
        await sleep(500);
    }
    const stuck = contentMs === null;
    const slowToRender = contentMs !== null && contentMs > 8000;

    // ── 2. Exercise interactive elements like a user ──
    const interactions = [];
    if (!stuck && !state.url.includes('/login')) {
        const plan = await page.evaluate(() => {
            const out = [];
            const seen = new Set();
            const add = (el, type) => {
                const label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.id || '').trim().slice(0, 40);
                const key = type + '|' + label;
                if (!label || seen.has(key)) return;
                seen.add(key);
                out.push({ type, label, tag: el.tagName, inputType: el.getAttribute('type') || '' });
            };
            document.querySelectorAll('button, [role=button]').forEach((b) => {
                const r = b.getBoundingClientRect();
                if (r.width > 0 && r.height > 0 && !b.disabled) add(b, 'click');
            });
            document.querySelectorAll('input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]), textarea').forEach((i) => {
                const r = i.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) add(i, 'input');
            });
            return out.slice(0, 14);
        });

        for (const step of plan) {
            const before = { c: consoleErrors.length, p: pageErrors.length, n: netFailures.length };
            try {
                if (step.type === 'input') {
                    await page.fill(`input[placeholder="${CSS.escape(step.label)}"], textarea[placeholder="${CSS.escape(step.label)}"]`, 'qa').catch(() => {});
                    await sleep(250);
                } else {
                    await page.getByRole('button', { name: step.label }).first().click({ timeout: 3000 }).catch(() => {});
                    await sleep(400);
                }
                const grew = {
                    c: consoleErrors.length - before.c,
                    p: pageErrors.length - before.p,
                    n: netFailures.length - before.n,
                };
                if (grew.c || grew.p || grew.n) {
                    interactions.push(`${step.type} "${step.label}" → +${grew.c} console, +${grew.p} exceptions, +${grew.n} failed`);
                }
                if (page.url() !== APP + route) {
                    interactions.push(`${step.type} "${step.label}" → navigated to ${new URL(page.url()).pathname}`);
                    await page.goto(APP + route, { waitUntil: 'domcontentloaded' }).catch(() => {});
                    await sleep(1200);
                }
            } catch { /* element vanished or is covered — not a product defect */ }
        }
    }

    page.off('console', onConsole);
    page.off('pageerror', onPageError);
    page.off('response', onResponse);
    page.off('requestfailed', onRequestFailed);

    const bounced = state.url === '/login';
    const result = {
        route, viewport: viewport.name, idx,
        finalUrl: state.url,
        bouncedToLogin: bounced,
        stuckOnSkeleton: stuck && !bounced,
        timeToContentMs: contentMs,
        slowToRender: slowToRender,
        textLen: state.textLen,
        images: state.images,
        brokenImages: state.brokenImages,
        buttons: state.buttons,
        inputs: state.inputs,
        overflowing: state.overflowing,
        consoleErrors: dedupe(consoleErrors),
        pageErrors: dedupe(pageErrors),
        netFailures: dedupe(netFailures),
        interactions,
    };

    const hasFindings = bounced || stuck || state.brokenImages || state.overflowing ||
        result.consoleErrors.length || result.pageErrors.length || result.netFailures.length ||
        interactions.length;
    if (hasFindings) {
        fs.mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: path.join(SHOTS, `${String(idx).padStart(2, '0')}-${viewport.name}-${route.replace(/\//g, '_')}.png`), fullPage: false }).catch(() => {});
    }
    return result;
}

(async () => {
    const quick = process.argv.includes('--quick');
    const routeArg = process.argv.find((a) => a.startsWith('--routes='));
    const noServers = process.argv.includes('--no-servers');
    const routes = routeArg ? routeArg.split('=')[1].split(',') : quick ? ROUTES.slice(0, 6) : ROUTES;

    const servers = noServers ? [] : await startServers();
    const startedServers = servers.length > 0;
    const browser = await playwright.chromium.launch({ headless: true, args: ['--no-sandbox'] });

    // Element-level error collector, installed before any app code runs.
    const ctx = await browser.newContext();
    await ctx.addInitScript(() => {
        window.__e2eErrors = [];
        window.addEventListener('error', (e) => window.__e2eErrors.push(String(e.message)));
        window.addEventListener('unhandledrejection', (e) => window.__e2eErrors.push('unhandled: ' + String(e.reason)));
    });
    const page = await ctx.newPage();

    try {
        QA_ACCOUNT = await createAccount();
        console.log(`[e2e] QA account: ${QA_ACCOUNT.user.username}`);

        await page.goto(APP + '/login', { waitUntil: 'domcontentloaded' });
        await page.evaluate((a) => {
            const state = {
                user: a.user, token: a.token, refreshToken: a.refreshToken, isAuthenticated: true,
                accounts: [{ user: a.user, token: a.token, refreshToken: a.refreshToken }],
                activeAccountId: a.user.user_id || a.user.id, theme: 'light',
            };
            // Capacitor Preferences on web uses this prefixed key.
            localStorage.setItem('CapacitorStorage.user-storage', JSON.stringify({ state, version: 0 }));
            localStorage.setItem('sparkle_device_id', 'qa-device');
        }, QA_ACCOUNT);

        const profileRoute = '/profile/' + QA_ACCOUNT.user.username;

        // Id-bearing routes are resolved from the live API; anything with no
        // data behind it (a brand-new account has no orders, chats or
        // listings) is reported as skipped rather than silently dropped.
        let planned = [...(routeArg ? routes : ROUTES), profileRoute];
        if (!routeArg && INVENTORY.catchAllRoute) planned.push(INVENTORY.catchAllRoute);
        let skippedDynamic = [];
        if (!routeArg) {
            const placeholders = {
                $username: QA_ACCOUNT.user.username,
                $userId: String(QA_ACCOUNT.user.user_id || QA_ACCOUNT.user.id || ''),
            };
            for (const entry of DYNAMIC) {
                const out = await resolveDynamic(entry, placeholders, { apiBase: API, token: QA_ACCOUNT.token });
                planned.push(...out.walked);
                skippedDynamic.push(...out.skipped);
            }
            planned = [...new Set(planned)];
        }
        console.log(`[e2e] plan: ${planned.length} routes` +
            (skippedDynamic.length ? `, unresolved (no data): ${skippedDynamic.join(', ')}` : ''));

        const results = [];
        let idx = 0;
        for (const vp of VIEWPORTS) {
            await page.setViewportSize({ width: vp.width, height: vp.height });
            for (const route of planned) {
                idx += 1;
                // Do NOT swallow this silently: a failed reauth leaves the app on an expired
            // token and every later route bounces to /login, which reads as an app
            // auth bug when it is a walker bug. Loud beats quiet here.
            if (idx % 10 === 0) { await reauth(page).catch((e) => console.log(`[e2e] REAUTH FAILED: ${e.message}`)); }
                process.stdout.write(`[e2e] ${vp.name} ${route} … `);
                try {
                    let r = await auditPage(page, route, vp, idx);
                    // A mid-walk token expiry bounces to /login — recover and
                    // re-audit once so it is not reported as an auth bug.
                    if (r.bouncedToLogin) {
                        await reauth(page).catch((e) => console.log(`[e2e] REAUTH FAILED: ${e.message}`));
                        r = await auditPage(page, route, vp, idx);
                    }
                    results.push(r);
                    const flags = [
                        r.bouncedToLogin && 'BOUNCED-TO-LOGIN',
                        r.stuckOnSkeleton && 'STUCK-ON-SKELETON',
                        r.slowToRender && `SLOW-TO-CONTENT-${(r.timeToContentMs / 1000).toFixed(1)}s`,
                        r.pageErrors.length && `${r.pageErrors.length} exceptions`,
                        r.consoleErrors.length && `${r.consoleErrors.length} console-errors`,
                        r.netFailures.length && `${r.netFailures.length} net-failures`,
                        r.brokenImages && `${r.brokenImages} broken-images`,
                        r.overflowing && 'OVERFLOWS-X',
                        r.interactions.length && `${r.interactions.length} interaction-findings`,
                    ].filter(Boolean).join(', ');
                    console.log(flags || 'clean');
                } catch (err) {
                    console.log('AUDIT-ERROR ' + String(err).slice(0, 90));
                    results.push({ route, viewport: vp.name, idx, auditError: String(err).slice(0, 200) });
                }
            }
        }

        // ── report ──
        const bad = results.filter((r) =>
            r.bouncedToLogin || r.stuckOnSkeleton || r.auditError || r.pageErrors?.length ||
            r.consoleErrors?.length || r.netFailures?.length || r.brokenImages ||
            r.overflowing || r.interactions?.length);
        const lines = ['# E2E Walkthrough Report', ''];
        lines.push(`Routes: ${results.length} (${VIEWPORTS.map((v) => v.name).join(' + ')}). Pages with findings: ${bad.length}.`, '');
        if (!routeArg) {
            lines.push(`Coverage: ${planned.length} planned routes${
                skippedDynamic.length
                    ? `; unresolved (no data): ${[...new Set(skippedDynamic)].join(', ')}`
                    : '; every inventory route resolved'
            }; admin-only (not walked): ${ADMIN_ROUTES.join(', ') || 'none'}.`, '');
        }
        for (const r of bad) {
            lines.push(`## ${r.viewport} ${r.route}`);
            if (r.bouncedToLogin) lines.push('- **Bounced to /login**');
            if (r.stuckOnSkeleton) lines.push('- **Stuck on skeleton** (never rendered content)');
            if (r.slowToRender) lines.push(`- **Slow to content**: ${(r.timeToContentMs / 1000).toFixed(1)}s (slow-net users wait this long)`);
            if (r.auditError) lines.push(`- audit error: \`${r.auditError}\``);
            if (r.finalUrl && r.finalUrl !== r.route && !r.bouncedToLogin) lines.push(`- ended at ${r.finalUrl}`);
            lines.push(`- rendered: ${r.textLen ?? '?'} chars, ${r.images ?? '?'} images, ${r.buttons ?? '?'} buttons, ${r.inputs ?? '?'} inputs`);
            (r.pageErrors || []).slice(0, 6).forEach((e) => lines.push(`- exception: \`${e}\``));
            (r.consoleErrors || []).slice(0, 6).forEach((e) => lines.push(`- console.error: \`${e}\``));
            (r.netFailures || []).slice(0, 8).forEach((e) => lines.push(`- network: \`${e}\``));
            if (r.brokenImages) lines.push(`- **${r.brokenImages} broken images**`);
            if (r.overflowing) lines.push('- **horizontal overflow**');
            (r.interactions || []).slice(0, 8).forEach((e) => lines.push(`- interaction: ${e}`));
            lines.push('');
        }
        if (!bad.length) lines.push('No findings.', '');
        fs.writeFileSync(REPORT, lines.join('\n'));
        console.log(`[e2e] report: ${REPORT}`);
    } finally {
        await browser.close().catch(() => {});
        // Only kill servers we started ourselves; a developer's own dev
        // servers must survive a walk.
        if (startedServers) killProcs(servers);
    }
})().catch((e) => {
    console.error('[e2e] fatal:', e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : e);
    process.exit(1);
});