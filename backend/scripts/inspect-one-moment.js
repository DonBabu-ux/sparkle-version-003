require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const pool = require('../config/database');
const https = require('https');

async function check() {
  const [rows] = await pool.query("SELECT user_id, media_url FROM moments WHERE user_id LIKE 'e37b7883%' AND media_url LIKE '%cloudinary%'");
  console.log('Rows found:', rows.length);
  if (rows.length > 0) {
    console.log('URL:', rows[0].media_url);
    const req = https.request(rows[0].media_url, { method: 'HEAD' }, (res) => {
      console.log('HTTP Status:', res.statusCode);
      console.log('Content-Length:', res.headers['content-length'], `(${(Number(res.headers['content-length']) / 1024 / 1024).toFixed(2)} MB)`);
      console.log('Content-Type:', res.headers['content-type']);
      process.exit(0);
    });
    req.on('error', e => {
      console.error(e);
      process.exit(1);
    });
    req.end();
  } else {
    process.exit(0);
  }
}
check();
