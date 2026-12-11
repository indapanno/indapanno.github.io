// Тренажёр различения: запомнить · узнать · заметить (ТЗ: claude/TZ_trainer.md).
// Приложение обогатителя «Приложение»: окно, хранилище, счётчик и экран ошибки даёт js/app-launcher.js.
// Все тексты — из данных (ctx.data), разметка — через createElement / textContent.
// Слой 1: интервальное повторение, дневная очередь, таймер живого времени, дни подряд, карта коллекции и набора,
// «вперемешку», свои слова, свои наборы, резервная копия.
(function () {
  'use strict';

  var SVGNS = 'http://www.w3.org/2000/svg';

  // ===================== Мотор (чистые функции, проверяются тестом test-trainer.js) =====================

  var INTERVALS = [1, 3, 7, 21, 60];   // дни между повторами
  var LEARNED_STEP = 3;                // сторона выучена с интервала 21 день
  var NEW_PER_DAY = 10;                // новых карточек в день
  var GOALS = [15, 20, 30, 45];        // дневная цель, минут; ниже 15 нельзя
  var IDLE_MS = 60000;                 // без касаний дольше минуты — таймер на паузе
  var PRACTICE_MAX = 3;                // «Не помню» в одном занятии — не больше трёх повторов карточки
  var USER_SETS_MAX = 20;              // своих наборов
  var FILE_MAX = 200 * 1024;           // файл своего набора
  var OWN_MEANING_MAX = 60, OWN_WORD_MAX = 40, OWN_WORDS_MAX = 8;
  var USER_COLL = 'my';                // коллекция своих наборов
  var ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

  // Номер дня по местному времени устройства (день начинается в полночь)
  function dayNum(ms) {
    var d = new Date(ms);
    return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);
  }

  // Состояние стороны карточки: { s: шаг (−1 — забыта, повтор завтра), d: день показа, n: сколько раз «Помню», o: день первого «Помню» }
  function validSide(x) {
    return !!x && typeof x === 'object' && typeof x.s === 'number' && x.s >= -1 && x.s < INTERVALS.length && typeof x.d === 'number' && isFinite(x.d);
  }
  function remember(st, today) {
    var s = !st ? 0 : st.s < 0 ? 0 : Math.min(st.s + 1, INTERVALS.length - 1);
    return { s: s, d: today + INTERVALS[s], n: (st && st.n ? st.n : 0) + 1, o: st && typeof st.o === 'number' ? st.o : today };
  }
  function forget(st, today) {
    var out = { s: -1, d: today + 1, n: st && st.n ? st.n : 0 };
    if (st && typeof st.o === 'number') out.o = st.o;
    return out;
  }
  // Через сколько дней карточка вернётся, если ответить «Помню»
  function nextDays(st) {
    var s = !st ? 0 : st.s < 0 ? 0 : Math.min(st.s + 1, INTERVALS.length - 1);
    return INTERVALS[s];
  }
  function sideLearned(st) { return !!st && st.s >= LEARNED_STEP; }
  function sideState(st) { return !st ? 'new' : sideLearned(st) ? 'learned' : 'learning'; }
  // Состояние карточки: new — ни одна сторона не начата; learned — обе стороны выучены; иначе learning
  function cardState(rec) {
    if (!rec || (!rec.f && !rec.r)) return 'new';
    return sideLearned(rec.f) && sideLearned(rec.r) ? 'learned' : 'learning';
  }
  // Обратная сторона открывается на следующий день после первого «Помню» на прямой (во «вперемешку» — сразу)
  function reverseOpen(f, today, mixed) {
    return !!f && typeof f.o === 'number' && (mixed ? true : f.o < today);
  }

  // Очередь на сегодня.
  // opt: { cards: [{ key, set }] в порядке наборов, srs: { key: { f, r } }, today, active: ключ набора,
  //        newLeft: сколько новых ещё можно сегодня, mixed: { ключ набора: true } }
  // Возвращает { reviews: [{ key, side, due }], fresh: [{ key, side: 'f', fresh: true }] }:
  // сначала то, чему пора (самые просроченные первыми), затем новые из выбранного набора.
  function buildQueue(opt) {
    var reviews = [], fresh = [], srs = opt.srs || {}, today = opt.today, mixed = opt.mixed || {};
    opt.cards.forEach(function (c, i) {
      var rec = srs[c.key] || {};
      if (rec.f && rec.f.d <= today) reviews.push({ key: c.key, side: 'f', due: rec.f.d, i: i });
      if (rec.r) { if (rec.r.d <= today) reviews.push({ key: c.key, side: 'r', due: rec.r.d, i: i }); }
      else if (reverseOpen(rec.f, today, !!mixed[c.set])) reviews.push({ key: c.key, side: 'r', due: rec.f.o + 1, i: i });
    });
    reviews.sort(function (a, b) { return a.due - b.due || a.i - b.i || (a.side === 'f' ? -1 : 1); });
    var left = Math.max(0, opt.newLeft || 0);
    for (var j = 0; j < opt.cards.length && fresh.length < left; j++) {
      var c = opt.cards[j];
      if (c.set === opt.active && !(srs[c.key] && srs[c.key].f)) fresh.push({ key: c.key, side: 'f', fresh: true });
    }
    return {
      reviews: reviews.map(function (x) { return { key: x.key, side: x.side, due: x.due }; }),
      fresh: fresh
    };
  }

  // Прогресс переживает обновления: неизвестные карточки и испорченные записи тихо отбрасываются
  function cleanSrs(rec, validKeys) {
    var out = {}, src = rec && typeof rec === 'object' && rec.c && typeof rec.c === 'object' ? rec.c : {};
    Object.keys(src).forEach(function (k) {
      if (!validKeys[k]) return;
      var x = src[k] || {}, y = {};
      if (validSide(x.f)) y.f = x.f;
      if (validSide(x.r) && y.f) y.r = x.r;
      if (y.f) out[k] = y;
    });
    return out;
  }

  // День: { d: номер дня, s: секунды живого времени, nw: новых сегодня, rv: ответов сегодня, gs: показан ли экран минимума,
  //         done: [номера дней, когда цель набрана] }
  function rollDay(rec, today) {
    var done = rec && Array.isArray(rec.done) ? rec.done.filter(function (x) { return typeof x === 'number' && x > today - 400 && x <= today; }) : [];
    if (rec && rec.d === today && typeof rec.s === 'number') {
      return { d: today, s: Math.max(0, rec.s), nw: rec.nw > 0 ? rec.nw : 0, rv: rec.rv > 0 ? rec.rv : 0, gs: !!rec.gs, done: done };
    }
    return { d: today, s: 0, nw: 0, rv: 0, gs: false, done: done };
  }
  // Дни подряд: считаем назад от сегодня (если цель уже набрана) или от вчера
  function streak(done, today) {
    var set = {}, n = 0;
    (done || []).forEach(function (x) { set[x] = true; });
    var d = set[today] ? today : today - 1;
    while (set[d]) { n++; d--; }
    return n;
  }
  function cleanGoal(g) { return GOALS.indexOf(g) !== -1 ? g : GOALS[0]; }

  // Проверка набора — те же правила, что checkSet в check.js (тест сверяет их на примерах).
  // Возвращает список проблем { code, n? } (n — номер карточки); тексты — в ui.my.issues.
  function validateSet(st) {
    var p = [];
    var str = function (v) { return typeof v === 'string' && v.trim() !== ''; };
    var strs = function (v, min, max) { return Array.isArray(v) && v.length >= min && v.length <= max && v.every(str); };
    if (!st || typeof st !== 'object' || Array.isArray(st)) return [{ code: 'object' }];
    if (!str(st.id) || !ID_RE.test(st.id)) p.push({ code: 'id' });
    if (!str(st.title)) p.push({ code: 'title' });
    if ('level' in st && [1, 2, 3].indexOf(st.level) === -1) p.push({ code: 'level' });
    if ('order' in st && !(typeof st.order === 'number' && st.order % 1 === 0 && st.order > 0)) p.push({ code: 'order' });
    ['intro', 'practice', 'version'].forEach(function (k) { if (k in st && !str(st[k])) p.push({ code: 'empty' }); });
    if ('sources' in st && !strs(st.sources, 1, 10)) p.push({ code: 'sources' });
    var groups = {};
    if ('groups' in st) {
      if (!Array.isArray(st.groups) || !st.groups.length) p.push({ code: 'groups' });
      else st.groups.forEach(function (g) {
        if (!g || !str(g.id) || !str(g.title) || groups[g.id]) p.push({ code: 'groups' });
        else groups[g.id] = true;
      });
    }
    if (!Array.isArray(st.cards) || st.cards.length < 1 || st.cards.length > 60) { p.push({ code: 'cards' }); return p; }
    var ids = {};
    st.cards.forEach(function (c, i) {
      var n = i + 1;
      if (!c || typeof c !== 'object') { p.push({ code: 'card', n: n }); return; }
      if (!str(c.id) || !ID_RE.test(c.id)) p.push({ code: 'card_id', n: n });
      else if (ids[c.id]) p.push({ code: 'dup', n: n });
      else ids[c.id] = true;
      if (!str(c.name)) p.push({ code: 'name', n: n });
      if (!str(c.meaning)) p.push({ code: 'meaning', n: n });
      else if (c.meaning.length > 60) p.push({ code: 'long', n: n });
      if (!strs(c.cloud, 1, 8)) p.push({ code: 'cloud', n: n });
      ['sub', 'example'].forEach(function (k) { if (k in c && !str(c[k])) p.push({ code: 'empty', n: n }); });
      if ('fields' in c && !(Array.isArray(c.fields) && c.fields.length && c.fields.every(function (f) { return f && str(f.label) && str(f.text); }))) p.push({ code: 'fields', n: n });
      if ('group' in c && !groups[c.group]) p.push({ code: 'group', n: n });
      if ('count' in c && !(typeof c.count === 'number' && c.count % 1 === 0 && c.count > 0)) p.push({ code: 'count', n: n });
    });
    return p;
  }

  // Свои слова: { meaning, cloud: [..] } — смысл до 60 знаков, облако 1–8 слов до 40 знаков
  function cleanOwnEntry(x) {
    if (!x || typeof x !== 'object' || typeof x.meaning !== 'string' || !Array.isArray(x.cloud)) return null;
    var m = x.meaning.trim();
    var cloud = x.cloud.filter(function (w) { return typeof w === 'string' && w.trim(); }).map(function (w) { return w.trim(); });
    if (!m || m.length > OWN_MEANING_MAX || !cloud.length || cloud.length > OWN_WORDS_MAX || cloud.some(function (w) { return w.length > OWN_WORD_MAX; })) return null;
    return { meaning: m, cloud: cloud };
  }

  // Номера наборов списком: [5, 6, 7] → «5–7», [1, 3] → «1, 3»
  function rangeText(nums) {
    nums = nums.slice().sort(function (a, b) { return a - b; });
    var out = [], i = 0;
    while (i < nums.length) {
      var j = i;
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
      out.push(j > i ? nums[i] + '–' + nums[j] : String(nums[i]));
      i = j + 1;
    }
    return out.join(', ');
  }

  var ENGINE = {
    INTERVALS: INTERVALS, LEARNED_STEP: LEARNED_STEP, NEW_PER_DAY: NEW_PER_DAY, GOALS: GOALS,
    dayNum: dayNum, remember: remember, forget: forget, nextDays: nextDays, sideLearned: sideLearned, sideState: sideState,
    cardState: cardState, reverseOpen: reverseOpen, buildQueue: buildQueue, cleanSrs: cleanSrs, rollDay: rollDay, streak: streak,
    cleanGoal: cleanGoal, validateSet: validateSet, cleanOwnEntry: cleanOwnEntry, rangeText: rangeText
  };

  // ===================== Помощники =====================

  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function btn(cls, text, label) {
    var b = h('button', cls, text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    return b;
  }
  function svg(tag, attrs) {
    var e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  function fill(t, o) {
    return String(t).replace(/\{(\w+)\}/g, function (m, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : m; });
  }
  function plural(n, forms, lang) {
    if (!forms) return '';
    if (lang !== 'ru') return forms[0];
    var m10 = n % 10, m100 = n % 100;
    return forms[m10 === 1 && m100 !== 11 ? 0 : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 1 : 2];
  }
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function icon(paths, size) {
    var s = svg('svg', { viewBox: '0 0 24 24', width: size || 18, height: size || 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.2,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' });
    paths.forEach(function (d) { s.appendChild(svg('path', { d: d })); });
    return s;
  }
  var I_X = ['M6 6l12 12M18 6L6 18'], I_BACK = ['M15 5l-7 7 7 7'], I_CHEV = ['M9 6l6 6-6 6'], I_MORE = ['M5 12h.01M12 12h.01M19 12h.01'],
    I_GRID = ['M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'];
  function clockIcon() {
    var s = svg('svg', { viewBox: '0 0 14 14', width: 14, height: 14, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'aria-hidden': 'true', focusable: 'false' });
    s.appendChild(svg('circle', { cx: 7, cy: 7.5, r: 5.5 }));
    s.appendChild(svg('path', { d: 'M7 4.5v3l2 1.5' }));
    return s;
  }
  function mmss(sec) {
    sec = Math.max(0, Math.floor(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }
  function ymd(ms) {
    var d = new Date(ms), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function dmy(ms) {
    var d = new Date(ms), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear();
  }
  // Скачать JSON файлом (как выгрузка своих слов в тренажёре 12 звеньев)
  function download(name, obj) {
    var blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 1000);
  }
  // Выбрать и прочитать файл: cb(err, text, file); err — 'big' | 'read'
  function pickFile(cb) {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.style.display = 'none';
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0];
      if (inp.parentNode) inp.parentNode.removeChild(inp);
      if (!f) return;
      if (f.size > FILE_MAX) { cb('big'); return; }
      var r = new FileReader();
      r.onload = function () { cb(null, String(r.result || ''), f); };
      r.onerror = function () { cb('read'); };
      r.readAsText(f);
    });
    document.body.appendChild(inp);
    inp.click();
  }

  // ===================== Данные: коллекции, наборы, карточки =====================

  // Плоский список карточек в порядке коллекций и наборов: { key, set, coll, setObj, card }.
  // userColl — коллекция своих наборов читателя (или null)
  function catalog(D, userColl) {
    var cards = [], sets = [], byKey = {}, setByKey = {}, colls = (D.collections || []).slice();
    if (userColl) colls.push(userColl);
    colls.forEach(function (col) {
      (col.sets || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); }).forEach(function (st) {
        var sk = col.id + '/' + st.id;
        var entry = { key: sk, coll: col, set: st, cards: [] };
        sets.push(entry); setByKey[sk] = entry;
        (st.cards || []).forEach(function (cd) {
          var k = sk + '/' + cd.id;
          var c = { key: k, set: sk, coll: col, setObj: st, card: cd };
          cards.push(c); byKey[k] = c; entry.cards.push(c);
        });
      });
    });
    return { cards: cards, sets: sets, byKey: byKey, setByKey: setByKey, colls: colls };
  }

  // ===================== Хранилище (через ctx.storage, приставка terms-app:trainer:) =====================

  var KEYS = ['srs', 'day', 'settings', 'own', 'usersets'];

  function loadUserSets(ctx) {
    var r = ctx.storage.get('usersets:' + ctx.lang);
    if (!r || typeof r !== 'object' || !Array.isArray(r.sets)) return [];
    return r.sets.filter(function (st) { return validateSet(st).length === 0; }).slice(0, USER_SETS_MAX);
  }
  function userCollection(ctx) {
    var sets = loadUserSets(ctx);
    return sets.length ? { id: USER_COLL, title: ctx.data.ui.my.coll, sets: sets, user: true } : null;
  }

  function store(ctx, cat) {
    var L = ctx.lang, S = ctx.storage;
    var validKeys = {};
    cat.cards.forEach(function (c) { validKeys[c.key] = true; });
    return {
      loadSrs: function () {
        var rec = S.get('srs:' + L);
        return { c: cleanSrs(rec, validKeys), updated: rec && typeof rec.updated === 'number' ? rec.updated : null };
      },
      saveSrs: function (c) { S.set('srs:' + L, { v: 1, c: c, updated: Date.now() }); },
      loadDay: function (today) { return rollDay(S.get('day:' + L), today); },
      saveDay: function (d) { S.set('day:' + L, d); },
      loadSettings: function () {
        var r = S.get('settings:' + L) || {};
        var mixed = {};
        if (r.mixed && typeof r.mixed === 'object') Object.keys(r.mixed).forEach(function (k) { if (r.mixed[k] === true && cat.setByKey[k]) mixed[k] = true; });
        var active = typeof r.active === 'string' && cat.setByKey[r.active] ? r.active : null;
        return { goal: cleanGoal(r.goal), active: active, mixed: mixed };
      },
      saveSettings: function (s) { S.set('settings:' + L, { v: 1, goal: s.goal, active: s.active, mixed: s.mixed }); },
      loadOwn: function () {
        var r = S.get('own:' + L), out = {};
        if (!r || typeof r !== 'object' || !r.c || typeof r.c !== 'object') return out;
        Object.keys(r.c).forEach(function (k) { var x = cleanOwnEntry(r.c[k]); if (validKeys[k] && x) out[k] = x; });
        return out;
      },
      saveOwn: function (o) { if (Object.keys(o).length) S.set('own:' + L, { v: 1, c: o }); else S.remove('own:' + L); },
      saveUserSets: function (sets) { if (sets.length) S.set('usersets:' + L, { v: 1, sets: sets }); else S.remove('usersets:' + L); },
      // Резервная копия: все записи тренажёра этого языка как есть
      dump: function () { var o = {}; KEYS.forEach(function (k) { var v = S.get(k + ':' + L); if (v !== null) o[k] = v; }); return o; },
      restore: function (o) { KEYS.forEach(function (k) { if (o[k] !== undefined && o[k] !== null && typeof o[k] === 'object') S.set(k + ':' + L, o[k]); else S.remove(k + ':' + L); }); }
    };
  }

  // Выбранный набор по умолчанию: первый, где ещё есть новые карточки
  function defaultActive(cat, srs) {
    for (var i = 0; i < cat.sets.length; i++) {
      var e = cat.sets[i];
      if (e.cards.some(function (c) { return !(srs[c.key] && srs[c.key].f); })) return e.key;
    }
    return cat.sets.length ? cat.sets[0].key : null;
  }

  function setStats(entry, srs) {
    var st = { learned: 0, learning: 0, fresh: 0, total: entry.cards.length };
    entry.cards.forEach(function (c) {
      var s = cardState(srs[c.key]);
      if (s === 'learned') st.learned++; else if (s === 'learning') st.learning++; else st.fresh++;
    });
    return st;
  }

  // Кольцо: часть 0…1, подпись для экранного диктора, число в центре
  function ring(size, part, label, text, stroke) {
    var w = stroke || 7, r = size / 2 - w / 2 - 1, c = 2 * Math.PI * r;
    var s = svg('svg', { viewBox: '0 0 ' + size + ' ' + size, width: size, height: size, role: 'img', 'aria-label': label, 'class': 'tr-ring' });
    s.appendChild(svg('circle', { cx: size / 2, cy: size / 2, r: r, 'stroke-width': w, 'class': 'tr-ring-bg' }));
    if (part > 0) {   // при нуле дуги нет (иначе скруглённый конец рисует точку)
      s.appendChild(svg('circle', { cx: size / 2, cy: size / 2, r: r, 'stroke-width': w, 'class': 'tr-ring-fg' + (part >= 1 ? ' tr-ring-done' : ''),
        'stroke-dasharray': (Math.min(1, part) * c).toFixed(1) + ' ' + c.toFixed(1), transform: 'rotate(-90 ' + size / 2 + ' ' + size / 2 + ')' }));
    }
    var t = svg('text', { x: size / 2, y: size / 2 + size * 0.1, 'text-anchor': 'middle', 'class': 'tr-ring-n', 'font-size': Math.round(size * 0.28) });
    t.textContent = text;
    s.appendChild(t);
    return s;
  }

  // ===================== Приложение =====================

  function Trainer(root, ctx) {
    var D = ctx.data, U = D.ui, lang = ctx.lang, RM = ctx.reducedMotion;
    var N = function (n) { return ctx.num(n); };
    var cat, db, srs, day, settings, own;
    var today = dayNum(Date.now());

    // Состояние из хранилища (при запуске и после загрузки резервной копии)
    function loadState() {
      cat = catalog(D, userCollection(ctx));
      db = store(ctx, cat);
      srs = db.loadSrs().c;
      day = db.loadDay(today);
      settings = db.loadSettings();
      if (!settings.active) settings.active = defaultActive(cat, srs);
      own = db.loadOwn();
    }
    loadState();

    var timers = [];

    // --- Каркас: прокручиваемая колонка и подвал ---
    root.textContent = '';
    var wrap = h('div', 'tr');
    wrap.setAttribute('tabindex', '-1');
    var body = h('div', 'tr-body');
    var foot = h('div', 'tr-foot');
    var cparts = String(U.credit).split('{link}');
    foot.appendChild(document.createTextNode(cparts[0] || ''));
    var ca = h('a', '', U.credit_name);
    ca.href = U.credit_url; ca.target = '_blank'; ca.rel = 'noopener noreferrer';
    foot.appendChild(ca);
    foot.appendChild(document.createTextNode((cparts[1] || '') + ' · '));
    foot.appendChild(h('span', 'tr-ver', 'v' + ctx.version));
    wrap.appendChild(body); wrap.appendChild(foot);
    root.appendChild(wrap);

    // Фокус на кнопку — только тем, кто работает с клавиатуры (как в тренажёре 12 звеньев)
    var keyboard = false, lastAct = Date.now();
    function onKey(e) {
      lastAct = Date.now();
      if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ' || e.key.indexOf('Arrow') === 0) keyboard = true;
      if ((e.key === 'Escape' || e.key === 'Esc') && modal) { e.preventDefault(); e.stopPropagation(); closeModal(); }
    }
    function onPointer() { lastAct = Date.now(); keyboard = false; }
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer, true);
    function focusTo(el) { if (el) { try { el.focus({ preventScroll: true }); } catch (e) { /* ничего */ } } }
    function focusQuiet(el) { focusTo(keyboard && el ? el : wrap); }

    // --- Таймер живого времени ---
    var timerChips = [];          // узлы «6:12 / 15:00» на текущем экране
    var goalPending = false;      // цель набрана — показать экран минимума после ответа
    var onTick = null;            // обновление текущего экрана раз в секунду (кольцо на «Сегодня»)
    var ticks = 0;
    function goalSec() { return settings.goal * 60; }
    function checkGoal() {
      if (day.s >= goalSec() && day.done.indexOf(day.d) === -1) { day.done.push(day.d); db.saveDay(day); }
      if (day.s >= goalSec() && !day.gs) goalPending = true;
    }
    function rollover() {
      var t = dayNum(Date.now());
      if (t === today) return false;
      db.saveDay(day);
      today = t;
      day = db.loadDay(today);
      return true;
    }
    var tickTimer = setInterval(function () {
      if (rollover() && screen && screen.name === 'today') { showToday(); return; }
      var visible = typeof document.visibilityState !== 'string' || document.visibilityState === 'visible';
      if (!visible || Date.now() - lastAct > IDLE_MS) return;
      day.s++;
      ticks++;
      if (ticks % 5 === 0) db.saveDay(day);
      checkGoal();
      paintTimers();
      if (onTick) onTick();
    }, 1000);
    function paintTimers() {
      timerChips.forEach(function (c) {
        var m = Math.floor(day.s / 60);
        c.val.textContent = N(mmss(day.s));
        c.node.setAttribute('aria-label', fill(U.aria.timer, { n: N(m), m: plural(m, U.forms.minutes, lang), g: N(settings.goal) }));
      });
    }
    function timerChip() {
      var node = h('div', 'tr-chip tr-timer');
      node.setAttribute('role', 'timer');
      node.appendChild(clockIcon());
      var val = h('b', '', '');
      node.appendChild(val); node.appendChild(h('span', '', ' / ' + N(settings.goal + ':00')));
      timerChips.push({ node: node, val: val });
      paintTimers();
      return node;
    }

    // --- Экран ---
    var screen = null;
    function setScreen(name, build) {
      closeModal(true);
      var oldToast = wrap.querySelector('.tr-toast');   // плашка прошлого экрана не переезжает на новый
      if (oldToast && oldToast.parentNode) oldToast.parentNode.removeChild(oldToast);
      timerChips = []; onTick = null;
      screen = { name: name };
      body.textContent = '';
      body.scrollTop = 0;
      var first = build(body);
      focusQuiet(first);
    }
    function topBar(left, center, right) {
      var top = h('div', 'tr-top');
      top.appendChild(left || h('span', 'tr-round-sp'));
      var mid = h('div', 'tr-top-mid');
      if (center) mid.appendChild(center);
      top.appendChild(mid);
      top.appendChild(right || h('span', 'tr-round-sp'));
      return top;
    }
    function roundBtn(paths, label, fn) {
      var b = btn('tr-round', null, label);
      b.appendChild(icon(paths));
      b.addEventListener('click', fn);
      return b;
    }
    function toast(text) {
      var old = wrap.querySelector('.tr-toast');
      if (old && old.parentNode) old.parentNode.removeChild(old);
      var t = h('div', 'tr-toast' + (RM ? '' : ' tr-toast-anim'), text);
      t.setAttribute('role', 'status');
      wrap.appendChild(t);
      timers.push(setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2600));
    }
    // Сообщение под кнопками (ошибка или успех) — остаётся до следующего действия
    function msgBox() {
      var m = h('div', 'tr-msg');
      m.setAttribute('role', 'status');
      m.hidden = true;
      m.say = function (text, bad) { m.textContent = text; m.className = 'tr-msg ' + (bad ? 'tr-msg-bad' : 'tr-msg-ok'); m.hidden = false; };
      return m;
    }

    // --- Окно подтверждения поверх экрана ---
    var modal = null;
    function confirmBox(o) {
      closeModal(true);
      var back = h('div', 'tr-modal');
      var box = h('div', 'tr-modal-box');
      box.setAttribute('role', 'alertdialog');
      box.setAttribute('aria-modal', 'true');
      var t = h('h2', 'tr-modal-title', o.title); t.id = 'tr-modal-t';
      box.setAttribute('aria-labelledby', 'tr-modal-t');
      box.appendChild(t);
      box.appendChild(h('p', 'tr-note', o.text));
      var row = h('div', 'tr-actions tr-actions-2');
      var no = btn('tr-btn tr-btn-sec', o.cancel);
      var yes = btn('tr-btn ' + (o.danger ? 'tr-btn-danger' : 'tr-btn-pri'), o.confirm);
      no.addEventListener('click', function () { closeModal(); });
      yes.addEventListener('click', function () { closeModal(true); o.onConfirm(); });
      row.appendChild(no); row.appendChild(yes);
      box.appendChild(row);
      back.appendChild(box);
      back.addEventListener('click', function (e) { if (e.target === back) closeModal(); });
      wrap.appendChild(back);
      modal = { node: back, ret: document.activeElement };
      focusTo(no);
    }
    function closeModal(silent) {
      if (!modal) return;
      var m = modal; modal = null;
      if (m.node.parentNode) m.node.parentNode.removeChild(m.node);
      if (!silent && keyboard) focusTo(m.ret);
    }

    // --- Очередь ---
    function queueNow() {
      return buildQueue({ cards: cat.cards, srs: srs, today: today, active: settings.active, newLeft: NEW_PER_DAY - day.nw, mixed: settings.mixed });
    }
    // Порядок в занятии: просроченные первыми; внутри одного дня — вперемешку
    function sessionOrder(q) {
      var groups = {}, days = [];
      q.reviews.forEach(function (x) { if (!groups[x.due]) { groups[x.due] = []; days.push(x.due); } groups[x.due].push(x); });
      days.sort(function (a, b) { return a - b; });
      var out = [];
      days.forEach(function (d) { out = out.concat(shuffle(groups[d])); });
      return out.concat(q.fresh);
    }

    // Слова карточки: свои, если есть, иначе — слова Индапаньо (у своих наборов — слова из файла)
    function words(c) {
      var x = own[c.key];
      return x ? { meaning: x.meaning, cloud: x.cloud, own: true } : { meaning: c.card.meaning, cloud: c.card.cloud, own: false };
    }
    function srcLabel(c, w) {
      if (w.own) return h('div', 'tr-src tr-src-own', U.session.src_own);
      if (c.coll.user) return null;
      return h('div', 'tr-src', U.session.src_monk);
    }

    // ===================== «Сегодня» =====================
    function showToday() {
      setScreen('today', function (b) {
        var close = roundBtn(I_X, U.aria.close, function () { saveAll(); ctx.close(); });
        var more = roundBtn(I_MORE, U.aria.settings, function () { showSettings(); });
        var mid = h('div', 'tr-brand');
        mid.appendChild(h('div', 'tr-brand-name', U.title));
        mid.appendChild(h('div', 'tr-brand-tag', U.tagline));
        b.appendChild(topBar(close, mid, more));
        b.appendChild(h('h1', 'tr-h1', U.today.title));

        var T = U.today;
        var panel = h('div', 'tr-panel tr-today');
        var head = h('div', 'tr-today-head');
        var ringBox = h('div', 'tr-today-ring');
        var lines = h('div', 'tr-today-lines');
        var l1 = h('div', 'tr-today-min'), l2 = h('div', 'tr-today-left');
        lines.appendChild(l1); lines.appendChild(l2);
        head.appendChild(ringBox); head.appendChild(lines);
        panel.appendChild(head);
        function paintGoal() {
          var m = Math.floor(day.s / 60), g = settings.goal;
          ringBox.textContent = '';
          ringBox.appendChild(ring(64, day.s / goalSec(), fill(T.minutes, { n: N(m), g: N(g) }), N(m)));
          l1.textContent = fill(T.minutes, { n: N(m), g: N(g) });
          var st = streak(day.done, today), parts = [];
          if (day.s >= goalSec()) parts.push(T.goal_done);
          else { var left = Math.max(1, g - m); parts.push(fill(T.left, { n: N(left), m: plural(left, U.forms.minutes, lang) })); }
          if (st > 0) parts.push(fill(T.streak, { n: N(st), d: plural(st, U.forms.days, lang) }));
          l2.textContent = parts.join(' · ');
        }
        paintGoal();
        var lastMin = Math.floor(day.s / 60);
        onTick = function () { var m = Math.floor(day.s / 60); if (m !== lastMin) { lastMin = m; paintGoal(); } };

        var q = queueNow();
        var rows = h('div', 'tr-rows');
        var r1 = h('div', 'tr-row'); r1.appendChild(h('span', '', T.review)); r1.appendChild(h('b', '', N(q.reviews.length)));
        rows.appendChild(r1);
        var r2 = h('div', 'tr-row'), r2l = h('span', '', T.new);
        var act = cat.setByKey[settings.active];
        if (act) { r2l.appendChild(document.createTextNode(' · ')); r2l.appendChild(h('span', 'tr-muted', act.set.title)); }
        r2.appendChild(r2l); r2.appendChild(h('b', '', N(q.fresh.length)));
        rows.appendChild(r2);
        panel.appendChild(rows);
        var start = null;
        if (!q.reviews.length && !q.fresh.length) {
          panel.appendChild(h('div', 'tr-empty-title', T.empty));
          panel.appendChild(h('p', 'tr-note', T.empty_hint));
        } else {
          start = btn('tr-btn tr-btn-pri', T.start);
          start.addEventListener('click', function () { startSession(sessionOrder(queueNow())); });
          panel.appendChild(start);
        }
        b.appendChild(panel);

        b.appendChild(h('div', 'tr-label', T.collections));
        (D.collections || []).forEach(function (col) {
          var entries = cat.sets.filter(function (e) { return e.coll.id === col.id; });
          var total = 0, learned = 0;
          entries.forEach(function (e) { var s = setStats(e, srs); total += s.total; learned += s.learned; });
          var tile = btn('tr-tile');
          var tb = h('span', 'tr-tile-body');
          tb.appendChild(h('span', 'tr-tile-title', col.title));
          tb.appendChild(h('span', 'tr-tile-line', fill(T.coll_line, {
            s: N(entries.length) + ' ' + plural(entries.length, U.forms.sets, lang), n: N(learned), t: N(total) })));
          var bar = h('span', 'tr-bar'), bi = h('i');
          bi.style.width = (total ? learned / total * 100 : 0) + '%';
          bar.appendChild(bi); tb.appendChild(bar);
          tile.appendChild(tb);
          tile.appendChild(icon(I_CHEV, 18));
          tile.addEventListener('click', function () { showCollection(col.id); });
          b.appendChild(tile);
        });
        var mine = cat.sets.filter(function (e) { return e.coll.user; });
        var my = btn('tr-tile tr-tile-dash');
        var mb = h('span', 'tr-tile-body');
        var mt = h('span', 'tr-tile-name', U.my.coll);
        if (mine.length) mt.appendChild(h('span', 'tr-muted', ' · ' + N(mine.length)));
        mb.appendChild(mt);
        my.appendChild(mb);
        my.appendChild(h('span', 'tr-accent tr-tile-act', T.my_action));
        my.addEventListener('click', function () { showMine(); });
        b.appendChild(my);
        return start;
      });
    }

    // ===================== Коллекция =====================
    function collById(id) { for (var i = 0; i < cat.colls.length; i++) if (cat.colls[i].id === id) return cat.colls[i]; return null; }
    function setEntryById(collId, setId) { return cat.setByKey[collId + '/' + setId] || null; }

    // Узел карты: выучен, если выучены все карточки его наборов; учится, если что-то начато
    function nodeState(node, colId) {
      var total = 0, learned = 0, started = 0;
      (node.sets || []).forEach(function (sid) {
        var e = setEntryById(colId, sid);
        if (!e) return;
        var s = setStats(e, srs);
        total += s.total; learned += s.learned; started += s.learned + s.learning;
      });
      return !total ? 'new' : learned === total ? 'learned' : started ? 'learning' : 'new';
    }

    function mapNode(node, colId) {
      var st = nodeState(node, colId);
      var nums = (node.sets || []).map(function (sid) { var e = setEntryById(colId, sid); return e ? e.set.order : null; }).filter(function (x) { return x; });
      var el = h('span', 'tr-node tr-node-' + st);
      el.appendChild(h('span', 'tr-node-t', node.title));
      if (nums.length) el.appendChild(h('span', 'tr-node-n', N(rangeText(nums))));
      el.setAttribute('aria-label', node.title + ' — ' + U.map.state[st]);
      return el;
    }

    function collectionMap(col) {
      var m = col.map;
      var box = h('div', 'tr-panel tr-map');
      var head = h('div', 'tr-map-head');
      head.appendChild(h('span', 'tr-map-title', m.title));
      head.appendChild(h('span', 'tr-map-hint', U.map.hint));
      box.appendChild(head);
      m.rows.forEach(function (row) {
        if (row.chain) {
          box.appendChild(h('div', 'tr-map-label', row.title));
          var per = 4;
          for (var i = 0; i < row.nodes.length; i += per) {
            var line = h('div', 'tr-map-chain');
            row.nodes.slice(i, i + per).forEach(function (nd, j, arr) {
              line.appendChild(mapNode(nd, col.id));
              if (j < arr.length - 1 || i + per < row.nodes.length) line.appendChild(h('span', 'tr-map-arrow', '›'));
            });
            box.appendChild(line);
          }
        } else {
          var r = h('div', 'tr-map-row');
          r.appendChild(h('span', 'tr-map-label tr-map-side', row.title));
          row.nodes.forEach(function (nd) { r.appendChild(mapNode(nd, col.id)); });
          box.appendChild(r);
        }
      });
      var legend = h('div', 'tr-map-legend');
      ['learned', 'learning', 'new'].forEach(function (k) {
        var it = h('span', 'tr-map-key');
        it.appendChild(h('i', 'tr-node-' + k));
        it.appendChild(document.createTextNode(U.map.state[k]));
        legend.appendChild(it);
      });
      box.appendChild(legend);
      return box;
    }

    function setTile(e) {
      var s = setStats(e, srs);
      var t = btn('tr-set' + (e.key === settings.active ? ' tr-set-active' : ''));
      var top = h('span', 'tr-set-top');
      if (e.set.order) top.appendChild(h('b', 'tr-set-n', N(e.set.order)));
      top.appendChild(h('span', 'tr-set-title', e.set.title));
      t.appendChild(top);
      var bar = h('span', 'tr-bar'), bi = h('i');
      bi.style.width = (s.total ? s.learned / s.total * 100 : 0) + '%';
      bar.appendChild(bi); t.appendChild(bar);
      var line = h('span', 'tr-set-line', fill(U.coll.set_line, { n: N(s.learned), t: N(s.total) }));
      if (e.key === settings.active) { line.appendChild(document.createTextNode(' · ')); line.appendChild(h('span', 'tr-accent', U.coll.active)); }
      t.appendChild(line);
      t.addEventListener('click', function () { showSet(e.key); });
      return t;
    }

    function showCollection(colId) {
      var col = collById(colId);
      if (!col) { showToday(); return; }
      setScreen('collection', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { showToday(); }), h('h1', 'tr-h1 tr-h1-top', col.title), null));
        if (col.map && Array.isArray(col.map.rows)) b.appendChild(collectionMap(col));
        var entries = cat.sets.filter(function (e) { return e.coll.id === col.id; });
        var levels = [[], [], [], []];
        entries.forEach(function (e) { var lv = e.set.level >= 1 && e.set.level <= 3 ? e.set.level : 0; levels[lv].push(e); });
        var first = null;
        [1, 2, 3, 0].forEach(function (lv) {
          if (!levels[lv].length) return;
          var g = h('div', 'tr-level');
          if (lv) g.appendChild(h('div', 'tr-label', U.coll.levels[lv - 1]));
          levels[lv].forEach(function (e) { var t = setTile(e); g.appendChild(t); if (!first) first = t; });
          b.appendChild(g);
        });
        return first;
      });
    }

    // ===================== Набор =====================
    // Подсказка уровней: наборы предыдущего уровня этой коллекции ещё не начаты
    function levelHint(e) {
      var lv = e.set.level;
      if (!(lv >= 2)) return null;
      var prev = cat.sets.filter(function (x) { return x.coll.id === e.coll.id && x.set.level === lv - 1; });
      if (!prev.length) return null;
      var started = prev.some(function (x) { var s = setStats(x, srs); return s.learned + s.learning > 0; });
      if (started) return null;
      var nums = prev.map(function (x) { return x.set.order; }).filter(function (x) { return x; });
      return nums.length ? fill(U.setp.hint_levels, { list: N(rangeText(nums)) }) : null;
    }

    function showSet(key) {
      var e = cat.setByKey[key];
      if (!e) { showToday(); return; }
      setScreen('set', function (b) {
        var back = roundBtn(I_BACK, U.aria.back, function () { if (e.coll.user) showMine(); else showCollection(e.coll.id); });
        var mapBtn = roundBtn(I_GRID, U.aria.set_map, function () { showSetMap(key); });
        b.appendChild(topBar(back, null, mapBtn));
        var head = h('div', 'tr-set-head');
        if (e.set.level >= 1 && e.set.level <= 3) head.appendChild(h('span', 'tr-badge', U.coll.levels[e.set.level - 1]));
        head.appendChild(h('h1', 'tr-h1', e.set.title));
        b.appendChild(head);
        var hint = levelHint(e);
        if (hint) b.appendChild(h('p', 'tr-hint-box', hint));
        if (e.set.intro || e.set.practice || (e.set.sources && e.set.sources.length)) {
          var p = h('div', 'tr-panel tr-about');
          if (e.set.intro) p.appendChild(h('p', 'tr-about-p', e.set.intro));
          if (e.set.practice) p.appendChild(h('p', 'tr-about-p tr-about-practice', e.set.practice));
          if (e.set.sources && e.set.sources.length) p.appendChild(h('p', 'tr-about-src', e.set.sources.join(' · ')));
          b.appendChild(p);
        }
        var s = setStats(e, srs);
        var grid = h('div', 'tr-stats');
        [['learned', s.learned, 'ok'], ['learning', s.learning, 'go'], ['fresh', s.fresh, '']].forEach(function (x) {
          var cell = h('div', 'tr-stat' + (x[2] ? ' tr-stat-' + x[2] : ''));
          cell.appendChild(h('b', '', N(x[1])));
          cell.appendChild(h('span', '', U.set_stats[x[0]]));
          grid.appendChild(cell);
        });
        b.appendChild(grid);

        // Порядок проверки
        var fs = h('fieldset', 'tr-mode');
        fs.appendChild(h('legend', '', U.setp.mode_title));
        [['order', U.setp.mode_order, U.setp.mode_order_note], ['mixed', U.setp.mode_mixed, U.setp.mode_mixed_note]].forEach(function (o) {
          var lab = h('label', 'tr-radio');
          var inp = h('input');
          inp.type = 'radio'; inp.name = 'tr-mode'; inp.value = o[0];
          inp.checked = (o[0] === 'mixed') === !!settings.mixed[key];
          inp.addEventListener('change', function () {
            if (!inp.checked) return;
            if (o[0] === 'mixed') settings.mixed[key] = true; else delete settings.mixed[key];
            db.saveSettings(settings);
          });
          var txt = h('span', 'tr-radio-txt');
          txt.appendChild(h('b', '', o[1]));
          txt.appendChild(h('span', 'tr-radio-note', o[2]));
          lab.appendChild(inp); lab.appendChild(txt);
          fs.appendChild(lab);
        });
        b.appendChild(fs);

        var pick = null;
        if (e.key !== settings.active) {
          pick = btn('tr-btn tr-btn-pri', U.coll.pick);
          pick.addEventListener('click', function () {
            settings.active = e.key; db.saveSettings(settings);
            showToday();
            toast(fill(U.coll.picked, { name: e.set.title }));
          });
          b.appendChild(pick);
          b.appendChild(h('p', 'tr-note tr-center tr-small', U.coll.pick_note));
        } else {
          b.appendChild(h('p', 'tr-note tr-center', U.coll.active_note));
        }
        var links = h('div', 'tr-links');
        var lm = btn('tr-link', U.setp.map);
        lm.addEventListener('click', function () { showSetMap(key); });
        links.appendChild(lm);
        if (e.coll.user) {
          var del = btn('tr-link tr-link-danger', U.my.delete);
          del.addEventListener('click', function () { askDeleteSet(e); });
          links.appendChild(del);
        }
        b.appendChild(links);
        return pick || lm;
      });
    }

    // ===================== Карта набора =====================
    function showSetMap(key) {
      var e = cat.setByKey[key];
      if (!e) { showToday(); return; }
      setScreen('setmap', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { showSet(key); }), h('h1', 'tr-h1 tr-h1-top', e.set.title), null));
        var legend = h('div', 'tr-map-legend');
        ['learned', 'learning', 'new'].forEach(function (k) {
          var it = h('span', 'tr-map-key');
          it.appendChild(h('i', 'tr-bar-' + k));
          it.appendChild(document.createTextNode(U.map.card[k]));
          legend.appendChild(it);
        });
        b.appendChild(legend);
        var groups = (e.set.groups || []).map(function (g) { return { id: g.id, title: g.title, cards: [] }; });
        var rest = { id: '', title: groups.length ? U.map.other : '', cards: [] };
        e.cards.forEach(function (c) {
          var g = null;
          for (var i = 0; i < groups.length; i++) if (groups[i].id === c.card.group) g = groups[i];
          (g || rest).cards.push(c);
        });
        if (rest.cards.length) groups.push(rest);
        var first = null;
        groups.forEach(function (g) {
          if (!g.cards.length) return;
          var box = h('div', 'tr-level');
          if (g.title) box.appendChild(h('div', 'tr-label', g.title));
          var grid = h('div', 'tr-grid');
          g.cards.forEach(function (c) {
            var rec = srs[c.key] || {}, sf = sideState(rec.f), sr = sideState(rec.r);
            var t = btn('tr-cell' + (cardState(rec) === 'learned' ? ' tr-cell-done' : ''));
            t.appendChild(h('span', 'tr-cell-name', c.card.name));
            var bars = h('span', 'tr-cell-bars');
            bars.appendChild(h('i', 'tr-bar-' + sf));
            bars.appendChild(h('i', 'tr-bar-' + sr));
            t.appendChild(bars);
            t.setAttribute('aria-label', c.card.name + ': ' + U.session.forward + ' — ' + U.map.card[sf] + ', ' + U.session.reverse + ' — ' + U.map.card[sr]);
            t.addEventListener('click', function () { showCardView(c.key); });
            grid.appendChild(t);
            if (!first) first = t;
          });
          box.appendChild(grid);
          b.appendChild(box);
        });
        b.appendChild(h('p', 'tr-note tr-center tr-small', U.map.note));
        return first;
      });
    }

    // Карточка целиком (ответ, просмотр с карты)
    function cardBody(c, w) {
      var card = h('div', 'tr-card tr-card-back');
      card.appendChild(h('div', 'tr-term tr-term-back', c.card.name));
      if (c.card.sub) card.appendChild(h('div', 'tr-sub', c.card.sub));
      card.appendChild(h('div', 'tr-mean', w.meaning));
      var cl = h('div', 'tr-cloud');
      w.cloud.forEach(function (x) { cl.appendChild(h('span', 'tr-word', x)); });
      card.appendChild(cl);
      if (c.card.fields && c.card.fields.length) {
        var f = h('dl', 'tr-fields');
        c.card.fields.forEach(function (x) { f.appendChild(h('dt', '', x.label)); f.appendChild(h('dd', '', x.text)); });
        card.appendChild(f);
      }
      if (c.card.example) {
        var ex = h('div', 'tr-example');
        ex.appendChild(h('div', 'tr-label', U.session.example));
        ex.appendChild(h('p', '', c.card.example));
        card.appendChild(ex);
      }
      var src = srcLabel(c, w);
      if (src) card.appendChild(src);
      return card;
    }

    function showCardView(key) {
      var c = cat.byKey[key];
      if (!c) { showToday(); return; }
      setScreen('view', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { showSetMap(c.set); }), null, null));
        var rec = srs[key] || {};
        var st = h('div', 'tr-sides');
        [['f', U.session.forward], ['r', U.session.reverse]].forEach(function (x) {
          var s = rec[x[0]], row = h('div', 'tr-side-line');
          row.appendChild(h('i', 'tr-bar-' + sideState(s)));
          var txt = x[1] + ' — ' + U.map.card[sideState(s)];
          if (s && s.d > today) txt += ' · ' + fill(U.view.next, { date: dmy(Date.now() + (s.d - today) * 864e5) });
          row.appendChild(h('span', '', txt));
          st.appendChild(row);
        });
        b.appendChild(st);
        b.appendChild(cardBody(c, words(c)));
        var rep = btn('tr-btn tr-btn-pri', U.view.repeat);
        rep.addEventListener('click', function () {
          var items = [{ key: key, side: 'f' }];
          if (rec.r || reverseOpen(rec.f, today, !!settings.mixed[c.set])) items.push({ key: key, side: 'r' });
          startSession(items, function () { showCardView(key); });
        });
        b.appendChild(rep);
        var links = h('div', 'tr-links');
        var edit = btn('tr-link', U.view.edit);
        edit.addEventListener('click', function () { showOwnEdit(key); });
        links.appendChild(edit);
        if (own[key]) {
          var rs = btn('tr-link', c.coll.user ? U.view.restore_file : U.view.restore);
          rs.addEventListener('click', function () {
            delete own[key]; db.saveOwn(own);
            showCardView(key);
            toast(U.own.restored);
          });
          links.appendChild(rs);
        }
        b.appendChild(links);
        return rep;
      });
    }

    // ===================== Свои слова =====================
    function showOwnEdit(key) {
      var c = cat.byKey[key];
      if (!c) { showToday(); return; }
      var w = words(c), O = U.own;
      setScreen('own', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { showCardView(key); }), h('div', 'tr-queue', O.title), null));
        var head = h('div', 'tr-set-head');
        head.appendChild(h('div', 'tr-term tr-term-back', c.card.name));
        if (c.card.sub) head.appendChild(h('div', 'tr-sub', c.card.sub));
        b.appendChild(head);
        b.appendChild(h('p', 'tr-note', O.note));
        var form = h('div', 'tr-panel tr-form');
        var ml = h('label', 'tr-field');
        ml.appendChild(h('span', 'tr-field-l', O.meaning_label));
        var mi = h('input', 'tr-input');
        mi.type = 'text'; mi.maxLength = OWN_MEANING_MAX; mi.value = w.meaning;
        ml.appendChild(mi);
        var me = h('span', 'tr-field-err'); me.hidden = true;
        ml.appendChild(me);
        form.appendChild(ml);
        form.appendChild(h('div', 'tr-field-l', O.cloud_label));
        var list = h('div', 'tr-words');
        form.appendChild(list);
        var ce = h('div', 'tr-field-err'); ce.hidden = true;
        var add = btn('tr-link', O.add_word);
        function renumber() {
          Array.prototype.forEach.call(list.children, function (row, i) { row.querySelector('input').setAttribute('aria-label', fill(O.word_aria, { n: N(i + 1) })); });
          add.disabled = list.children.length >= OWN_WORDS_MAX;
        }
        function addRow(val, focus) {
          var row = h('div', 'tr-word-row');
          var inp = h('input', 'tr-input');
          inp.type = 'text'; inp.maxLength = OWN_WORD_MAX; inp.value = val || '';
          var rm = btn('tr-round tr-round-sm', null, O.remove_word);
          rm.appendChild(icon(I_X, 16));
          rm.addEventListener('click', function () { if (list.children.length > 1) { list.removeChild(row); renumber(); } else inp.value = ''; });
          row.appendChild(inp); row.appendChild(rm);
          list.appendChild(row);
          renumber();
          if (focus) focusTo(inp);
        }
        w.cloud.forEach(function (x) { addRow(x); });
        add.addEventListener('click', function () { if (list.children.length < OWN_WORDS_MAX) addRow('', true); });
        form.appendChild(ce);
        form.appendChild(add);
        b.appendChild(form);
        var row = h('div', 'tr-actions tr-actions-2');
        var cancel = btn('tr-btn tr-btn-sec', O.cancel);
        cancel.addEventListener('click', function () { showCardView(key); });
        var save = btn('tr-btn tr-btn-pri', O.save);
        save.addEventListener('click', function () {
          var m = mi.value.trim();
          var cloud = Array.prototype.map.call(list.querySelectorAll('input'), function (x) { return x.value.trim(); }).filter(function (x) { return x; });
          me.hidden = !!m; me.textContent = m ? '' : O.err_meaning;
          ce.hidden = !!cloud.length; ce.textContent = cloud.length ? '' : O.err_cloud;
          if (!m || !cloud.length) return;
          // Те же слова, что в карточке, своими не считаются
          if (m === c.card.meaning && cloud.join('\n') === c.card.cloud.join('\n')) delete own[key];
          else own[key] = { meaning: m, cloud: cloud };
          db.saveOwn(own);
          showCardView(key);
          toast(O.saved);
        });
        row.appendChild(cancel); row.appendChild(save);
        b.appendChild(row);
        return mi;
      });
    }

    // ===================== Занятие =====================
    var sess = null;   // { items: [...], i, counts, onEnd }

    function startSession(items, onEnd) {
      if (!items.length) { showToday(); return; }
      sess = { items: items, i: 0, counts: {}, onEnd: onEnd || null };
      showItem();
    }
    function sessionLeft() { return sess ? sess.items.length - sess.i : 0; }
    function endSession() {
      var cb = sess && sess.onEnd;
      saveAll(); sess = null;
      if (cb) cb(); else showToday();
    }

    function sessionTop() {
      var close = roundBtn(I_X, U.aria.end_session, function () { endSession(); });
      var mid = h('div', 'tr-queue', fill(U.session.queue, { n: N(sessionLeft()) }));
      return topBar(close, mid, null);
    }
    function sideRow(side) {
      var row = h('div', 'tr-siderow');
      var pill = h('div', 'tr-chip tr-side');
      pill.appendChild(h('b', side === 'r' ? 'tr-side-r' : 'tr-side-f', side === 'r' ? U.session.reverse : U.session.forward));
      pill.appendChild(document.createTextNode(' · ' + fill(U.session.side, { i: N(side === 'r' ? 2 : 1) })));
      row.appendChild(pill);
      row.appendChild(timerChip());
      return row;
    }
    function cloudNode(list) {
      var c = h('div', 'tr-cloud');
      list.forEach(function (w) { c.appendChild(h('span', 'tr-word', w)); });
      return c;
    }

    function showItem() {
      if (!sess) { showToday(); return; }
      if (sess.i >= sess.items.length) { if (sess.onEnd) endSession(); else showDone(); return; }
      var it = sess.items[sess.i], c = cat.byKey[it.key];
      if (!c) { sess.i++; showItem(); return; }
      var w = words(c);
      setScreen('front', function (b) {
        b.appendChild(sessionTop());
        b.appendChild(sideRow(it.side));
        var card = h('div', 'tr-card tr-card-front' + (it.side === 'r' ? ' tr-card-r' : ''));
        card.appendChild(h('div', 'tr-card-set', c.setObj.title));
        var holders = h('div', 'tr-holders');
        if (it.side === 'f') {
          card.appendChild(h('div', 'tr-term', c.card.name));
          if (c.card.sub) card.appendChild(h('div', 'tr-sub', c.card.sub));
          holders.appendChild(h('div', 'tr-ph', U.session.ph_meaning));
          holders.appendChild(h('div', 'tr-ph tr-ph-tall', U.session.ph_cloud));
        } else {
          card.appendChild(h('div', 'tr-mean tr-mean-big', w.meaning));
          card.appendChild(cloudNode(w.cloud));
          holders.appendChild(h('div', 'tr-ph tr-ph-tall', U.session.ph_name));
          if (c.card.sub) holders.appendChild(h('div', 'tr-ph', U.session.ph_sub));
        }
        card.appendChild(holders);
        card.appendChild(h('p', 'tr-hint', it.side === 'r' ? U.session.hint_reverse : U.session.hint_forward));
        b.appendChild(card);
        var show = btn('tr-btn tr-btn-pri', it.side === 'r' ? U.session.show_name : U.session.show_answer);
        show.addEventListener('click', function () { showAnswer(); });
        b.appendChild(h('div', 'tr-actions')).appendChild(show);
        return show;
      });
    }

    function showAnswer() {
      var it = sess.items[sess.i], c = cat.byKey[it.key], w = words(c);
      var rec = srs[it.key] || {}, st = rec[it.side];
      setScreen('answer', function (b) {
        b.appendChild(sessionTop());
        b.appendChild(sideRow(it.side));
        var card = cardBody(c, w);
        if (it.side === 'r') card.className += ' tr-card-r';
        b.appendChild(card);
        var row = h('div', 'tr-actions tr-actions-2');
        var no = btn('tr-btn tr-btn-no');
        no.appendChild(h('span', 'tr-btn-main', U.session.not_yet));
        no.appendChild(h('span', 'tr-btn-sub', U.session.next_tomorrow));
        var yes = btn('tr-btn tr-btn-ok');
        yes.appendChild(h('span', 'tr-btn-main', U.session.remembered));
        var nd = it.practice ? null : nextDays(st);
        yes.appendChild(h('span', 'tr-btn-sub', nd === null ? ' ' : nd === 1 ? U.session.next_tomorrow
          : fill(U.session.next_in, { n: N(nd), d: plural(nd, U.forms.days, lang) })));
        var busy = false, shownAt = Date.now();
        function answer(ok) {
          if (busy || Date.now() - shownAt < 400) return;   // защита от двойного нажатия
          busy = true;
          onAnswer(ok);
        }
        no.addEventListener('click', function () { answer(false); });
        yes.addEventListener('click', function () { answer(true); });
        row.appendChild(no); row.appendChild(yes);
        b.appendChild(row);
        return yes;
      });
    }

    function onAnswer(ok) {
      var it = sess.items[sess.i], c = cat.byKey[it.key];
      var rec = {};
      if (srs[it.key]) { rec.f = srs[it.key].f; if (srs[it.key].r) rec.r = srs[it.key].r; }
      if (!it.practice) {
        if (it.fresh && !rec.f) day.nw++;
        rec[it.side] = ok ? remember(rec[it.side], today) : forget(rec[it.side], today);
        if (rec.f) { srs[it.key] = rec; db.saveSrs(srs); }
        day.rv++;
        db.saveDay(day);
      }
      var ck = it.key + '|' + it.side;
      if (!ok) {
        sess.counts[ck] = (sess.counts[ck] || 0) + 1;
        if (sess.counts[ck] <= PRACTICE_MAX) {
          sess.items.push({ key: it.key, side: it.side, practice: true });
          toast(fill(U.session.again_later, { name: it.side === 'r' ? words(c).meaning : c.card.name }));
        }
      } else if (it.fresh && settings.mixed[c.set] && !rec.r) {
        // «Вперемешку»: обратная сторона новой карточки — в этом же занятии
        sess.items.push({ key: it.key, side: 'r' });
      }
      sess.i++;
      checkGoal();
      if (goalPending) { goalPending = false; day.gs = true; db.saveDay(day); showGoal(); return; }
      showItem();
    }

    function showDone() {
      sess = null;
      setScreen('done', function (b) {
        b.appendChild(topBar(roundBtn(I_X, U.aria.end_session, function () { showToday(); }), null, null));
        var box = h('div', 'tr-panel tr-done');
        box.appendChild(h('h1', 'tr-h1', U.session.done_title));
        box.appendChild(h('p', 'tr-note', U.session.done_text));
        var back = btn('tr-btn tr-btn-pri', U.session.done_back);
        back.addEventListener('click', function () { showToday(); });
        box.appendChild(back);
        b.appendChild(box);
        return back;
      });
    }

    // ===================== Дневной минимум =====================
    function tomorrowCount() {
      var q = buildQueue({ cards: cat.cards, srs: srs, today: today + 1, active: settings.active, newLeft: 0, mixed: settings.mixed });
      return q.reviews.length;
    }
    function showGoal() {
      setScreen('goal', function (b) {
        var G = U.goal;
        var box = h('div', 'tr-panel tr-goal');
        box.appendChild(ring(148, 1, N(settings.goal) + ' ' + G.minutes, N(settings.goal), 10));
        box.appendChild(h('div', 'tr-goal-unit', G.minutes));
        box.appendChild(h('h1', 'tr-h1', G.title));
        var tc = tomorrowCount();
        box.appendChild(h('p', 'tr-note', fill(G.summary, { n: N(day.rv), c: plural(day.rv, U.forms.cards, lang) }) + ' '
          + fill(G.tomorrow, { n: N(tc), c: plural(tc, U.forms.cards, lang) })));
        var st = streak(day.done, today);
        if (st > 0) box.appendChild(h('div', 'tr-goal-streak', fill(G.streak, { n: N(st), d: plural(st, U.forms.days, lang) })));
        box.appendChild(h('p', 'tr-phrase', G.phrase));
        b.appendChild(box);
        var row = h('div', 'tr-actions tr-actions-2');
        var fin = btn('tr-btn tr-btn-sec', G.finish);
        fin.addEventListener('click', function () { var cb = sess && sess.onEnd; saveAll(); sess = null; if (cb) cb(); else showToday(); });
        var cont = btn('tr-btn tr-btn-pri', G.continue);
        cont.addEventListener('click', function () { showItem(); });
        if (!sess || sess.i >= sess.items.length) cont.hidden = true;
        row.appendChild(fin); row.appendChild(cont);
        b.appendChild(row);
        return cont.hidden ? fin : cont;
      });
    }

    // ===================== Занятия (настройки) =====================
    function showSettings() {
      var Sx = U.settings;
      setScreen('settings', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { showToday(); }), h('h1', 'tr-h1 tr-h1-top', Sx.title), null));
        var p = h('div', 'tr-panel');
        p.appendChild(h('div', 'tr-panel-title', Sx.goal_title));
        p.appendChild(h('p', 'tr-note', Sx.goal_note));
        var grid = h('div', 'tr-goals');
        grid.setAttribute('role', 'radiogroup');
        grid.setAttribute('aria-label', Sx.goal_title);
        var first = null;
        GOALS.forEach(function (g) {
          var o = btn('tr-goal-opt' + (g === settings.goal ? ' tr-goal-on' : ''), fill(Sx.goal_opt, { n: N(g) }));
          o.setAttribute('role', 'radio');
          o.setAttribute('aria-checked', g === settings.goal ? 'true' : 'false');
          o.addEventListener('click', function () {
            if (g === settings.goal) return;
            settings.goal = g; db.saveSettings(settings);
            // Цель подняли выше набранного — экран минимума покажется снова, когда наберём новую цель
            if (day.s < goalSec()) { day.gs = false; db.saveDay(day); }
            showSettings();
            toast(fill(Sx.saved, { n: N(g) }));
          });
          grid.appendChild(o);
          if (g === settings.goal) first = o;
        });
        p.appendChild(grid);
        b.appendChild(p);
        return first;
      });
    }

    // ===================== Мои наборы и данные =====================
    function issueText(x) {
      var I = U.my.issues;
      var t = I[x.code] || I.other;
      return x.n ? fill(I.card, { n: N(x.n) }) + ' ' + t : t;
    }
    function builtInSetIds() {
      var ids = {};
      (D.collections || []).forEach(function (col) { (col.sets || []).forEach(function (st) { ids[st.id] = true; }); });
      return ids;
    }

    function uploadSet(msg) {
      var M = U.my;
      pickFile(function (err, text) {
        if (err === 'big') { msg.say(M.err_big, true); return; }
        if (err) { msg.say(M.err_json, true); return; }
        var obj;
        try { obj = JSON.parse(text); } catch (e) { msg.say(M.err_json, true); return; }
        if (obj && obj.kind === 'trainer-set' && obj.set) obj = obj.set;
        var probs = validateSet(obj);
        if (probs.length) {
          msg.say(fill(M.err_set, { list: probs.slice(0, 3).map(issueText).join('; ') + (probs.length > 3 ? ' …' : '') }), true);
          return;
        }
        var sets = loadUserSets(ctx);
        var builtIn = builtInSetIds();
        var st = JSON.parse(JSON.stringify(obj));
        var idx = -1;
        sets.forEach(function (x, i) { if (x.id === st.id) idx = i; });
        var copied = false;
        if (builtIn[st.id]) {
          // Совпадает с готовым набором — копия с новым id
          var base = st.id, n = 2;
          while (builtIn[base + '-' + n] || sets.some(function (x) { return x.id === base + '-' + n; })) n++;
          st.id = base + '-' + n; copied = true; idx = -1;
        }
        delete st.order;   // порядок своих наборов — порядок загрузки
        if (idx === -1 && sets.length >= USER_SETS_MAX) { msg.say(M.err_full, true); return; }
        function apply() {
          if (idx >= 0) sets[idx] = st; else sets.push(st);
          db.saveUserSets(sets);
          loadState();
          showMine(copied ? fill(M.copied, { name: st.title }) : idx >= 0 ? fill(M.replaced, { name: st.title })
            : fill(M.loaded, { name: st.title, n: N(st.cards.length), c: plural(st.cards.length, U.forms.cards, lang) }));
        }
        if (idx >= 0) confirmBox({ title: fill(M.replace_title, { name: st.title }), text: M.replace_text, confirm: M.replace_ok, cancel: M.cancel, onConfirm: apply });
        else apply();
      });
    }

    function askDeleteSet(e) {
      var M = U.my;
      confirmBox({
        title: fill(M.delete_title, { name: e.set.title }), text: M.delete_text, confirm: M.delete_ok, cancel: M.cancel, danger: true,
        onConfirm: function () {
          var sets = loadUserSets(ctx).filter(function (x) { return x.id !== e.set.id; });
          db.saveUserSets(sets);
          if (settings.active === e.key) settings.active = null;
          loadState();
          db.saveSrs(srs); db.saveOwn(own); db.saveSettings(settings);
          showMine(M.deleted);
        }
      });
    }

    function exportOwn(msg) {
      var M = U.my;
      if (!Object.keys(own).length) return;
      download(M.own_file, { app: 'trainer', kind: 'own-words', lang: lang, v: 1, cards: own });
      msg.say(M.own_exported, false);
    }
    function importOwn(msg) {
      var M = U.my;
      pickFile(function (err, text) {
        if (err) { msg.say(err === 'big' ? M.err_big : M.own_err, true); return; }
        var obj;
        try { obj = JSON.parse(text); } catch (e) { msg.say(M.own_err, true); return; }
        if (!obj || obj.app !== 'trainer' || obj.kind !== 'own-words' || !obj.cards || typeof obj.cards !== 'object') { msg.say(M.own_err, true); return; }
        var got = {};
        Object.keys(obj.cards).forEach(function (k) { var x = cleanOwnEntry(obj.cards[k]); if (x && cat.byKey[k]) got[k] = x; });
        var n = Object.keys(got).length;
        if (!n) { msg.say(M.own_err_empty, true); return; }
        confirmBox({
          title: M.own_import_title, text: fill(M.own_import_text, { n: N(n), c: plural(n, U.forms.cards, lang) }), confirm: M.own_import_ok, cancel: M.cancel,
          onConfirm: function () {
            Object.keys(got).forEach(function (k) { own[k] = got[k]; });
            db.saveOwn(own);
            showMine(fill(M.own_imported, { n: N(n), c: plural(n, U.forms.cards, lang) }));
          }
        });
      });
    }

    function exportBackup(msg) {
      var M = U.my, now = Date.now();
      saveAll();
      download(fill(M.backup_file, { date: ymd(now) }), { app: 'trainer', kind: 'backup', lang: lang, v: 1, created: now, data: db.dump() });
      msg.say(M.backup_saved, false);
    }
    function importBackup(msg) {
      var M = U.my;
      pickFile(function (err, text) {
        if (err === 'big') { msg.say(M.err_big, true); return; }
        var obj = null;
        if (!err) { try { obj = JSON.parse(text); } catch (e) { obj = null; } }
        if (!obj || obj.app !== 'trainer' || obj.kind !== 'backup' || obj.lang !== lang || !obj.data || typeof obj.data !== 'object') { msg.say(M.backup_err, true); return; }
        confirmBox({
          title: M.backup_title_q, text: fill(M.backup_text, { date: typeof obj.created === 'number' ? dmy(obj.created) : '—' }),
          confirm: M.backup_ok, cancel: M.cancel, danger: true,
          onConfirm: function () {
            db.restore(obj.data);
            today = dayNum(Date.now());
            loadState();
            showMine(M.backup_loaded);
          }
        });
      });
    }

    function showMine(message) {
      var M = U.my;
      setScreen('mine', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { showToday(); }), h('h1', 'tr-h1 tr-h1-top', M.title), null));
        var top = msgBox();
        b.appendChild(top);
        if (message) top.say(message, false);

        var mine = cat.sets.filter(function (e) { return e.coll.user; });
        var first = null;
        if (mine.length) {
          var lv = h('div', 'tr-level');
          mine.forEach(function (e) { var t = setTile(e); lv.appendChild(t); if (!first) first = t; });
          b.appendChild(lv);
        } else b.appendChild(h('p', 'tr-note', M.none));

        var up = h('div', 'tr-panel');
        up.appendChild(h('div', 'tr-panel-title', M.upload_title));
        up.appendChild(h('p', 'tr-note', M.upload_note));
        var r1 = h('div', 'tr-actions tr-actions-2');
        var choose = btn('tr-btn tr-btn-pri', M.choose);
        var sample = btn('tr-btn tr-btn-sec', M.sample);
        var m1 = msgBox();
        choose.addEventListener('click', function () { uploadSet(m1); });
        sample.addEventListener('click', function () { download(M.sample_file, D.sample_set); });
        r1.appendChild(choose); r1.appendChild(sample);
        up.appendChild(r1); up.appendChild(m1);
        b.appendChild(up);
        if (!first) first = choose;

        var ow = h('div', 'tr-panel');
        ow.appendChild(h('div', 'tr-panel-title', M.own_title));
        var on = Object.keys(own).length;
        ow.appendChild(h('p', 'tr-note', on ? fill(M.own_count, { n: N(on), c: plural(on, U.forms.cards, lang) }) : M.own_none));
        var r2 = h('div', 'tr-actions tr-actions-2');
        var ex = btn('tr-btn tr-btn-sec', M.own_export);
        ex.disabled = !on;
        var im = btn('tr-btn tr-btn-sec', M.own_import);
        var m2 = msgBox();
        ex.addEventListener('click', function () { exportOwn(m2); });
        im.addEventListener('click', function () { importOwn(m2); });
        r2.appendChild(ex); r2.appendChild(im);
        ow.appendChild(r2); ow.appendChild(m2);
        b.appendChild(ow);

        var bk = h('div', 'tr-panel');
        bk.appendChild(h('div', 'tr-panel-title', M.backup_title));
        bk.appendChild(h('p', 'tr-note', M.backup_note));
        var r3 = h('div', 'tr-actions tr-actions-2');
        var bs = btn('tr-btn tr-btn-pri', M.backup_save);
        var bl = btn('tr-btn tr-btn-sec', M.backup_load);
        var m3 = msgBox();
        bs.addEventListener('click', function () { exportBackup(m3); });
        bl.addEventListener('click', function () { importBackup(m3); });
        r3.appendChild(bs); r3.appendChild(bl);
        bk.appendChild(r3); bk.appendChild(m3);
        b.appendChild(bk);
        return first;
      });
    }

    function saveAll() { db.saveDay(day); }

    // Возврат на вкладку: новый день мог начаться, пока окно было скрыто
    function onVisible() {
      if (document.visibilityState === 'visible') { lastAct = Date.now(); if (rollover() && screen && screen.name === 'today') showToday(); }
      else saveAll();
    }
    document.addEventListener('visibilitychange', onVisible);

    showToday();

    return {
      unmount: function () {
        saveAll();
        clearInterval(tickTimer);
        timers.forEach(clearTimeout);
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('pointerdown', onPointer, true);
        document.removeEventListener('visibilitychange', onVisible);
      }
    };
  }

  // ===================== Карточка в статье =====================

  function cardInfo(ctx) {
    var cat = catalog(ctx.data, userCollection(ctx)), db = store(ctx, cat);
    var srs = db.loadSrs().c, keys = Object.keys(srs);
    var day = db.loadDay(dayNum(Date.now())), st = db.loadSettings();
    var learned = keys.filter(function (k) { return cardState(srs[k]) === 'learned'; }).length;
    return { started: keys.length > 0, learned: learned, total: cat.cards.length, min: Math.floor(day.s / 60), goal: st.goal, sec: day.s };
  }

  window.PubApps.register('trainer', {
    engine: ENGINE,
    mount: function (root, ctx) { return Trainer(root, ctx); },
    // После начала: минуты сегодня и сколько карточек выучено (минуты — оформленным узлом)
    status: function (ctx) {
      var U = ctx.data.ui, inf = cardInfo(ctx);
      if (!inf.started) return { text: '', started: false };
      var a = fill(U.card.line, { n: ctx.num(inf.min), g: ctx.num(inf.goal) }), b = fill(U.card.learned, { n: ctx.num(inf.learned), t: ctx.num(inf.total) });
      var node = h('span', 'app-trainer tr-cardline');
      node.appendChild(h('b', inf.sec >= inf.goal * 60 ? 'tr-cardline-ok' : '', a));
      node.appendChild(h('span', 'tr-cardline-sub', b));
      return { text: a + ' · ' + b, node: node, started: true, compact: true };
    },
    // Значок карточки: кольцо минут сегодня
    cardIcon: function (ctx) {
      var inf = cardInfo(ctx);
      var s = ring(64, inf.started ? inf.sec / (inf.goal * 60) : 0, '', ctx.num(inf.started ? inf.min : inf.goal), 6);
      s.setAttribute('class', 'app-trainer tr-ring tr-icon');
      s.removeAttribute('role'); s.removeAttribute('aria-label');
      s.setAttribute('aria-hidden', 'true');
      return s;
    }
  });
})();
