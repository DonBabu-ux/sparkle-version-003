require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const https = require('https');

const token = process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_API;

https.get(`https://api.telegram.org/bot${token}/getUpdates`, (res) => {
  let data = '';
  res.on('data', chunk => { data += chunk; });
  res.on('end', () => {
    try {
      const json = JSON.parse(data);
      console.log('Telegram getUpdates result:');
      console.log(JSON.stringify(json, null, 2));
    } catch (e) {
      console.log('Raw response:', data);
    }
  });
}).on('error', err => {
  console.error('Network error:', err.message);
});
