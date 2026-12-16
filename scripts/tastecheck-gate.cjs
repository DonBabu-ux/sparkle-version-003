#!/usr/bin/env node
// The UI taste gate: runs the tastecheck detector over this repo and fails when
// anything at or above "noticeable" is left. Run it with `npm run gate:ui`.
// No rule is waived here: waivers belong in .tastecheck/context.md with a
// reason, and the generated-bundle ignore belongs in .tastecheck/config.json.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

// Where the detector's cli.js is: TASTECHECK_CLI overrides everything and a bad
// override is an error rather than a silent fallback; otherwise look for a copy
// vendored into this repo, then the skill's installed location on this machine.
// Nothing is baked in as an absolute path, so a clone or CI box works once one
// of these is true.
const CANDIDATES = process.env.TASTECHECK_CLI
  ? [process.env.TASTECHECK_CLI]
  : [
      path.join(ROOT, 'skills', 'tastecheck', 'scripts', 'cli.js'),
      path.join(ROOT, 'tools', 'tastecheck', 'scripts', 'cli.js'),
      path.join(os.homedir(), '.config', 'opencode', 'skills', 'tastecheck', 'scripts', 'cli.js'),
      path.join(os.homedir(), 'merged-skill', 'skills', 'tastecheck', 'scripts', 'cli.js'),
    ];

const CLI = CANDIDATES.find((candidate) => fs.existsSync(candidate));

if (!CLI) {
  process.stderr.write(
    'gate:ui: the tastecheck detector was not found. Looked in:\n' +
      CANDIDATES.map((c) => `  ${c}`).join('\n') +
      '\nSet TASTECHECK_CLI to the detector\'s cli.js and run again.\n'
  );
  process.exit(1);
}

const child = spawn(process.execPath, [CLI, 'detect', '.', '--fail-on', 'noticeable'], {
  cwd: ROOT,
  stdio: 'inherit',
});

child.on('error', (err) => {
  process.stderr.write(`gate:ui: could not run the detector at ${CLI}: ${err.message}\n`);
  process.exit(1);
});

child.on('exit', (code, signal) => {
  process.exit(signal ? 1 : code === null ? 1 : code);
});