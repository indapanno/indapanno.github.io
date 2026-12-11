// Тренажёр различения: запомнить · узнать · заметить (ТЗ: claude/TZ_trainer.md).
// Приложение обогатителя «Приложение»: окно, хранилище, счётчик и экран ошибки даёт js/app-launcher.js.
// Все тексты — из данных (ctx.data), разметка — через createElement / textContent.
// Часть 1: «мотор» (интервальное повторение, дневная очередь, таймер живого времени, дни подряд)
// и экраны слоя 1: «Сегодня», коллекция, набор, карточка с двумя сторонами, дневной минимум.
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

  var ENGINE = {
    INTERVALS: INTERVALS, LEARNED_STEP: LEARNED_STEP, NEW_PER_DAY: NEW_PER_DAY, GOALS: GOALS,
    dayNum: dayNum, remember: remember, forget: forget, nextDays: nextDays, sideLearned: sideLearned, cardState: cardState,
    reverseOpen: reverseOpen, buildQueue: buildQueue, cleanSrs: cleanSrs, rollDay: rollDay, streak: streak, cleanGoal: cleanGoal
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
  var I_X = ['M6 6l12 12M18 6L6 18'], I_BACK = ['M15 5l-7 7 7 7'], I_CHEV = ['M9 6l6 6-6 6'];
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

  // ===================== Данные: коллекции, наборы, карточки =====================

  // Плоский список карточек в порядке коллекций и наборов: { key, set, coll, setObj, card }
  function catalog(D) {
    var cards = [], sets = [], byKey = {}, setByKey = {};
    (D.collections || []).forEach(function (col) {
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
    return { cards: cards, sets: sets, byKey: byKey, setByKey: setByKey };
  }

  // ===================== Хранилище (через ctx.storage, приставка terms-app:trainer:) =====================

  function store(ctx, cat) {
    var L = ctx.lang, S = ctx.storage;
    var validKeys = {};
    cat.cards.forEach(function (c) { validKeys[c.key] = true; });
    return {
      loadSrs: function () {
        var rec = S.get('srs:' + L);
        var c = cleanSrs(rec, validKeys);
        return { c: c, updated: rec && typeof rec.updated === 'number' ? rec.updated : null };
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
        Object.keys(r.c).forEach(function (k) {
          var x = r.c[k];
          if (!validKeys[k] || !x || typeof x.meaning !== 'string' || !x.meaning.trim() || !Array.isArray(x.cloud)) return;
          var cloud = x.cloud.filter(function (w) { return typeof w === 'string' && w.trim(); });
          if (cloud.length) out[k] = { meaning: x.meaning.trim(), cloud: cloud };
        });
        return out;
      }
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

  // ===================== Приложение =====================

  function Trainer(root, ctx) {
    var D = ctx.data, U = D.ui, lang = ctx.lang, RM = ctx.reducedMotion;
    var N = function (n) { return ctx.num(n); };
    var cat = catalog(D);
    var db = store(ctx, cat);
    var today = dayNum(Date.now());
    var srsRec = db.loadSrs(), srs = srsRec.c;
    var day = db.loadDay(today);
    var settings = db.loadSettings();
    if (!settings.active) settings.active = defaultActive(cat, srs);
    var own = db.loadOwn();

    var timers = [];
    function later(fn, ms) { var t = setTimeout(fn, RM ? Math.min(ms, 50) : ms); timers.push(t); return t; }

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
    function onKey(e) { lastAct = Date.now(); if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ' || e.key.indexOf('Arrow') === 0) keyboard = true; }
    function onPointer() { lastAct = Date.now(); keyboard = false; }
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer, true);
    function focusTo(el) { if (el) { try { el.focus({ preventScroll: true }); } catch (e) { /* ничего */ } } }
    function focusQuiet(el) { focusTo(keyboard && el ? el : wrap); }

    // --- Таймер живого времени ---
    var timerChips = [];          // узлы «6:12 из 15:00» на текущем экране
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
      today = t;
      db.saveDay(day);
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
        c.val.textContent = N(mmss(day.s));
        c.node.setAttribute('aria-label', fill(U.aria.timer, { n: N(Math.floor(day.s / 60)), m: plural(Math.floor(day.s / 60), U.forms.minutes, lang), g: N(settings.goal) }));
      });
    }
    function timerChip() {
      var node = h('div', 'tr-chip tr-timer');
      node.setAttribute('role', 'timer');
      node.appendChild(clockIcon());
      var val = h('b', '', ''), of = h('span', '', ' / ' + N(settings.goal + ':00'));
      node.appendChild(val); node.appendChild(of);
      var c = { node: node, val: val };
      timerChips.push(c);
      paintTimers();
      return node;
    }

    // --- Экран ---
    var screen = null;
    function setScreen(name, build) {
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

    // Слова карточки: свои, если есть, иначе — слова Индапаньо
    function words(c) {
      var x = own[c.key];
      return x ? { meaning: x.meaning, cloud: x.cloud, own: true } : { meaning: c.card.meaning, cloud: c.card.cloud, own: false };
    }

    // ===================== «Сегодня» =====================
    function ring(size, part, label, text) {
      var r = size / 2 - 5, c = 2 * Math.PI * r;
      var s = svg('svg', { viewBox: '0 0 ' + size + ' ' + size, width: size, height: size, role: 'img', 'aria-label': label, 'class': 'tr-ring' });
      s.appendChild(svg('circle', { cx: size / 2, cy: size / 2, r: r, 'class': 'tr-ring-bg' }));
      var arc = svg('circle', { cx: size / 2, cy: size / 2, r: r, 'class': 'tr-ring-fg' + (part >= 1 ? ' tr-ring-done' : ''),
        'stroke-dasharray': (Math.min(1, part) * c).toFixed(1) + ' ' + c.toFixed(1), transform: 'rotate(-90 ' + size / 2 + ' ' + size / 2 + ')' });
      if (part > 0) s.appendChild(arc);   // при нуле дуги нет (иначе скруглённый конец рисует точку)
      var t = svg('text', { x: size / 2, y: size / 2 + 6, 'text-anchor': 'middle', 'class': 'tr-ring-n' });
      t.textContent = text;
      s.appendChild(t);
      return s;
    }

    function showToday() {
      setScreen('today', function (b) {
        var close = roundBtn(I_X, U.aria.close, function () { saveAll(); ctx.close(); });
        var mid = h('div', 'tr-brand');
        mid.appendChild(h('div', 'tr-brand-name', U.title));
        mid.appendChild(h('div', 'tr-brand-tag', U.tagline));
        b.appendChild(topBar(close, mid, null));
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
        var empty = !q.reviews.length && !q.fresh.length;
        var start = null;
        if (empty) {
          panel.appendChild(h('div', 'tr-empty-title', T.empty));
          panel.appendChild(h('p', 'tr-note', T.empty_hint));
        } else {
          start = btn('tr-btn tr-btn-pri', T.start);
          start.addEventListener('click', function () { startSession(); });
          panel.appendChild(start);
        }
        b.appendChild(panel);

        b.appendChild(h('div', 'tr-label', T.collections));
        (D.collections || []).forEach(function (col) {
          var entries = cat.sets.filter(function (e) { return e.coll === col; });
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
          tile.addEventListener('click', function () { showCollection(col); });
          b.appendChild(tile);
        });
        return start;
      });
    }

    // ===================== Коллекция =====================
    function showCollection(col) {
      setScreen('collection', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { showToday(); }), h('h1', 'tr-h1 tr-h1-top', col.title), null));
        var entries = cat.sets.filter(function (e) { return e.coll === col; });
        var levels = [[], [], [], []];
        entries.forEach(function (e) { var lv = e.set.level >= 1 && e.set.level <= 3 ? e.set.level : 0; levels[lv].push(e); });
        var first = null;
        [1, 2, 3, 0].forEach(function (lv) {
          if (!levels[lv].length) return;
          var g = h('div', 'tr-level');
          if (lv) g.appendChild(h('div', 'tr-label', U.coll.levels[lv - 1]));
          levels[lv].forEach(function (e) {
            var s = setStats(e, srs);
            var t = btn('tr-set' + (e.key === settings.active ? ' tr-set-active' : ''));
            var top = h('span', 'tr-set-top');
            top.appendChild(h('b', 'tr-set-n', N(e.set.order || '')));
            top.appendChild(h('span', 'tr-set-title', e.set.title));
            t.appendChild(top);
            var bar = h('span', 'tr-bar'), bi = h('i');
            bi.style.width = (s.total ? s.learned / s.total * 100 : 0) + '%';
            bar.appendChild(bi); t.appendChild(bar);
            var line = h('span', 'tr-set-line', fill(U.coll.set_line, { n: N(s.learned), t: N(s.total) }));
            if (e.key === settings.active) { line.appendChild(document.createTextNode(' · ')); line.appendChild(h('span', 'tr-accent', U.coll.active)); }
            t.appendChild(line);
            t.addEventListener('click', function () { showSet(e); });
            g.appendChild(t);
            if (!first) first = t;
          });
          b.appendChild(g);
        });
        return first;
      });
    }

    // ===================== Набор =====================
    function showSet(e) {
      setScreen('set', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { showCollection(e.coll); }), null, null));
        var head = h('div', 'tr-set-head');
        if (e.set.level >= 1 && e.set.level <= 3) head.appendChild(h('span', 'tr-badge', U.coll.levels[e.set.level - 1]));
        head.appendChild(h('h1', 'tr-h1', e.set.title));
        b.appendChild(head);
        var p = h('div', 'tr-panel tr-about');
        if (e.set.intro) p.appendChild(h('p', 'tr-about-p', e.set.intro));
        if (e.set.practice) p.appendChild(h('p', 'tr-about-p tr-about-practice', e.set.practice));
        if (e.set.sources && e.set.sources.length) p.appendChild(h('p', 'tr-about-src', e.set.sources.join(' · ')));
        b.appendChild(p);
        var s = setStats(e, srs);
        var grid = h('div', 'tr-stats');
        [['learned', s.learned, 'ok'], ['learning', s.learning, 'go'], ['fresh', s.fresh, '']].forEach(function (x) {
          var cell = h('div', 'tr-stat' + (x[2] ? ' tr-stat-' + x[2] : ''));
          cell.appendChild(h('b', '', N(x[1])));
          cell.appendChild(h('span', '', U.set_stats ? U.set_stats[x[0]] : x[0]));
          grid.appendChild(cell);
        });
        b.appendChild(grid);
        var pick = null;
        if (e.key !== settings.active) {
          pick = btn('tr-btn tr-btn-pri', U.coll.pick);
          pick.addEventListener('click', function () {
            settings.active = e.key; db.saveSettings(settings);
            toast(fill(U.coll.picked, { name: e.set.title }));
            showToday();
          });
          b.appendChild(pick);
        } else {
          b.appendChild(h('p', 'tr-note tr-center', U.coll.active));
        }
        return pick;
      });
    }

    // ===================== Занятие =====================
    var sess = null;   // { items: [...], i, answered, practice: { key/side: count } }

    function startSession() {
      var q = queueNow();
      var items = sessionOrder(q);
      if (!items.length) { showToday(); return; }
      sess = { items: items, i: 0, counts: {} };
      showItem();
    }
    function sessionLeft() { return sess ? sess.items.length - sess.i : 0; }

    function sessionTop() {
      var close = roundBtn(I_X, U.aria.end_session, function () { saveAll(); sess = null; showToday(); });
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
      if (!sess || sess.i >= sess.items.length) { showDone(); return; }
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
        var card = h('div', 'tr-card tr-card-back' + (it.side === 'r' ? ' tr-card-r' : ''));
        card.appendChild(h('div', 'tr-term tr-term-back', c.card.name));
        if (c.card.sub) card.appendChild(h('div', 'tr-sub', c.card.sub));
        card.appendChild(h('div', 'tr-mean', w.meaning));
        card.appendChild(cloudNode(w.cloud));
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
        if (w.own) card.appendChild(h('div', 'tr-src tr-src-own', U.session.src_own));
        else card.appendChild(h('div', 'tr-src', U.session.src_monk));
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
      var rec = srs[it.key] ? { f: srs[it.key].f, r: srs[it.key].r } : {};
      if (!it.practice) {
        if (it.fresh && !rec.f) day.nw++;
        rec[it.side] = ok ? remember(rec[it.side], today) : forget(rec[it.side], today);
        srs[it.key] = rec;
        day.rv++;
        db.saveSrs(srs);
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
        box.appendChild(ring(148, 1, N(settings.goal) + ' ' + G.minutes, N(settings.goal)));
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
        fin.addEventListener('click', function () { saveAll(); sess = null; showToday(); });
        var cont = btn('tr-btn tr-btn-pri', G.continue);
        cont.addEventListener('click', function () { showItem(); });
        if (!sess || sess.i >= sess.items.length) cont.hidden = true;
        row.appendChild(fin); row.appendChild(cont);
        b.appendChild(row);
        return cont.hidden ? fin : cont;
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

  // ===================== Регистрация =====================

  window.PubApps.register('trainer', {
    engine: ENGINE,
    mount: function (root, ctx) { return Trainer(root, ctx); },
    // Карточка в статье: после начала — минуты сегодня и сколько карточек выучено
    status: function (ctx) {
      var D = ctx.data, U = D.ui, cat = catalog(D), db = store(ctx, cat);
      var srs = db.loadSrs().c, keys = Object.keys(srs);
      if (!keys.length) return { text: '', started: false };
      var today = dayNum(Date.now()), day = db.loadDay(today), st = db.loadSettings();
      var learned = keys.filter(function (k) { return cardState(srs[k]) === 'learned'; }).length;
      var m = Math.floor(day.s / 60);
      var text = fill(U.card.line, { n: ctx.num(m), g: ctx.num(st.goal) }) + ' · ' + fill(U.card.learned, { n: ctx.num(learned), t: ctx.num(cat.cards.length) });
      return { text: text, started: true, compact: true };
    }
  });
})();
