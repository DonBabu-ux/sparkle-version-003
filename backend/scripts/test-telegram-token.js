require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const https = require('https');

const token = process.env.TELEGRAM_BOT_API || process.env.TELEGRAM_BOT_TOKEN;
console.log('Testing token:', token ? `${token.slice(0, 15)}...` : 'NONE');

https.get(`https://api.telegram.org/bot${token}/getMe`, (res) => {
  let data = '';
  res.on('data', chunk => { data += chunk; });
  res.on('end', () => {
    console.log('Status:', res.statusCode);
    console.log('Response:', data);
  });
}).on('error', err => {
  console.error('Network error:', err.message);
});
