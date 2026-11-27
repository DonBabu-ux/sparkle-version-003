require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const https = require('https');
const fs = require('fs');
const path = require('path');
const telegramBotService = require('../services/telegramBot.service');

const token = process.env.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_API;
if (!token) {
  console.error('No TELEGRAM_BOT_TOKEN or TELEGRAM_BOT_API found.');
  process.exit(1);
}

let lastUpdateId = 0;
let isPolling = true;

function apiCall(method, params = {}) {
  const payload = JSON.stringify(params);
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.telegram.org',
      path: `/bot${token}/${method}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          resolve(json);
        } catch (e) {
          resolve({ ok: false, error: e.message });
        }
      });
    });

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

function updateEnvFile(adminChatId) {
  const envPath = path.join(__dirname, '../.env');
  let content = fs.readFileSync(envPath, 'utf8');
  if (content.includes('TELEGRAM_ADMIN_CHAT_ID=')) {
    content = content.replace(/TELEGRAM_ADMIN_CHAT_ID=.*/, `TELEGRAM_ADMIN_CHAT_ID=${adminChatId}`);
  } else {
    content += `\nTELEGRAM_ADMIN_CHAT_ID=${adminChatId}\n`;
  }
  fs.writeFileSync(envPath, content, 'utf8');
  process.env.TELEGRAM_ADMIN_CHAT_ID = String(adminChatId);
  telegramBotService.adminChatId = String(adminChatId);
  console.log(`[Telegram Daemon] Stored TELEGRAM_ADMIN_CHAT_ID=${adminChatId} in backend/.env`);
}

async function poll() {
  while (isPolling) {
    try {
      const res = await apiCall('getUpdates', {
        offset: lastUpdateId + 1,
        timeout: 20
      });

      if (res.ok && Array.isArray(res.result)) {
        for (const update of res.result) {
          lastUpdateId = update.update_id;

          // Handle button clicks (callback queries)
          if (update.callback_query) {
            const cb = update.callback_query;
            const fromUser = cb.from ? (cb.from.username || cb.from.first_name) : 'Admin';
            console.log(`[Telegram Daemon] Button click from ${fromUser}: "${cb.data}"`);
            await telegramBotService.handleCallbackQuery(cb).catch(err => {
              console.error('[Telegram Daemon] Callback query error:', err.message);
            });
            continue;
          }

          // Handle incoming text messages
          const msg = update.message;
          if (!msg) continue;

          const chatId = msg.chat.id;
          const text = msg.text || '';
          const user = msg.from ? (msg.from.username || msg.from.first_name) : 'User';

          console.log(`[Telegram Daemon] Message from ${user} (${chatId}): "${text}"`);

          // If no admin chat ID set yet or admin sends /start, save it
          if (!process.env.TELEGRAM_ADMIN_CHAT_ID || text === '/start') {
            updateEnvFile(chatId);
          }

          await telegramBotService.handleMessage(msg).catch(err => {
            console.error('[Telegram Daemon] Handle message error:', err.message);
          });
        }
      }
    } catch (err) {
      console.error('[Telegram Daemon] Polling error:', err.message);
      await new Promise(r => setTimeout(r, 5000));
    }
  }
}

console.log('[Telegram Daemon] Starting Telegram bot listener for @sparkleconnectappbot...');
poll();
