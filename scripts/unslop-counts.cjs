#!/usr/bin/env node
// Where the tastecheck complaints actually land. Reads a detector `--json` scan
// (default: the committed baseline) and prints findings per rule, the files
// each rule concentrates in, and the per-area totals, so a treatment phase can
// be ordered by leverage instead of by vibes. Pure stdout, no dependencies.
//
//   node scripts/unslop-counts.cjs                          # whole baseline
//   node scripts/unslop-counts.cjs --area frontend/src      # one area
//   node scripts/unslop-counts.cjs --rule sparkle-icon      # every file + line
//   node scripts/unslop-counts.cjs --top 20                 # longer file lists
//
// The path may also come from UNSLOP_JSON; a bad override is an error rather
// than a silent fallback, exactly as tastecheck-gate.cjs treats TASTECHECK_CLI.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_INPUT = path.join(ROOT, '.tastecheck', 'unslop-baseline.json');

const USAGE = `usage: unslop-counts.cjs [scan.json] [--area <prefix>] [--rule <id>] [--top <n>]

  scan.json     a detector --json file (default: .tastecheck/unslop-baseline.json
                in this repo, or $UNSLOP_JSON)
  --area PREFIX only count findings under PREFIX, e.g. frontend/src or backend
  --rule ID     detail mode: every file and line for one rule, and stop
  --top N       files listed per rule (default 10)
`;

// The detector writes the host's path separators; the map, the phases and the
// commits speak POSIX paths, so every path is normalised on the way in.
const norm = (p) => String(p).replace(/\\/g, '/');

// The per-area rollup, ordered as the map presents it: the source areas, the
// tests, then the two areas that regenerate from frontend/src.
const AREAS = [
  ['frontend/src/', 'frontend/src'],
  ['frontend/public/', 'frontend/public'],
  ['backend/', 'backend'],
  ['scripts/', 'scripts'],
  ['tests/', 'tests'],
  ['android/app/src/main/assets/', 'android bundle (built)'],
  ['android/', 'android native'],
];
const UNKNOWN_AREA = 'other (repo root)';

function areaOf(file) {
  for (const [prefix, label] of AREAS) {
    if (file.startsWith(prefix)) return label;
  }
  return UNKNOWN_AREA;
}

function parseIntArg(name, value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) {
    process.stderr.write(`unslop-counts: --${name} wants a whole number above 0, got "${value}"\n`);
    process.exit(2);
  }
  return n;
}

function parseArgs(argv) {
  const opts = { input: null, area: null, rule: null, top: 10 };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      process.stdout.write(USAGE);
      process.exit(0);
    } else if (arg === '--area' || arg === '--rule' || arg === '--top') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) {
        process.stderr.write(`unslop-counts: ${arg} needs a value\n${USAGE}`);
        process.exit(2);
      }
      if (arg === '--area') opts.area = `${norm(value).replace(/\/+$/, '')}/`;
      else if (arg === '--rule') opts.rule = value;
      else opts.top = parseIntArg('top', value);
    } else if (arg.startsWith('--')) {
      process.stderr.write(`unslop-counts: unknown option ${arg}\n${USAGE}`);
      process.exit(2);
    } else {
      positional.push(arg);
    }
  }
  if (positional.length > 1) {
    process.stderr.write(`unslop-counts: one scan file at a time, got ${positional.length}\n${USAGE}`);
    process.exit(2);
  }
  opts.input = positional[0] || process.env.UNSLOP_JSON || DEFAULT_INPUT;
  return opts;
}

function loadScan(input) {
  let raw;
  try {
    raw = fs.readFileSync(input, 'utf8');
  } catch (err) {
    process.stderr.write(`unslop-counts: cannot read ${input}: ${err.message}\n`);
    process.exit(1);
  }
  let scan;
  try {
    scan = JSON.parse(raw);
  } catch (err) {
    process.stderr.write(`unslop-counts: ${input} is not JSON: ${err.message}\n`);
    process.exit(1);
  }
  if (!scan || typeof scan !== 'object' || !Array.isArray(scan.findings)) {
    process.stderr.write(
      `unslop-counts: ${input} is not a detector --json scan. Expected the keys ` +
        'version, filesScanned, unreadable, skipped and findings[]; run the ' +
        'detector with --json to make one.\n'
    );
    process.exit(1);
  }
  for (let i = 0; i < scan.findings.length; i++) {
    const f = scan.findings[i];
    if (!f || typeof f.rule !== 'string' || typeof f.file !== 'string' || f.line === undefined) {
      process.stderr.write(
        `unslop-counts: ${input} finding ${i} has no rule, file or line — ` +
          'this does not look like the detector\'s --json shape.\n'
      );
      process.exit(1);
    }
  }
  return scan;
}

// One row per rule: the count, the severity split, how many files hold it, and
// how top-heavy those files are. The concentration numbers are the evidence the
// treatment unit is chosen from.
function tally(findings) {
  const rules = new Map();
  for (const f of findings) {
    const file = norm(f.file);
    let rule = rules.get(f.rule);
    if (!rule) {
      rule = {
        rule: f.rule,
        family: f.family || '?',
        noticeable: 0,
        minor: 0,
        others: 0,
        total: 0,
        files: new Map(),
      };
      rules.set(f.rule, rule);
    }
    rule.total++;
    if (f.severity === 'noticeable') rule.noticeable++;
    else if (f.severity === 'minor') rule.minor++;
    else rule.others++;
    rule.files.set(file, (rule.files.get(file) || 0) + 1);
  }
  return [...rules.values()]
    .map((r) => {
      const files = [...r.files.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      const share = (n) => files.slice(0, n).reduce((sum, e) => sum + e[1], 0) / r.total;
      return { ...r, files, fileCount: files.length, top1: share(1), top3: share(3), top5: share(5) };
    })
    .sort((a, b) => b.total - a.total || a.rule.localeCompare(b.rule));
}

function padLeft(value, width) {
  const s = String(value);
  return s.length >= width ? s : ' '.repeat(width - s.length) + s;
}

function padRight(value, width) {
  const s = String(value);
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

function numbers(n) {
  return n.toLocaleString('en-US');
}

function percent(share) {
  if (share > 0 && share < 0.01) return `${(share * 100).toFixed(1)}%`;
  return `${(share * 100).toFixed(0)}%`;
}

function plural(n, word) {
  return `${numbers(n)} ${word}${n === 1 ? '' : 's'}`;
}

const opts = parseArgs(process.argv.slice(2));
const scan = loadScan(opts.input);
const all = scan.findings;

// The area rollup is always over the whole scan, scoped or not: it is the line
// that has to add back up to the baseline, so a scope must not be able to hide it.
const byArea = new Map();
for (const f of all) {
  const area = areaOf(norm(f.file));
  byArea.set(area, (byArea.get(area) || 0) + 1);
}
const areaFiles = new Map();
for (const f of all) {
  const area = areaOf(norm(f.file));
  if (!areaFiles.has(area)) areaFiles.set(area, new Set());
  areaFiles.get(area).add(norm(f.file));
}

const scoped = opts.area ? all.filter((f) => norm(f.file).startsWith(opts.area)) : all;
const rows = tally(scoped);
const severities = { noticeable: 0, minor: 0 };
for (const f of all) severities[f.severity] = (severities[f.severity] || 0) + 1;

let out = '';
out += `tastecheck counts — ${opts.input}\n`;
out += `scan: version ${scan.version}, ${numbers(scan.filesScanned || 0)} files scanned, ` +
  `${(scan.skipped || []).length} skipped, ${(scan.unreadable || []).length} unreadable, ` +
  `${numbers(all.length)} findings (${numbers(severities.noticeable || 0)} noticeable / ` +
  `${numbers(severities.minor || 0)} minor)\n`;
if ((scan.skipped || []).length) out += `skipped: ${scan.skipped.map(norm).join(', ')}\n`;
if ((scan.unreadable || []).length) out += `unreadable: ${scan.unreadable.map(norm).join(', ')}\n`;
if (opts.area) {
  const files = new Set(scoped.map((f) => norm(f.file)));
  out += `scope: ${opts.area} — ${numbers(scoped.length)} findings in ${numbers(files.size)} files\n`;
}

if (opts.rule) {
  const rule = rows.find((r) => r.rule === opts.rule);
  if (!rule) {
    process.stderr.write(
      `unslop-counts: rule "${opts.rule}" has no findings in this scope. ` +
        `${rows.length} rules do: ${rows.map((r) => r.rule).join(', ')}\n`
    );
    process.exit(1);
  }
  out += `\n${rule.rule} — ${rule.family}: ${plural(rule.total, 'finding')} in ` +
    `${plural(rule.fileCount, 'file')} (${numbers(rule.noticeable)} noticeable / ` +
    `${numbers(rule.minor)} minor), top file ${percent(rule.top1)}, top 5 files ${percent(rule.top5)}\n`;
  const byFile = new Map();
  for (const f of scoped) {
    if (f.rule !== opts.rule) continue;
    const file = norm(f.file);
    if (!byFile.has(file)) byFile.set(file, []);
    byFile.get(file).push(f.line);
  }
  const ordered = [...byFile.entries()].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])
  );
  for (const [file, lines] of ordered) {
    out += `${padLeft(lines.length, 5)}  ${file}\n         lines ${lines.sort((a, b) => a - b).join(', ')}\n`;
  }
  process.stdout.write(out);
  process.exit(0);
}

out += `\nfindings per rule, descending (scope: ${opts.area || 'the whole scan'})\n`;
out += `${padRight('rule', 24)}${padRight('family', 17)}${padLeft('notice.', 8)}${padLeft('minor', 7)}` +
  `${padLeft('total', 7)}${padLeft('files', 7)}  top file\n`;
for (const r of rows) {
  const top = r.files[0];
  out += `${padRight(r.rule, 24)}${padRight(r.family, 17)}${padLeft(r.noticeable, 8)}` +
    `${padLeft(r.minor + (r.others ? `+${r.others}` : ''), 7)}${padLeft(numbers(r.total), 7)}` +
    `${padLeft(r.fileCount, 7)}  ${top[0]} (${top[1]}, ${percent(top[1] / r.total)})\n`;
}
const totals = rows.reduce(
  (sum, r) => ({
    noticeable: sum.noticeable + r.noticeable,
    minor: sum.minor + r.minor,
    others: sum.others + r.others,
    total: sum.total + r.total,
  }),
  { noticeable: 0, minor: 0, others: 0, total: 0 }
);
out += `${padRight(`${rows.length} rules`, 24)}${padRight('', 17)}${padLeft(totals.noticeable, 8)}` +
  `${padLeft(totals.minor + (totals.others ? `+${totals.others}` : ''), 7)}` +
  `${padLeft(numbers(totals.total), 7)}\n`;

// The same files seen rule by rule: a phase that files first instead of rules
// first retires several rules in one commit.
const perFile = new Map();
for (const f of scoped) {
  const file = norm(f.file);
  if (!perFile.has(file)) perFile.set(file, { count: 0, rules: new Set() });
  const entry = perFile.get(file);
  entry.count++;
  entry.rules.add(f.rule);
}
const hotFiles = [...perFile.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
if (hotFiles.length) {
  const hot = hotFiles.slice(0, 15);
  out += `\nhot files — the top ${hot.length} of ${numbers(hotFiles.length)} files in scope hold ` +
    `${percent(hot.reduce((sum, e) => sum + e[1].count, 0) / scoped.length)} of the findings\n`;
  hot.forEach(([file, entry], i) => {
    out += `${padLeft(i + 1, 4)}. ${padLeft(entry.count, 5)}  ${file} — ${entry.rules.size} rules\n`;
  });
}

out += `\ntop ${opts.top} files per rule (concentration: top file / top 3 / top 5)\n`;
for (const r of rows) {
  out += `\n### ${r.rule} — ${plural(r.total, 'finding')} in ${plural(r.fileCount, 'file')} · ` +
    `${percent(r.top1)} / ${percent(r.top3)} / ${percent(r.top5)}\n`;
  r.files.slice(0, opts.top).forEach(([file, count], i) => {
    out += `${padLeft(i + 1, 4)}. ${padLeft(count, 5)}  ${file}\n`;
  });
}

out += `\nper-area totals (every finding in the scan, scope ignored)\n`;
out += `${padRight('area', 22)}${padLeft('findings', 9)}${padLeft('share', 7)}${padLeft('files', 7)}\n`;
let areaSum = 0;
for (const [area, count] of [...byArea.entries()].sort((a, b) => b[1] - a[1])) {
  areaSum += count;
  out += `${padRight(area, 22)}${padLeft(numbers(count), 9)}${padLeft(percent(count / all.length), 7)}` +
    `${padLeft(areaFiles.get(area).size, 7)}\n`;
}
out += `${padRight('total', 22)}${padLeft(numbers(areaSum), 9)}\n`;

const ruleSum = rows.reduce((sum, r) => sum + r.total, 0);
const problems = [];
if (ruleSum !== scoped.length) problems.push(`per-rule total ${numbers(ruleSum)} != scope ${numbers(scoped.length)}`);
if (areaSum !== all.length) problems.push(`per-area total ${numbers(areaSum)} != scan ${numbers(all.length)}`);
const severitySum = (severities.noticeable || 0) + (severities.minor || 0);
if (severitySum !== all.length) {
  problems.push(`severity split ${numbers(severitySum)} != scan ${numbers(all.length)}`);
}
if (problems.length) {
  out += `\nreconcile: FAIL — ${problems.join('; ')}\n`;
  process.stdout.write(out);
  process.stderr.write(`unslop-counts: the counts do not reconcile: ${problems.join('; ')}\n`);
  process.exit(1);
}
out += `\nreconcile: OK — per-rule ${numbers(ruleSum)}, per-area ${numbers(areaSum)}, ` +
  `severities ${numbers(severitySum)}, scan ${numbers(all.length)}\n`;

process.stdout.write(out);