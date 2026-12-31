// Обогатитель «Приложение»: запуск интерактивного приложения прямо на странице публикации.
// Сборка выводит карточку <section class="app-card" data-app="<имя>"> и данные приложения
// в <script type="application/json" data-app-data="<имя>">; файлы приложения подключаются
// следом за этим скриптом и регистрируются через window.PubApps.register(имя, { mount, … }).
// Этот скрипт ничего не знает о содержимом приложений (как gallery.js не знает, что на фото):
// открывает окно <dialog> на весь экран, монтирует приложение, закрывает (✕ приложения, Esc,
// «Назад» браузера), хранит данные приложения в localStorage с приставкой terms-app:<имя>:,
// отправляет события в GoatCounter и показывает экран ошибки своими силами, если приложение
// не загрузилось или упало. Статья при этом остаётся целой.
// Прямая ссылка: адрес страницы с #app-<имя> или #app-<имя>/<экран> сразу открывает приложение
// (так ведут уведомления: #app-trainer/bell); экран приходит приложению в ctx.route, а если окно
// уже открыто — в instance.route(экран). Метка тут же убирается из адреса.
// ctx.push() — подписка на уведомления сайта (window.SitePush из js/push.js) или null.
// ctx.asset(путь) — файл из папки самого приложения по запросу (Promise<ArrayBuffer>); «@audio/…», «@audio-2/…» —
// файл из отдельного репозитория со звуком на том же домене (indapanno.github.io/audio/…).
// ctx.files — файлы читателя в IndexedDB (база terms-app-files, ключи <имя>:<ключ>): get/set/remove/list/persist.
// Плавающая кнопка: после первого экрана статьи справа внизу — быстрый путь к приложению (см. «Плавающая кнопка»).
(function () {
  'use strict';

  var MAX_URL = 'https://max.ru/channel_buddhism';
  var LINE_URL = 'https://line.me/ti/g2/5EcrnoUBzLvBmQCkTxRr6CzpG7kvv_qutGtjHA';

  var STR = {
    ru: {
      launch: 'Запустить', resume: 'Продолжить', dialog: 'Приложение',
      noStorage: 'Прогресс не сохранится: браузер запрещает хранить данные. Поможет обычное, не частное окно браузера.',
      errTitle: 'Не удалось открыть тренажёр',
      errText: 'Это техническая ошибка на стороне сайта. Публикация работает как обычно, сохранённый прогресс не пропал.',
      errWhat: 'Что сделать',
      errSteps: ['Обновить страницу.', 'Открыть публикацию в другом браузере.'],
      errContactPre: 'Если ошибка повторяется — написать комментарий к последней публикации в канале ',
      errContactLink: '«Разобраться в буддизме»', errContactUrl: MAX_URL, errContactPost: ' в Максе.',
      reload: 'Обновить страницу', back: 'Вернуться к публикации',
      fabHide: 'Скрыть кнопку «{t}»',
      fabHidden: 'Кнопка скрыта. {t} — в разделе «{s}».', fabHiddenNoSec: 'Кнопка скрыта. {t} — в карточке в статье.',
      fabRestore: 'Вернуть'
    },
    thai: {
      launch: 'เริ่ม', resume: 'ทำต่อ', dialog: 'แอป',
      noStorage: 'ความคืบหน้าจะไม่ถูกบันทึก เพราะเบราว์เซอร์ไม่อนุญาตให้เก็บข้อมูล ลองเปิดในหน้าต่างปกติที่ไม่ใช่โหมดส่วนตัว',
      errTitle: 'เปิดแบบฝึกไม่สำเร็จ',
      errText: 'เป็นข้อผิดพลาดทางเทคนิคของเว็บไซต์ บทความยังอ่านได้ตามปกติ และความคืบหน้าที่บันทึกไว้ไม่หายไป',
      errWhat: 'สิ่งที่ทำได้',
      errSteps: ['โหลดหน้านี้ใหม่', 'เปิดบทความในเบราว์เซอร์อื่น'],
      errContactPre: 'ถ้ายังเกิดข้อผิดพลาดซ้ำ แจ้งเราได้ที่ OpenChat ',
      errContactLink: '«มรรคสู่พระอรหันต»', errContactUrl: LINE_URL, errContactPost: ' ใน LINE',
      reload: 'โหลดหน้าใหม่', back: 'กลับไปที่บทความ',
      fabHide: 'ซ่อนปุ่ม «{t}»',
      fabHidden: 'ซ่อนปุ่มแล้ว «{t}» อยู่ในหัวข้อ «{s}»', fabHiddenNoSec: 'ซ่อนปุ่มแล้ว «{t}» ยังอยู่ในบทความ',
      fabRestore: 'แสดงอีกครั้ง'
    }
  };

  // --- Реестр приложений: app.js вызывает register сразу при загрузке ---
  var registry = {};
  window.PubApps = {
    register: function (name, def) {
      if (typeof name === 'string' && def && typeof def.mount === 'function') registry[name] = def;
    }
  };

  function langOf(card) {
    var l = card && card.getAttribute('data-app-lang');
    if (l === 'ru' || l === 'thai') return l;
    return window.TermsLang && window.TermsLang.get ? window.TermsLang.get() : 'ru';
  }

  function num(n, lang) {
    return lang === 'thai' && typeof window.toThaiNumerals === 'function' ? window.toThaiNumerals(n) : String(n);
  }

  // --- Хранилище: localStorage с приставкой terms-app:<имя>:, все вызовы в try/catch ---
  var storageOk = (function () {
    try {
      var k = 'terms-app:__test__';
      window.localStorage.setItem(k, '1');
      window.localStorage.removeItem(k);
      return true;
    } catch (e) { return false; }
  })();

  function makeStorage(name) {
    var prefix = 'terms-app:' + name + ':';
    return {
      available: storageOk,
      get: function (key) {
        if (!storageOk) return null;
        try {
          var raw = window.localStorage.getItem(prefix + key);
          return raw === null ? null : JSON.parse(raw);
        } catch (e) { return null; }
      },
      set: function (key, value) {
        if (!storageOk) return false;
        try { window.localStorage.setItem(prefix + key, JSON.stringify(value)); return true; } catch (e) { return false; }
      },
      remove: function (key) {
        if (!storageOk) return;
        try { window.localStorage.removeItem(prefix + key); } catch (e) { /* ничего */ }
      }
    };
  }

  // ASSET-BEGIN
  // --- Файлы приложения по запросу: ctx.asset('audio/yakkhe-bhante/1.mp3') → Promise<ArrayBuffer> ---
  // Единственное место, где launcher ходит в сеть: только свой домен и только папка /publications/apps/<имя>/
  // или репозитории со звуком: «@audio/запись/1.mp3» → /audio/запись/1.mp3, «@audio-2/…» → /audio-2/… (сайт 1.13.0).
  // У ГитХаба лимит 1 ГБ на репозиторий, поэтому звук лежит отдельно; заполнился — следующий audio-N, код не меняется.
  // Путь — строчные латинские буквы, цифры, «_» и «-», папки через «/», расширение после точки; без «..» и адресов.
  var ASSET_RE = /^(?:[a-z0-9_-]+\/){0,4}[a-z0-9_-]+\.[a-z0-9]{1,5}$/;
  var STORE_RE = /^@(audio(?:-[1-9][0-9]{0,2})?)\/(.+)$/;
  function assetUrl(name, version, path) {
    if (typeof path !== 'string') return null;
    var m = path.match(STORE_RE);
    if (m) return ASSET_RE.test(m[2]) ? '/' + m[1] + '/' + m[2] : null;
    return ASSET_RE.test(path) ? '/publications/apps/' + name + '/' + path + (version ? '?v=' + encodeURIComponent(version) : '') : null;
  }
  function loadAsset(name, version, path) {
    var url = assetUrl(name, version, path);
    if (!url) return Promise.reject(new Error('недопустимый путь файла приложения: ' + String(path).slice(0, 80)));
    if (typeof window.fetch !== 'function') return Promise.reject(new Error('браузер не умеет загружать файлы'));
    return window.fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error('файл приложения не загрузился (' + r.status + '): ' + path);
      return r.arrayBuffer();
    });
  }
  // ASSET-END

  // --- Файлы читателя: IndexedDB, база terms-app-files, хранилище files, ключи <имя>:<ключ> ---
  // Для того, что не помещается в localStorage (аудио своих молитв). Значения — Blob или JSON-совместимые данные.
  var idbOpen = null;
  function idb() {
    if (idbOpen) return idbOpen;
    idbOpen = new Promise(function (resolve, reject) {
      try {
        if (!window.indexedDB) { reject(new Error('браузер не хранит файлы (нет IndexedDB)')); return; }
        var req = window.indexedDB.open('terms-app-files', 1);
        req.onupgradeneeded = function () { req.result.createObjectStore('files'); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || new Error('хранилище файлов не открылось')); };
        req.onblocked = function () { reject(new Error('хранилище файлов занято другой вкладкой')); };
      } catch (e) { reject(e); }
    });
    idbOpen.catch(function () { idbOpen = null; });
    return idbOpen;
  }
  function idbDo(mode, fn) {
    return idb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx, req;
        try { tx = db.transaction('files', mode); req = fn(tx.objectStore('files')); } catch (e) { reject(e); return; }
        tx.oncomplete = function () { resolve(req ? req.result : undefined); };
        tx.onerror = function () { reject(tx.error || new Error('хранилище файлов: ошибка')); };
        tx.onabort = function () { reject(tx.error || new Error('хранилище файлов: запись прервана (нет места?)')); };
      });
    });
  }
  var FILE_KEY_RE = /^[A-Za-z0-9_.:\/-]{1,200}$/;
  function makeFiles(name) {
    var prefix = name + ':';
    function key(k) {
      if (typeof k !== 'string' || !FILE_KEY_RE.test(k)) throw new Error('недопустимый ключ файла: ' + String(k).slice(0, 80));
      return prefix + k;
    }
    function safe(fn) { try { return fn(); } catch (e) { return Promise.reject(e); } }
    return {
      available: !!window.indexedDB,
      get: function (k) {
        return safe(function () { var kk = key(k); return idbDo('readonly', function (st) { return st.get(kk); }); })
          .then(function (v) { return v === undefined ? null : v; });
      },
      set: function (k, value) {
        return safe(function () { var kk = key(k); return idbDo('readwrite', function (st) { return st.put(value, kk); }); })
          .then(function () { return true; });
      },
      remove: function (k) {
        return safe(function () { var kk = key(k); return idbDo('readwrite', function (st) { return st['delete'](kk); }); })
          .then(function () { return true; });
      },
      list: function () {
        return idbDo('readonly', function (st) { return st.getAllKeys(window.IDBKeyRange.bound(prefix, prefix + '\uffff')); })
          .then(function (keys) { return (keys || []).map(function (x) { return String(x).slice(prefix.length); }); });
      },
      // Просьба к браузеру не стирать данные сайта при нехватке места; ответ — true/false
      persist: function () {
        try {
          return navigator.storage && typeof navigator.storage.persist === 'function' ? navigator.storage.persist() : Promise.resolve(false);
        } catch (e) { return Promise.resolve(false); }
      }
    };
  }

  // --- Счётчик: события GoatCounter app/<имя>/<событие>; сбой ни на что не влияет ---
  function track(name, event) {
    try {
      var gc = window.goatcounter;
      if (gc && typeof gc.count === 'function') {
        gc.count({ path: 'app/' + name + '/' + event, title: 'app ' + name + ' ' + event, event: true });
      }
    } catch (e) { /* ничего */ }
  }

  // --- Данные приложения из страницы (читаются один раз) ---
  var dataCache = {};
  function dataOf(name) {
    if (Object.prototype.hasOwnProperty.call(dataCache, name)) return dataCache[name];
    var el = document.querySelector('script[type="application/json"][data-app-data="' + name + '"]');
    var d = null;
    try { d = el ? JSON.parse(el.textContent) : null; } catch (e) { d = null; }
    dataCache[name] = d;
    return d;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // Общий контекст приложения (без окна): для карточки и для запуска
  function baseCtx(card) {
    var name = card.getAttribute('data-app');
    var lang = langOf(card);
    return {
      name: name,
      lang: lang,
      data: dataOf(name),
      version: card.getAttribute('data-app-version') || '',
      storage: makeStorage(name),
      files: makeFiles(name),
      asset: function (path) { return loadAsset(name, card.getAttribute('data-app-version') || '', path); },
      num: function (n) { return num(n, lang); },
      push: function () { return window.SitePush || null; },
      reducedMotion: !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    };
  }

  // --- Карточка в статье: прогресс и надпись на кнопке (если приложение умеет status) ---
  function updateCard(card) {
    var btn = card.querySelector('.app-card-btn');
    var prog = card.querySelector('.app-card-progress');
    var icon = card.querySelector('.app-card-icon');
    var ctx = baseCtx(card);
    var s = STR[ctx.lang] || STR.ru;
    var def = registry[ctx.name];
    var st = null;
    if (def && typeof def.status === 'function' && ctx.data) {
      try { st = def.status(ctx); } catch (e) { st = null; }
    }
    if (prog) {
      prog.textContent = st && st.text ? st.text : '';
      // Приложение может вернуть тот же текст оформленным узлом
      if (st && st.text && st.node && st.node.nodeType === 1) { prog.textContent = ''; prog.appendChild(st.node); }
      prog.hidden = !(st && st.text);
    }
    // compact: приложение уже начато — описание уступает место строке прогресса
    var desc = card.querySelector('.app-card-desc');
    if (desc) desc.hidden = !!(st && st.started && st.compact);
    if (btn) {
      btn.textContent = st && st.button ? st.button : st && st.started ? s.resume : s.launch;
      btn.hidden = false;
    }
    if (icon && def && typeof def.cardIcon === 'function' && ctx.data) {
      try {
        var node = def.cardIcon(ctx);
        if (node && node.nodeType === 1) { while (icon.firstChild) icon.removeChild(icon.firstChild); icon.appendChild(node); }
      } catch (e) { /* без значка */ }
    }
    card.classList.toggle('app-card--has-icon', !!(icon && icon.firstChild));
  }

  // --- Плавающая кнопка: путь к приложению из любого места статьи ---
  // Одна на странице — для первой карточки. Появляется после первого экрана статьи; прячется, пока видна
  // карточка (или заголовок её раздела) и пока приложение открыто. Содержимое — у приложения, как у карточки:
  // значок cardIcon, подпись status.button или «Запустить» / «Продолжить», короткий прогресс status.short;
  // название — data-app-short (на телефоне, если есть) и заголовок карточки. ✕ скрывает кнопку на этой
  // публикации насовсем (ключ terms-app-fab:<адрес страницы>); 5 секунд — плашка с «Вернуть».
  var fab = null;
  var fabMem = {};   // если браузер не даёт хранить данные — помним скрытие до перезагрузки
  function fabKey() { return 'terms-app-fab:' + window.location.pathname; }
  function fabDismissed() {
    if (fabMem[fabKey()]) return true;
    if (!storageOk) return false;
    try { return window.localStorage.getItem(fabKey()) === '1'; } catch (e) { return false; }
  }
  function fabSetDismissed(on) {
    fabMem[fabKey()] = on;
    if (!storageOk) return;
    try {
      if (on) window.localStorage.setItem(fabKey(), '1');
      else window.localStorage.removeItem(fabKey());
    } catch (e) { /* ничего */ }
  }
  function fill(t, o) { return String(t).replace(/\{(\w+)\}/g, function (m, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : m; }); }

  // Заголовок раздела, в котором стоит карточка (ближайший h2 выше неё)
  function sectionOf(card) {
    var n = card.previousElementSibling;
    while (n) { if (n.tagName === 'H2') return n; n = n.previousElementSibling; }
    return null;
  }

  function fabFill() {
    if (!fab) return;
    var ctx = baseCtx(fab.card);
    var s = STR[ctx.lang] || STR.ru;
    var def = registry[ctx.name];
    var st = null;
    if (def && typeof def.status === 'function' && ctx.data) {
      try { st = def.status(ctx); } catch (e) { st = null; }
    }
    fab.act.textContent = st && st.button ? st.button : st && st.started ? s.resume : s.launch;
    var short = st && st.started && typeof st.short === 'string' ? st.short : '';
    fab.prog.textContent = short ? ' · ' + short : '';
    fab.prog.hidden = !short;
    while (fab.icon.firstChild) fab.icon.removeChild(fab.icon.firstChild);
    if (def && typeof def.cardIcon === 'function' && ctx.data) {
      try {
        var node = def.cardIcon(ctx);
        if (node && node.nodeType === 1) fab.icon.appendChild(node);
      } catch (e) { /* без значка */ }
    }
    fab.box.classList.toggle('app-fab--has-icon', !!fab.icon.firstChild);
  }

  function fabUpdate() {
    if (!fab || current) return; // окно закрывает кнопку целиком: не прячем её, чтобы при возврате она не мигала
    var vh = window.innerHeight || document.documentElement.clientHeight;
    var top = (fab.sec || fab.card).getBoundingClientRect().top, bottom = fab.card.getBoundingClientRect().bottom;
    var cardSeen = top < vh && bottom > 0;
    var past = (window.pageYOffset || document.documentElement.scrollTop) > vh * 0.9;
    var on = past && !cardSeen && !fabDismissed();
    if (on !== fab.on) {
      fab.on = on;
      fab.box.classList.toggle('app-fab--on', on);
      fab.box.setAttribute('aria-hidden', on ? 'false' : 'true');
      if (on) fab.box.removeAttribute('inert'); else fab.box.setAttribute('inert', '');
    }
  }

  var fabRaf = 0;
  function fabSchedule() {
    if (fabRaf) return;
    fabRaf = requestAnimationFrame(function () { fabRaf = 0; fabUpdate(); });
  }

  function fabToastClose() {
    if (!fab || !fab.toast) return;
    clearTimeout(fab.toastTimer);
    if (fab.toast.parentNode) fab.toast.parentNode.removeChild(fab.toast);
    fab.toast = null;
  }

  function fabHide() {
    var ctx = baseCtx(fab.card);
    var s = STR[ctx.lang] || STR.ru;
    var kb = viaKeyboard;
    fabSetDismissed(true);
    fabUpdate();
    track(ctx.name, 'fab-hide');
    fabToastClose();
    var t = el('div', 'app-fab-toast');
    t.setAttribute('role', 'status');
    t.lang = fab.box.lang;
    var secText = fab.sec ? fab.sec.textContent.trim() : '';
    t.appendChild(el('span', 'app-fab-toast-text', secText ? fill(s.fabHidden, { t: fab.title, s: secText }) : fill(s.fabHiddenNoSec, { t: fab.title })));
    var back = el('button', 'app-fab-toast-btn', s.fabRestore);
    back.type = 'button';
    back.addEventListener('click', function () {
      fabSetDismissed(false);
      fabToastClose();
      fabUpdate();
      track(ctx.name, 'fab-restore');
      if (kb && fab.on) { try { fab.open.focus({ preventScroll: true }); } catch (e) { /* ничего */ } }
    });
    t.appendChild(back);
    document.body.appendChild(t);
    fab.toast = t;
    fab.toastTimer = setTimeout(fabToastClose, 5000);
    if (kb) { try { back.focus({ preventScroll: true }); } catch (e) { /* ничего */ } }
  }

  function fabInit(card) {
    var ctx = baseCtx(card);
    var s = STR[ctx.lang] || STR.ru;
    var full = ((card.querySelector('.app-card-title') || {}).textContent || s.dialog).trim();
    var shortT = (card.getAttribute('data-app-short') || '').trim() || full;
    var box = el('div', 'app-fab');
    box.lang = ctx.lang === 'thai' ? 'th' : 'ru';
    var openB = el('button', 'app-fab-open');
    openB.type = 'button';
    var icon = el('span', 'app-fab-icon');
    icon.setAttribute('aria-hidden', 'true');
    var text = el('span', 'app-fab-text');
    var title = el('span', 'app-fab-title');
    title.appendChild(el('span', 'app-fab-title-short', shortT));
    title.appendChild(el('span', 'app-fab-title-full', full));
    // Экранному диктору — полное название; короткое и полное показываются по ширине экрана
    title.firstChild.setAttribute('aria-hidden', 'true');
    var line = el('span', 'app-fab-line');
    var act = el('span', 'app-fab-act');
    var prog = el('span', 'app-fab-prog');
    line.appendChild(act);
    line.appendChild(prog);
    text.appendChild(title);
    text.appendChild(line);
    openB.appendChild(icon);
    openB.appendChild(text);
    var sep = el('span', 'app-fab-sep');
    sep.setAttribute('aria-hidden', 'true');
    var closeB = el('button', 'app-fab-close', '✕');
    closeB.type = 'button';
    closeB.setAttribute('aria-label', fill(s.fabHide, { t: full }));
    box.appendChild(openB);
    box.appendChild(sep);
    box.appendChild(closeB);
    box.setAttribute('aria-hidden', 'true');
    box.setAttribute('inert', '');
    document.body.appendChild(box);
    fab = { box: box, card: card, open: openB, icon: icon, act: act, prog: prog, title: shortT, sec: sectionOf(card), on: false, toast: null, toastTimer: 0 };
    openB.addEventListener('click', function () { track(ctx.name, 'fab-open'); open(card); });
    closeB.addEventListener('click', fabHide);
    fabFill();
    window.addEventListener('scroll', fabSchedule, { passive: true });
    window.addEventListener('resize', fabSchedule);
    fabUpdate();
  }

  // --- Окно приложения ---
  var current = null; // { dlg, root, card, instance, name, depth, after }

  // Клавиатура или касание/мышь: после закрытия фокус на кнопку карточки — только работающим с клавиатуры
  // (на iPhone иначе вокруг кнопки «Запустить» / «Продолжить» остаётся рамка)
  var viaKeyboard = false;
  document.addEventListener('keydown', function (e) { if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ' || e.key === 'Escape' || e.key === 'Esc') viaKeyboard = true; }, true);
  document.addEventListener('pointerdown', function () { viaKeyboard = false; }, true);

  function lockPage(on) {
    document.documentElement.classList.toggle('app-open', on);
  }

  function showError(err) {
    if (!current) return;
    try { if (window.console) console.error('[app ' + current.name + ']', err); } catch (e) { /* ничего */ }
    var c = current;
    if (c.failed) return;
    c.failed = true;
    if (c.instance && typeof c.instance.unmount === 'function') {
      try { c.instance.unmount(); } catch (e) { /* ничего */ }
    }
    c.instance = null;
    var s = STR[c.lang] || STR.ru;
    while (c.root.firstChild) c.root.removeChild(c.root.firstChild);
    c.root.className = 'app-launcher-error';
    var box = el('div', 'app-launcher-error-box');
    box.setAttribute('role', 'alert');
    box.appendChild(el('h2', 'app-launcher-error-title', s.errTitle));
    box.appendChild(el('p', 'app-launcher-error-text', s.errText));
    box.appendChild(el('p', 'app-launcher-error-what', s.errWhat));
    var ol = el('ol', 'app-launcher-error-steps');
    s.errSteps.forEach(function (t) { ol.appendChild(el('li', '', t)); });
    var li = el('li', '');
    li.appendChild(document.createTextNode(s.errContactPre));
    var a = el('a', '', s.errContactLink);
    a.href = s.errContactUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    li.appendChild(a);
    li.appendChild(document.createTextNode(s.errContactPost));
    ol.appendChild(li);
    box.appendChild(ol);
    var row = el('div', 'app-launcher-error-actions');
    var reload = el('button', 'app-launcher-btn app-launcher-btn--main', s.reload);
    reload.type = 'button';
    reload.addEventListener('click', function () { window.location.reload(); });
    var back = el('button', 'app-launcher-btn', s.back);
    back.type = 'button';
    back.addEventListener('click', function () { close(); });
    row.appendChild(reload);
    row.appendChild(back);
    box.appendChild(row);
    c.root.appendChild(box);
    try { back.focus({ preventScroll: true }); } catch (e) { /* ничего */ }
  }

  function onWindowError(e) {
    if (!current || !e || !e.filename) return;
    if (e.filename.indexOf('/publications/apps/' + current.name + '/') !== -1) showError(e.error || new Error(e.message));
  }

  function close(after) {
    if (!current) return;
    if (typeof after === 'function') current.after = after;
    if (current.instance && typeof current.instance.keep === 'function') { try { current.instance.keep(); } catch (e) { /* ничего */ } }
    if (current.dlg.open) current.dlg.close();
    else finish();
  }

  function finish() {
    var c = current;
    if (!c) return;
    current = null;
    window.removeEventListener('error', onWindowError);
    // Приложение, которое помнит экраны, не выключаем до конца: «Вперёд» вернёт в него
    if (c.instance && typeof c.instance.go === 'function' && typeof c.instance.hide === 'function' && !c.failed) {
      try { c.instance.hide(); parked = c; } catch (e) { /* ничего */ }
    } else if (c.instance && typeof c.instance.unmount === 'function') {
      try { c.instance.unmount(); } catch (e) { /* ничего */ }
    }
    lockPage(false);
    if (c.dlg.parentNode) c.dlg.parentNode.removeChild(c.dlg);
    updateCard(c.card);
    fabFill();
    fabUpdate();
    var btn = c.card.querySelector('.app-card-btn');
    var done = function () {
      if (btn && viaKeyboard) { try { btn.focus({ preventScroll: true }); } catch (e) { /* ничего */ } }
      else if (document.activeElement && document.activeElement !== document.body && document.activeElement.blur) {
        try { document.activeElement.blur(); } catch (e) { /* ничего */ }
      }
      if (c.after) { var af = c.after; c.after = null; try { af(); } catch (e) { /* ничего */ } }
    };
    // Закрыли кнопкой, а не «Назад»: вернуть историю к статье, действие — после возврата
    if (pos > base) {
      var steps = pos - base;
      var ran = false;
      var once = function () { if (ran) return; ran = true; window.removeEventListener('popstate', once); done(); };
      window.addEventListener('popstate', once);
      setTimeout(once, 400);
      travel(-steps);
    } else done();
  }

  // --- История браузера: «Назад» и «Вперёд», свайпы от краёв экрана ---
  // Одна запись истории — один экран приложения. Приложение сообщает глубину (ctx.depth(n): 1 — первый экран) и умеет
  // показать экран по номеру (go(n) → true). Без go у приложения одна запись: «Назад» закрывает окно.
  // Свайп в Safari показывает снимок экрана, сделанный, когда с него ушли, — после свайпа должен стоять он же.
  var pos = 0;        // на какой записи истории мы стоим: 0 — статья, 1, 2… — экраны приложения
  var base = 0;       // запись статьи: 0, а после обновления страницы на экране приложения — его номер
  var busy = 0;       // ждём свой переход history.go: это не действие человека
  var parked = null;  // закрытое окно, в которое можно вернуться «Вперёд»
  function stateN(st) { return st && st.pubApp && st.n ? st.n : 0; }
  try { pos = base = stateN(history.state); } catch (e) { /* ничего */ }
  var goal = 0, tries = 0;
  function travel(d) {
    if (!d) return;
    clearTimeout(busy);
    goal = pos + d;
    busy = setTimeout(function () { // переход не случился — сверяемся с браузером
      busy = 0;
      pos = stateN(history.state);
      if (++tries < 3) sync(); else { tries = 0; if (current) base = pos - current.depth; }
    }, 700);
    history.go(d);
  }
  // Подвинуть историю туда, где стоит приложение
  function sync() {
    if (!current || busy) return;
    var c = current, want = base + c.depth;
    if (c.fresh && pos >= base + c.fresh) { travel(base + c.fresh - 1 - pos); return; }
    if (pos > want) { travel(want - pos); return; }
    c.fresh = 0;
    while (pos < want) {
      try { history.pushState({ pubApp: c.name, n: pos + 1 }, ''); pos++; } catch (e) { return; }
      // Свои записи — без восстановления прокрутки: переход на них не двигает страницу
      try { if (pos === base + 1 && 'scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (e) { /* ничего */ }
    }
  }
  function dropParked() {
    var c = parked;
    parked = null;
    if (c && c.instance && typeof c.instance.unmount === 'function') { try { c.instance.unmount(); } catch (e) { /* ничего */ } }
  }
  // «Вперёд» на приложение, которое закрыли: открываем снова на том же экране
  function reopen(n, name) {
    var c = parked;
    if (c && c.name === name) {
      parked = null;
      current = c;
      document.body.appendChild(c.dlg);
      showDialog(c, true);
      c.depth = n - base; c.fresh = 0;
      try { if (!c.instance.go(c.depth)) { c.depth = 1; c.instance.go(1); sync(); } } catch (err) { showError(err); }
      return;
    }
    var card = document.querySelector('.app-card[data-app="' + name + '"]');
    if (!card || card.getAttribute('data-app-ready') !== '1') return;
    base = n - 1;
    open(card, '', true);
  }

  window.addEventListener('popstate', function (e) {
    // Переход по прямой ссылке #app-… (уведомление при открытой странице) — это не «Назад»: его разберёт hashchange
    if (LINK_RE.test(window.location.hash || '')) return;
    var was = pos, n = stateN(e.state);
    pos = n;
    if (busy) { clearTimeout(busy); busy = 0; tries = 0; if (!current && n > 0 && n < base) { travel(-n); return; } if (!current && !n) base = 0; sync(); return; }
    if (current) {
      var c = current, inst = c.instance, had = c.depth, ok = false;
      if (n <= base) {
        if (inst && typeof inst.hold === 'function' && inst.hold()) travel(was - n); else close();
        return;
      }
      if (inst && typeof inst.go === 'function') {
        c.depth = n - base;
        try { ok = inst.go(n - base) === true; } catch (err) { showError(err); return; }
        if (ok) return;
        c.depth = had;
      } else if (n - base === c.depth) return;
      travel(was - n); // экран не отпустил (несохранённая правка) или показать уже нечего
      return;
    }
    if (!n) { base = 0; return; }
    if (n > was) reopen(n, e.state.pubApp);
    else travel(-n); // «Назад» со статьи на старые записи приложения (страницу обновляли): сразу к началу
  });

  // Окно приложения закрылось, а событие close не пришло (так бывает в Safari при сворачивании и
  // возврате на страницу) — убираем остатки, иначе страница остаётся заблокированной, а кнопка запуска молчит
  function reconcile() {
    if (current && (!current.dlg.isConnected || !current.dlg.open)) { finish(); return; }
    if (!current) {
      lockPage(false);
      Array.prototype.forEach.call(document.querySelectorAll('dialog.app-dialog'), function (d) { if (d.parentNode) d.parentNode.removeChild(d); });
    }
  }
  window.addEventListener('pageshow', reconcile);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    reconcile();
    // Прогресс мог измениться в другой вкладке — обновить карточки и плавающую кнопку
    if (!current) {
      Array.prototype.forEach.call(document.querySelectorAll('.app-card[data-app-ready="1"]'), updateCard);
      fabFill();
      fabUpdate();
    }
  });
  // Касание страницы: если окно уже не открыто, а страница всё ещё заблокирована — снять блокировку сразу
  document.addEventListener('pointerdown', function () { if (current && (!current.dlg.isConnected || !current.dlg.open)) reconcile(); }, true);
  window.addEventListener('focus', function () { if (current && !current.dlg.open) reconcile(); });

  function noGesture(e) { if (e.cancelable) e.preventDefault(); }

  // Тема сайта поменялась, пока окно открыто (системная тема телефона сменилась сама, или переключили вручную):
  // окно приложения перекрашивается вместе с сайтом, иначе его собственные цвета остаются от прежней темы
  function syncAppTheme() {
    if (!current || !current.root) return;
    var t = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    if (current.root.getAttribute('data-app-theme') !== t) current.root.setAttribute('data-app-theme', t);
  }
  if (window.MutationObserver) {
    new MutationObserver(syncAppTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  }

  function showDialog(c, still) {
    c.dlg.classList.toggle('app-dialog--still', !!still); // «Вперёд»: снимок экрана уже показан, появляться нечему
    window.addEventListener('error', onWindowError);
    syncAppTheme();
    lockPage(true);
    try { c.dlg.showModal(); } catch (e) { c.dlg.setAttribute('open', ''); }
    if (document.activeElement !== c.dlg) { try { c.dlg.focus({ preventScroll: true }); } catch (e) { /* ничего */ } }
  }

  function open(card, route, back) {
    if (current) reconcile();
    if (current) return;
    dropParked();
    if (!back) base = busy ? goal : pos;
    var ctx0 = baseCtx(card);
    ctx0.route = route || '';
    var name = ctx0.name;
    var s = STR[ctx0.lang] || STR.ru;

    var dlg = el('dialog', 'app-dialog');
    dlg.setAttribute('aria-label', (card.querySelector('.app-card-title') || {}).textContent || s.dialog);
    dlg.lang = ctx0.lang === 'thai' ? 'th' : 'ru';
    dlg.tabIndex = -1;
    if (!storageOk) dlg.appendChild(el('p', 'app-launcher-strip', s.noStorage));
    var root = el('div', 'app-root app-' + name);
    // Тема сайта для стилей приложения: правило вида .app-<имя>[data-app-theme="light"] (все правила приложения — с .app-<имя>)
    root.setAttribute('data-app-theme', document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
    dlg.appendChild(root);
    document.body.appendChild(dlg);
    // Safari на iPhone: щипок в окне приложения не увеличивает экран (вместе с touch-action в app-launcher.css)
    dlg.addEventListener('gesturestart', noGesture, { passive: false });
    dlg.addEventListener('gesturechange', noGesture, { passive: false });

    current = { dlg: dlg, root: root, card: card, instance: null, name: name, lang: ctx0.lang, depth: 1, fresh: 0, after: null, failed: false };
    fabToastClose();
    fabUpdate();
    dlg.addEventListener('close', finish);
    // Сначала запись в истории, потом окно: Safari снимает экран, с которого уходим, — на снимок должна попасть статья
    sync();
    showDialog(current, back);

    track(name, 'launch');

    var def = registry[name];
    if (!def) { showError(new Error('приложение «' + name + '» не загрузилось')); return; }
    if (!ctx0.data) { showError(new Error('нет данных приложения «' + name + '»')); return; }
    var ctx = ctx0;
    var self = current;
    ctx.close = function () { close(); };
    // fresh — экран новый: его запись в истории должна появиться раньше, чем он нарисуется
    ctx.depth = function (n, fresh) {
      self.depth = n;
      self.fresh = fresh ? n : self.fresh > n ? 0 : self.fresh;
      if (current !== self) return;
      if (fresh && !busy && pos === base + n - 1) sync(); else Promise.resolve().then(sync);
    };
    ctx.track = function (event) { track(name, event); };
    ctx.reportError = function (err) { showError(err); };
    ctx.rereadArticle = function () {
      // К началу страницы (заголовок статьи); после возврата по истории браузер ещё
      // восстанавливает прокрутку, поэтому прокручиваем на следующем кадре
      close(function () {
        requestAnimationFrame(function () { requestAnimationFrame(function () { window.scrollTo(0, 0); }); });
      });
    };
    try {
      current.instance = def.mount(root, ctx) || null;
    } catch (err) {
      showError(err);
    }
  }

  // --- Прямая ссылка #app-<имя>[/<экран>] ---
  var LINK_RE = /^#app-([a-z0-9]+(?:-[a-z0-9]+)*)(?:\/([a-z0-9-]+))?$/;
  function openFromHash() {
    var m = LINK_RE.exec(window.location.hash || '');
    if (!m) return;
    var card = document.querySelector('.app-card[data-app="' + m[1] + '"]');
    if (!card || card.getAttribute('data-app-ready') !== '1') return;
    // Метку — из адреса: обновление страницы не откроет приложение снова, «Назад» не вернёт к ней
    try { history.replaceState(history.state, '', window.location.pathname + window.location.search); } catch (e) { /* ничего */ }
    var route = m[2] || '';
    if (current) {
      if (current.name === m[1] && current.instance && typeof current.instance.route === 'function') {
        try { current.instance.route(route); } catch (err) { showError(err); }
      }
      return;
    }
    open(card, route);
  }
  window.addEventListener('hashchange', openFromHash);

  document.addEventListener('DOMContentLoaded', function () {
    var cards = Array.prototype.slice.call(document.querySelectorAll('.app-card[data-app]'));
    cards.forEach(function (card) {
      var nojs = card.querySelector('.app-card-nojs');
      if (nojs) nojs.hidden = true;
      if (typeof HTMLDialogElement !== 'function') {
        // Очень старый браузер: приложение не откроется — оставляем пояснение, кнопку не показываем
        if (nojs) nojs.hidden = false;
        return;
      }
      updateCard(card);
      var btn = card.querySelector('.app-card-btn');
      if (btn) btn.addEventListener('click', function () { open(card); });
      card.setAttribute('data-app-ready', '1');
    });
    var first = document.querySelector('.app-card[data-app-ready="1"]');
    if (first) fabInit(first);
    openFromHash();
  });
})();
