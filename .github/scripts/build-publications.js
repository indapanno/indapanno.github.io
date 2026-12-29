'use strict';
// Сборка страниц «Публикации» (ТЗ: publications_TZ.md).
// Независим от build-terms.js и build-bundles.js: только ЧИТАЕТ термины из json/,
// пишет только в publications/*.html и sitemap_publications.xml (корень сайта).
// Исходники: _src/publications (json/, html/, template/); обложки: publications/covers.
// Ошибочная публикация не создаётся; остальные собираются, в конце процесс завершается с кодом 1.
// Без внешних зависимостей.
const fs = require('fs');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '../..');
const cfg = require('./site-config.js');
const { gitDates } = require('./git-dates.js');
const Season = require('./season-covers.js');
const { escapeHtml } = require(path.join(REPO_ROOT, 'js/render-term.js'));
const { toThaiNumerals } = require(path.join(REPO_ROOT, 'js/thai-numerals.js'));
const Pagination = require(path.join(REPO_ROOT, 'js/pagination.js'));

const LANGS = ['ru', 'thai'];
const PAGE_SIZE = 10; // как в навигаторе и у связок
const KEYS = ['cover', 'headline', 'lead', 'html'];
const ALPHABET = { ru: /[А-Яа-яЁё]/, thai: /[\u0E00-\u0E7F]/ };
const OG_LOCALE = { ru: 'ru_RU', thai: 'th_TH' };
const NAV_TITLE_TEXT = { ru: 'Навигатор по палийским терминам', thai: 'นำทางคำศัพท์บาลี' };
// Автор статей для разметки Article: тот же человек, что на странице «О монахе» (ProfilePage)
const AUTHOR = { ru: 'Индапаньо', thai: 'พระอินทปัญโญ' };
const HREFLANG = { ru: 'ru', thai: 'th' };
// JSON для <script type="application/ld+json">: «<» экранируем, чтобы текст не закрыл тег
const ldJson = o => '<script type="application/ld+json">' + JSON.stringify(o).replace(/</g, '\\u003c') + '</script>';
const IMG_MAX_BYTES = 1024 * 1024;
const THUMB_W = 600; // ширина превью в галерее (как на странице «О монахе»)
const COVER_MIN_WIDTH = 1200;
const COVER_RATIO = 1200 / 630;
const HEADLINE_WARN = 120, LEAD_WARN = 400, TEXT_WARN = 300, META_DESC_MAX = 300;

const S = {
  ru: {
    title: 'Публикации', nav: 'Навигатор по терминам',
    empty: 'Публикации пока не добавлены.',
    desc: 'Публикации о буддизме: статьи, которые помогают разобраться в ключевых понятиях учения и в том, как применять их на практике.',
    pages: 'Страницы', pageWord: 'страница',
    toc: 'Содержание',
    more: 'Читать далее',
    gallery: 'Фото',
    thanks: 'Благодарности',
    news: { title: 'Что нового', updated: 'Обновлено', months: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'], year: 0 },
    app: { launch: 'Запустить', nojs: 'Для приложения нужен JavaScript' },
    cta: { q: 'Хотите узнавать о новых публикациях?', note: 'Не чаще раза в день.', btn: 'Подписаться' },
    callout: { key: 'Ключевая мысль', practice: 'Практика', important: 'Важно' }
  },
  thai: {
    title: 'บทความ', nav: 'นำทางคำศัพท์',
    empty: 'ยังไม่มีบทความ',
    desc: 'บทความเกี่ยวกับพระพุทธศาสนา ช่วยให้เข้าใจแนวคิดสำคัญของคำสอนและการนำไปใช้ในชีวิตจริง',
    pages: 'หน้า', pageWord: 'หน้า',
    toc: 'สารบัญ',
    more: 'อ่านต่อ',
    gallery: 'ภาพ',
    thanks: 'คำขอบคุณ',
    news: { title: 'มีอะไรใหม่', updated: 'อัปเดตเมื่อ', months: ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'], year: 543 },
    app: { launch: 'เริ่ม', nojs: 'แอปนี้ต้องเปิด JavaScript' },
    cta: { q: 'อยากรู้เมื่อมีบทความใหม่ไหม?', note: 'แจ้งเตือนไม่เกินวันละครั้ง', btn: 'ติดตาม' },
    callout: { key: 'ประเด็นสำคัญ', practice: 'ลงมือปฏิบัติ', important: 'โปรดทราบ' }
  }
};

// --- Данные обычных терминов (только чтение) ---
function loadTerms(termsDir) {
  const out = { ru: new Map(), thai: new Map() }; // id -> { interp, name } (толкование и название для поповера)
  const dir = path.join(termsDir, 'json');
  if (!fs.existsSync(dir)) return out;
  LANGS.forEach(lang => {
    const suffix = '_' + lang + '.json';
    fs.readdirSync(dir).filter(f => f.endsWith(suffix) && !f.startsWith('index'))
      .forEach(f => {
        let interp = '', name = '';
        try {
          const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, ''));
          if (d && typeof d.interpretation === 'string') interp = d.interpretation;
          const nm = d && d[lang === 'thai' ? 'term_thai' : 'term_ru'];
          if (typeof nm === 'string') name = nm.replace(/\s+/g, ' ').trim();
        } catch (e) { /* карточку проверяет сборка терминов */ }
        // Русское название — с заглавной буквы; тайское как есть
        if (name && lang === 'ru') name = name.charAt(0).toUpperCase() + name.slice(1);
        out[lang].set(f.slice(0, -suffix.length), { interp, name });
      });
  });
  return out;
}

// --- Картинки: сигнатура и размеры без внешних библиотек ---
function imageInfo(buf) {
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
    return { type: 'png', w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  if (buf.length >= 4 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xFF) { i++; continue; }
      const m = buf[i + 1];
      if (m === 0xFF) { i++; continue; }
      if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) {
        return { type: 'jpg', h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
    return { type: 'jpg', w: 0, h: 0 };
  }
  return null;
}

// Проверка файла в covers/. Возвращает { error: {code,msg} | null, info }
function checkImageFile(coversDir, name, where) {
  const file = path.join(coversDir, name);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return { error: { kind: 'missing', msg: 'нет файла «' + name + '» в ' + (where || 'publications/covers') } };
  if (!/\.(jpe?g|png)$/i.test(name)) return { error: { kind: 'bad', msg: 'файл «' + name + '»: допустимы только jpg, jpeg, png' } };
  const buf = fs.readFileSync(file);
  if (buf.length > IMG_MAX_BYTES) return { error: { kind: 'bad', msg: 'файл «' + name + '» больше 1 МБ (' + Math.round(buf.length / 1024) + ' КБ)' } };
  const info = imageInfo(buf);
  if (!info) return { error: { kind: 'bad', msg: 'файл «' + name + '» не является картинкой jpg/png' } };
  return { error: null, info };
}

// Тёмная версия рисунка для тёмной темы сайта: «имя.png» → «имя-dark.png» в той же папке.
// Нет файла — null (рисунок один). Файл есть, но битый или другого размера — предупреждение 14, null.
// То же для фото галереи (папка publications/gallery, код 23, подпись «фото»).
function darkVersion(coversDir, name, info, soft, code, what) {
  code = code || 14; what = what || 'рисунка';
  if (/-dark\.[A-Za-z]+$/.test(name)) return null;
  const darkName = name.replace(/(\.[A-Za-z]+)$/, '-dark$1');
  if (darkName === name || !fs.existsSync(path.join(coversDir, darkName))) return null;
  const d = checkImageFile(coversDir, darkName);
  if (d.error) { soft.push({ code, msg: 'тёмная версия ' + what + ': ' + d.error.msg + '; во всех темах показана светлая' }); return null; }
  if (d.info.w !== info.w || d.info.h !== info.h) {
    soft.push({ code, msg: 'тёмная версия «' + darkName + '»: размер ' + d.info.w + '×' + d.info.h + ' не совпадает со светлой ' + info.w + '×' + info.h + '; во всех темах показана светлая' });
    return null;
  }
  return { name: darkName, info: d.info };
}

// Крупная версия рисунка для увеличения: «имя.png» → «имя-2x.png» (тёмная: «имя-dark-2x.png»).
// Нет файла — null. Файл битый, больше 1 МБ или с другой пропорцией — предупреждение 14, null (увеличивается сам рисунок).
function zoomVersion(coversDir, name, info, soft) {
  if (/-2x\.[A-Za-z]+$/.test(name)) return null;
  const big = name.replace(/(\.[A-Za-z]+)$/, '-2x$1');
  if (big === name || !fs.existsSync(path.join(coversDir, big))) return null;
  const z = checkImageFile(coversDir, big);
  if (z.error) { soft.push({ code: 14, msg: 'крупная версия рисунка: ' + z.error.msg + '; увеличивается обычная' }); return null; }
  if (!info.w || !info.h || !z.info.w || !z.info.h || Math.abs(z.info.w / z.info.h - info.w / info.h) > 0.01 || z.info.w <= info.w) {
    soft.push({ code: 14, msg: 'крупная версия «' + big + '»: ' + z.info.w + '×' + z.info.h + ' — должна быть шире ' + info.w + ' px и той же пропорции, что ' + info.w + '×' + info.h + '; увеличивается обычная' });
    return null;
  }
  return big;
}

// Сезонные версии обложки (season-covers.js): «имя-spring.jpg» и т. д., тёмные — «имя-spring-dark.jpg».
// Файл битый, другого размера или без тёмной пары (когда у основной она есть) — предупреждение,
// в этот сезон показывается основная. Нет ни одного сезона — null.
function seasonVersions(coversDir, name, info, darkName, warn) {
  if (Season.isVariant(name)) return null;
  const set = { winter: { light: name, dark: darkName || null } };
  Season.EXTRA.forEach(s => {
    const light = Season.fileFor(name, s, false), dark = Season.fileFor(name, s, true);
    const hasLight = fs.existsSync(path.join(coversDir, light)), hasDark = fs.existsSync(path.join(coversDir, dark));
    if (!hasLight) { if (hasDark) warn('сезонная обложка «' + dark + '» без светлой «' + light + '» не показывается'); return; }
    const bad = m => warn('сезонная обложка (' + Season.SEASON_NAME[s] + '): ' + m + '; в этот сезон показывается основная');
    const files = darkName ? [light, dark] : [light];
    if (darkName && !hasDark) return bad('нет тёмной версии «' + dark + '»');
    for (const f of files) {
      const c = checkImageFile(coversDir, f);
      if (c.error) return bad(c.error.msg);
      if (c.info.w !== info.w || c.info.h !== info.h) return bad('размер «' + f + '» ' + c.info.w + '×' + c.info.h + ' не совпадает с основной ' + info.w + '×' + info.h);
    }
    if (!darkName && hasDark) warn('сезонная обложка «' + dark + '»: у основной нет тёмной версии, во всех темах — светлая');
    set[s] = { light, dark: darkName ? dark : null };
  });
  return Object.keys(set).length > 1 ? set : null;
}

// --- Проверка одного JSON плитки (ошибки №1–10, предупреждения) ---
function validateJson(file, lang, text, ctx) {
  const errors = [], warnings = [];
  const err = (code, msg) => errors.push({ code, file, msg });
  let data;
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { err(2, 'невалидный JSON: ' + e.message); return { errors, warnings, data: null }; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) { err(2, 'корень JSON должен быть объектом'); return { errors, warnings, data: null }; }

  KEYS.forEach(k => { if (!(k in data)) err(3, 'отсутствует ключ «' + k + '»'); });
  Object.keys(data).forEach(k => { if (!KEYS.includes(k)) err(3, 'лишний ключ «' + k + '»'); });
  KEYS.forEach(k => {
    if (!(k in data)) return;
    if (typeof data[k] !== 'string' || !data[k].trim()) err(4, '«' + k + '» должно быть непустой строкой');
  });
  ['headline', 'lead'].forEach(k => {
    if (typeof data[k] === 'string' && data[k].trim() && !ALPHABET[lang].test(data[k])) err(9, 'текст «' + k + '» не на языке файла (' + lang + ')');
  });

  const okStr = k => typeof data[k] === 'string' && data[k].trim();
  let coverOk = false, htmlOk = false;
  if (okStr('cover')) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(data.cover)) err(5, '«cover» должно быть именем файла без папок и пробелов');
    else coverOk = true;
  }
  if (okStr('html')) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*\.html$/.test(data.html)) err(5, '«html»: имя статьи — строчные латинские буквы, цифры и дефис, оканчивается на .html');
    else if (data.html === 'index.html' || data.html.startsWith('publications_')) err(15, '«html»: имя «' + data.html + '» зарезервировано (нельзя «index» и имена, начинающиеся с «publications_»)');
    else htmlOk = true;
  }
  if (coverOk) {
    const r = checkImageFile(ctx.coversDir, data.cover);
    if (r.error) err(r.error.kind === 'missing' ? 6 : 8, 'обложка: ' + r.error.msg);
    else if (r.info.w && r.info.h) {
      if (r.info.w < COVER_MIN_WIDTH) warnings.push({ file, msg: 'обложка уже ' + COVER_MIN_WIDTH + ' px (' + r.info.w + '×' + r.info.h + ')' });
      else if (Math.abs(r.info.w / r.info.h / COVER_RATIO - 1) > 0.05) warnings.push({ file, msg: 'пропорция обложки ' + r.info.w + '×' + r.info.h + ' заметно отличается от 1200×630' });
    }
    // Тёмная версия обложки: рядом «имя-dark.расширение» того же размера (битая или другого размера — предупреждение, только светлая)
    if (!r.error) {
      const tmp = [];
      const dv = darkVersion(ctx.coversDir, data.cover, r.info, tmp, 0, 'обложки');
      tmp.forEach(x => warnings.push({ file, msg: x.msg }));
      if (dv) Object.defineProperty(data, 'coverDark', { value: dv.name, enumerable: false });
      const ss = seasonVersions(ctx.coversDir, data.cover, r.info, dv && dv.name, tmp2 => warnings.push({ file, msg: tmp2 }));
      if (ss) Object.defineProperty(data, 'coverSeasons', { value: ss, enumerable: false });
    }
  }
  if (htmlOk && !fs.existsSync(path.join(ctx.htmlDir, data.html))) err(7, 'нет файла статьи «' + data.html + '» в _src/publications/html');
  if (okStr('headline') && data.headline.length > HEADLINE_WARN) warnings.push({ file, msg: '«headline» длиннее ' + HEADLINE_WARN + ' символов (' + data.headline.length + ')' });
  if (okStr('lead') && data.lead.length > LEAD_WARN) warnings.push({ file, msg: '«lead» длиннее ' + LEAD_WARN + ' символов (' + data.lead.length + ')' });
  return { errors, warnings, data: errors.length ? null : data };
}

// --- Статья: проверка и преобразование HTML-фрагмента ---
const VOID = new Set(['br', 'hr', 'img']);
const ALLOWED = {
  h2: [], h3: [], p: [], ul: [], ol: [], li: [], strong: [], em: [], br: [], sup: [], sub: [], code: [], small: [], hr: [],
  a: ['href', 'data-term'], blockquote: [], cite: [], aside: ['class'], figure: [], figcaption: [], img: ['src', 'alt'],
  details: [], summary: [], table: [], thead: [], tbody: [], tr: [], th: ['colspan', 'rowspan'], td: ['colspan', 'rowspan']
};
const CALLOUT_CLASSES = ['callout', 'callout--key', 'callout--practice', 'callout--important'];
const TAG_RE = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][A-Za-z0-9]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/g;
const ATTR_RE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

// Следы ИИ-ассистентов, которые не должны попасть в статью: «[cite: 2]», «oaicite», «【…】» и т.п.
const AI_JUNK = /\[(?:cite|cite_start|source)[^\]]*\]|oaicite|contentReference|turn\d+(?:search|view|news|image|file)\d+|【[^】]*】/i;

const escAttr = v => String(v).replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plain = s => s.replace(/&[A-Za-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').trim();

// --- Обогатители публикаций: <div data-widget="…"> (widgets_TZ.md) ---
// Обёртка только на верхнем уровне статьи; внутри — проверка структуры своими правилами, затем
// тот же разбор процессором статьи (ссылки, термины, экранирование), чтобы правила были едиными.
const WIDGET_KINDS = ['checklist', 'faq', 'publication', 'gallery', 'app', 'thanks', 'news'];
const APP_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const APP_FILES = ['app.json', 'app.js', 'app.css'];
const APP_FONTS_RE = /^[A-Z][A-Za-z0-9+]*(?::wght@[0-9;]+)?(?:&family=[A-Z][A-Za-z0-9+]*(?::wght@[0-9;]+)?)*$/;

// --- Приложение: publications/apps/<имя>/ (app.json, app.js, app.css, data_<язык>.json, необязательный check.js) ---
// Сборка ничего не знает о содержимом приложения: проверяет файлы, общие поля app.json и данных,
// а правила самих данных — функцией из check.js приложения (если он есть).
// Результат: { error: 'текст' } или { app, data, json } (json — данные для встраивания в страницу).
function loadApp(ctx, name, lang) {
  const key = name + ':' + lang;
  if (ctx.apps.cache.has(key)) return ctx.apps.cache.get(key);
  const res = (() => {
    const dir = path.join(ctx.apps.dir, name);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { error: 'нет папки publications/apps/' + name + '/' };
    const missing = APP_FILES.concat('data_' + lang + '.json').filter(f => !fs.existsSync(path.join(dir, f)));
    if (missing.length) return { error: 'в publications/apps/' + name + '/ нет файлов: ' + missing.join(', ') };
    const readJson = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8').replace(/^\uFEFF/, ''));
    let app, data;
    try { app = readJson('app.json'); } catch (e) { return { error: 'app.json: невалидный JSON (' + e.message + ')' }; }
    const str = v => typeof v === 'string' && v.trim() !== '';
    if (!app || app.name !== name) return { error: 'app.json: «name» должно быть «' + name + '»' };
    if (!str(app.version)) return { error: 'app.json: нет «version»' };
    if (!Array.isArray(app.langs) || !app.langs.includes(lang)) return { error: 'app.json: язык «' + lang + '» не указан в «langs»' };
    for (const k of ['title', 'description']) {
      if (!app[k] || !str(app[k][lang])) return { error: 'app.json: нет «' + k + '» на языке «' + lang + '»' };
    }
    // Необязательный шрифт Google Fonts для приложения (например, тайский Sarabun у плеера): подключается только к статьям с приложением
    if (app.fonts !== undefined && (!str(app.fonts) || !APP_FONTS_RE.test(app.fonts))) return { error: 'app.json: «fonts» — семейства Google Fonts вида «Sarabun:wght@400;500»' };
    try { data = readJson('data_' + lang + '.json'); } catch (e) { return { error: 'data_' + lang + '.json: невалидный JSON (' + e.message + ')' }; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: 'data_' + lang + '.json: корень должен быть объектом' };
    if (data.app !== name) return { error: 'data_' + lang + '.json: «app» должно быть «' + name + '»' };
    if (data.lang !== lang) return { error: 'data_' + lang + '.json: «lang» должно быть «' + lang + '»' };
    if (data.version !== app.version) return { error: 'data_' + lang + '.json: версия «' + data.version + '» не совпадает с app.json («' + app.version + '»)' };
    const checkFile = path.join(dir, 'check.js');
    if (fs.existsSync(checkFile)) {
      const all = {};
      app.langs.forEach(l => { try { all[l] = readJson('data_' + l + '.json'); } catch (e) { all[l] = null; } });
      let problems;
      try { problems = require(checkFile)(data, { lang, all }); } catch (e) { return { error: 'check.js упал: ' + e.message }; }
      if (Array.isArray(problems) && problems.length) return { error: 'data_' + lang + '.json: ' + problems.slice(0, 5).join('; ') + (problems.length > 5 ? ' (и ещё ' + (problems.length - 5) + ')' : '') };
    }
    // В <script type="application/json"> нельзя «</script>»: экранируем «<» и разделители строк
    const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    return { app, data, json };
  })();
  ctx.apps.cache.set(key, res);
  return res;
}
const PUB_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.html$/;
const INLINE_TAGS = new Set(['strong', 'em', 'a', 'sup', 'sub', 'code', 'small', 'br', 'span']);
const FAQ_SUMMARY_TAGS = new Set(['strong', 'em']);
const FAQ_ANSWER_TAGS = new Set(['p', 'ul', 'ol', 'li', 'blockquote', 'cite', 'strong', 'em', 'a', 'sup', 'sub', 'code', 'small', 'br', 'span']);
const escData = v => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Обложка: одна картинка или пара «светлая + тёмная» (видна одна — по теме сайта, как у рисунков и галерей)
// Сезонные обложки (season-covers.js): обложка сезона сборки, у картинок — data-seasons для браузера
let SEASON = 'winter';
const coverSet = d => d.coverSeasons || { winter: { light: d.cover, dark: d.coverDark || null } };
const coverNow = d => Season.current(coverSet(d), SEASON).light;
function coverImgs(d, attrs) {
  return Season.imgs(coverSet(d), SEASON, attrs, cfg.coverPath);
}

// Плитка публикации: одна функция для списка и для вставки в статью
function tileAnchor(lang, d) {
  return '<a class="pub-tile" href="' + cfg.articlePath(d.html) + '">'
    + '<span class="pub-tile-cover">' + coverImgs(d, ' alt="" loading="lazy" width="1200" height="630"') + '</span>'
    + '<span class="pub-tile-body"><span class="pub-tile-title">' + escapeHtml(d.headline) + '</span>'
    + '<span class="pub-tile-lead">' + escapeHtml(d.lead) + '</span>'
    + '<span class="pub-tile-more">' + S[lang].more + '</span></span></a>';
}

// Теги и текст фрагмента по порядку (свой экземпляр регулярки: общий TAG_RE не трогаем)
function scanTokens(inner) {
  const re = new RegExp(TAG_RE.source, 'g');
  const out = [];
  let last = 0, m;
  while ((m = re.exec(inner)) !== null) {
    if (m.index > last) out.push({ text: inner.slice(last, m.index) });
    last = re.lastIndex;
    if (m[0].startsWith('<!--')) continue;
    out.push({ closing: m[1] === '/', tag: m[2].toLowerCase(), start: m.index, end: re.lastIndex, attrs: (m[3] || '').trim() });
  }
  if (last < inner.length) out.push({ text: inner.slice(last) });
  return out;
}
const isWs = t => t.text !== undefined && !t.text.trim();
const isTag = (t, name, closing) => !!t && t.text === undefined && t.tag === name && t.closing === closing;
const emptyText = raw => !plain(raw.replace(/<[^>]*>/g, ' '));

function parseChecklist(inner) {
  const bad = msg => ({ error: { code: 17, msg: 'чек-лист: ' + msg } });
  const T = scanTokens(inner);
  const items = [];
  let i = 0, seenUl = false;
  while (i < T.length) {
    if (isWs(T[i])) { i++; continue; }
    if (!isTag(T[i], 'ul', false) || seenUl) return bad('внутри обёртки нужен ровно один список <ul> без другого содержимого');
    if (T[i].attrs) return bad('<ul> без атрибутов');
    seenUl = true; i++;
    let closed = false;
    while (i < T.length) {
      const u = T[i];
      if (isWs(u)) { i++; continue; }
      if (isTag(u, 'ul', true)) { closed = true; i++; break; }
      if (!isTag(u, 'li', false)) return bad('внутри <ul> разрешены только пункты <li>');
      if (u.attrs) return bad('<li> без атрибутов');
      const from = u.end;
      i++;
      let ok = false;
      while (i < T.length) {
        const v = T[i];
        if (v.text !== undefined) { i++; continue; }
        if (isTag(v, 'li', true)) { ok = true; break; }
        if (!INLINE_TAGS.has(v.tag)) return bad('в пункте разрешены только строчные теги, найден <' + v.tag + '>');
        i++;
      }
      if (!ok) return bad('не закрыт <li>');
      const raw = inner.slice(from, T[i].start);
      if (emptyText(raw)) return bad('пустой пункт');
      items.push(raw.trim());
      i++;
    }
    if (!closed) return bad('не закрыт <ul>');
  }
  if (!seenUl) return bad('нет списка <ul>');
  if (!items.length) return bad('в списке нет пунктов');
  return { items };
}

function parseFaq(inner) {
  const bad = msg => ({ error: { code: 18, msg: 'вопросы и ответы: ' + msg } });
  const T = scanTokens(inner);
  const items = [];
  let i = 0;
  while (i < T.length) {
    if (isWs(T[i])) { i++; continue; }
    if (!isTag(T[i], 'details', false)) return bad('внутри обёртки разрешены только <details>');
    if (T[i].attrs) return bad('<details> без атрибутов');
    i++;
    while (i < T.length && isWs(T[i])) i++;
    if (!isTag(T[i], 'summary', false)) return bad('<details> должен начинаться с <summary>');
    const sFrom = T[i].end;
    i++;
    while (i < T.length && !isTag(T[i], 'summary', true)) {
      if (T[i].text === undefined && !FAQ_SUMMARY_TAGS.has(T[i].tag)) return bad('в <summary> разрешены только <strong> и <em>, найден <' + T[i].tag + '>');
      i++;
    }
    if (i >= T.length) return bad('не закрыт <summary>');
    const sRaw = inner.slice(sFrom, T[i].start), aFrom = T[i].end;
    i++;
    while (i < T.length && !isTag(T[i], 'details', true)) {
      if (T[i].text === undefined && !FAQ_ANSWER_TAGS.has(T[i].tag)) return bad('в ответе недопустим <' + T[i].tag + '>');
      i++;
    }
    if (i >= T.length) return bad('не закрыт <details>');
    const aRaw = inner.slice(aFrom, T[i].start);
    i++;
    if (emptyText(sRaw)) return bad('пустой вопрос (<summary>)');
    if (emptyText(aRaw)) return bad('пустой ответ');
    items.push({ q: sRaw.trim(), a: aRaw.trim() });
  }
  if (!items.length) return bad('нет ни одного <details>');
  return { items };
}

// Возвращает { html, text, soft } или { error: {code, msg} }
// --- Благодарности: <div data-widget="thanks"> — необязательный <p> (вводная строка) и один список <ol> (с номерами) или <ul>.
// Пункт: [<small>обращение, статус, должность</small>] Имя [<br>продолжение, например «и её сестра <strong>Имя</strong>»] [<em>за что</em>]
const THANKS_TAGS = new Set(['small', 'em', 'br', 'strong']);
// Что нового: <div data-widget="news" data-updated="ГГГГ-ММ-ДД" data-app="имя (необязательно)"><ul><li>ГГГГ-ММ-ДД | Новость</li>…</ul></div>
// Всегда не больше трёх коротких новостей: блок не растёт с годами. Четвёртая или длинная — ошибка, и статья не собирается
const NEWS_MAX = 3, NEWS_LEN = 80;
const NEWS_RE = /^(\d{4}-\d{2}-\d{2}) \| ([^|<>]+)$/;
function newsDate(v) { // «ГГГГ-ММ-ДД» → { key, y, mo, d } или null, если такой даты нет
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || '');
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number), t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? { key: v, y, mo, d } : null;
}
function parseNews(inner, updated) {
  const bad = msg => ({ error: { code: 27, msg: 'что нового: ' + msg } });
  const upd = newsDate(updated);
  if (!upd) return bad('нужен атрибут data-updated="ГГГГ-ММ-ДД" — дата последнего обновления');
  const T = scanTokens(inner).filter(t => !isWs(t));
  if (T.length < 2 || !isTag(T[0], 'ul', false) || T[0].attrs || !isTag(T[T.length - 1], 'ul', true)) return bad('внутри обёртки — один список <ul> без атрибутов');
  const items = [];
  for (let i = 1; i < T.length - 1;) {
    if (!isTag(T[i], 'li', false) || T[i].attrs) return bad('внутри <ul> — только <li> без атрибутов');
    const from = T[i].end; i++;
    while (i < T.length - 1 && !isTag(T[i], 'li', true)) {
      if (T[i].text === undefined) return bad('в новости — только текст «ГГГГ-ММ-ДД | Новость»');
      i++;
    }
    if (i >= T.length - 1) return bad('не закрыт <li>');
    const line = decodeEnt(inner.slice(from, T[i].start)).replace(/\s+/g, ' ').trim();
    i++;
    const m = NEWS_RE.exec(line), date = m && newsDate(m[1]);
    if (!date) return bad('новость «' + line.slice(0, 60) + '» — нужен вид «2026-12-29 | Что появилось»');
    const title = m[2].trim();
    if (title.length > NEWS_LEN) return bad('новость длиннее ' + NEWS_LEN + ' знаков: «' + title.slice(0, 60) + '…»');
    if (date.key > upd.key) return bad('новость от ' + date.key + ' позже data-updated (' + upd.key + ')');
    if (items.length && date.key > items[items.length - 1].date.key) return bad('новости идут от свежей к старой: «' + date.key + '» позже предыдущей');
    items.push({ date, title });
  }
  if (!items.length) return bad('нет ни одной новости');
  if (items.length > NEWS_MAX) return bad('новостей ' + items.length + ', а можно не больше ' + NEWS_MAX + ': новая вытесняет самую старую');
  return { items, updated: upd };
}

function parseThanks(inner) {
  const bad = msg => ({ error: { code: 26, msg: 'благодарности: ' + msg } });
  const T = scanTokens(inner);
  let i = 0, intro = null, list = null;
  const items = [];
  const skip = () => { while (i < T.length && isWs(T[i])) i++; };
  skip();
  if (i < T.length && isTag(T[i], 'p', false)) {
    if (T[i].attrs) return bad('<p> без атрибутов');
    const from = T[i].end; i++;
    while (i < T.length && !isTag(T[i], 'p', true)) {
      if (T[i].text === undefined && !['strong', 'em'].includes(T[i].tag)) return bad('во вводной строке допустимы только strong и em');
      i++;
    }
    if (i >= T.length) return bad('не закрыт <p>');
    intro = inner.slice(from, T[i].start).trim();
    if (emptyText(intro)) return bad('пустая вводная строка');
    i++; skip();
  }
  if (!(i < T.length && (isTag(T[i], 'ol', false) || isTag(T[i], 'ul', false)))) return bad('нужен список <ol> или <ul> (перед ним — не больше одного <p>)');
  if (T[i].attrs) return bad('<' + T[i].tag + '> без атрибутов');
  list = T[i].tag; i++;
  let closed = false;
  while (i < T.length) {
    const u = T[i];
    if (isWs(u)) { i++; continue; }
    if (isTag(u, list, true)) { closed = true; i++; break; }
    if (!isTag(u, 'li', false)) return bad('в списке разрешены только пункты <li>');
    if (u.attrs) return bad('<li> без атрибутов');
    i++;
    // части пункта: role (<small>), name, also (после <br>), why (<em> в конце)
    const it = { role: '', name: '', also: '', why: '' };
    let part = 'name', seenName = false, ok = false;
    while (i < T.length) {
      const v = T[i];
      if (isTag(v, 'li', true)) { ok = true; i++; break; }
      if (v.text !== undefined) {
        if (v.text.trim() && it.why) return bad('после <em>за что</em> в пункте ничего не пишется');
        it[part] += v.text; if (part === 'name' && v.text.trim()) seenName = true; i++; continue;
      }
      if (!THANKS_TAGS.has(v.tag)) return bad('в пункте допустимы только small, br, strong, em; найден <' + v.tag + '>');
      if (v.attrs) return bad('<' + v.tag + '> без атрибутов');
      if (v.tag === 'small' && !v.closing) {
        if (seenName || it.role) return bad('<small> (обращение, статус) — только в начале пункта, один раз');
        const from = v.end; i++;
        while (i < T.length && !isTag(T[i], 'small', true)) { if (T[i].text === undefined) return bad('внутри <small> — только текст'); i++; }
        if (i >= T.length) return bad('не закрыт <small>');
        it.role = inner.slice(from, T[i].start); if (emptyText(it.role)) return bad('пустой <small>');
        i++; continue;
      }
      if (v.tag === 'em' && !v.closing) {
        if (!seenName) return bad('<em>за что</em> — после имени');
        if (it.why) return bad('<em> — один раз, в конце пункта');
        const from = v.end; i++;
        while (i < T.length && !isTag(T[i], 'em', true)) { if (T[i].text === undefined) return bad('внутри <em> — только текст'); i++; }
        if (i >= T.length) return bad('не закрыт <em>');
        it.why = inner.slice(from, T[i].start); if (emptyText(it.why)) return bad('пустой <em>');
        i++; continue;
      }
      if (v.tag === 'br') {
        if (!seenName || part === 'also' || it.why) return bad('<br> — один раз, после имени');
        part = 'also'; i++; continue;
      }
      if (v.tag === 'strong') {
        if (part !== 'also') return bad('<strong> — только в продолжении после <br>');
        if (v.closing) { it.also += '</strong>'; i++; continue; }
        it.also += '<strong>'; i++; continue;
      }
      return bad('неожиданный тег </' + v.tag + '>');
    }
    if (!ok) return bad('не закрыт <li>');
    if (emptyText(it.name)) return bad('в пункте нет имени');
    if (part === 'also' && emptyText(it.also)) return bad('пустое продолжение после <br>');
    items.push(it);
  }
  if (!closed) return bad('не закрыт <' + list + '>');
  skip();
  if (i < T.length) return bad('после списка ничего не пишется');
  if (!items.length) return bad('в списке нет пунктов');
  return { intro, numbered: list === 'ol', items };
}

// --- Галерея: <div data-widget="gallery"> из <figure><img src data-place data-date><figcaption>…</figcaption></figure> ---
const GALLERY_IMG_ATTRS = ['src', 'alt', 'data-place', 'data-date'];
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
function attrsOf(src) {
  const o = {};
  let m;
  const re = new RegExp(ATTR_RE.source, 'g');
  while ((m = re.exec(src || '')) !== null) o[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '';
  return o;
}
const decodeEnt = v => String(v).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function parseGallery(inner) {
  const bad = msg => ({ error: { code: 22, msg: 'галерея: ' + msg } });
  const T = scanTokens(inner);
  const items = [];
  let i = 0;
  while (i < T.length) {
    if (isWs(T[i])) { i++; continue; }
    if (!isTag(T[i], 'figure', false)) return bad('внутри обёртки разрешены только фото <figure> (найдено: ' + (T[i].text !== undefined ? 'текст' : '<' + (T[i].closing ? '/' : '') + T[i].tag + '>') + ')');
    if (T[i].attrs) return bad('<figure> без атрибутов');
    i++;
    let img = null, caption = null, closed = false;
    while (i < T.length) {
      const u = T[i];
      if (isWs(u)) { i++; continue; }
      if (isTag(u, 'figure', true)) { closed = true; i++; break; }
      if (isTag(u, 'img', false)) {
        if (img || caption !== null) return bad('в одном <figure> должно быть одно <img>, затем необязательная <figcaption>');
        const a = attrsOf(u.attrs);
        const extra = Object.keys(a).filter(k => !GALLERY_IMG_ATTRS.includes(k));
        if (extra.length) return bad('у <img> лишние атрибуты: ' + extra.join(', ') + ' (допустимы src, alt, data-place, data-date)');
        const src = (a.src || '').trim();
        if (!FILE_NAME_RE.test(src)) return bad('src «' + src.slice(0, 40) + '» должен быть именем файла из publications/gallery (без папок и ссылок)');
        img = { src, alt: (a.alt || '').trim(), place: (a['data-place'] || '').trim(), date: (a['data-date'] || '').trim() };
        i++; continue;
      }
      if (isTag(u, 'figcaption', false)) {
        if (!img || caption !== null) return bad('<figcaption> идёт после <img>, одна на фото');
        if (u.attrs) return bad('<figcaption> без атрибутов');
        const nx = T[i + 1], cl = nx && nx.text !== undefined ? T[i + 2] : nx;
        if (!isTag(cl, 'figcaption', true)) return bad('в подписи <figcaption> допустим только текст');
        caption = nx && nx.text !== undefined ? nx.text.replace(/\s+/g, ' ').trim() : '';
        if (!caption) return bad('пустая подпись <figcaption> (уберите её, если описания нет)');
        i += nx && nx.text !== undefined ? 3 : 2; continue;
      }
      return bad('внутри <figure> разрешены только <img> и <figcaption>');
    }
    if (!closed) return bad('не закрыт <figure>');
    if (!img) return bad('в <figure> нет <img>');
    items.push(Object.assign(img, { caption: caption || '' }));
  }
  if (!items.length) return bad('нет ни одного фото');
  return { items };
}

// Превью фото галереи: publications/gallery/thumbs/<имя>, создаётся один раз на содержимое фото
// (учёт в thumbs/.sources.json: имя → sha1 исходника). Без инструмента — показывается само фото.
function thumbFor(ctx, name, info) {
  const g = ctx.gallery;
  if (g.cache.has(name)) return g.cache.get(name);
  g.used.add(name);
  const src = path.join(g.dir, name), dst = path.join(g.thumbsDir, name);
  const tw = info.w && info.w > THUMB_W ? THUMB_W : info.w;
  const calc = { w: tw, h: info.w ? Math.round(info.h * tw / info.w) : info.h };
  let res = { src: cfg.galleryPath(name), w: info.w, h: info.h };
  const hash = crypto.createHash('sha1').update(fs.readFileSync(src)).digest('hex');
  let ok = g.record[name] === hash && fs.existsSync(dst);
  if (!ok && g.thumbnailer) {
    fs.mkdirSync(g.thumbsDir, { recursive: true });
    try { ok = g.thumbnailer(src, dst, THUMB_W) !== false && fs.existsSync(dst); } catch (e) { ok = false; }
    if (ok) { g.record[name] = hash; g.changed = true; }
    else g.warn.add('превью «' + name + '» не создано; в галерее показывается само фото');
  }
  if (ok) {
    const ti = fs.existsSync(dst) ? imageInfo(fs.readFileSync(dst)) : null;
    res = { src: cfg.galleryPath('thumbs/' + name), w: ti && ti.w ? ti.w : calc.w, h: ti && ti.h ? ti.h : calc.h };
  } else if (!g.thumbnailer) g.noTool = true;
  g.cache.set(name, res);
  return res;
}

// Инструмент превью по умолчанию — ImageMagick (magick или convert); нет — false
function defaultThumbnailer() {
  for (const bin of ['magick', 'convert']) {
    try { execFileSync(bin, ['-version'], { stdio: 'ignore' }); }
    catch (e) { continue; }
    return (src, dst, w) => {
      execFileSync(bin, [src, '-auto-orient', '-resize', w + 'x>', '-strip', '-quality', '82', dst], { stdio: 'ignore' });
      return true;
    };
  }
  return false;
}

function renderWidget(kind, attrs, inner, lang, ctx, wstate) {
  const soft = [];
  let text = '';
  const sub = raw => {
    const r = processArticle(raw, lang, ctx, { inner: true });
    r.soft.forEach(x => soft.push(x));
    text += ' ' + r.text;
    return r;
  };
  const subFail = (r, where) => ({ error: { code: 11, msg: where + ': ' + r.errors[0].msg } });

  if (kind === 'checklist') {
    const p = parseChecklist(inner);
    if (p.error) return p;
    const lis = [];
    for (const raw of p.items) {
      const r = sub(raw);
      if (r.errors.length) return subFail(r, 'чек-лист');
      lis.push('<li><label><input type="checkbox"><span>' + r.html + '</span></label></li>');
    }
    wstate.check++;
    return { soft, text, html: '<div class="pub-check" data-check="' + wstate.check + '">'
      + '<ul class="pub-check-list">' + lis.join('') + '</ul></div>' };
  }

  if (kind === 'faq') {
    const p = parseFaq(inner);
    if (p.error) return p;
    const parts = [];
    for (const it of p.items) {
      const q = sub(it.q);
      if (q.errors.length) return subFail(q, 'вопросы и ответы');
      const a = sub(it.a);
      if (a.errors.length) return subFail(a, 'вопросы и ответы');
      parts.push('<details class="pub-faq-item"><summary>' + q.html + '</summary><div class="pub-faq-answer">' + a.html + '</div></details>');
    }
    return { soft, text, html: '<div class="pub-faq">' + parts.join('') + '</div>' };
  }

  if (kind === 'news') {
    if (wstate.news) return { error: { code: 27, msg: 'что нового: в публикации может быть только один такой блок' } };
    wstate.news = true;
    const p = parseNews(inner, attrs['data-updated']);
    if (p.error) return p;
    const st = S[lang].news;
    // Версия — сама из app.json приложения: «Плеер 1.20» (1.20.0 → 1.20)
    let ver = '';
    if ('data-app' in attrs) {
      const name = attrs['data-app'].trim(), a = APP_NAME_RE.test(name) ? loadApp(ctx, name, lang) : { error: 'неверное имя' };
      if (a.error) return { error: { code: 27, msg: 'что нового: приложение «' + name.slice(0, 40) + '»: ' + a.error } };
      ver = ' · ' + ((a.app.short && a.app.short[lang]) || a.app.title[lang]) + '\u00a0' + a.app.version.replace(/^(\d+\.\d+)\.0$/, '$1');
    }
    // Год у новости — только если он не тот, что в строке «Обновлено»
    const day = (d, year) => '<time datetime="' + d.key + '">' + d.d + '\u00a0' + st.months[d.mo - 1] + (year ? ' ' + (d.y + st.year) : '') + '</time>';
    const rows = p.items.map(it => { text += ' ' + it.title; return '<li class="pub-new">' + day(it.date, it.date.y !== p.updated.y) + '<span class="pub-new-t">' + escData(it.title) + '</span></li>'; });
    return { soft, text, html: '<section class="pub-news" aria-label="' + st.title + '"><p class="pub-news-title">' + st.title + '</p>'
      + '<p class="pub-news-note">' + st.updated + ' ' + day(p.updated, true) + escData(ver) + '</p><ul class="pub-news-list">' + rows.join('') + '</ul></section>' };
  }

  if (kind === 'thanks') {
    const p = parseThanks(inner);
    if (p.error) return p;
    const piece = (raw, cls) => {
      const r = sub(raw.trim());
      if (r.errors.length) return { error: subFail(r, 'благодарности').error };
      return { html: '<span class="' + cls + '">' + r.html + '</span>' };
    };
    const lis = [];
    for (const it of p.items) {
      const parts = [];
      for (const [k, cls] of [['role', 'pub-thanks-role'], ['name', 'pub-thanks-name'], ['also', 'pub-thanks-also'], ['why', 'pub-thanks-why']]) {
        if (!it[k] || emptyText(it[k])) continue;
        const x = piece(it[k], cls);
        if (x.error) return { error: x.error };
        parts.push(x.html);
      }
      lis.push('<li>' + parts.join('') + '</li>');
    }
    let intro = '';
    if (p.intro) {
      const r = sub(p.intro);
      if (r.errors.length) return subFail(r, 'благодарности');
      intro = '<p class="pub-thanks-intro">' + r.html + '</p>';
    }
    const tag = p.numbered ? 'ol' : 'ul';
    return { soft, text, html: '<section class="pub-thanks' + (p.numbered ? ' pub-thanks--num' : '') + '" aria-label="' + S[lang].thanks + '">'
      + '<p class="pub-thanks-title">' + S[lang].thanks + '</p>' + intro
      + '<' + tag + ' class="pub-thanks-list">' + lis.join('') + '</' + tag + '></section>' };
  }

  if (kind === 'gallery') {
    const p = parseGallery(inner);
    if (p.error) return p;
    const lis = [];
    const shapes = new Set();   // форма фото: горизонтальное, вертикальное, квадратное — по ней форма плиток превью
    for (const it of p.items) {
      const r = checkImageFile(ctx.gallery.dir, it.src, 'publications/gallery');
      if (r.error) { soft.push({ code: 23, msg: 'галерея: ' + r.error.msg + '; фото пропущено' }); continue; }
      const t = thumbFor(ctx, it.src, r.info);
      if (r.info.w && r.info.h) shapes.add(r.info.h > r.info.w * 1.05 ? 'portrait' : r.info.w > r.info.h * 1.05 ? 'landscape' : 'square');
      const alt = it.caption || it.alt;
      const meta = [it.place, it.date].filter(Boolean).map(decodeEnt).join(', ');
      text += ' ' + plain(it.caption);
      // Тёмная версия фото: рядом «имя-dark.расширение» того же размера → два превью, видно одно — по теме сайта;
      // окно просмотра (js/gallery.js) берёт полное фото по теме из data-dark
      const dv = darkVersion(ctx.gallery.dir, it.src, r.info, soft, 23, 'фото');
      const thumbImg = (tt, cls) => '<img' + (cls ? ' class="' + cls + '"' : '') + ' src="' + escAttr(tt.src) + '" alt="' + escData(decodeEnt(alt)) + '"'
        + (tt.w && tt.h ? ' width="' + tt.w + '" height="' + tt.h + '"' : '') + ' loading="lazy" decoding="async">';
      const imgs = dv ? thumbImg(t, 'pub-img-light') + thumbImg(thumbFor(ctx, dv.name, dv.info), 'pub-img-dark') : thumbImg(t);
      lis.push('<li><figure class="gallery-item"><a class="gallery-link" href="' + escAttr(cfg.galleryPath(it.src)) + '"'
        + (dv ? ' data-dark="' + escAttr(cfg.galleryPath(dv.name)) + '"' : '')
        + (meta ? ' data-meta="' + escData(meta) + '"' : '') + '>'
        + imgs + '</a>'
        + (it.caption ? '<figcaption>' + escapeHtml(decodeEnt(it.caption)) + '</figcaption>' : '') + '</figure></li>');
    }
    if (!lis.length) return { soft, text, html: '' };
    wstate.gallery = true;
    // Плитки: все горизонтальные — 3:2 (без класса), все вертикальные — 3:4, смешанные (или квадратные) — квадрат
    const shapeCls = shapes.size === 1 && shapes.has('portrait') ? ' gallery--portrait'
      : shapes.size > 1 || shapes.has('square') ? ' gallery--mixed' : '';
    return { soft, text, html: '<section class="gallery' + shapeCls + '" aria-label="' + S[lang].gallery + '"><ul class="gallery-grid">' + lis.join('') + '</ul></section>' };
  }

  if (kind === 'app') {
    const bad24 = msg => ({ error: { code: 24, msg: 'приложение: ' + msg } });
    if (!('data-app' in attrs)) return bad24('нет атрибута data-app');
    const name = attrs['data-app'].trim();
    if (!APP_NAME_RE.test(name)) return bad24('data-app «' + name.slice(0, 40) + '»: имя приложения — строчные латинские буквы, цифры и дефис');
    if (inner.trim()) return bad24('обёртка должна быть пустой');
    const a = loadApp(ctx, name, lang);
    if (a.error) { soft.push({ code: 25, msg: 'приложение «' + name + '»: ' + a.error + '; карточка не выведена' }); return { soft, text, html: '' }; }
    const first = !wstate.apps.has(name);
    wstate.apps.set(name, a.app.version);
    if (a.app.fonts) wstate.fonts.add(a.app.fonts);
    const st = S[lang].app;
    const nojs = a.app.nojs && typeof a.app.nojs[lang] === 'string' && a.app.nojs[lang].trim() ? a.app.nojs[lang] : st.nojs;
    // Необязательное короткое название (app.json «short») — для плавающей кнопки на телефоне
    const short = a.app.short && typeof a.app.short[lang] === 'string' && a.app.short[lang].trim() ? a.app.short[lang].trim() : '';
    return { soft, text, html: '<section class="app-card" data-app="' + name + '" data-app-lang="' + lang + '" data-app-version="' + escAttr(a.app.version) + '"'
      + (short ? ' data-app-short="' + escAttr(short) + '"' : '') + '>'
      + '<div class="app-card-icon" aria-hidden="true"></div>'
      + '<div class="app-card-body"><p class="app-card-title">' + escapeHtml(a.app.title[lang]) + '</p>'
      + '<p class="app-card-desc">' + escapeHtml(a.app.description[lang]) + '</p>'
      + '<p class="app-card-progress" hidden></p>'
      + '<p class="app-card-nojs">' + escapeHtml(nojs) + '</p>'
      + '<button type="button" class="app-card-btn" hidden>' + st.launch + '</button></div></section>'
      + (first ? '<script type="application/json" data-app-data="' + name + '">' + a.json + '</script>' : '') };
  }

  // publication
  const bad = msg => ({ error: { code: 19, msg: 'плитка: ' + msg } });
  if (!('data-publication' in attrs)) return bad('нет атрибута data-publication');
  const name = attrs['data-publication'].trim();
  if (!PUB_NAME_RE.test(name)) return bad('data-publication «' + name.slice(0, 40) + '»: нужно имя статьи (строчные латинские буквы, цифры, дефис, .html)');
  if (inner.trim()) return bad('обёртка должна быть пустой');
  const map = ctx.pubMap && ctx.pubMap[lang];
  const d = map && map.get(name);
  if (d) return { soft, text, html: '<div class="pub-tile-embed">' + tileAnchor(lang, d) + '</div>' };
  const other = lang === 'ru' ? 'thai' : 'ru';
  if (ctx.pubAny && ctx.pubAny[other].has(name) && !ctx.pubAny[lang].has(name)) return bad('публикация «' + name + '» на другом языке; плитка только того же языка');
  soft.push({ code: 20, msg: 'плитка: публикации «' + name + '» нет или она не создана из-за ошибки; плитка не выведена' });
  return { soft, text, html: '' };
}

function processArticle(src, lang, ctx, opts) {
  const errors = [], soft = [];
  const wstate = { check: 0, gallery: false, figures: false, news: false, apps: new Map(), fonts: new Set() };
  const fail = msg => errors.push({ code: 11, msg });
  const out = [];
  const stack = [];
  const h2s = [];
  let secN = 0, text = '', h2Open = null;

  const addText = raw => {
    out.push(raw);
    text += ' ' + plain(raw);
    if (h2Open) h2Open.raw += raw;
  };

  TAG_RE.lastIndex = 0;
  let last = 0, m;
  const rest = src.replace(/^\uFEFF/, '');
  while ((m = TAG_RE.exec(rest)) !== null) {
    const between = rest.slice(last, m.index);
    if (between.includes('<')) { fail('лишний символ «<» в тексте (используйте &lt;): «' + between.slice(between.indexOf('<'), between.indexOf('<') + 30).replace(/\s+/g, ' ') + '»'); break; }
    const junk1 = between.match(AI_JUNK);
    if (junk1) { fail('служебный мусор ИИ в тексте: «' + junk1[0].slice(0, 40) + '»'); break; }
    if (between) addText(between);
    last = TAG_RE.lastIndex;
    if (m[0].startsWith('<!--')) continue;

    const closing = m[1] === '/', tag = m[2].toLowerCase(), attrSrc = m[3] || '', selfClose = m[4] === '/';
    if (tag === 'div') {
      if (closing) { fail('закрывающий </div> без открывающего <div data-widget="…">'); break; }
      const wa = {};
      let wm;
      ATTR_RE.lastIndex = 0;
      while ((wm = ATTR_RE.exec(attrSrc)) !== null) wa[wm[1].toLowerCase()] = wm[2] !== undefined ? wm[2] : wm[3] !== undefined ? wm[3] : wm[4] !== undefined ? wm[4] : '';
      if (!('data-widget' in wa)) { fail('тег <div> не разрешён (допустим только <div data-widget="checklist|faq|publication|gallery|app|thanks">)'); break; }
      const w16 = msg => errors.push({ code: 16, msg });
      const kind = wa['data-widget'].trim();
      if (!WIDGET_KINDS.includes(kind)) { w16('неизвестное значение data-widget «' + kind + '» (допустимо: ' + WIDGET_KINDS.join(', ') + ')'); break; }
      const extra = Object.keys(wa).filter(k => k !== 'data-widget' && !(kind === 'publication' && k === 'data-publication') && !(kind === 'app' && k === 'data-app') && !(kind === 'news' && (k === 'data-updated' || k === 'data-app')));
      if (extra.length) { w16('у обёртки «' + kind + '» лишние атрибуты: ' + extra.join(', ')); break; }
      if (stack.length) { w16('обёртка data-widget допустима только на верхнем уровне статьи (найдена внутри <' + stack[stack.length - 1].tag + '>)'); break; }
      const from = TAG_RE.lastIndex;
      const closeRe = /<\/div\s*>/gi;
      closeRe.lastIndex = from;
      const cm = closeRe.exec(rest);
      if (!cm) { w16('не закрыта обёртка <div data-widget="' + kind + '">'); break; }
      const inner = rest.slice(from, cm.index);
      if (/<div[\s>\/]/i.test(inner)) { w16('внутри обёртки «' + kind + '» не может быть другой <div>'); break; }
      const w = renderWidget(kind, wa, inner, lang, ctx, wstate);
      if (w.error) { errors.push(w.error); break; }
      out.push(w.html);
      text += ' ' + w.text;
      w.soft.forEach(x => soft.push(x));
      last = cm.index + cm[0].length;
      TAG_RE.lastIndex = last; // рекурсивный разбор внутри обёртки сбрасывает общий счётчик
      continue;
    }
    if (tag === 'span') {
      // Доп. инфо: <span data-info="Толкование" [data-title="Начальная форма"]>слово</span> — только текст внутри
      const e21 = msg => errors.push({ code: 21, msg: 'доп. инфо: ' + msg });
      if (closing) { e21('закрывающий </span> без открывающего <span data-info="…">'); break; }
      const sa = attrsOf(attrSrc);
      if (!('data-info' in sa)) { e21('<span> допустим только с data-info="толкование"'); break; }
      const extra = Object.keys(sa).filter(k => k !== 'data-info' && k !== 'data-title');
      if (extra.length) { e21('лишние атрибуты: ' + extra.join(', ') + ' (допустимы data-info, data-title)'); break; }
      if (stack.some(x => x.tag === 'a')) { e21('не может стоять внутри ссылки'); break; }
      const interp = decodeEnt(sa['data-info']).replace(/\s+/g, ' ').trim();
      if (!interp) { e21('пустое толкование data-info'); break; }
      if ('data-title' in sa && !decodeEnt(sa['data-title']).trim()) { e21('пустой data-title (уберите атрибут, если начальная форма не нужна)'); break; }
      const from = TAG_RE.lastIndex;
      const close = /<\/span\s*>/gi;
      close.lastIndex = from;
      const cm = close.exec(rest);
      if (!cm) { e21('не закрыт <span data-info>'); break; }
      const word = rest.slice(from, cm.index);
      if (word.includes('<')) { e21('внутри допустим только текст (без тегов)'); break; }
      const w = decodeEnt(word).replace(/\s+/g, ' ').trim();
      if (!w) { e21('пустое слово'); break; }
      const title = 'data-title' in sa ? decodeEnt(sa['data-title']).replace(/\s+/g, ' ').trim()
        : (lang === 'ru' ? w.charAt(0).toUpperCase() + w.slice(1) : w);
      out.push('<span class="pub-info" data-title="' + escData(title) + '" data-interp="' + escData(interp) + '" title="' + escData(interp) + '">' + word + '</span>');
      text += ' ' + plain(word);
      if (h2Open) h2Open.raw += word;
      last = cm.index + cm[0].length;
      TAG_RE.lastIndex = last;
      continue;
    }
    if (!(tag in ALLOWED)) { fail('тег <' + tag + '> не разрешён'); break; }

    if (closing) {
      if (VOID.has(tag)) { fail('закрывающий тег </' + tag + '> не нужен'); break; }
      const top = stack.pop();
      if (!top || top.tag !== tag) { fail('закрывающий </' + tag + '> не соответствует открытому' + (top ? ' <' + top.tag + '>' : '')); break; }
      if (top.drop) continue;
      if (tag === 'table') out.push('</table></div>');
      else if (tag === 'h2') { out.push('</h2>'); h2s.push({ id: h2Open.id, raw: h2Open.raw }); h2Open = null; }
      else out.push('</' + tag + '>');
      continue;
    }

    // Открывающий тег: разбор атрибутов
    const attrs = {};
    let bad = false;
    let am;
    ATTR_RE.lastIndex = 0;
    while ((am = ATTR_RE.exec(attrSrc)) !== null) {
      const name = am[1].toLowerCase();
      const val = am[2] !== undefined ? am[2] : am[3] !== undefined ? am[3] : am[4] !== undefined ? am[4] : '';
      if (!ALLOWED[tag].includes(name)) { fail('атрибут «' + name + '» не разрешён в <' + tag + '>'); bad = true; break; }
      attrs[name] = val;
    }
    if (bad) break;
    if (selfClose && !VOID.has(tag)) { fail('тег <' + tag + '> нельзя закрывать как <' + tag + '/>'); break; }

    let drop = false;
    let open;
    if (tag === 'a') {
      if ('href' in attrs && 'data-term' in attrs) { fail('<a> не может иметь одновременно href и data-term'); break; }
      if ('data-term' in attrs) {
        const id = attrs['data-term'].trim();
        if (!ctx.terms[lang].has(id)) { soft.push({ code: 13, msg: 'ссылка на термин «' + id + '»: термина нет или он не переведён на язык статьи; ссылка заменена текстом' }); drop = true; }
        else {
          const info = ctx.terms[lang].get(id) || {};
          const interp = (info.interp || '').replace(/\s+/g, ' ').trim();
          open = '<a href="' + escAttr(cfg.cardPath(id, lang)) + '" target="_blank" rel="noopener noreferrer"'
            + (interp ? ' class="pub-term"' + (info.name ? ' data-title="' + escData(info.name) + '"' : '') + ' data-interp="' + escData(interp) + '"' : '') + '>';
        }
      } else if ('href' in attrs) {
        const href = attrs.href.trim();
        if (!href) { fail('<a> с пустым href'); break; }
        if (/^https:\/\//i.test(href)) open = '<a href="' + escAttr(href) + '" target="_blank" rel="noopener noreferrer">';
        else if (/^[a-z][a-z0-9+.-]*:/i.test(href)) { fail('ссылка «' + href.slice(0, 40) + '»: разрешены только https:// и относительные адреса'); break; }
        else open = '<a href="' + escAttr(href) + '">';
      } else { fail('<a> без href и без data-term'); break; }
    } else if (tag === 'img') {
      const srcName = (attrs.src || '').trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(srcName)) { fail('<img>: src должен быть именем файла из publications/covers (без папок и ссылок)'); break; }
      if (!(attrs.alt || '').trim()) { fail('<img src="' + srcName + '">: alt обязателен'); break; }
      const r = checkImageFile(ctx.coversDir, srcName);
      if (r.error) { soft.push({ code: 14, msg: 'рисунок: ' + r.error.msg + '; рисунок пропущен' }); drop = true; }
      else {
        const size = r.info.w && r.info.h ? ' width="' + r.info.w + '" height="' + r.info.h + '"' : '';
        const alt = escAttr(attrs.alt.trim());
        // Тёмная версия: рядом файл «имя-dark.расширение» того же размера → две картинки, видна одна — по теме сайта
        const dv = darkVersion(ctx.coversDir, srcName, r.info, soft);
        const dark = dv && dv.name;
        // Увеличение в окне просмотра (js/figure-zoom.js): data-zoom — крупная версия «имя-2x.расширение», если есть, иначе сам рисунок
        const zoom = n => ' data-zoom="' + escAttr(cfg.coverPath(zoomVersion(ctx.coversDir, n, r.info, soft) || n)) + '"';
        wstate.figures = true;
        open = dark
          ? '<img class="pub-img-light" src="' + escAttr(cfg.coverPath(srcName)) + '" alt="' + alt + '"' + size + ' loading="lazy"' + zoom(srcName) + '>'
            + '<img class="pub-img-dark" src="' + escAttr(cfg.coverPath(dark)) + '" alt="' + alt + '"' + size + ' loading="lazy"' + zoom(dark) + '>'
          : '<img src="' + escAttr(cfg.coverPath(srcName)) + '" alt="' + alt + '"' + size + ' loading="lazy"' + zoom(srcName) + '>';
      }
    } else if (tag === 'aside') {
      const classes = (attrs.class || '').split(/\s+/).filter(Boolean);
      if (!classes.length || classes.some(c => !CALLOUT_CLASSES.includes(c))) { fail('<aside>: class только из ' + CALLOUT_CLASSES.join(', ')); break; }
      const variant = classes.filter(c => c !== 'callout');
      if (variant.length > 1) { fail('<aside>: допустим один вариант выноски'); break; }
      const key = variant.length ? variant[0].slice('callout--'.length) : '';
      open = '<aside class="callout' + (variant.length ? ' ' + variant[0] : '') + '">' + (key ? '<div class="callout-title">' + S[lang].callout[key] + '</div>' : '');
    } else if (tag === 'th' || tag === 'td') {
      const parts = Object.keys(attrs).map(k => {
        if (!/^\d{1,2}$/.test(attrs[k])) { fail('<' + tag + '>: ' + k + ' должен быть числом'); bad = true; }
        return ' ' + k + '="' + attrs[k] + '"';
      });
      if (bad) break;
      open = '<' + tag + parts.join('') + '>';
    } else if (tag === 'h2' || tag === 'h3') {
      secN++;
      open = '<' + tag + ' id="s' + secN + '">';
      if (tag === 'h2') h2Open = { id: 's' + secN, raw: '' };
    } else if (tag === 'table') {
      open = '<div class="table-scroll"><table>';
    } else {
      open = '<' + tag + '>';
    }

    if (!VOID.has(tag)) stack.push({ tag, drop });
    if (!drop) out.push(open);
  }
  const tail = rest.slice(last);
  if (!errors.length) {
    const junk2 = tail.match(AI_JUNK);
    if (tail.includes('<')) fail('лишний символ «<» в тексте (используйте &lt;)');
    else if (junk2) fail('служебный мусор ИИ в тексте: «' + junk2[0].slice(0, 40) + '»');
    else if (tail) addText(tail);
  }
  if (!errors.length && stack.length) fail('не закрыт тег <' + stack[stack.length - 1].tag + '>');

  const clean = text.replace(/\s+/g, ' ').trim();
  if (!errors.length && !clean && !(opts && opts.inner)) errors.push({ code: 12, msg: 'статья пустая' });
  return { errors, soft, html: out.join(''), text: clean, h2s, gallery: wstate.gallery, figures: wstate.figures, apps: wstate.apps, fonts: wstate.fonts };
}

// --- HTML страниц ---
function fill(layout, v) {
  const rep = { '{{TITLE}}': v.title, '{{HEAD}}': v.head, '{{H1}}': v.h1, '{{MAIN}}': Season.withScript(v.main) };
  let s = layout;
  Object.keys(rep).forEach(k => { s = s.split(k).join(rep[k]); });
  return s;
}

function crumbs(lang, items) {
  const all = [{ text: S[lang].nav, href: cfg.navHomePath(lang) }].concat(items);
  return '<nav class="breadcrumb">' + all.map((c, i) => (i ? '<span class="sep">/</span>' : '')
    + (c.href ? '<a href="' + c.href + '">' + escapeHtml(c.text) + '</a>' : '<span class="current">' + escapeHtml(c.text) + '</span>')).join('') + '</nav>\n  ';
}

const digits = (lang, n) => (lang === 'thai' ? toThaiNumerals(n) : String(n));

function pagination(lang, page, total) {
  return Pagination.render({
    page, total, labels: Pagination.LABELS[lang],
    href: p => cfg.publications.path(lang, p), digits: n => digits(lang, n)
  });
}

function clipMeta(text, max, lang) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  if (lang === 'thai' && typeof Intl !== 'undefined' && Intl.Segmenter) {
    let acc = '';
    for (const seg of new Intl.Segmenter('th', { granularity: 'word' }).segment(t)) {
      if ((acc + seg.segment).length > max) break;
      acc += seg.segment;
    }
    return acc.trim() + '…';
  }
  return t.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

function metaTags(lang, o) {
  const t = [];
  t.push('<link rel="canonical" href="' + o.url + '">');
  (o.extra || []).forEach(x => t.push(x));
  if (o.desc) t.push('<meta name="description" content="' + escapeHtml(o.desc) + '">');
  t.push('<meta property="og:type" content="' + o.type + '">');
  t.push('<meta property="og:site_name" content="' + escapeHtml(NAV_TITLE_TEXT[lang]) + '">');
  t.push('<meta property="og:title" content="' + escapeHtml(o.title) + '">');
  if (o.desc) t.push('<meta property="og:description" content="' + escapeHtml(o.desc) + '">');
  t.push('<meta property="og:url" content="' + o.url + '">');
  if (o.image) t.push('<meta property="og:image" content="' + o.image + '">');
  t.push('<meta property="og:locale" content="' + OG_LOCALE[lang] + '">');
  return t.join('\n');
}

const pageSuffix = (lang, page) => (page > 1 ? ' — ' + S[lang].pageWord + ' ' + digits(lang, page) : '');

function listPages(lang, items, layout) {
  const st = S[lang];
  const total = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const pages = [];
  for (let page = 1; page <= total; page++) {
    const slice = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    let main;
    if (!items.length) main = '<p class="pub-empty">' + st.empty + '</p>';
    else {
      const li = slice.map(p => '<li>' + tileAnchor(lang, p.data) + '</li>').join('');
      main = '<ul class="pub-list">' + li + '</ul>' + pagination(lang, page, total);
    }
    main = crumbs(lang, [{ text: st.title }]) + main;
    const url = cfg.publications.url(lang, page);
    const title = st.title + pageSuffix(lang, page);
    let head;
    if (!items.length) head = '<meta name="robots" content="noindex">';
    else {
      const extra = [];
      if (page > 1) extra.push('<link rel="prev" href="' + cfg.publications.url(lang, page - 1) + '">');
      if (page < total) extra.push('<link rel="next" href="' + cfg.publications.url(lang, page + 1) + '">');
      const desc = st.desc + (page > 1 ? ' ' + (lang === 'thai' ? 'หน้า ' : 'Страница ') + digits(lang, page) + '.' : '');
      head = metaTags(lang, { url, extra, desc, type: 'website', title });
    }
    const html = cfg.withLangSwitch(fill(layout, { title: escapeHtml(title), head, h1: st.title, main }), cfg.publications.path(lang, page), lang);
    pages.push({ file: cfg.publications.file(lang, page), html, indexable: items.length > 0, url });
  }
  return pages;
}

function articlePage(lang, pub, art, layout, dates) {
  const st = S[lang];
  const d = pub.data;
  let toc = '';
  if (art.h2s.length >= 3) {
    toc = '<nav class="pub-toc" aria-label="' + st.toc + '"><p class="pub-toc-title">' + st.toc + '</p><ol>'
      + art.h2s.map(h => '<li><a href="#' + h.id + '">' + plainHtml(h.raw) + '</a></li>').join('') + '</ol></nav>';
  }
  const main = crumbs(lang, [{ text: st.title, href: cfg.publications.path(lang, 1) }, { text: d.headline }])
    + '<article class="pub-article">'
    + '<figure class="pub-cover">' + coverImgs(d, ' alt="' + escAttr(d.headline) + '" width="1200" height="630"') + '</figure>'
    + '<p class="pub-lead">' + escapeHtml(d.lead) + '</p>'
    + toc
    + '<div class="pub-body">' + art.html + '</div></article>'
    + (art.gallery ? '<script src="/js/gallery.js"></script>' : '')
    + (art.figures ? '<script src="/js/figure-zoom.js"></script>' : '')
    // Приложения: общий запуск и файлы каждого приложения — только в статьях, где они есть
    + (art.apps && art.apps.size ? '<script src="/js/save-file.js"></script><script src="/js/app-launcher.js"></script>'
      + Array.from(art.apps).map(([n, v]) => '<script src="' + escAttr(cfg.appPath(n, 'app.js')) + '?v=' + encodeURIComponent(v) + '"></script>').join('') : '')
    // Подписка на уведомления: карточку показывает js/push.js (если браузер умеет веб-пуш и читатель не подписан)
    + '<aside class="push-cta" data-push-cta hidden><p>' + st.cta.q + '<small>' + st.cta.note + '</small></p>'
    + '<button type="button" class="push-btn" data-push-open>' + st.cta.btn + '</button></aside>';
  const url = cfg.articleUrl(d.html);
  const head = metaTags(lang, {
    url, desc: clipMeta(d.lead, META_DESC_MAX, lang), type: 'article', title: d.headline, image: cfg.coverUrl(coverNow(d))
  });
  // Разметка Article + BreadcrumbList (schema.org) и даты для Open Graph. Даты — из истории git
  // исходников статьи (dates.published / dates.modified); без истории даты не пишутся.
  dates = dates || {};
  const desc = clipMeta(d.lead, META_DESC_MAX, lang);
  const article = {
    '@type': 'Article', '@id': url + '#article', mainEntityOfPage: url, url, headline: d.headline, description: desc,
    image: { '@type': 'ImageObject', url: cfg.coverUrl(coverNow(d)), width: 1200, height: 630 },
    inLanguage: HREFLANG[lang],
    author: { '@type': 'Person', name: AUTHOR[lang], url: cfg.absUrl('/about/phra_' + lang + '.html') },
    isPartOf: { '@type': 'WebSite', name: NAV_TITLE_TEXT[lang], url: cfg.absUrl(cfg.navHomePath(lang)) }
  };
  if (dates.published) article.datePublished = dates.published;
  if (dates.modified) article.dateModified = dates.modified;
  const breadcrumbs = {
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: st.nav, item: cfg.absUrl(cfg.navHomePath(lang)) },
      { '@type': 'ListItem', position: 2, name: st.title, item: cfg.publications.url(lang, 1) },
      { '@type': 'ListItem', position: 3, name: d.headline, item: url }
    ]
  };
  const og = (dates.published ? '\n<meta property="article:published_time" content="' + dates.published + '">' : '')
    + (dates.modified ? '\n<meta property="article:modified_time" content="' + dates.modified + '">' : '');
  const headAll = head + og + '\n' + ldJson({ '@context': 'https://schema.org', '@graph': [article, breadcrumbs] }) + (art.gallery ? '\n<link rel="stylesheet" href="/css/gallery.css">' : '')
    + (art.figures ? '\n<link rel="stylesheet" href="/css/figure-zoom.css">' : '')
    + (art.apps && art.apps.size ? '\n<link rel="stylesheet" href="/css/app-launcher.css">'
      + Array.from(art.apps).map(([n, v]) => '\n<link rel="stylesheet" href="' + escAttr(cfg.appPath(n, 'app.css')) + '?v=' + encodeURIComponent(v) + '">').join('') : '')
    + (art.fonts && art.fonts.size ? Array.from(art.fonts).map(f => '\n<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=' + escAttr(f) + '&amp;display=swap">').join('') : '');
  return { file: d.html, html: cfg.withLangSwitch(fill(layout, { title: escapeHtml(d.headline), head: headAll, h1: escapeHtml(d.headline), main }), cfg.articlePath(d.html), lang), url };
}

// Текст заголовка для оглавления: теги внутри h2 убираем, текст оставляем как есть
const plainHtml = raw => raw.replace(/\s+/g, ' ').trim();

// --- Основная сборка ---
function build(opts) {
  // termsDir — корень сайта (json/ с терминами, сюда же пишется sitemap_publications.xml);
  // pubDir — папка publications/ (страницы и covers/); srcDir — исходники (_src/publications).
  const termsDir = opts.termsDir, pubDir = opts.pubDir;
  SEASON = Season.seasonAt(opts.date);
  const srcDir = opts.srcDir || path.join(termsDir, '_src/publications');
  const ctx = {
    jsonDir: path.join(srcDir, 'json'), htmlDir: path.join(srcDir, 'html'), coversDir: path.join(pubDir, 'covers'),
    pagesDir: pubDir, tplDir: path.join(srcDir, 'template'), terms: loadTerms(termsDir)
  };
  // Галерея: фото в publications/gallery/, превью в gallery/thumbs/ (делает сборка)
  const gDir = path.join(pubDir, 'gallery'), tDir = path.join(gDir, 'thumbs'), recFile = path.join(tDir, '.sources.json');
  let record = {};
  try { record = JSON.parse(fs.readFileSync(recFile, 'utf8')) || {}; } catch (e) { record = {}; }
  ctx.gallery = {
    dir: gDir, thumbsDir: tDir, record, cache: new Map(), used: new Set(), warn: new Set(), changed: false, noTool: false,
    thumbnailer: opts.thumbnailer === undefined ? defaultThumbnailer() : opts.thumbnailer
  };
  // Приложения: publications/apps/<имя>/ (кладёт разработчик; сборка только читает)
  ctx.apps = { dir: path.join(pubDir, 'apps'), cache: new Map() };
  const errors = [], warnings = [];
  const layouts = {};
  LANGS.forEach(l => { layouts[l] = fs.readFileSync(path.join(ctx.tplDir, '_layout_' + l + '.html'), 'utf8'); });

  // 1. JSON плиток
  const entries = [];
  if (fs.existsSync(ctx.jsonDir)) {
    fs.readdirSync(ctx.jsonDir).filter(f => !f.startsWith('.')).sort().forEach(f => {
      const m = f.match(/^publication_([1-9]\d*)_(ru|thai)\.json$/);
      if (!m) { errors.push({ code: 1, file: f, msg: 'имя файла не соответствует publication_<число>_<ru|thai>.json' }); return; }
      const res = validateJson(f, m[2], fs.readFileSync(path.join(ctx.jsonDir, f), 'utf8'), ctx);
      errors.push(...res.errors); warnings.push(...res.warnings);
      entries.push({ file: f, n: Number(m[1]), lang: m[2], data: res.data });
    });
  }

  // 2. Одна статья — один JSON
  const byHtml = {};
  entries.filter(e => e.data).forEach(e => { (byHtml[e.data.html] = byHtml[e.data.html] || []).push(e); });
  Object.keys(byHtml).forEach(h => {
    if (byHtml[h].length > 1) {
      errors.push({ code: 10, file: byHtml[h].map(e => e.file).join(' / '), msg: 'статья «' + h + '» указана в нескольких JSON' });
      byHtml[h].forEach(e => { e.data = null; });
    }
  });

  // 3. Статьи. Два прохода: плитка на публикацию, статья которой не создана из-за ошибки, — мягкая ошибка 20
  const live = entries.filter(e => e.data);
  ctx.pubAny = { ru: new Set(), thai: new Set() };
  live.forEach(e => ctx.pubAny[e.lang].add(e.data.html));
  let valid = new Set(live.map(e => e.lang + ':' + e.data.html));
  let results = [];
  for (let pass = 0; pass < 3; pass++) {
    ctx.pubMap = { ru: new Map(), thai: new Map() };
    live.forEach(e => { if (valid.has(e.lang + ':' + e.data.html)) ctx.pubMap[e.lang].set(e.data.html, e.data); });
    results = live.map(e => ({ e, art: processArticle(fs.readFileSync(path.join(ctx.htmlDir, e.data.html), 'utf8'), e.lang, ctx) }));
    const next = new Set(results.filter(r => !r.art.errors.length).map(r => r.e.lang + ':' + r.e.data.html));
    if (next.size === valid.size) break;
    valid = next;
  }
  const articles = new Map();
  results.forEach(({ e, art }) => {
    art.errors.forEach(x => errors.push({ code: x.code, file: e.data.html, msg: x.msg }));
    art.soft.forEach(x => errors.push({ code: x.code, file: e.data.html, msg: x.msg, soft: true }));
    if (art.errors.length) { e.data = null; return; }
    if (art.text.length < TEXT_WARN) warnings.push({ file: e.data.html, msg: 'текст статьи короче ' + TEXT_WARN + ' символов (' + art.text.length + ')' });
    articles.set(e.file, art);
  });

  // Превью галерей: убрать превью фото, которых больше нет ни в одной галерее; сохранить учёт
  const g = ctx.gallery;
  if (fs.existsSync(g.thumbsDir)) {
    fs.readdirSync(g.thumbsDir).filter(f => !f.startsWith('.') && !g.used.has(f)).forEach(f => { fs.unlinkSync(path.join(g.thumbsDir, f)); delete g.record[f]; g.changed = true; });
    Object.keys(g.record).forEach(k => { if (!g.used.has(k)) { delete g.record[k]; g.changed = true; } });
    if (g.changed || !fs.existsSync(recFile)) {
      const sorted = {};
      Object.keys(g.record).sort().forEach(k => { sorted[k] = g.record[k]; });
      fs.writeFileSync(recFile, JSON.stringify(sorted, null, 2) + '\n', 'utf8');
    }
  }
  g.warn.forEach(m => warnings.push({ file: 'gallery', msg: m }));
  if (g.noTool && g.used.size) warnings.push({ file: 'gallery', msg: 'нет ImageMagick: превью не созданы, в галереях показываются сами фото' });

  // 4. Статьи без JSON
  const referenced = new Set();
  entries.forEach(e => {
    try { const d = JSON.parse(fs.readFileSync(path.join(ctx.jsonDir, e.file), 'utf8').replace(/^\uFEFF/, '')); if (d && typeof d.html === 'string') referenced.add(d.html); } catch (x) { /* уже в ошибках */ }
  });
  if (fs.existsSync(ctx.htmlDir)) {
    fs.readdirSync(ctx.htmlDir).filter(f => f.endsWith('.html') && !referenced.has(f)).sort()
      .forEach(f => warnings.push({ file: f, msg: 'статья без JSON плитки: не публикуется' }));
  }

  // 5. Опубликованные (новые сверху)
  const published = { ru: [], thai: [] };
  entries.filter(e => e.data).forEach(e => published[e.lang].push(e));
  LANGS.forEach(l => published[l].sort((a, b) => b.n - a.n));

  // 6. Страницы: publications/*.html пересобираются целиком (только файлы; covers/ не трогаем)
  fs.mkdirSync(ctx.pagesDir, { recursive: true });
  fs.readdirSync(ctx.pagesDir, { withFileTypes: true }).filter(d => d.isFile() && d.name.endsWith('.html')).forEach(d => fs.unlinkSync(path.join(ctx.pagesDir, d.name)));
  // Даты по истории git: публикация — первый коммит JSON плитки; изменение — последний коммит
  // JSON, текста статьи или обложки. Списки — по самой свежей статье языка. Для <lastmod> и Article.
  const dates = gitDates(srcDir, [ctx.jsonDir, ctx.htmlDir, ctx.coversDir]);
  const srcOf = e => [path.join(ctx.jsonDir, e.file), path.join(ctx.htmlDir, e.data.html)]
    .concat(Season.SEASONS.filter(s => coverSet(e.data)[s]).map(s => path.join(ctx.coversDir, coverSet(e.data)[s].light)));
  const pages = [], sitemapUrls = [], lastmods = {};
  LANGS.forEach(lang => {
    const listLastmod = dates.latest([].concat(...published[lang].map(srcOf)));
    listPages(lang, published[lang], layouts[lang]).forEach(p => { pages.push(p); if (p.indexable) { sitemapUrls.push(p.url); lastmods[p.url] = listLastmod; } });
  });
  LANGS.forEach(lang => {
    published[lang].forEach(e => {
      const dd = { published: dates.first(path.join(ctx.jsonDir, e.file)), modified: dates.latest(srcOf(e)) };
      const p = articlePage(lang, e, articles.get(e.file), layouts[lang], dd);
      pages.push(p); sitemapUrls.push(p.url); lastmods[p.url] = dd.modified;
    });
  });
  // Заглушка на прежнем адресе первой страницы списка ru (publications_ru.html -> /publications/)
  const redirects = [{ file: cfg.publications.name('ru', 1), html: cfg.stubHtml(cfg.publications.url('ru', 1), 'ru') }];
  pages.concat(redirects).forEach(p => fs.writeFileSync(path.join(ctx.pagesDir, p.file), p.html, 'utf8'));

  // 7. sitemap_publications.xml
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + sitemapUrls.map(u => '  <url>\n    <loc>' + u + '</loc>\n' + (lastmods[u] ? '    <lastmod>' + lastmods[u] + '</lastmod>\n' : '') + '  </url>\n').join('') + '</urlset>\n';
  fs.writeFileSync(path.join(termsDir, 'sitemap_publications.xml'), xml, 'utf8');

  return { errors, warnings, published, pages: pages.map(p => p.file), redirects: redirects.map(p => p.file), sitemapUrls };
}

module.exports = { build, processArticle, imageInfo };

if (require.main === module) {
  const termsDir = process.env.PUB_TERMS_DIR || REPO_ROOT;
  const pubDir = process.env.PUB_DIR || path.join(termsDir, 'publications');
  const r = build({ termsDir, pubDir, srcDir: process.env.PUB_SRC_DIR });
  console.log('Публикаций: ru=' + r.published.ru.length + ', thai=' + r.published.thai.length + '; страниц: ' + r.pages.length + '; адресов в sitemap: ' + r.sitemapUrls.length);
  r.warnings.forEach(w => {
    console.warn('ПРЕДУПРЕЖДЕНИЕ ' + w.file + ': ' + w.msg);
    if (process.env.GITHUB_ACTIONS) console.log('::warning file=_src/publications/' + w.file + '::' + w.msg);
  });
  r.errors.forEach(e => {
    console.error('ОШИБКА [' + e.code + '] ' + e.file + ': ' + e.msg + (e.soft ? ' (статья опубликована)' : ''));
    if (process.env.GITHUB_ACTIONS) console.log('::error title=Публикации [' + e.code + ']::' + e.file + ': ' + e.msg);
  });
  if (r.errors.length) { console.error('Ошибок: ' + r.errors.length + '. Публикации с ошибками (кроме отмеченных «статья опубликована») не созданы.'); process.exitCode = 1; }
}
