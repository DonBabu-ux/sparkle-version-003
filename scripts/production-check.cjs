#!/usr/bin/env node
/**
 * Production checklist gate — the runnable half of docs/PRODUCTION_CHECKLIST.md.
 *
 * Two classes of item, mirroring the doc's legend:
 *
 *   GATE   — verifiable here, today, on any machine with `npm ci` installed.
 *            A failure means the tree is broken; the run exits non-zero.
 *   REPORT — release-readiness items that a CI runner cannot prove (no
 *            keystore, no phone, no Play Console, no production database).
 *            They are printed with their evidence but never fail the run, so
 *            a green pipeline still shows what stands between you and ship.
 *
 * Usage:
 *   node scripts/production-check.cjs                        # gate items block
 *   node scripts/production-check.cjs --report-only          # run all, nothing blocks
 *   node scripts/production-check.cjs --readiness-only       # report items only, no builds
 *   CHECK_PROD_BACKEND_SCOPE=all node scripts/production-check.cjs
 *                                                           # include DB suites
 *
 * Wrappers: scripts/production-check.sh (bash) and
 * scripts/production-check.ps1 (PowerShell) call this same file, and
 * package.json exposes it as `check:prod`, so all three entry points run
 * exactly the same checks.
 *
 * Every tool is invoked as `node <path-to-its-js-entry>` rather than through
 * npm or a shell: npm.exe/npm.cmd and apksigner.bat cannot be spawned without
 * a shell on Windows, and a shell mangles paths in checkouts with spaces.
 */
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const frontend = path.join(root, 'frontend');

const REPORT_ONLY =
  process.argv.includes('--report-only') || process.env.CHECK_PROD_REPORT_ONLY === '1';
const READINESS_ONLY =
  process.argv.includes('--readiness-only') || process.env.CHECK_PROD_READINESS_ONLY === '1';
const BACKEND_SCOPE = process.env.CHECK_PROD_BACKEND_SCOPE || 'pure';

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
};

// ── output helpers ───────────────────────────────────────────────────────────

const MAX_PRINTED_LINES = 200;

function indent(text, prefix = '    ') {
  const lines = String(text || '').split(/\r?\n/);
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  if (lines.length <= MAX_PRINTED_LINES) {
    return lines.map((l) => prefix + l).join('\n');
  }
  const kept = lines.slice(lines.length - MAX_PRINTED_LINES);
  return `${prefix}${C.dim}… ${lines.length - kept.length} earlier line(s) hidden …${C.reset}\n` +
    kept.map((l) => prefix + l).join('\n');
}

function tail(text, n) {
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim() !== '');
  return lines.slice(-n).join('\n');
}

/** Strip ANSI colour codes so tool output can be pattern-matched. */
function plain(text) {
  return String(text || '').replace(/\x1b\[[0-9;]*m/g, '');
}

/** Run a JS tool entry point with no shell: `node <script> <args...>`. */
function runTool(script, args, cwd, timeoutMs, env) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd,
    timeout: timeoutMs,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: env ? { ...process.env, ...env } : process.env,
  });
}

function walkFiles(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

// ── item registry ────────────────────────────────────────────────────────────

const results = [];

function record(item) {
  results.push(item);
  const color =
    item.status === 'PASS' ? C.green : item.status === 'FAIL' ? C.red : C.yellow;
  console.log(
    `[${String(results.length).padStart(2)}] ${color}${item.status.padEnd(7)}${C.reset} ` +
    `${C.dim}(${item.class === 'gate' ? 'gate' : 'report'})${C.reset} ${item.title}`
  );
  console.log(`         ${C.dim}${item.detail}${C.reset}`);
  if (item.output) console.log(item.output);
  console.log('');
}

function check(title, cls, fn) {
  console.log(`\n${C.cyan}── ${title}${C.reset}`);
  let out;
  try {
    out = fn();
  } catch (e) {
    record({ title, class: cls, status: 'FAIL', detail: `threw: ${e.message}` });
    return;
  }
  record({ title, class: cls, status: 'FAIL', detail: 'check returned nothing', ...out });
}

// ── GATE items ───────────────────────────────────────────────────────────────

function gateTypecheck() {
  const r = runTool(
    path.join(frontend, 'node_modules', 'typescript', 'bin', 'tsc'),
    ['-p', 'tsconfig.app.json', '--noEmit'], frontend, 600000);
  const errors = (r.stdout || '').split(/\r?\n/).filter((l) => /error TS\d+/.test(l)).length;
  return {
    status: r.status === 0 ? 'PASS' : 'FAIL',
    detail:
      r.status === 0
        ? 'tsc -p tsconfig.app.json --noEmit — 0 errors'
        : `tsc exited ${r.status}${r.error ? ` (${r.error.code})` : ''}; ${errors} error line(s)`,
    output: r.status === 0 ? null : indent(tail(r.stdout, 60)),
  };
}

function gateLint() {
  const r = runTool(
    path.join(frontend, 'node_modules', 'eslint', 'bin', 'eslint.js'),
    ['.'], frontend, 600000);
  const summary = /(\d+)\s+problems?\s*\((\d+)\s+errors?,\s*(\d+)\s+warnings?\)/.exec(plain(r.stdout));
  const errors = summary ? Number(summary[2]) : null;
  const warnings = summary ? Number(summary[3]) : null;
  return {
    status: r.status === 0 && (errors === null || errors === 0) ? 'PASS' : 'FAIL',
    detail: summary
      ? `eslint . — ${errors} errors, ${warnings} warnings (doc claims 0 errors / 1057 warnings)`
      : `eslint exited ${r.status}${r.error ? ` (${r.error.code})` : ''} and printed no problems summary`,
    output: r.status === 0 ? null : indent(tail(r.stdout, 60)),
  };
}

function gateBackendTests() {
  const r = runTool(path.join('scripts', 'run-backend-tests.cjs'), [], root, 900000, {
    BACKEND_TEST_SCOPE: BACKEND_SCOPE,
  });
  const m = /pass\s+(\d+)/.exec(plain(r.stdout));
  const f = /fail\s+(\d+)/.exec(plain(r.stdout));
  const failed = f ? Number(f[1]) : null;
  return {
    status: r.status === 0 && (failed === null || failed === 0) ? 'PASS' : 'FAIL',
    detail: `npm test (BACKEND_TEST_SCOPE=${BACKEND_SCOPE}) — ${
      m ? `${m[1]} passed` : 'no pass count parsed'
    }${failed ? `, ${failed} FAILED` : ', 0 failed'}${
      BACKEND_SCOPE === 'pure' ? ' (DB suites skipped — set CHECK_PROD_BACKEND_SCOPE=all)' : ''}`,
    output: r.status === 0 ? null : indent(tail(r.stdout, 60)),
  };
}

function gateFrontendTests() {
  const r = runTool(
    path.join(frontend, 'node_modules', 'vitest', 'vitest.mjs'),
    ['run'], frontend, 900000);
  const m = /Tests\s+(\d+)\s+passed/.exec(plain(r.stdout));
  const f = /Tests\s+(\d+)\s+failed/.exec(plain(r.stdout));
  const files = /Test Files\s+(\d+)\s+passed/.exec(plain(r.stdout));
  return {
    status: r.status === 0 && !f ? 'PASS' : 'FAIL',
    detail: `npx vitest run — ${m ? `${m[1]} passed` : 'no pass count parsed'}${
      files ? ` across ${files[1]} file(s)` : ''
    }${f ? `, ${f[1]} FAILED` : ', 0 failed'} (doc claims 1094/1094)`,
    output: r.status === 0 ? null : indent(tail(r.stdout, 60)),
  };
}

function gateWebBuild() {
  // `npm run build` in frontend is `prebuild` (verifyRelease.cjs) + vite build;
  // running both steps directly keeps that contract without a shell.
  const pre = runTool(path.join(frontend, 'scripts', 'verifyRelease.cjs'), [], frontend, 120000);
  if (pre.status !== 0) {
    return {
      status: 'FAIL',
      detail: 'prebuild verifyRelease.cjs rejected the API URL configuration',
      output: indent(tail(pre.stdout + '\n' + pre.stderr, 40)),
    };
  }
  const r = runTool(
    path.join(frontend, 'node_modules', 'vite', 'bin', 'vite.js'),
    ['build'], frontend, 900000);
  // The entry chunk is by far the largest emitted chunk; two files match
  // "index-*.js" (a small entry shim and the real 1.8 MB one), so pick the max.
  const chunkRe = /([\w./-]+\.js)\s+([\d.,]+)\s*kB[^\n]*?gzip:\s+([\d.,]+)\s*kB/g;
  let entry = null;
  for (const m of plain(r.stdout).matchAll(chunkRe)) {
    const raw = parseFloat(m[2].replace(/,/g, ''));
    if (!entry || raw > entry.raw) entry = { name: m[1], raw, gzip: m[3] };
  }
  return {
    status: r.status === 0 && /built in/.test(plain(r.stdout)) ? 'PASS' : 'FAIL',
    detail: `npm run build (vite build + release-URL precheck) — ${
      entry ? `largest chunk ${entry.name} ${entry.raw.toLocaleString('en-US')} kB raw / ${entry.gzip} kB gzip` : 'no chunk lines parsed'
    } (doc claims ~1,866 kB / ~510 kB)`,
    output: r.status === 0 ? null : indent(tail(r.stdout, 60)),
  };
}

function gateApkBundlePwaGuard() {
  const r = runTool(path.join(frontend, 'scripts', 'buildForApk.cjs'), [], frontend, 900000);
  const guardOk = /\[BUILD CHECK\] No service-worker\/PWA artifacts in dist/.test(r.stdout || '');
  return {
    status: r.status === 0 && guardOk ? 'PASS' : 'FAIL',
    detail: guardOk
      ? 'buildForApk.cjs — vite build (VITE_PWA_DISABLE) + "No service-worker/PWA artifacts in dist."'
      : `buildForApk exited ${r.status}${r.error ? ` (${r.error.code})` : ''}; PWA guard ${guardOk ? 'ok' : 'DID NOT CONFIRM'}`,
    output: r.status === 0 ? null : indent(tail(r.stdout, 60)),
  };
}

const SECRET_PATTERNS = [
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['stripe-style secret (sk-…20+)', /\bsk-[A-Za-z0-9]{20,}/],
  ['otakit token (otakit_sk_…)', /otakit_sk_[A-Za-z0-9]/],
  ['AWS access key (AKIA…)', /\bAKIA[0-9A-Z]{16}/],
  ['Slack token (xox…)', /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
];

function gateSecretScan() {
  const dist = path.join(frontend, 'dist');
  if (!fs.existsSync(dist)) {
    return { status: 'FAIL', detail: 'frontend/dist does not exist — run the build items first' };
  }
  const hits = [];
  const files = walkFiles(dist);
  for (const file of files) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const [name, re] of SECRET_PATTERNS) {
      if (re.test(text)) hits.push(`${path.relative(root, file)} — ${name}`);
    }
  }
  return {
    status: hits.length === 0 ? 'PASS' : 'FAIL',
    detail:
      hits.length === 0
        ? `scanned ${files.length} file(s) in frontend/dist — no secret patterns`
        : `${hits.length} potential secret(s) in the shipped bundle`,
    output: hits.length ? indent(hits.join('\n')) : null,
  };
}

function gateCapacitorConfig() {
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8'));
  const ok = cfg.server && cfg.server.cleartext === false && cfg.server.androidScheme === 'https';
  return {
    status: ok ? 'PASS' : 'FAIL',
    detail: `capacitor.config.json — cleartext=${cfg.server && cfg.server.cleartext}, androidScheme=${cfg.server && cfg.server.androidScheme}`,
  };
}

function gateManifestCleartext() {
  const manifest = fs.readFileSync(
    path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
  const setsFalse = /android:usesCleartextTraffic="false"/.test(manifest);
  const setsTrue = /android:usesCleartextTraffic="true"/.test(manifest);
  const netSec = fs.existsSync(
    path.join(root, 'android', 'app', 'src', 'main', 'res', 'xml', 'network_security_config.xml'));
  return {
    status: setsFalse && !setsTrue && !netSec ? 'PASS' : 'FAIL',
    detail: `AndroidManifest.xml — usesCleartextTraffic="false" present: ${setsFalse}, ="true" present: ${setsTrue}, network_security_config.xml: ${netSec}`,
  };
}

function gateCordovaArtifacts() {
  const assets = path.join(root, 'android', 'app', 'src', 'main', 'assets', 'public');
  const problems = [];
  for (const f of ['cordova.js', 'cordova_plugins.js']) {
    const p = path.join(assets, f);
    if (!fs.existsSync(p)) problems.push(`${f} missing`);
    else if (fs.statSync(p).size !== 0) problems.push(`${f} is ${fs.statSync(p).size} bytes, expected 0`);
  }
  // Search code dirs only — docs and this script may legitimately name the
  // files; a reference in shipped or server code is what matters.
  const codeDirs = [
    path.join(frontend, 'src'),
    path.join(root, 'backend', 'src'),
    path.join(root, 'android', 'app', 'src', 'main', 'java'),
    path.join(root, 'android', 'app', 'src', 'main', 'assets'),
  ];
  const codeExt = /\.(ts|tsx|js|cjs|mjs|java|json|html)$/;
  const refs = [];
  for (const dir of codeDirs) {
    for (const file of walkFiles(dir)) {
      if (!codeExt.test(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      if (/cordova\.js|cordova_plugins\.js/.test(text)) refs.push(path.relative(root, file));
    }
  }
  const ok = problems.length === 0 && refs.length === 0;
  return {
    status: ok ? 'PASS' : 'FAIL',
    detail: ok
      ? 'cordova.js / cordova_plugins.js are 0-byte and unreferenced in code (Capacitor project)'
      : `${problems.join('; ')}${refs.length ? ` referenced by: ${refs.join(', ')}` : ''}`,
  };
}

function gateVersionCodeWiring() {
  const gradle = fs.readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8');
  const release = fs.readFileSync(path.join(root, '.github', 'workflows', 'release.yml'), 'utf8');
  const propWired =
    /VERSION_CODE/.test(gradle) && /project\.hasProperty\(['"]VERSION_CODE['"]\)/.test(gradle);
  const ciWired = /ORG_GRADLE_VERSION_CODE:\s*\$\{\{\s*github\.run_number\s*\}\}/.test(release);
  return {
    status: propWired && ciWired ? 'PASS' : 'FAIL',
    detail: `versionCode — build.gradle honours -PVERSION_CODE: ${propWired}; release.yml passes github.run_number: ${ciWired}; local counter android/version.properties present: ${
      fs.existsSync(path.join(root, 'android', 'version.properties'))
    } (git-ignored, so still machine-local)`,
  };
}

// ── REPORT items (release readiness; never fail the run) ─────────────────────

function reportAab() {
  const release = fs.readFileSync(path.join(root, '.github', 'workflows', 'release.yml'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const npmScript = Object.keys(pkg.scripts || {}).some((s) => /bundle/i.test(s));
  const builds = /app:bundleRelease/.test(release);
  const verifies = /apksigner|jarsigner/.test(release);
  const publishes = /sparkle\.aab/.test(release);
  return {
    status: builds && verifies && publishes ? 'PASS' : 'FAIL',
    detail: `release.yml builds app:bundleRelease: ${builds}, verifies the signature: ${verifies}, publishes sparkle.aab: ${publishes}; bundleRelease npm script: ${npmScript} (Play enrolment still outstanding)`,
  };
}

function reportKeystore() {
  const rel = path.relative(root, path.join(root, 'android', 'app', 'sparkle-release.jks'));
  const jks = path.join(root, rel);
  const exists = fs.existsSync(jks);
  const ignored = exists
    ? spawnSync('git', ['check-ignore', '-q', rel], { cwd: root }).status === 0
    : false;
  const tracked = exists
    ? spawnSync('git', ['ls-files', '--error-unmatch', rel], { cwd: root }).status === 0
    : false;
  return {
    status: exists && ignored && !tracked ? 'PASS' : exists && tracked ? 'FAIL' : 'BLOCKED',
    detail: exists
      ? `sparkle-release.jks present (${fs.statSync(jks).size} bytes), git-ignored: ${ignored}, tracked by git: ${tracked}`
      : 'sparkle-release.jks not on this machine — build with -PSTORE_PASSWORD on a machine that has it',
  };
}

function reportPlayAppSigning() {
  return {
    status: 'BLOCKED',
    detail: 'Google Play App Signing enrolment cannot be verified from the repo — a Play Console action; keystore loss = the app can never be updated',
  };
}

function reportR8KeepRules() {
  const rulesPath = path.join(root, 'android', 'app', 'proguard-rules.pro');
  if (!fs.existsSync(rulesPath)) {
    return { status: 'FAIL', detail: 'proguard-rules.pro missing' };
  }
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const keepRules = (rules.match(/-keep/g) || []).length;
  const unkept = [];
  for (const file of walkFiles(path.join(root, 'android', 'app', 'src', 'main', 'java'))) {
    if (!file.endsWith('.java')) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (/@JavascriptInterface/.test(text)) unkept.push(`${path.relative(root, file)} (@JavascriptInterface)`);
    if (/com\.google\.gson/.test(text)) unkept.push(`${path.relative(root, file)} (Gson models)`);
  }
  const kept = /SparkleIntelligenceSyncWorker/.test(rules) && /SparkleIntelligencePlugin/.test(rules);
  return {
    status: keepRules > 0 && unkept.length === 0 && kept ? 'PASS' : 'FAIL',
    detail: `proguard-rules.pro — ${keepRules} -keep rule(s), reflection-instantiated classes kept: ${kept}, unguarded @JavascriptInterface/Gson users: ${
      unkept.length || 'none'
    }. Config side only: the release build on a device is still unproven`,
    output: unkept.length ? indent(unkept.join('\n')) : null,
  };
}

function reportCrashReporting() {
  const gradle = fs.readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8');
  const nativeSdk = /firebase-crashlytics/.test(gradle);
  const bridge = fs.existsSync(path.join(root, 'android', 'app', 'src', 'main', 'java',
    'com', 'sparkleapp', 'plugins', 'SparkleDiagnosticsPlugin.java'));
  const callSites = [];
  for (const file of walkFiles(path.join(frontend, 'src'))) {
    if (!/\.(ts|tsx|js)$/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (/SparkleDiagnostics|recordNonFatal/.test(text)) callSites.push(path.relative(root, file));
  }
  return {
    status: nativeSdk && bridge && callSites.length > 0 ? 'PASS' : 'FAIL',
    detail: `native Crashlytics dependency: ${nativeSdk}; SparkleDiagnosticsPlugin bridge: ${bridge}; JS call sites: ${
      callSites.length
    }${callSites.length ? ` (${callSites.join(', ')})` : ' — SPA crashes still reach nobody'}`,
  };
}

function reportAnalytics() {
  const found = [];
  for (const p of ['package.json', 'frontend/package.json']) {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
    for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
      if (/sentry|crashlytics|amplitude|mixpanel|posthog|datadog|bugsnag|logrocket|analytics/i.test(dep)) {
        found.push(dep);
      }
    }
  }
  return {
    status: found.length > 0 ? 'PASS' : 'FAIL',
    detail: found.length
      ? `analytics/crash dependency present: ${found.join(', ')}`
      : 'no analytics dependency in root or frontend package.json — retention and post-launch regressions cannot be measured',
  };
}

function reportReleaseApkSigned() {
  const apks = walkFiles(path.join(root, 'android', 'app', 'build', 'outputs'))
    .filter((f) => f.endsWith('.apk'));
  if (apks.length === 0) {
    return {
      status: 'BLOCKED',
      detail: 'no APK in android/app/build/outputs on this machine — build with npm run build:apk(:release), then re-run',
    };
  }
  const sdkRoots = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk')].filter(Boolean);
  let apksigner = null;
  for (const sdk of sdkRoots) {
    const bt = path.join(sdk, 'build-tools');
    if (!fs.existsSync(bt)) continue;
    for (const v of fs.readdirSync(bt).sort().reverse()) {
      for (const name of ['apksigner', 'apksigner.bat']) {
        const p = path.join(bt, v, name);
        if (fs.existsSync(p)) { apksigner = p; break; }
      }
      if (apksigner) break;
    }
    if (apksigner) break;
  }
  if (!apksigner) {
    return { status: 'BLOCKED', detail: `apksigner not found under ${sdkRoots.join(', ')} — signature unverified` };
  }
  const lines = [];
  let allOk = true;
  for (const apk of apks) {
    const rel = path.relative(root, apk);
    // apksigner.bat needs a shell on Windows; quote the paths so a checkout
    // with spaces survives.
    const r = spawnSync(`"${apksigner}" verify --print-certs "${apk}"`, {
      shell: true, encoding: 'utf8', timeout: 180000,
    });
    const dn = /certificate DN:\s*(.+)/.exec(r.stdout || '');
    const isDebug = /CN=Android Debug/.test(r.stdout || '');
    const releaseApk = /release/i.test(rel);
    const ok = r.status === 0 && (!releaseApk || !isDebug);
    if (!ok) allOk = false;
    lines.push(`${rel} — ${r.status === 0 ? 'verified' : 'VERIFY FAILED'}${
      dn ? `, signer: ${dn[1].trim()}` : ''
    }${isDebug ? ' (DEBUG-SIGNED)' : ''}`);
  }
  return {
    status: allOk ? 'PASS' : 'FAIL',
    detail: 'apksigner verify --print-certs on every APK in android/app/build/outputs',
    output: indent(lines.join('\n')),
  };
}

function reportDeviceInstall() {
  return {
    status: 'BLOCKED',
    detail: 'the release APK has never been installed or smoke-tested on a real phone — runbook: docs/device-smoke-test.md',
  };
}

function reportDbInstability() {
  return {
    status: 'BLOCKED',
    detail: 'remote DB ETIMEDOUT/ECONNRESET transient 500s — no root cause on record; needs the DB host\u2019s metrics, not the repo',
  };
}

function reportMarketplaceTableMigrations() {
  const files = walkFiles(path.join(root, 'backend', 'migrations')).filter((f) => /\.(sql|js)$/.test(f));
  const versioned = files.filter((f) => {
    const text = fs.readFileSync(f, 'utf8');
    return /marketplace_search_history|marketplace_notifications/.test(text);
  });
  const init = fs.readFileSync(path.join(root, 'backend', 'utils', 'database', 'init.js'), 'utf8');
  const runtime = /marketplace_search_history/.test(init) && /marketplace_notifications/.test(init);
  return {
    status: 'BLOCKED',
    detail: `no versioned migration for marketplace_search_history / marketplace_notifications (${versioned.length} migration file(s) mention them); created at runtime by backend/utils/database/init.js: ${runtime} — confirm production ran that init, which needs DB access`,
  };
}

// ── run ──────────────────────────────────────────────────────────────────────

function main() {
  const date = new Date().toISOString().slice(0, 10);
  console.log(`${C.bold}Sparkle production checklist — ${date}${C.reset}`);
  console.log(`${C.dim}mirrors docs/PRODUCTION_CHECKLIST.md · gate items must pass; report items are release readiness${C.reset}`);
  if (REPORT_ONLY) {
    console.log(`${C.yellow}--report-only: no item can fail this run${C.reset}`);
  }

  if (READINESS_ONLY) {
    console.log(`${C.yellow}--readiness-only: gate items are not run (see the prod-check job); release readiness below${C.reset}`);
  } else {
    check('Frontend typecheck', 'gate', gateTypecheck);
    check('Frontend lint', 'gate', gateLint);
    check('Backend tests', 'gate', gateBackendTests);
    check('Frontend tests', 'gate', gateFrontendTests);
    check('Web production build', 'gate', gateWebBuild);
    check('APK web bundle + PWA guard', 'gate', gateApkBundlePwaGuard);
    check('Shipped-bundle secret scan', 'gate', gateSecretScan);
    check('Capacitor cleartext config', 'gate', gateCapacitorConfig);
    check('AndroidManifest cleartext', 'gate', gateManifestCleartext);
    check('Cordova artifacts', 'gate', gateCordovaArtifacts);
    check('versionCode wiring', 'gate', gateVersionCodeWiring);
  }

  console.log(`\n${C.cyan}── Release readiness (reported, never fails CI)${C.reset}\n`);
  check('Android App Bundle produced by release.yml', 'report', reportAab);
  check('Release keystore present and untracked', 'report', reportKeystore);
  check('Google Play App Signing enrolment', 'report', reportPlayAppSigning);
  check('R8 -keep rules (config side)', 'report', reportR8KeepRules);
  check('Crash reporting wired into the JS layer', 'report', reportCrashReporting);
  check('Analytics dependency', 'report', reportAnalytics);
  check('Release APK signature', 'report', reportReleaseApkSigned);
  check('Release APK installed on a device', 'report', reportDeviceInstall);
  check('Remote DB instability', 'report', reportDbInstability);
  check('marketplace table migrations', 'report', reportMarketplaceTableMigrations);

  const gateItems = results.filter((r) => r.class === 'gate');
  const reportItems = results.filter((r) => r.class === 'report');
  const gateFailed = gateItems.filter((r) => r.status === 'FAIL');
  const reportFailed = reportItems.filter((r) => r.status === 'FAIL');
  const reportBlocked = reportItems.filter((r) => r.status === 'BLOCKED');

  console.log(`${C.bold}Summary${C.reset}`);
  if (READINESS_ONLY) {
    console.log(`  gate:    ${C.dim}not run (--readiness-only)${C.reset}`);
  } else {
  console.log(
    `  gate:    ${gateItems.length - gateFailed.length}/${gateItems.length} pass` +
      (gateFailed.length
        ? `${C.red} — FAILED: ${gateFailed.map((r) => r.title).join(', ')}${C.reset}`
        : ` ${C.green}— green${C.reset}`)
  );
  }
  console.log(
    `  report:  ${reportItems.length - reportFailed.length - reportBlocked.length}/${reportItems.length} pass` +
      (reportFailed.length ? `, ${C.red}${reportFailed.length} failing${C.reset}` : '') +
      (reportBlocked.length ? `, ${C.yellow}${reportBlocked.length} blocked (manual)${C.reset}` : '')
  );
  if (reportFailed.length || reportBlocked.length) {
    console.log(`\n  ${C.yellow}Release blockers outstanding (do not ship):${C.reset}`);
    for (const r of [...reportFailed, ...reportBlocked]) {
      console.log(`    - ${r.title} — ${r.status}`);
    }
  }

  if (REPORT_ONLY || READINESS_ONLY) {
    console.log(`\n${C.dim}${REPORT_ONLY ? 'report-only' : 'readiness-only'} mode: exiting 0 regardless of findings.${C.reset}`);
    return 0;
  }
  if (gateFailed.length) {
    console.log(`\n${C.red}GATE FAILED — ${gateFailed.length} blocking item(s).${C.reset}`);
    return 1;
  }
  console.log(`\n${C.green}GATE PASSED.${C.reset} Release-readiness items above are reported, not gating.`);
  return 0;
}

process.exit(main());