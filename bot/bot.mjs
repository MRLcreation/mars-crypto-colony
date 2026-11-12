// Mars Crypto Colony — minimal Telegram bot (optional). Node 18+, no dependencies.
// Replies to /start with a "Play Mars Crypto Colony" button that opens the Mini App (web_app button),
// and sets the chat menu button to open the game too. Uses long polling, so no public webhook is needed.
//
//   BOT_TOKEN=123:ABC WEBAPP_URL=https://your-game.up.railway.app node bot/bot.mjs
//
// Keep BOT_TOKEN secret (env var only, never commit it).
const TOKEN = process.env.BOT_TOKEN; const WEBAPP_URL = process.env.WEBAPP_URL;
if (!TOKEN || !WEBAPP_URL) { console.error('Set BOT_TOKEN and WEBAPP_URL'); process.exit(1); }
const API = `https://api.telegram.org/bot${TOKEN}/`;
const call = async (method, body) => {
  const r = await fetch(API + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
  const j = await r.json(); if (!j.ok) throw new Error(`${method}: ${j.description}`); return j.result;
};

const playButton = (startParam) => ({ inline_keyboard: [[{ text: 'Play Mars Crypto Colony', web_app: { url: startParam ? `${WEBAPP_URL}?tgWebAppStartParam=${encodeURIComponent(startParam)}` : WEBAPP_URL } }]] });

async function onMessage(m) {
  const text = m.text || '';
  if (text.startsWith('/start')) {
    const param = text.split(' ')[1] || ''; // e.g. "ref_12345" from https://t.me/<bot>?start=ref_12345
    await call('sendMessage', { chat_id: m.chat.id,
      text: `Welcome to Mars Crypto Colony, ${m.from?.first_name || 'Commander'}!\n\nFarm crops, raise goats, run factories, fly drone deliveries, mine MARS and build the first interplanetary spaceport. Tap below to play right here in Telegram.`,
      reply_markup: playButton(param) });
  } else if (text.startsWith('/help')) {
    await call('sendMessage', { chat_id: m.chat.id, text: 'Tap "Play" (or the menu button) to open the game. Your progress is saved to your Telegram account.', reply_markup: playButton() });
  }
}

async function main() {
  const me = await call('getMe'); console.log(`Bot @${me.username} running; Mini App: ${WEBAPP_URL}`);
  await call('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Play', web_app: { url: WEBAPP_URL } } }).catch(e => console.warn(e.message));
  await call('setMyCommands', { commands: [{ command: 'start', description: 'Play Mars Crypto Colony' }, { command: 'help', description: 'How to play' }] }).catch(() => {});
  let offset = 0;
  for (;;) {
    try {
      const updates = await call('getUpdates', { offset, timeout: 50, allowed_updates: ['message'] });
      for (const u of updates) { offset = u.update_id + 1; if (u.message) onMessage(u.message).catch(e => console.error(e.message)); }
    } catch (e) { console.error(e.message); await new Promise(r => setTimeout(r, 3000)); }
  }
}
main();
