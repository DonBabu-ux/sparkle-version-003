'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');
const https = require('https');

async function testMomentUrl() {
  const [rows] = await pool.query("SELECT moment_id, media_url FROM moments WHERE media_url LIKE '%res.cloudinary.com%' LIMIT 3");
  for (const r of rows) {
    console.log(`Moment ID: ${r.moment_id}`);
    console.log(`URL: ${r.media_url}`);
    
    // Test HTTP GET headers
    await new Promise(resolve => {
      https.get(r.media_url, res => {
        console.log(`HTTP Status: ${res.statusCode}`);
        console.log(`Content-Type: ${res.headers['content-type']}`);
        console.log(`Content-Length: ${res.headers['content-length']}`);
        res.destroy();
        resolve();
      }).on('error', e => {
        console.error('Error:', e.message);
        resolve();
      });
    });
  }
  process.exit(0);
}

testMomentUrl();
