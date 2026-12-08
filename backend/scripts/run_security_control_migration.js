'use strict';

require('dotenv').config({ path: '.env' });
require('dotenv').config({ path: 'backend/.env', override: false });

const fs = require('fs');
const path = require('path');
const pool = require('../config/database');

async function run() {
    const sqlPath = path.join(__dirname, '../migrations/20261207_security_message_control.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8')
        .replace(/^--.*$/gm, '');
    const statements = sql
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean);

    for (const stmt of statements) {
        await pool.query(stmt);
    }
    console.log('✅ Security & Message Control migration applied successfully.');
    process.exit(0);
}

run().catch((err) => {
    console.error('❌ Security & Message Control migration failed:', err);
    process.exit(1);
});
