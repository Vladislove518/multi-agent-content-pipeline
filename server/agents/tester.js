// Тестировщик - проверяет качество баннеров и писем перед отправкой
const Anthropic = require('@anthropic-ai/sdk');
const fs = require('fs');
const path = require('path');
require('dotenv').config();
const { getTask } = require('../taskStore');

const getClient = () => new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
  baseURL: process.env.ANTHROPIC_BASE_URL,
});

// Проверяет баннер через Claude Vision
// imageUrl - путь вида /images/banner_xxx.png (относительно client/)
async function checkBanner(imageUrl) {
  const absPath = path.join(__dirname, '../../client', imageUrl);

  let imageData;
  try {
    const buffer = fs.readFileSync(absPath);
    imageData = buffer.toString('base64');
  } catch {
    return { ok: false, issues: ['Не удалось прочитать файл баннера'] };
  }

  const res = await getClient().messages.create({
    model: process.env.MODEL_SMART || 'claude-sonnet-4-5',
    max_tokens: 500,
    messages: [{
      role: 'user',
      content: [
        {
          type: 'image',
          source: { type: 'base64', media_type: 'image/png', data: imageData }
        },
        {
          type: 'text',
          text: `Ты тестировщик баннеров для email-рассылки ACME.
Проверь баннер и найди проблемы:
- Опечатки или грамматические ошибки в тексте
- Текст обрезан или выходит за границы
- Некрасивые переносы слов
- Текст нечитаемый (плохой контраст, слишком мелкий)
- Смысл заголовка не соответствует подзаголовку

Ответь ТОЛЬКО JSON без пояснений:
{"ok": true} - если всё хорошо
{"ok": false, "issues": ["проблема 1", "проблема 2"]} - если есть проблемы`
        }
      ]
    }]
  });

  const raw = res.content[0].text.trim()
    .replace(/^```json\s*/i, '').replace(/```\s*$/i, '');
  try {
    return JSON.parse(raw);
  } catch {
    return { ok: true };
  }
}

// Проверяет HTML письма на качество текста
async function checkLetter(html) {
  const text = html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 4000);

  const res = await getClient().messages.create({
    model: process.env.MODEL_MAIN || 'claude-haiku-4-5',
    max_tokens: 500,
    messages: [{
      role: 'user',
      content: `Ты тестировщик email-рассылок ACME.
Проверь текст письма только на критические проблемы:
- Текст обрывается на полуслове или явно незакончен
- Есть явные опечатки (пропущены буквы, слова слиплись)
- Тема письма полностью не соответствует содержанию
- Есть дублирующиеся абзацы (скопированный блок)

НЕ придирайся к стилю, формулировкам, "воде" - только объективные технические дефекты.

Текст письма:
${text}

Ответь ТОЛЬКО JSON без пояснений:
{"ok": true} - если нет критических проблем
{"ok": false, "issues": ["проблема 1"]} - только если есть реальный дефект`
    }]
  });

  const raw = res.content[0].text.trim()
    .replace(/^```json\s*/i, '').replace(/```\s*$/i, '');
  try {
    return JSON.parse(raw);
  } catch {
    return { ok: true };
  }
}

// Лог проверок - последние 100 записей, доступен из любого роута
const TESTER_DATA_DIR  = path.join(__dirname, '../data');
const TESTER_DATA_FILE = path.join(TESTER_DATA_DIR, 'tester-log.json');
const MAX_TESTER = 100;

try { fs.mkdirSync(TESTER_DATA_DIR, { recursive: true }); } catch (_) {}

let testerLog = [];
try {
  testerLog = JSON.parse(fs.readFileSync(TESTER_DATA_FILE, 'utf8'));
  console.log(`🔍 Tester log загружен: ${testerLog.length} записей`);
} catch (_) {}

const testerSseClients = [];

function _saveTesterLog() {
  try { fs.writeFileSync(TESTER_DATA_FILE, JSON.stringify(testerLog)); } catch (_) {}
}

function addTesterLog(entry) {
  const task = entry.taskId ? getTask(entry.taskId) : null;
  const record = {
    ...entry,
    ts: new Date().toLocaleTimeString('ru'),
    taskNum:   task?.num   || null,
    taskTitle: task?.tz?.title || null,
    taskType:  task?.tz?.type  || entry.type,
  };
  testerLog.unshift(record);
  if (testerLog.length > MAX_TESTER) testerLog.pop();
  _saveTesterLog();
  testerSseClients.forEach(res => {
    try { res.write(`data: ${JSON.stringify(record)}\n\n`); } catch (_) {}
  });
}

function getTesterLog() { return testerLog; }
function addTesterSseClient(res) { testerSseClients.push(res); }
function removeTesterSseClient(res) {
  const i = testerSseClients.indexOf(res);
  if (i !== -1) testerSseClients.splice(i, 1);
}

module.exports = { checkBanner, checkLetter, addTesterLog, getTesterLog, addTesterSseClient, removeTesterSseClient };
