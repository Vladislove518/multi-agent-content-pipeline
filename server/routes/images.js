// Генерация баннеров: AI выбирает шаблон → Puppeteer рисует картинку
const express = require('express');
const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const FormData = require('form-data');
const { analyzeLetter } = require('../agents/claude');

const router = express.Router();

const TEMPLATES_DIR = path.join(__dirname, '../../client/images/templates');
const OUTPUT_DIR    = path.join(__dirname, '../../client/images/output');

if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR, { recursive: true });

// Возвращает undefined - Puppeteer использует встроенный скачанный Chrome (стабильнее системного)
function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  return undefined;
}

// Один браузер на весь сервер - запускаем при старте и переиспользуем
let browserInstance = null;
let efirBrowserInstance = null;

async function getBrowser() {
  if (browserInstance) {
    try { await browserInstance.pages(); return browserInstance; } catch (_) { browserInstance = null; }
  }
  const executablePath = findChrome();
  if (executablePath) console.log('🌐 Chrome:', executablePath);
  browserInstance = await puppeteer.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--allow-file-access-from-files'],
  });
  console.log('🌐 Браузер Puppeteer запущен');
  return browserInstance;
}

async function getEfirBrowser() {
  if (efirBrowserInstance) {
    try { await efirBrowserInstance.pages(); return efirBrowserInstance; } catch (_) { efirBrowserInstance = null; }
  }
  const executablePath = findChrome();
  efirBrowserInstance = await puppeteer.launch({
    headless: true,
    executablePath,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-web-security'],
  });
  console.log('🌐 Браузер эфира запущен');
  return efirBrowserInstance;
}

// Прогреваем оба браузера при старте - чтобы первый запрос был быстрым
setTimeout(() => {
  getBrowser().catch(() => {});
  getEfirBrowser().catch(() => {});
}, 2000);

// Конфиг шаблона: цвет текста + запасной фон если файл не найден
const TEMPLATE_CONFIG = {
  'nahodki-1':        { bgColor: '#FFC33A', textColor: '#1C2B3A' },
  'nahodki-2':        { bgColor: '#FFC33A', textColor: '#1C2B3A' },
  'nahodki-3':        { bgColor: '#FFC33A', textColor: '#1C2B3A' },
  'nahodki-4':        { bgColor: '#FFC33A', textColor: '#1C2B3A' },
  'nahodki-5':        { bgColor: '#E77E2F', textColor: '#ffffff' },
  'nahodki-6':        { bgColor: '#E77E2F', textColor: '#ffffff' },
  'nahodki-7':        { bgColor: '#E77E2F', textColor: '#ffffff' },
  'nahodki-prazdnik': { bgColor: '#E77E2F', textColor: '#ffffff' },
  'community-1':      { bgColor: '#FFC33A', textColor: '#1C2B3A' },
  'community-2':      { bgColor: '#E77E2F', textColor: '#ffffff' },
  'community-3':      { bgColor: '#E77E2F', textColor: '#ffffff' },
  'community-4':      { bgColor: '#E77E2F', textColor: '#ffffff' },
  'gayd-1':           { bgColor: '#E77E2F', textColor: '#ffffff' },
  'prazdnik-1':       { bgColor: '#E77E2F', textColor: '#ffffff' },
  'novinka-1':        { bgColor: '#1C2B3A', textColor: '#ffffff' },
  'polezno-1':        { bgColor: '#FFC33A', textColor: '#1C2B3A' },
  'akciya-1':         { bgColor: '#E77E2F', textColor: '#ffffff' },
  'akciya-2':         { bgColor: '#E77E2F', textColor: '#ffffff' },
  'akciya-3':         { bgColor: '#FFC33A', textColor: '#1C2B3A' },
  'stil-1':           { bgColor: '#f5f0eb', textColor: '#1C2B3A' },
};

// Ищет файл шаблона (JPG или PNG), возвращает { data: base64, mime }
function templateToBase64(templateId) {
  for (const ext of ['.jpg', '.png']) {
    const filePath = path.join(TEMPLATES_DIR, `${templateId}${ext}`);
    if (fs.existsSync(filePath)) {
      const mime = ext === '.jpg' ? 'image/jpeg' : 'image/png';
      return { data: fs.readFileSync(filePath).toString('base64'), mime };
    }
  }
  return null;
}

// Строим HTML-страницу для Puppeteer
function buildHtml(templateId, title, subtitle) {
  const config = TEMPLATE_CONFIG[templateId];
  if (!config) throw new Error(`Нет конфига для шаблона: ${templateId}`);

  const bgResult = templateToBase64(templateId);

  // Фоновое изображение шаблона (без текста)
  const bgTag = bgResult
    ? `<img class="bg-img" src="data:${bgResult.mime};base64,${bgResult.data}">`
    : '';

  // Если шаблон не найден - сплошной цвет
  const fallbackBg = bgResult ? '' : `background-color:${config.bgColor};`;

  // Логотип рисуем только в fallback-режиме (в реальных шаблонах он уже вшит)
  const logoHtml = bgResult ? '' : `<div class="logo">ACME</div>`;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }

  body {
    width: 600px;
    height: 350px;
    overflow: hidden;
    font-family: Arial, 'Helvetica Neue', sans-serif;
  }

  .banner {
    position: relative;
    width: 600px;
    height: 350px;
    ${fallbackBg}
    overflow: hidden;
  }

  .bg-img {
    position: absolute;
    top: 0;
    left: 0;
    width: 600px;
    height: 350px;
    object-fit: cover;
  }

  .logo {
    position: absolute;
    top: 24px;
    left: 32px;
    font-size: 14px;
    font-weight: 700;
    color: ${config.textColor};
    letter-spacing: 0.2px;
    opacity: 0.9;
  }

  .text-block {
    position: absolute;
    top: 80px;
    left: 32px;
    width: 270px;
    max-height: 230px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .title {
    font-size: 36px;
    font-weight: 800;
    color: ${config.textColor};
    line-height: 1.15;
    letter-spacing: -0.5px;
    word-break: break-word;
    overflow-wrap: break-word;
  }

  .subtitle {
    font-size: 16px;
    font-weight: 500;
    color: ${config.textColor};
    opacity: 0.9;
    line-height: 1.45;
    word-break: break-word;
    overflow-wrap: break-word;
  }
</style>
</head>
<body>
  <div class="banner">
    ${bgTag}
    ${logoHtml}
    <div class="text-block">
      <div class="title">${title}</div>
      <div class="subtitle">${subtitle}</div>
    </div>
  </div>
</body>
</html>`;
}

// POST /api/images/generate
router.post('/generate', async (req, res) => {
  try {
    const { letterText, templateId: forcedTemplateId, maxTitleWords, maxSubWords } = req.body;
    if (!letterText) return res.status(400).json({ error: 'Нет текста письма' });

    if (forcedTemplateId && !TEMPLATE_CONFIG[forcedTemplateId]) {
      return res.status(400).json({ error: `Неизвестный шаблон: ${forcedTemplateId}` });
    }

    console.log('📝 Анализирую письмо...');
    const { templateId, title, subtitle } = await analyzeLetter(
      letterText, forcedTemplateId || null, maxTitleWords || 6, maxSubWords || 10
    );

    console.log(`✅ Шаблон: ${templateId} | "${title}" | "${subtitle}"`);

    const html = buildHtml(templateId, title, subtitle);

    console.log('🎨 Рендерю баннер...');
    const browser = await getBrowser();
    const page = await browser.newPage();
    try {
      await page.setViewport({ width: 600, height: 350, deviceScaleFactor: 2 });
      await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 15000 });

      const filename = `banner_${Date.now()}.png`;
      const outputPath = path.join(OUTPUT_DIR, filename);
      await page.screenshot({ path: outputPath, type: 'png', clip: { x:0, y:0, width:600, height:350 } });
      console.log(`💾 Готово: ${filename}`);
      res.json({ imageUrl: `/images/output/${filename}`, templateId, title, subtitle });
    } finally {
      await page.close();
    }

  } catch (err) {
    console.error('❌ Ошибка:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/images/templates
router.get('/templates', (req, res) => {
  res.json({ templates: Object.keys(TEMPLATE_CONFIG) });
});

// ── Баннер эфира ──────────────────────────────────────────────────────────────

const RU_MONTHS = ['января','февраля','марта','апреля','мая','июня',
                   'июля','августа','сентября','октября','ноября','декабря'];
const RU_DAYS   = ['воскресенье','понедельник','вторник','среда','четверг','пятница','суббота'];

function formatEfirDate(dateStr) {
  // dateStr: "2026-05-20"
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return `${d} ${RU_MONTHS[m - 1]}, ${RU_DAYS[dt.getDay()]}`;
}

// Размеры рендера: 688×384 CSS-пикселей × deviceScaleFactor:2 = 1376×768 PNG (нативный размер шаблона)
const EFIR_W = 688;
const EFIR_H = 384;

// Шрифты подаются через HTTP (Puppeteer обходит auth т.к. запрос с localhost)
const PORT = process.env.PORT || 3000;
const FONT_BASE_URL = `http://127.0.0.1:${PORT}/fonts`;

function buildEfirHtml(dateLabel, time, day) {
  const bgPath = path.join(TEMPLATES_DIR, 'efir-blank.png');
  const hasBg  = fs.existsSync(bgPath);
  const bgData = hasBg ? `data:image/png;base64,${fs.readFileSync(bgPath).toString('base64')}` : null;
  const bgImg  = bgData ? `<img class="bg" src="${bgData}">` : '';

  const fontFace = `
@font-face { font-family:'Inter'; src:url('${FONT_BASE_URL}/Inter-Black-Latin.woff2') format('woff2'); font-weight:900; font-style:normal; unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD; }
@font-face { font-family:'Inter'; src:url('${FONT_BASE_URL}/Inter-Black-Cyrillic.woff2') format('woff2'); font-weight:900; font-style:normal; unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116; }
  `;
  const fontStack = `'Inter','Arial Black',Arial,sans-serif`;

  // Позиции (CSS px при 688×384, шаблон 1376×768 × deviceScaleFactor:2)
  // Если шаблона нет - рисуем fallback с тёмным фоном
  const badgeTop  = hasBg ? 75  : 55;
  const badgeLeft = hasBg ? 28  : 28;
  const textTop   = hasBg ? 110 : 90;
  const textLeft  = hasBg ? 28  : 28;
  const fontSize  = hasBg ? 46  : 44;
  const fallbackBg = hasBg ? '' : 'background:#0d1f2e;';
  const fallbackLogo = hasBg ? '' : `<div class="fallback-logo">ACME</div>`;
  const fallbackTagline = hasBg ? '' : `<div class="fallback-tagline">Присоединяйтесь к нам!</div>`;

  return `<!DOCTYPE html>
<html><head><meta charset="UTF-8">
<style>
  ${fontFace}
  * { margin:0; padding:0; box-sizing:border-box; }
  body { width:${EFIR_W}px; height:${EFIR_H}px; overflow:hidden; font-family:${fontStack}; }
  .banner { position:relative; width:${EFIR_W}px; height:${EFIR_H}px; background:#0d1f2e; overflow:hidden; ${fallbackBg} }
  .bg { position:absolute; top:0; left:0; width:${EFIR_W}px; height:${EFIR_H}px; }

  .fallback-logo { position:absolute; top:20px; left:28px; font-size:13px; font-weight:900;
                   color:#fdbd40; letter-spacing:0.5px; font-family:${fontStack}; }
  .fallback-tagline { position:absolute; bottom:22px; left:28px; font-size:12px;
                      color:rgba(255,255,255,0.5); font-family:${fontStack}; }

  .badges { position:absolute; top:${badgeTop}px; left:${badgeLeft}px;
            display:flex; gap:8px; align-items:center; }
  .badge { display:inline-flex; align-items:center; border-radius:20px; padding:5px 14px;
           font-size:12px; font-weight:900; white-space:nowrap; font-family:${fontStack}; }
  .badge-date { background:rgba(255,255,255,0.15); border:0.5px solid rgba(255,255,255,0.3); color:#fff; }
  .badge-time { background:rgba(255,195,58,0.2); border:0.5px solid rgba(255,195,58,0.5); color:#FFC33A; }

  .main-text { position:absolute; top:${textTop}px; left:${textLeft}px;
               font-size:${fontSize}px; font-weight:900; color:#fff;
               line-height:1.18; letter-spacing:-0.5px; white-space:nowrap; font-family:${fontStack}; }
</style></head><body>
<div class="banner">
  ${bgImg}
  ${fallbackLogo}
  ${fallbackTagline}
  <div class="badges">
    <span class="badge badge-date">${dateLabel}</span>
    <span class="badge badge-time">${time} МСК</span>
  </div>
  <div class="main-text">Еженедельный<br>прямой эфир<br>${day} в ${time}</div>
</div></body></html>`;
}

// POST /api/images/generate-efir
router.post('/generate-efir', async (req, res) => {
  try {
    const { date, time, day = 'Завтра' } = req.body;
    if (!date) return res.status(400).json({ error: 'Нет даты' });
    if (!time) return res.status(400).json({ error: 'Нет времени' });

    const dateLabel = formatEfirDate(date);
    const html = buildEfirHtml(dateLabel, time, day);

    const efirBrowser = await getEfirBrowser();
    const page = await efirBrowser.newPage();
    // Перехватываем запросы к шрифтам - отдаём файлы с диска (обход CORS)
    await page.setRequestInterception(true);
    page.on('request', req => {
      const url = req.url();
      if (url.includes('/fonts/Inter-Black-Latin.woff2')) {
        console.log('✅ Intercepted Latin font');
        const buf = fs.readFileSync(path.join(__dirname, '../../client/fonts/Inter-Black-Latin.woff2'));
        req.respond({ status: 200, contentType: 'font/woff2', headers: { 'Access-Control-Allow-Origin': '*' }, body: buf });
      } else if (url.includes('/fonts/Inter-Black-Cyrillic.woff2')) {
        console.log('✅ Intercepted Cyrillic font');
        const buf = fs.readFileSync(path.join(__dirname, '../../client/fonts/Inter-Black-Cyrillic.woff2'));
        req.respond({ status: 200, contentType: 'font/woff2', headers: { 'Access-Control-Allow-Origin': '*' }, body: buf });
      } else {
        req.continue();
      }
    });
    const filename = `efir_${Date.now()}.png`;
    const outputPath = path.join(OUTPUT_DIR, filename);
    try {
      await page.setViewport({ width: EFIR_W, height: EFIR_H, deviceScaleFactor: 2 });
      await page.setContent(html, { waitUntil: 'networkidle0', timeout: 15000 });
      // Принудительно загружаем кириллический шрифт до скриншота
      await page.evaluate(() => Promise.all([
        document.fonts.load('900 32px Inter', 'Завтра'),
        document.fonts.load('900 13px Inter', 'среда'),
      ]));

      await page.screenshot({ path: outputPath, type: 'png', clip: { x:0, y:0, width:EFIR_W, height:EFIR_H } });

      res.json({ imageUrl: `/images/output/${filename}`, dateLabel, time });
    } finally {
      await page.close();
    }
  } catch (err) {
    console.error('❌ generate-efir:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/images/send-efir-telegram
router.post('/send-efir-telegram', async (req, res) => {
  try {
    const { imageUrl } = req.body;
    if (!imageUrl) return res.status(400).json({ error: 'Нет imageUrl' });

    const token  = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_VLAD_CHAT_ID;
    if (!token || !chatId) return res.status(500).json({ error: 'Telegram не настроен' });

    const filename = path.basename(imageUrl.split('?')[0]);
    const absPath  = path.join(OUTPUT_DIR, filename);
    if (!fs.existsSync(absPath)) return res.status(404).json({ error: 'Файл не найден' });

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('photo', fs.createReadStream(absPath), { filename });
    form.append('caption', '🎙 Баннер эфира готов');

    await axios.post(`https://api.telegram.org/bot${token}/sendPhoto`, form, {
      headers: form.getHeaders(),
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('❌ send-efir-telegram:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
