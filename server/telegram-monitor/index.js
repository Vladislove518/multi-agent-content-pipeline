// Telegram Monitor - читает чаты от имени пользователя (MTProto/GramJS)
// Работает как отдельный процесс - пишет задачи прямо в SQLite.
// Сервер при старте подхватывает всё накопленное автоматически.
//
// Запуск отдельно: node server/telegram-monitor/index.js
// Или через сервер: require('./telegram-monitor/index').startMonitor()

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const { TelegramClient } = require('telegram');
const { StringSession }  = require('telegram/sessions');
const { NewMessage }     = require('telegram/events');
const Database           = require('better-sqlite3');
const https              = require('https');

// ─── База данных - пишем напрямую, без зависимости от Express ───────────────
const db = new Database(path.join(__dirname, '../../tasks.db'));
db.exec(`
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY, num INTEGER, tz TEXT, fromName TEXT DEFAULT '?',
    sourceChatTitle TEXT, telegramChatId TEXT, telegramMsgId TEXT,
    status TEXT DEFAULT 'analyzing', error TEXT, result TEXT,
    priority TEXT, deadline TEXT, createdAt INTEGER
  );
`);
try { db.exec('ALTER TABLE tasks ADD COLUMN num INTEGER'); } catch (_) {}

function nextNum() {
  const row = db.prepare('SELECT MAX(num) as m FROM tasks').get();
  return (row?.m || 0) + 1;
}

// Сохраняем задачу в SQLite. Если сервер запущен - он подхватит через SSE на старте.
function saveTask(taskData) {
  const id = 'tgm_' + Date.now().toString(36);
  const num = nextNum();
  db.prepare(`
    INSERT OR IGNORE INTO tasks
      (id, num, tz, fromName, sourceChatTitle, telegramChatId, status, priority, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, 'queue', ?, ?)
  `).run(
    id, num,
    JSON.stringify(taskData.tz),
    taskData.fromName,
    taskData.sourceChatTitle,
    taskData.telegramChatId,
    taskData.priority || 'normal',
    Date.now()
  );
  console.log(`[Monitor] 💾 Задача сохранена: ${taskData.tz.title}`);
  return id;
}

// Если сервер доступен - уведомляем через его API (SSE + бот)
async function notifyServer(taskId, parsed, messages, chatTitle) {
  return new Promise((resolve) => {
    const body = JSON.stringify({ taskId, parsed, messages, chatTitle });
    const req = https.request({
      hostname: 'localhost', port: parseInt(process.env.PORT || 3000),
      path: '/api/monitor/notify', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, () => resolve(true));
    req.on('error', () => resolve(false)); // сервер недоступен - ок, задача уже в SQLite
    req.setTimeout(2000, () => { req.destroy(); resolve(false); });
    req.write(body); req.end();
  });
}

// ─── Claude API - разбор сообщения ──────────────────────────────────────────
function parseMonitorMessage(text, chatTitle, contextHistory) {
  return new Promise((resolve) => {
    const body = JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 400,
      messages: [{
        role: 'user',
        content: `Ты анализируешь сообщения из рабочего Telegram-чата "${chatTitle}".

Контекст предыдущих сообщений:
${contextHistory}

Новые сообщения:
${text}

Это рабочая задача для автора? Если да - верни JSON:
{"isTask":true,"title":"короткое название","description":"что нужно сделать","priority":"high|normal|low","needsReply":true/false,"suggestedReply":"текст если надо ответить"}

Если нет (просто разговор, шутки, статусы) - верни: {"isTask":false}

Только JSON, без пояснений.`,
      }],
    });

    const req = https.request({
      hostname: 'api.anthropic.com', port: 443,
      path: '/v1/messages', method: 'POST',
      headers: {
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const r = JSON.parse(d);
          const txt = r.content?.[0]?.text || '';
          const match = txt.match(/\{[\s\S]*\}/);
          resolve(match ? JSON.parse(match[0]) : { isTask: false });
        } catch { resolve({ isTask: false }); }
      });
    });
    req.on('error', () => resolve({ isTask: false }));
    req.write(body); req.end();
  });
}

// ─── Мониторинг ──────────────────────────────────────────────────────────────
let client = null;
const msgBatch   = new Map();
const chatHistory = new Map();
const BATCH_DELAY = 3000;

async function startMonitor() {
  const apiId   = parseInt(process.env.TG_API_ID);
  const apiHash = process.env.TG_API_HASH;
  const session = process.env.TG_SESSION || '';

  if (!apiId || !apiHash || !session) {
    console.log('⚠️  TG Monitor: нет TG_API_ID/TG_API_HASH/TG_SESSION - пропускаем');
    return;
  }

  const monitorChats = (process.env.TG_MONITOR_CHATS || '')
    .split(',').map(s => s.trim()).filter(Boolean);

  client = new TelegramClient(new StringSession(session), apiId, apiHash, {
    connectionRetries: 5,
  });

  await client.connect();
  console.log('👤 Telegram Monitor подключён');
  console.log(`   Чаты: ${monitorChats.join(', ') || 'все'}`);

  client.addEventHandler(async (event) => {
    const msg = event.message;
    if (!msg?.text || msg.text.length < 5) return;

    const chatId = msg.chatId?.toString();
    if (!chatId) return;

    let chatTitle = '?';
    try { const chat = await msg.getChat(); chatTitle = chat?.title || chat?.firstName || '?'; } catch (_) {}

    if (monitorChats.length) {
      const match = monitorChats.some(m =>
        chatId === m || chatTitle.toLowerCase().includes(m.toLowerCase())
      );
      if (!match) return;
    }

    let senderName = '?';
    try { const s = await msg.getSender(); senderName = s?.firstName || s?.username || '?'; } catch (_) {}

    addToMonitorBatch(chatId, { text: msg.text, senderName, chatTitle, msgId: msg.id });
  }, new NewMessage({}));
}

function addToMonitorBatch(chatId, msgData) {
  const existing = msgBatch.get(chatId);
  if (existing) {
    clearTimeout(existing.timer);
    existing.messages.push(msgData);
  } else {
    msgBatch.set(chatId, { messages: [msgData], chatTitle: msgData.chatTitle });
  }
  const batch = msgBatch.get(chatId);
  batch.timer = setTimeout(async () => {
    msgBatch.delete(chatId);
    await processBatch(chatId, batch);
  }, BATCH_DELAY);
}

async function processBatch(chatId, batch) {
  const { messages, chatTitle } = batch;

  const history = chatHistory.get(chatId) || [];
  history.push(...messages);
  if (history.length > 50) history.splice(0, history.length - 50);
  chatHistory.set(chatId, history);

  const combined = messages.map(m => `[${m.senderName}]: ${m.text}`).join('\n');
  const context  = history.slice(-20).map(m => `[${m.senderName}]: ${m.text}`).join('\n');

  try {
    const parsed = await parseMonitorMessage(combined, chatTitle, context);
    if (!parsed?.isTask) return;

    const taskData = {
      tz: {
        type:           'task',
        title:          parsed.title,
        description:    parsed.description,
        priority:       parsed.priority || 'normal',
        sourceChat:     chatTitle,
        sourceChatId:   chatId,
        sourceMessages: messages,
        needsReply:     parsed.needsReply || false,
        suggestedReply: parsed.suggestedReply || '',
        detectedAt:     new Date().toISOString(),
      },
      fromName:        messages[0]?.senderName || '?',
      sourceChatTitle: chatTitle,
      telegramChatId:  chatId,
      priority:        parsed.priority || 'normal',
    };

    // Сохраняем в SQLite - работает даже если сервер упал
    const taskId = saveTask(taskData);

    // Пробуем уведомить сервер (SSE + бот) - если не получится, ничего страшного
    const serverOk = await notifyServer(taskId, parsed, messages, chatTitle);
    if (!serverOk) {
      console.log('[Monitor] ⚠️  Сервер недоступен - задача в SQLite, подхватит при старте');
    }

  } catch (err) {
    console.error('[Monitor] Ошибка:', err.message);
  }
}

function esc(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

module.exports = { startMonitor, getClient: () => client };

// Если запущен напрямую (node index.js) - стартуем монитор как standalone
if (require.main === module) {
  startMonitor().catch(err => {
    console.error('[Monitor] Ошибка запуска:', err.message);
    process.exit(1);
  });
}
