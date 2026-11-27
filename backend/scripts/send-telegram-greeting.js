require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const telegramBot = require('../services/telegramBot.service');

async function send() {
  const chatId = process.env.TELEGRAM_ADMIN_CHAT_ID || '8499278629';
  console.log('Sending greeting to admin chat:', chatId);

  const status = await telegramBot.getMigrationStatus();
  const res = await telegramBot.sendMessage(chatId, `✨ *Sparkle Infrastructure Bot Connected!*\n\nHello Don! Your administrator account is authenticated.\n\n${status}`, { parse_mode: 'Markdown' });
  console.log('Send result:', res ? 'SUCCESS' : 'FAILED');
  process.exit(0);
}

send();
