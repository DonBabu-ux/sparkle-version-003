'use strict';

require('dotenv').config({ path: '.env' });
require('dotenv').config({ path: 'backend/.env', override: false });

const fs = require('fs');
const path = require('path');
const pool = require('../config/database');

async function run() {
    const sqlPath = path.join(__dirname, '../migrations/20261207_code_message_type.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8').replace(/^--.*$/gm, '');
    const statements = sql.split(';').map((s) => s.trim()).filter(Boolean);
    for (const stmt of statements) {
        await pool.query(stmt);
    }
    console.log('✅ code_message ENUM migration applied successfully.');
    process.exit(0);
}

run().catch((err) => {
    console.error('❌ code_message migration failed:', err);
    process.exit(1);
});
