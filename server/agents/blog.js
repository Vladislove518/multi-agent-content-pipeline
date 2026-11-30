// Puppeteer-агент для заливки статей в CRM crm.example.com
const puppeteer = require('puppeteer');
const path = require('path');
const fs   = require('fs');
require('dotenv').config();

const SESSION_DIR = path.join(__dirname, '../../.crm-session');
const TMP_DIR     = path.join(__dirname, '../../.tmp-uploads');
const LOGIN_URL   = process.env.CRM_LOGIN_URL || 'https://crm.example.com/login';
const BLOG_URL    = process.env.CRM_BLOG_URL  || 'https://crm.example.com/blog';
const CRM_EMAIL   = process.env.CRM_EMAIL;
const CRM_PASS    = process.env.CRM_PASSWORD;

if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── Нативный клик через Puppeteer CDP (trusted event, работает с Vue) ──
async function clickTab(page, text) {
  const tabs = await page.$$('.builder-tab-btn');
  for (const tab of tabs) {
    const t = await tab.evaluate(el => el.textContent.trim());
    if (t.includes(text)) { await tab.click(); return true; }
  }
  return false;
}

async function clickSidebarBtn(page, text) {
  const btns = await page.$$('.builder-element-btn');
  for (const btn of btns) {
    const t = await btn.evaluate(el => el.textContent.trim());
    if (t.includes(text)) { await btn.click(); return true; }
  }
  return false;
}

// ── логин ────────────────────────────────────────────────────────
async function _login(page) {
  console.log('🔐 Авторизация в CRM...');
  await page.goto(LOGIN_URL, { waitUntil: 'networkidle2', timeout: 30_000 });
  await page.waitForSelector('input[type="email"],input[type="text"]', { timeout: 10_000 });

  const emailInp = await page.$('input[type="email"]') || await page.$('input[type="text"]');
  const passInp  = await page.$('input[type="password"]');
  if (!emailInp || !passInp) throw new Error('Форма входа в CRM не найдена');

  await emailInp.click({ clickCount: 3 });
  await emailInp.type(CRM_EMAIL, { delay: 30 });
  await passInp.click({ clickCount: 3 });
  await passInp.type(CRM_PASS,   { delay: 30 });

  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 30_000 }),
    passInp.press('Enter'),
  ]);
  console.log('✅ Авторизован в CRM');
}

// ── заполнение CONTENT BLOCKS ─────────────────────────────────────
async function _fillBuilder(page, data, imageQueue, log) {
  const D = 400;

  await clickTab(page, 'Content');
  await sleep(D);

  // H1 - нативный ввод (trusted keyboard events, Vue точно видит)
  if (data.h1) {
    const titleInp = await page.$('#page-title');
    if (titleInp) {
      await titleInp.click({ clickCount: 3 });
      await titleInp.type(data.h1, { delay: 8 });
      log(`✅ H1: ${data.h1.slice(0, 60)}`);
    } else {
      log('⚠️ #page-title не найден');
    }
  }

  // Description (Quill)
  const desc = data.meta?.description || data.description || '';
  if (desc) {
    await page.evaluate((text) => {
      const ed = document.querySelector('.ql-editor');
      if (!ed) return;
      ed.focus();
      ed.innerHTML = `<p>${text}</p>`;
      ed.dispatchEvent(new Event('input', { bubbles: true }));
      const c = ed.closest('.ql-container');
      if (c?.__quill) { c.__quill.root.innerHTML = `<p>${text}</p>`; c.__quill.update(); }
    }, desc);
    log('✅ Description заполнен');
  }
  await sleep(D);

  // ── блоки ────────────────────────────────────────────────────
  const blocks = (data.content?.length ? data.content : data.blocks) || [];

  for (let bi = 0; bi < blocks.length; bi++) {
    const block = blocks[bi];
    if (!block || !block.type) continue;

    // ── DIVIDER ──
    if (block.type === 'divider') {
      await clickSidebarBtn(page, 'Divider');
      await sleep(D);
      continue;
    }

    // ── TITLE ──
    if (block.type === 'title') {
      if (!block.text?.trim()) continue;

      const beforeT = await page.evaluate(
        () => document.querySelectorAll('.builder-canvas-inner .builder-block').length
      );
      await clickSidebarBtn(page, 'Title');
      await sleep(500);

      for (let i = 0; i < 20; i++) {
        const count = await page.evaluate(
          () => document.querySelectorAll('.builder-canvas-inner .builder-block').length
        );
        if (count > beforeT) break;
        await sleep(150);
      }

      const allTBlocks = await page.$$('.builder-canvas-inner .builder-block');
      if (allTBlocks.length) await allTBlocks[allTBlocks.length - 1].click();
      await sleep(400);

      const filledT = await page.evaluate((text) => {
        const sI = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        let inp = document.querySelector('.inline-props-panel input[type="text"]')
                || document.querySelector('.inline-props-panel input:not([type])');
        if (!inp) {
          const all = document.querySelectorAll(
            '.builder-canvas-inner input[type="text"],.builder-canvas-inner input:not([type])'
          );
          inp = all[all.length - 1] || null;
        }
        if (!inp) return false;
        sI.call(inp, text);
        inp.dispatchEvent(new Event('input',  { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }, block.text);

      if (filledT) log(`✅ Title: ${block.text.slice(0, 50)}`);
      else log(`⚠️ Title: input не найден (bi=${bi})`);
      continue;
    }

    // ── PARAGRAPH ──
    if (block.type === 'paragraph') {
      if (!block.text?.trim()) continue;

      const beforeP = await page.evaluate(
        () => document.querySelectorAll('.builder-canvas-inner .builder-block').length
      );
      await clickSidebarBtn(page, 'Paragraph');
      await sleep(500);

      for (let i = 0; i < 20; i++) {
        const count = await page.evaluate(
          () => document.querySelectorAll('.builder-canvas-inner .builder-block').length
        );
        if (count > beforeP) break;
        await sleep(150);
      }

      // Параграф использует contenteditable div, не textarea
      const filled = await page.evaluate((text) => {
        const areas = document.querySelectorAll('.builder-canvas-inner [contenteditable]');
        const el = areas[areas.length - 1];
        if (!el) return false;
        el.focus();
        el.innerText = text;
        el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        return true;
      }, block.text);

      if (filled) log(`✅ Paragraph: ${block.text.slice(0, 50)}`);
      else log(`⚠️ Paragraph: contenteditable не найден (bi=${bi})`);
      continue;
    }

    // ── LIST ──
    if (block.type === 'list') {
      const items = Array.isArray(block.items)
        ? block.items.filter(i => typeof i === 'string' && i.trim())
        : (block.text || '').split('\n').filter(i => i.trim());
      if (!items.length) continue;

      const before = await page.evaluate(
        () => document.querySelectorAll('.builder-canvas-inner .builder-block').length
      );
      await clickSidebarBtn(page, 'List');
      await sleep(500);

      // Ждём появления нового блока
      for (let i = 0; i < 20; i++) {
        const count = await page.evaluate(
          () => document.querySelectorAll('.builder-canvas-inner .builder-block').length
        );
        if (count > before) break;
        await sleep(150);
      }

      // Кликаем на блок через Puppeteer native click
      const allBlocks = await page.$$('.builder-canvas-inner .builder-block');
      if (allBlocks.length === 0) { log(`⚠️ List: блок не появился (bi=${bi})`); continue; }
      await allBlocks[allBlocks.length - 1].click();
      await sleep(400);

      // Ждём панель (без async внутри evaluate - избегаем "Promise was collected")
      let panelReady = false;
      for (let w = 0; w < 20; w++) {
        panelReady = await page.evaluate(
          () => !!document.querySelector('.inline-props-panel .list-item-row')
        );
        if (panelReady) break;
        await sleep(150);
      }

      if (!panelReady) { log(`⚠️ List: панель не открылась (bi=${bi})`); continue; }

      // Заполняем синхронно: каждый item - отдельный evaluate + sleep в Node.js
      const fillItem = (idx, text) => page.evaluate((idx, text) => {
        const sI  = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        const rows = document.querySelectorAll('.inline-props-panel .list-item-row');
        const inp  = rows[idx]?.querySelector('input[type="text"]');
        if (!inp) return false;
        sI.call(inp, text);
        inp.dispatchEvent(new Event('input',  { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }, idx, text);

      const clickAdd = () => page.evaluate(() => {
        const btn = document.querySelector('.inline-props-panel .list-action-add');
        if (btn) { btn.click(); return true; }
        return false;
      });

      await fillItem(0, items[0]);
      for (let i = 1; i < items.length; i++) {
        await clickAdd();
        await sleep(150);
        await fillItem(i, items[i]);
      }

      log(`✅ List: ${items.length} пунктов (ok)`);
      continue;
    }

    // ── CONVERSION ──
    if (block.type === 'conversion') {
      const beforeConv = await page.evaluate(
        () => document.querySelectorAll('.builder-canvas-inner .builder-block').length
      );
      await clickSidebarBtn(page, 'Conversion');
      await sleep(600);

      // Ждём появления блока
      for (let i = 0; i < 20; i++) {
        const count = await page.evaluate(
          () => document.querySelectorAll('.builder-canvas-inner .builder-block').length
        );
        if (count > beforeConv) break;
        await sleep(150);
      }

      // Кликаем на блок чтобы открыть inline-props-panel
      const convBlocks = await page.$$('.builder-canvas-inner .builder-block');
      if (convBlocks.length) await convBlocks[convBlocks.length - 1].click();
      await sleep(500);

      // Устанавливаем валидный цвет кнопки (#EE8332 - один из разрешённых пресетов)
      await page.evaluate(() => {
        const colorInp = document.querySelector('.inline-props-panel input[type="color"].ip-color');
        if (!colorInp) return;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(colorInp, '#EE8332');
        colorInp.dispatchEvent(new Event('input',  { bubbles: true }));
        colorInp.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await sleep(300);

      log('✅ Conversion добавлен (цвет #EE8332)');
      continue;
    }

    // ── CONTACT FORM ──
    if (block.type === 'contact_form') {
      await clickSidebarBtn(page, 'Contact Form');
      await sleep(D);
      log('✅ Contact Form добавлен');
      continue;
    }

    // ── IMAGE ──
    if (block.type === 'image') {
      if (!block.src || block.src === '__SKIP_IMG__') continue;

      const before = await page.evaluate(
        () => document.querySelectorAll('.builder-canvas-inner .builder-block').length
      );
      await clickSidebarBtn(page, 'Image');
      await sleep(500);

      for (let i = 0; i < 20; i++) {
        const count = await page.evaluate(
          () => document.querySelectorAll('.builder-canvas-inner .builder-block').length
        );
        if (count > before) break;
        await sleep(200);
      }

      const blockIdx = await page.evaluate(
        () => document.querySelectorAll('.builder-canvas-inner .builder-block').length - 1
      );
      imageQueue.push({ blockIndex: blockIdx, src: block.src, alt: block.alt || '' });
      log(`📌 Image #${blockIdx} добавлен`);
      continue;
    }

    await sleep(D * 0.3);
  }
}

// ── загрузка картинок (второй проход) ────────────────────────────
async function _uploadImages(page, imageQueue, log) {
  if (!imageQueue.length) return;
  log(`⏳ Заливаю ${imageQueue.length} картинок...`);
  const tmpFiles = [];

  for (const item of imageQueue) {
    const allBlocks = await page.$$('.builder-canvas-inner .builder-block');
    const targetBlock = allBlocks[item.blockIndex];
    if (!targetBlock) { log(`⚠️ Блок #${item.blockIndex} не найден`); continue; }

    await targetBlock.click();
    await sleep(400);

    let fileInputHandle = null;
    for (let attempt = 0; attempt < 20; attempt++) {
      fileInputHandle = await page.$('.inline-props-panel input[type="file"][accept*="image"]')
                     || await page.$('input[type="file"][accept*="image"]');
      if (fileInputHandle) break;
      await sleep(150);
    }
    if (!fileInputHandle) { log(`⚠️ File input для блока #${item.blockIndex} не найден`); continue; }

    try {
      const base64 = item.src.split(',')[1];
      const mime   = item.src.match(/data:([^;]+);/)?.[1] || 'image/png';
      const ext    = mime.split('/')[1] || 'png';
      const tmpPath = path.join(TMP_DIR, `blog_img_${Date.now()}_${item.blockIndex}.${ext}`);
      fs.writeFileSync(tmpPath, Buffer.from(base64, 'base64'));
      tmpFiles.push(tmpPath);
      await fileInputHandle.uploadFile(tmpPath);
      await sleep(2000);
      log(`✅ Image #${item.blockIndex} залит`);
    } catch (e) {
      log(`⚠️ Image #${item.blockIndex}: ${e.message}`);
    }
  }

  for (const f of tmpFiles) { try { fs.unlinkSync(f); } catch (_) {} }
}

// ── SETTINGS ──────────────────────────────────────────────────────
async function _fillSettings(page, data, log) {
  await clickTab(page, 'Settings');
  await sleep(500);

  if (data.slug) {
    await page.evaluate((slug) => {
      const inp = document.querySelector('.slug-input');
      if (!inp) return;
      const s = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      s.call(inp, slug);
      inp.dispatchEvent(new Event('input',  { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    }, data.slug);
    log(`✅ Slug: ${data.slug}`);
  }

  if (data.category) {
    await page.evaluate((category) => {
      const sel = document.querySelector('.settings-section select.form-input');
      if (!sel) return;
      for (const opt of sel.querySelectorAll('option')) {
        if (opt.value === category || opt.textContent.trim() === category) {
          const s = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
          s.call(sel, opt.value);
          sel.dispatchEvent(new Event('input',  { bubbles: true }));
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          break;
        }
      }
    }, data.category);
    log(`✅ Категория: ${data.category}`);
  }
}

// ── FAQ ───────────────────────────────────────────────────────────
async function _fillFaq(page, faq, log) {
  if (!faq?.length) return;

  await clickTab(page, 'FAQ');
  await sleep(600);

  await page.evaluate(async (faqItems) => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const sI  = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,   'value').set;
    const sTA = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;

    const getAddBtn = () =>
      document.querySelector('.faq-list')?.closest('.card')?.querySelector('.card-header .btn-primary')
      || document.querySelector('.card-header .btn-primary');

    const initialCount = document.querySelectorAll('.faq-item').length;
    const needToAdd = Math.max(0, faqItems.length - initialCount);

    for (let a = 0; a < needToAdd; a++) {
      const btn = getAddBtn();
      if (!btn) break;
      btn.click();
      for (let w = 0; w < 15; w++) {
        await sleep(150);
        if (document.querySelectorAll('.faq-item').length >= initialCount + a + 1) break;
      }
    }
    await sleep(300);

    const allItems = document.querySelectorAll('.faq-item');
    for (let i = 0; i < faqItems.length; i++) {
      const item = allItems[i];
      if (!item) continue;
      const qInp = item.querySelector('input.form-input[placeholder="Enter question..."]');
      const aTA  = item.querySelector('textarea.form-textarea[placeholder="Enter answer..."]');
      if (qInp) { sI.call(qInp,  faqItems[i].question); qInp.dispatchEvent(new Event('input', { bubbles: true })); }
      if (aTA)  { sTA.call(aTA,  faqItems[i].answer);   aTA.dispatchEvent(new Event('input',  { bubbles: true })); }
    }
  }, faq);

  log(`✅ FAQ: ${faq.length} вопросов`);
}

// ── METADATA ──────────────────────────────────────────────────────
async function _fillMeta(page, meta, log) {
  if (!meta) return;

  await clickTab(page, 'Metadata');
  await sleep(500);

  await page.evaluate((meta) => {
    const sI  = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,   'value').set;
    const sTA = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    const fill = (sel, val) => {
      if (!val) return;
      const el = document.querySelector(sel);
      if (!el) return;
      if (el.tagName === 'TEXTAREA') { sTA.call(el, val); } else { sI.call(el, val); }
      el.dispatchEvent(new Event('input',  { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    fill('input[placeholder="SEO Title tag"]',             meta.title);
    fill('textarea[placeholder="SEO Description tag"]',    meta.description);
    fill('input[placeholder="Open Graph Title"]',          meta.title);
    fill('textarea[placeholder="Open Graph Description"]', meta.description);
    fill('input[placeholder="Facebook Title"]',            meta.title);
    fill('textarea[placeholder="Facebook Description"]',   meta.description);
    fill('input[placeholder="Twitter Title"]',             meta.title);
    fill('textarea[placeholder="Twitter Description"]',    meta.description);
  }, meta);

  log('✅ Metadata заполнена');
}

// ── SAVE DRAFT ────────────────────────────────────────────────────
async function _saveArticle(page, log) {
  // Нативный Puppeteer-клик (trusted event) - Vue выполняет save handler
  const allBtns = await page.$$('button');
  let saveBtn = null;
  for (const btn of allBtns) {
    const txt = await btn.evaluate(el => el.textContent.trim());
    if (/save\s*draft/i.test(txt)) { saveBtn = btn; break; }
    if (!saveBtn && (txt === 'Save' || txt === 'Сохранить')) saveBtn = btn;
  }

  if (!saveBtn) {
    log('⚠️ Кнопка "Save draft" не найдена');
    return;
  }

  const label = await saveBtn.evaluate(el => el.textContent.trim());
  await saveBtn.click();
  log(`✅ Нажал "${label}", жду сохранения...`);

  await page.waitForNetworkIdle({ idleTime: 1000, timeout: 15_000 }).catch(() => null);
  await sleep(2000);

  // Проверяем нет ли ошибки валидации
  const validationError = await page.evaluate(() => {
    const el = document.querySelector('.text-red-500, .text-danger, [class*="error-message"], .alert-danger');
    return el?.innerText?.trim() || null;
  });
  if (validationError) {
    log(`⚠️ Ошибка валидации: ${validationError.slice(0, 100)}`);
  }

  const urlAfter = page.url();
  log(`✅ Сохранено (URL: ${urlAfter})`);
}

// ── главная функция ───────────────────────────────────────────────
async function fillCRM(articleData, onProgress) {
  const log = msg => { console.log('[blog]', msg); if (onProgress) onProgress(msg); };
  const imageQueue = [];

  function findChrome() {
    if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
    return undefined;
  }

  const browser = await puppeteer.launch({
    headless: false,
    executablePath: findChrome(),
    userDataDir: SESSION_DIR,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    defaultViewport: { width: 1440, height: 900 },
  });

  const page = await browser.newPage();

  try {
    await page.goto(BLOG_URL, { waitUntil: 'networkidle2', timeout: 30_000 });
    if (!page.url().includes('/blog')) {
      await _login(page);
      await page.goto(BLOG_URL, { waitUntil: 'networkidle2', timeout: 30_000 });
    }

    log('📋 Нажимаю "Create Blog Page"...');
    // Нативный клик - создаёт статью с ID, URL меняется на /blog/builder/{id}
    const navPromise = page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 15_000 }).catch(() => null);
    const allBtnsCreate = await page.$$('button.btn-primary');
    let createBtn = null;
    for (const btn of allBtnsCreate) {
      const txt = await btn.evaluate(el => el.textContent.trim());
      if (txt.includes('Create Blog Page')) { createBtn = btn; break; }
    }
    if (!createBtn) throw new Error('Кнопка "Create Blog Page" не найдена');
    await createBtn.click();

    await navPromise;
    await sleep(2000);

    const builderUrl = page.url();
    log(`🏗️ Builder: ${builderUrl}`);
    if (!builderUrl.includes('/builder')) {
      await page.waitForSelector('.builder-tab-btn, #page-title', { timeout: 10_000 });
    }

    await _fillBuilder(page, articleData, imageQueue, log);
    await sleep(400);

    await _uploadImages(page, imageQueue, log);
    await _fillSettings(page, articleData, log);
    await _fillFaq(page, articleData.faq || [], log);
    await _fillMeta(page, articleData.meta || null, log);
    await _saveArticle(page, log);

    log('🎉 Статья залита в CRM!');
    return { success: true, url: page.url() };

  } catch (err) {
    log(`❌ Ошибка: ${err.message}`);
    throw err;
  } finally {
    await sleep(1000);
    await browser.close();
  }
}

module.exports = { fillCRM };
