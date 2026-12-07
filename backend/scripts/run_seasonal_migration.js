'use strict';

const fs = require('fs');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '../.env') });
const pool = require('../config/database');
const seasonalService = require('../services/sic/SeasonalCampaignService');

async function run() {
  const sqlPath = path.join(__dirname, '../migrations/20261207_seasonal_celebration_moments.sql');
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

  const seeded = await seasonalService.seedDefaultKenyanCampaigns();
  console.log(`✅ Applied ${statements.length} seasonal DDL statements and seeded ${seeded.seeded} campaigns.`);
  process.exit(0);
}

run().catch((err) => {
  console.error('❌ Seasonal migration failed:', err.message);
  process.exit(1);
});
