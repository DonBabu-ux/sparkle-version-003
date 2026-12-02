'use strict';

/**
 * Applies backend/migrations/20261202_sparkle_intelligence_core.sql safely.
 */
const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const pool = require('../config/database');

async function run() {
  const sqlPath = path.join(__dirname, '../migrations/20261202_sparkle_intelligence_core.sql');
  const rawSql = fs.readFileSync(sqlPath, 'utf8');
  const cleanedSql = rawSql
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

  const statements = cleanedSql
    .split(/;\s*\r?\n|;\s*$/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  for (const stmt of statements) {
    await pool.query(stmt);
  }

  console.log(`✅ Applied ${statements.length} Sparkle Intelligence Core (SIC) SQL statements.`);
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ SIC Migration failed:', err.message);
  process.exit(1);
});
