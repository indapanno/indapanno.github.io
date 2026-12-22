// Плеер молитв: заучивание молитв на пали по методу Индапаньо (часовой цикл из 4 частей, попарная связка,
// проверка после сна). ТЗ: claude/TZ_player.md, макет: «Плеер — макет» (экраны 1–17).
// Правила приложений сайта: без fetch и прямого хранилища — только ctx.storage, ctx.files и ctx.asset;
// разметка — через createElement.
// Версия 0.2: мотор (шаги, прогресс, цикл), звук (склейка в WAV, звук по кругу, колокольчик, экран блокировки),
// экраны «Сегодня», «Старт цикла», 4 части цикла, пауза, «Проверка» и её итог.
(function () {
  'use strict';

  // =====================================================================
  // Мотор: чистые функции (их проверяет .github/scripts/test-player.js)
  // =====================================================================

  // Порядок шагов молитвы из n предложений (связка попарно, вся молитва — в конце):
  // 1, 2, 1–2, 3, 2–3, …, n, (n−1)–n, 1–n. Для одного предложения — только оно.
  function units(n) {
    var out = [];
    for (var i = 1; i <= n; i++) {
      out.push({ id: 'p' + i, kind: 'phrase', from: i, to: i });
      if (i > 1) out.push({ id: 'j' + (i - 1) + '-' + i, kind: 'pair', from: i - 1, to: i });
    }
    if (n > 2) out.push({ id: 'w1-' + n, kind: 'whole', from: 1, to: n });
    return out;
  }

  function fmt(s, vars) {
    return String(s).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? String(vars[k]) : m; });
  }

  // Название шага: form — '' (в середине фразы), 'cap' (с заглавной), 'acc' (винительный: «вспомните связку 1–2»)
  function unitLabel(ui, u, form) {
    var U = ui.unit;
    if (u.kind === 'phrase') return fmt(form === 'cap' ? U.phrase_cap : U.phrase, { n: u.from });
    if (u.kind === 'pair') return fmt(form === 'cap' ? U.pair_cap : form === 'acc' ? U.pair_acc : U.pair, { a: u.from, b: u.to });
    return form === 'cap' ? U.whole_cap : form === 'acc' ? U.whole_acc : U.whole;
  }

  function plural(n, forms) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  }

  // День по местному времени устройства (номер дня; новый день — в полночь)
  function dayOf(ms) {
    var d = new Date(ms);
    return Math.floor((ms - d.getTimezoneOffset() * 60000) / 86400000);
  }

  // --- Прогресс одной молитвы ---
  // { u: { <id шага>: { s: 'cycle'|'check'|'learned', c: циклов, d: день последнего цикла, h: [[день, 1|0], …] } } }
  // Шага нет в u — он ещё не начат. Темп свободный: следующий шаг доступен сразу, проверка не запирает.
  var STATES = { cycle: 1, check: 1, learned: 1 };

  function cleanProgress(raw, list) {
    var ids = {};
    list.forEach(function (u) { ids[u.id] = 1; });
    var out = { u: {} };
    var src = raw && typeof raw === 'object' && raw.u && typeof raw.u === 'object' ? raw.u : {};
    Object.keys(src).forEach(function (k) {
      var r = src[k];
      if (!ids[k] || !r || !STATES[r.s]) return;
      out.u[k] = {
        s: r.s,
        c: isFinite(r.c) && r.c >= 0 ? Math.floor(r.c) : 0,
        d: isFinite(r.d) ? Math.floor(r.d) : 0,
        h: Array.isArray(r.h) ? r.h.filter(function (x) { return Array.isArray(x) && isFinite(x[0]) && (x[1] === 0 || x[1] === 1); }).slice(-30) : []
      };
    });
    return out;
  }

  function stateOf(prog, id) { return prog.u[id] ? prog.u[id].s : 'new'; }

  // Что делать сейчас: проверки (по давности), шаг в цикле, следующий новый шаг
  function plan(list, prog, today) {
    var checks = [], cycle = null, next = null, learned = 0;
    list.forEach(function (u) {
      var s = stateOf(prog, u.id);
      if (s === 'learned') learned++;
      else if (s === 'check') checks.push({ unit: u, d: prog.u[u.id].d, slept: prog.u[u.id].d < today });
      else if (s === 'cycle' && !cycle) cycle = u;
      else if (s === 'new' && !next) next = u;
    });
    checks.sort(function (a, b) { return a.d - b.d; });
    return { checks: checks, cycle: cycle, next: next, learned: learned, total: list.length, done: learned === list.length };
  }

  function startCycle(prog, id) {
    var r = prog.u[id] || { c: 0, d: 0, h: [] };
    r.s = 'cycle';
    prog.u[id] = r;
    return prog;
  }
  function finishCycle(prog, id, today) {
    var r = prog.u[id] || { c: 0, h: [] };
    r.s = 'check'; r.c = (r.c || 0) + 1; r.d = today;
    prog.u[id] = r;
    return prog;
  }
  // Ответ проверки: вспомнил — шаг выучен; не вспомнил — шаг снова ждёт цикла
  function answerCheck(prog, id, ok, today) {
    var r = prog.u[id];
    if (!r) return prog;
    r.h = (r.h || []).concat([[today, ok ? 1 : 0]]).slice(-30);
    r.s = ok ? 'learned' : 'cycle';
    return prog;
  }

  // --- Цикл: 4 части; длина части в минутах (1–15), своя у каждой части (меняется внутри цикла) ---
  var MIN_LEN = 1, MAX_LEN = 15;
  function clampLen(n) { n = Math.round(Number(n)); return isFinite(n) ? Math.max(MIN_LEN, Math.min(MAX_LEN, n)) : 15; }
  function newCycle(pid, uid, len) {
    var l = clampLen(len);
    return { pid: pid, uid: uid, lens: [l, l, l, l], part: 0, el: 0 };
  }
  function cleanCycle(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.pid !== 'string' || typeof raw.uid !== 'string') return null;
    var lens = Array.isArray(raw.lens) && raw.lens.length === 4 ? raw.lens.map(clampLen) : null;
    var part = Math.floor(raw.part);
    if (!lens || !(part >= 0 && part <= 3)) return null;
    var el = isFinite(raw.el) && raw.el > 0 ? Math.min(raw.el, lens[part] * 60000) : 0;
    return { pid: raw.pid, uid: raw.uid, lens: lens, part: part, el: el };
  }
  // Сколько осталось в части (мс) и в целом цикле
  function partLeft(cy) { return Math.max(0, cy.lens[cy.part] * 60000 - cy.el); }
  function cycleLeft(cy) {
    var t = partLeft(cy);
    for (var i = cy.part + 1; i < 4; i++) t += cy.lens[i] * 60000;
    return t;
  }
  // Время продвинулось на dt мс: часть может закончиться (ended: true — перейти к следующей / закончить цикл)
  function advance(cy, dt) {
    cy.el += Math.max(0, dt);
    var cap = cy.lens[cy.part] * 60000;
    if (cy.el >= cap) { cy.el = cap; return true; }
    return false;
  }
  function nextPart(cy) {
    if (cy.part >= 3) return false;
    cy.part++; cy.el = 0;
    return true;
  }
  // Сменить длину части внутри цикла: текущей (оставив прошедшее) и всех следующих
  function setLen(cy, len) {
    var l = clampLen(len);
    for (var i = cy.part; i < 4; i++) cy.lens[i] = l;
    if (cy.el > l * 60000) cy.el = l * 60000;
    return cy;
  }
  // Режим части: звук и текст
  // 0 — голос по кругу, текст виден; 1 — голос + пауза, текст виден; 2 — голос + пауза, текст скрыт; 3 — тишина, текст скрыт
  var PARTS = [
    { sound: 'voice', text: true },
    { sound: 'pause', text: true },
    { sound: 'pause', text: false },
    { sound: 'silence', text: false }
  ];

  // --- Звук: склейка (Float32 → WAV) ---
  var GAP = 0.35; // секунды тишины между предложениями внутри связки
  function concatPcm(parts) {
    var n = 0, p = 0, i;
    for (i = 0; i < parts.length; i++) n += parts[i].length;
    var out = new Float32Array(n);
    for (i = 0; i < parts.length; i++) { out.set(parts[i], p); p += parts[i].length; }
    return out;
  }
  function silence(sec, rate) { return new Float32Array(Math.max(1, Math.round(sec * rate))); }
  // Голос шага: предложения подряд с короткой тишиной между ними
  function voicePcm(phrasesPcm, rate) {
    var parts = [];
    phrasesPcm.forEach(function (p, i) { if (i) parts.push(silence(GAP, rate)); parts.push(p); });
    return concatPcm(parts);
  }
  // Голос + пауза той же длины (очередь ученика)
  function withPause(voice, rate) { return concatPcm([voice, silence(voice.length / rate, rate)]); }
  // Колокольчик: n ударов (номер части)
  function bellPcm(n, rate) {
    var strike = 0.75, tail = 1.6, len = (n - 1) * strike + tail;
    var out = new Float32Array(Math.round(len * rate));
    for (var k = 0; k < n; k++) {
      var off = Math.round(k * strike * rate);
      for (var i = 0; off + i < out.length; i++) {
        var t = i / rate;
        var env = Math.exp(-t * 3.2) * Math.min(1, t * 400);
        out[off + i] += 0.22 * env * (Math.sin(2 * Math.PI * 880 * t) + 0.45 * Math.sin(2 * Math.PI * 1320 * t) + 0.25 * Math.sin(2 * Math.PI * 2215 * t));
      }
    }
    for (var j = 0; j < out.length; j++) out[j] = Math.max(-1, Math.min(1, out[j]));
    return out;
  }
  function wavBytes(f, rate) {
    var n = f.length, b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
    function s(o, str) { for (var i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); }
    s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVE'); s(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    s(36, 'data'); v.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) { var x = Math.max(-1, Math.min(1, f[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7FFF, true); }
    return b;
  }
  // Громкость по кадрам (50 в секунду) — для «волны»
  function envelope(f, rate) {
    var step = Math.max(1, Math.round(rate / 50)), out = [];
    for (var i = 0; i < f.length; i += step) {
      var m = 0;
      for (var j = i; j < Math.min(f.length, i + step); j += 4) { var a = Math.abs(f[j]); if (a > m) m = a; }
      out.push(m);
    }
    var mx = 0.0001;
    out.forEach(function (x) { if (x > mx) mx = x; });
    return out.map(function (x) { return x / mx; });
  }

  var ENGINE = {
    units: units, unitLabel: unitLabel, fmt: fmt, plural: plural, dayOf: dayOf,
    cleanProgress: cleanProgress, stateOf: stateOf, plan: plan, startCycle: startCycle, finishCycle: finishCycle, answerCheck: answerCheck,
    newCycle: newCycle, cleanCycle: cleanCycle, partLeft: partLeft, cycleLeft: cycleLeft, advance: advance, nextPart: nextPart, setLen: setLen, clampLen: clampLen,
    PARTS: PARTS, voicePcm: voicePcm, withPause: withPause, bellPcm: bellPcm, wavBytes: wavBytes, envelope: envelope, silence: silence
  };

  // =====================================================================
  // Интерфейс
  // =====================================================================

  var SVGNS = 'http://www.w3.org/2000/svg';
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  function svg(tag, attrs) {
    var e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }
  function icon(name, size) {
    var s = svg('svg', { width: size || 22, height: size || 22, viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    var P = {
      close: ['M6 6l12 12', 'M18 6L6 18'], back: ['M15 18l-6-6 6-6'],
      ear: ['M11 5L6 9H3v6h3l5 4z', 'M15.5 8.5a5 5 0 0 1 0 7', 'M18.5 5.5a9 9 0 0 1 0 13'],
      eye: ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z'],
      sliders: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8']
    }[name] || [];
    P.forEach(function (d) { s.appendChild(svg('path', { d: d })); });
    if (name === 'eye') s.appendChild(svg('circle', { cx: 12, cy: 12, r: 3 }));
    if (name === 'sliders') { s.appendChild(svg('circle', { cx: 16, cy: 7, r: 2 })); s.appendChild(svg('circle', { cx: 10, cy: 17, r: 2 })); }
    if (name === 'play' || name === 'pause') {
      s.setAttribute('fill', 'currentColor'); s.setAttribute('stroke', 'none');
      if (name === 'play') s.appendChild(svg('path', { d: 'M8 5v14l11-7z' }));
      else { s.appendChild(svg('rect', { x: 6, y: 5, width: 4, height: 14, rx: 1 })); s.appendChild(svg('rect', { x: 14, y: 5, width: 4, height: 14, rx: 1 })); }
    }
    return s;
  }
  function button(cls, label, onClick) {
    var b = h('button', cls);
    b.type = 'button';
    if (label !== undefined && label !== null) b.textContent = label;
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }
  function icoButton(name, aria, onClick) {
    var b = button('pl-ico', null, onClick);
    b.setAttribute('aria-label', aria);
    b.appendChild(icon(name));
    return b;
  }
  // Тайский текст: слова (через пробел) не переносятся внутри
  function thaiNode(text, cls) {
    var e = h('div', cls);
    String(text || '').split(' ').forEach(function (w, i) {
      if (i) e.appendChild(document.createTextNode(' '));
      e.appendChild(h('span', 'pl-nb', w));
    });
    return e;
  }

  // Встроенный аудиоэлемент: один на всё приложение (iPhone играет при заблокированном экране только его)
  function makeAudio() {
    var a = document.createElement('audio');
    a.setAttribute('playsinline', '');
    a.preload = 'auto';
    return a;
  }

  window.PubApps.register('player', {
    engine: ENGINE,

    status: function (ctx) {
      var ui = ctx.data.ui;
      var p = ctx.data.prayers[0];
      var list = units(p.phrases.length);
      var prog = cleanProgress((ctx.storage.get('prog:' + ctx.lang) || {})[p.id], list);
      var pl = plan(list, prog, dayOf(Date.now()));
      var started = Object.keys(prog.u).length > 0;
      if (!started) return { text: '', started: false };
      var t = fmt(ui.card.line, { n: ctx.num(pl.learned), m: ctx.num(pl.total) });
      return { text: t, started: true, short: fmt(ui.card.short, { n: ctx.num(pl.learned), m: ctx.num(pl.total) }) };
    },

    mount: function (root, ctx) {
      var ui = ctx.data.ui;
      var L = ctx.lang;
      var K = { prog: 'prog:' + L, cyc: 'cyc:' + L, set: 'set:' + L, edit: 'edit:' + L };
      var SPEED = Number(window.__plSpeed) > 0 ? Number(window.__plSpeed) : 1; // только для проверки у себя (_preview)
      var reduced = !!ctx.reducedMotion;
      var app = h('div', 'pl');
      root.appendChild(app);

      // ---------- Хранение ----------
      function prayers() { return ctx.data.prayers; }
      function prayerById(id) { for (var i = 0; i < prayers().length; i++) if (prayers()[i].id === id) return prayers()[i]; return null; }
      function allProg() { var r = ctx.storage.get(K.prog); return r && typeof r === 'object' ? r : {}; }
      function progOf(p) { return cleanProgress(allProg()[p.id], units(p.phrases.length)); }
      function saveProg(p, prog) { var all = allProg(); all[p.id] = prog; ctx.storage.set(K.prog, all); }
      function settings() { var s = ctx.storage.get(K.set) || {}; return { len: clampLen(s.len || 15) }; }
      function saveSettings(s) { ctx.storage.set(K.set, s); }
      function edits() { var e = ctx.storage.get(K.edit); return e && typeof e === 'object' ? e : {}; }
      // Предложение с правками читателя поверх текста Индапаньо
      function phrase(p, i) {
        var f = p.phrases[i - 1];
        var e = (edits()[p.id] || {})[i] || {};
        return { th: typeof e.th === 'string' && e.th ? e.th : f.pali_phonetic_thai, tr: typeof e.tr === 'string' && e.tr ? e.tr : (f.pali_phonetic_cyrillic || ''), audio: f.audio };
      }
      function unitById(p, id) { var l = units(p.phrases.length); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
      function today() { return dayOf(Date.now()); }
      function minutesText(n) { return ctx.num(n) + ' ' + plural(n, ui.time.min); }
      function cycleTimeText(len) { return len * 4 >= 50 ? ui.time.hour_approx : fmt(ui.time.approx_min, { n: ctx.num(len * 4) }); }

      // ---------- Звук ----------
      var audio = makeAudio();
      var actx = null, rate = 48000;
      var pcmCache = {};
      function audioCtx() {
        if (!actx) {
          var AC = window.AudioContext || window.webkitAudioContext;
          actx = AC ? new AC() : null;
        }
        return actx;
      }
      function decode(buf) {
        var ac = audioCtx();
        if (!ac) return Promise.reject(new Error('браузер не умеет декодировать звук'));
        return new Promise(function (res, rej) { ac.decodeAudioData(buf, res, rej); });
      }
      function loadPcm(path) {
        if (pcmCache[path]) return pcmCache[path];
        pcmCache[path] = ctx.asset(path).then(decode).then(function (b) {
          rate = b.sampleRate;
          var ch = b.getChannelData(0);
          if (b.numberOfChannels > 1) {
            var c2 = b.getChannelData(1), m = new Float32Array(ch.length);
            for (var i = 0; i < ch.length; i++) m[i] = (ch[i] + c2[i]) / 2;
            return m;
          }
          return new Float32Array(ch);
        });
        pcmCache[path].catch(function () { delete pcmCache[path]; });
        return pcmCache[path];
      }
      var urls = [];
      function blobUrl(pcm) {
        var u = URL.createObjectURL(new Blob([wavBytes(pcm, rate)], { type: 'audio/wav' }));
        urls.push(u);
        return u;
      }
      function freeUrls() { urls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { /* ничего */ } }); urls = []; }
      // Звук шага: голос, голос с паузой, тишина, колокольчики 1–4 и конец
      function buildSound(p, u) {
        var paths = [];
        for (var i = u.from; i <= u.to; i++) paths.push(p.phrases[i - 1].audio);
        return Promise.all(paths.map(loadPcm)).then(function (list) {
          freeUrls();
          var voice = voicePcm(list, rate);
          var wp = withPause(voice, rate);
          return {
            voiceSec: voice.length / rate,
            voice: blobUrl(voice), pause: blobUrl(wp), silence: blobUrl(silence(2, rate)),
            bells: [1, 2, 3, 4].map(function (n) { return blobUrl(bellPcm(n, rate)); }),
            end: blobUrl(bellPcm(1, rate)),
            env: envelope(voice, rate)
          };
        });
      }
      var playing = { url: null, loop: false };
      function play(url, loop, onEnded) {
        playing = { url: url, loop: loop };
        audio.loop = !!loop;
        audio.onended = onEnded || null;
        if (audio.getAttribute('src') !== url) audio.src = url;
        else { try { audio.currentTime = 0; } catch (e) { /* ничего */ } }
        var pr = audio.play();
        if (pr && pr.catch) pr.catch(function () { /* без жеста пользователя звук может не начаться — кнопка «Играть» на паузе */ });
      }
      function stopAudio() {
        audio.onended = null;
        try { audio.pause(); } catch (e) { /* ничего */ }
      }

      // ---------- Экран блокировки (Media Session) ----------
      var artCache = {};
      function artwork(n) {
        if (artCache[n] !== undefined) return artCache[n];
        try {
          var c = document.createElement('canvas');
          c.width = c.height = 256;
          var g = c.getContext('2d');
          g.fillStyle = '#D98E3E'; g.fillRect(0, 0, 256, 256);
          g.fillStyle = '#14110F'; g.font = '500 150px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText(String(n), 128, 140);
          artCache[n] = c.toDataURL('image/png');
        } catch (e) { artCache[n] = null; }
        return artCache[n];
      }
      function mediaSession(title, artist, n, handlers) {
        if (!('mediaSession' in navigator)) return;
        try {
          var art = n ? artwork(n) : null;
          navigator.mediaSession.metadata = new window.MediaMetadata({ title: title, artist: artist, artwork: art ? [{ src: art, sizes: '256x256', type: 'image/png' }] : [] });
          ['play', 'pause', 'previoustrack', 'nexttrack'].forEach(function (a) {
            try { navigator.mediaSession.setActionHandler(a, handlers && handlers[a] ? handlers[a] : null); } catch (e) { /* действие не поддерживается */ }
          });
        } catch (e) { /* ничего */ }
      }

      // ---------- Экраны ----------
      var screenCleanup = null;
      function show(build) {
        if (screenCleanup) { try { screenCleanup(); } catch (e) { /* ничего */ } screenCleanup = null; }
        while (app.firstChild) app.removeChild(app.firstChild);
        var r = build();
        if (r && typeof r.cleanup === 'function') screenCleanup = r.cleanup;
        app.scrollTop = 0;
      }
      function foot() {
        var f = h('div', 'pl-foot');
        var parts = String(ui.credit).split('{link}');
        f.appendChild(document.createTextNode(parts[0] || ''));
        var a = h('a', '', ui.credit_name);
        a.href = ui.credit_url;
        f.appendChild(a);
        f.appendChild(document.createTextNode((parts[1] || '') + ' · v' + ctx.version));
        return f;
      }
      function topBar(left, right) {
        var t = h('div', 'pl-top');
        t.appendChild(left || h('div', 'pl-sp'));
        t.appendChild(h('div', 'pl-grow'));
        t.appendChild(right || h('div', 'pl-sp'));
        return t;
      }
      function unitTexts(p, u, cls) {
        var box = h('div', 'pl-texts ' + (cls || '') + (u.to - u.from >= 2 ? ' pl-texts--many' : u.to > u.from ? ' pl-texts--two' : ''));
        for (var i = u.from; i <= u.to; i++) {
          var f = phrase(p, i);
          var one = h('div', 'pl-pair');
          one.appendChild(thaiNode(f.th, 'pl-th'));
          if (L === 'ru' && f.tr) one.appendChild(thaiNode(f.tr, 'pl-tr'));
          box.appendChild(one);
        }
        return box;
      }

      // --- 1. Сегодня ---
      function screenToday() {
        show(function () {
          var p = prayers()[0];
          var prog = progOf(p);
          var pl = plan(units(p.phrases.length), prog, today());
          var cy = cleanCycle(ctx.storage.get(K.cyc));
          app.appendChild(topBar(icoButton('close', ui.aria.close, function () { ctx.close(); })));
          var body = h('div', 'pl-body pl-body--today');
          body.appendChild(h('h2', 'pl-h1', ui.today.title));
          if (pl.checks.length) {
            var c = pl.checks[0];
            var card = h('div', 'pl-card pl-card--check');
            card.appendChild(h('div', 'pl-kicker', c.slept ? ui.today.check_label : ui.today.check_label_soon));
            card.appendChild(h('div', 'pl-card-text', fmt(c.slept ? ui.today.check_text : ui.today.check_text_soon, { unit: unitLabel(ui, c.unit, 'acc') })));
            card.appendChild(thaiNode(p.prayer.name_pali_phonetic_thai, 'pl-card-th'));
            card.appendChild(button('pl-btn pl-btn--pri', ui.today.check_btn, function () { screenCheck(p, c.unit); }));
            body.appendChild(card);
          }
          var nextU = cy && cy.pid === p.id && unitById(p, cy.uid) ? unitById(p, cy.uid) : (pl.cycle || pl.next);
          if (nextU) {
            var resume = cy && cy.pid === p.id && cy.uid === nextU.id;
            var row = button('pl-next', null, function () { resume ? screenCycle(p, nextU, cy) : screenStart(p, nextU); });
            var num = h('div', 'pl-next-num', nextU.kind === 'phrase' ? ctx.num(nextU.from) : nextU.kind === 'pair' ? ctx.num(nextU.from) + '–' + ctx.num(nextU.to) : '∞');
            var tx = h('div', 'pl-grow');
            tx.appendChild(h('div', 'pl-next-t', fmt(resume ? ui.today.continue : ui.today.next, { unit: unitLabel(ui, nextU, '') })));
            tx.appendChild(h('div', 'pl-next-s', resume ? fmt(ui.today.continue_sub, { n: ctx.num(cy.part + 1) }) : fmt(ui.today.next_sub, { t: cycleTimeText(settings().len) })));
            row.appendChild(num); row.appendChild(tx); row.appendChild(icon('play', 20));
            body.appendChild(row);
            if (pl.checks.length) body.appendChild(h('p', 'pl-note', ui.today.note));
          } else if (pl.done) {
            body.appendChild(h('div', 'pl-card pl-card--done', ui.today.done));
          }
          body.appendChild(h('div', 'pl-grow'));
          var meta = h('div', 'pl-today-prayer');
          meta.appendChild(thaiNode(p.prayer.name_pali_phonetic_thai, 'pl-meta-th'));
          meta.appendChild(h('div', 'pl-meta-s', fmt(ui.prayer.learned, { n: ctx.num(pl.learned), m: ctx.num(pl.total) })));
          body.appendChild(meta);
          app.appendChild(body);
          app.appendChild(foot());
        });
      }

      // --- 4. Старт цикла ---
      function screenStart(p, u) {
        show(function () {
          var len = settings().len;
          app.appendChild(topBar(icoButton('close', ui.aria.close, screenToday)));
          var body = h('div', 'pl-body pl-body--start');
          body.appendChild(h('div', 'pl-kicker2', unitLabel(ui, u, 'cap')));
          body.appendChild(unitTexts(p, u, 'pl-texts--left'));
          body.appendChild(h('div', 'pl-grow'));
          body.appendChild(h('div', 'pl-q', ui.start.question));
          var chips = h('div', 'pl-chips');
          chips.setAttribute('role', 'radiogroup');
          chips.setAttribute('aria-label', ui.start.question);
          var sum = h('div', 'pl-sum');
          var custom = null;
          function paint() {
            Array.prototype.forEach.call(chips.children, function (b) { b.setAttribute('aria-checked', String(Number(b.getAttribute('data-len')) === len)); });
            var isStd = len === 5 || len === 10 || len === 15;
            other.setAttribute('aria-checked', String(!isStd));
            other.textContent = isStd ? ui.start.custom : ctx.num(len);
            sum.textContent = fmt(ui.start.summary, { n: ctx.num(len), t: cycleTimeText(len) });
            if (custom) custom.hidden = isStd && !custom.open;
          }
          [5, 10, 15].forEach(function (n) {
            var b = button('pl-chip', ctx.num(n), function () { len = n; if (custom) custom.open = false; paint(); });
            b.setAttribute('role', 'radio'); b.setAttribute('data-len', String(n));
            chips.appendChild(b);
          });
          var other = button('pl-chip', ui.start.custom, function () { if (custom) { custom.open = true; custom.hidden = false; } });
          other.setAttribute('role', 'radio'); other.setAttribute('data-len', '0');
          chips.appendChild(other);
          custom = stepper(function () { return len; }, function (v) { len = v; paint(); });
          custom.hidden = true;
          body.appendChild(chips);
          body.appendChild(custom);
          body.appendChild(sum);
          var go = button('pl-btn pl-btn--pri pl-btn--big', null, function () {
            saveSettings({ len: len });
            var prog = startCycle(progOf(p), u.id);
            saveProg(p, prog);
            var cy = newCycle(p.id, u.id, len);
            ctx.storage.set(K.cyc, cy);
            screenCycle(p, u, cy, true);
          });
          go.appendChild(icon('play', 20));
          go.appendChild(document.createTextNode(ui.start.go));
          body.appendChild(go);
          app.appendChild(body);
          app.appendChild(foot());
          paint();
        });
      }
      function stepper(get, set) {
        var box = h('div', 'pl-stepper');
        var minus = button('pl-step', '−', function () { set(clampLen(get() - 1)); val.textContent = minutesText(get()); });
        minus.setAttribute('aria-label', ui.aria.less);
        var val = h('div', 'pl-step-val', minutesText(get()));
        val.setAttribute('aria-live', 'polite');
        var plus = button('pl-step', '+', function () { set(clampLen(get() + 1)); val.textContent = minutesText(get()); });
        plus.setAttribute('aria-label', ui.aria.more);
        box.appendChild(minus); box.appendChild(val); box.appendChild(plus);
        return box;
      }

      // --- 7–11. Цикл ---
      function screenCycle(p, u, cy, fresh) {
        var finished = false;
        var snd = null, timer = null, raf = 0, last = Date.now(), paused = !fresh, transitioning = false, peekTimer = 0, peeking = false, listening = false;
        var dots, stage, barFill, overlay = null, wavePath = null, dot = null, textBox = null, phaseVoice = true;
        var artist = p.prayer.name_pali_phonetic_thai + ' · ' + unitLabel(ui, u, '');

        function save() { if (!finished) ctx.storage.set(K.cyc, cy); }
        function mode() { return PARTS[cy.part]; }
        function partSound() { return mode().sound === 'voice' ? snd.voice : mode().sound === 'pause' ? snd.pause : snd.silence; }
        function updateMedia() {
          mediaSession(fmt(ui.cycle.media_part, { n: cy.part + 1, what: ui.cycle.media_what[cy.part] }), artist, cy.part + 1, {
            play: function () { resume(); }, pause: function () { pause(true); },
            previoustrack: function () { jump(-1); }, nexttrack: function () { jump(1); }
          });
        }
        // Начать текущую часть: колокольчик (столько ударов, какой номер части), затем звук части по кругу
        function startPart(withBell) {
          if (!snd) return;
          updateMedia();
          paint();
          if (withBell) {
            transitioning = true;
            play(snd.bells[cy.part], false, function () { transitioning = false; if (!paused) play(partSound(), true); });
          } else play(partSound(), true);
        }
        function finish() {
          stopTimers();
          finished = true;
          var prog = finishCycle(progOf(p), u.id, today());
          saveProg(p, prog);
          ctx.storage.remove(K.cyc);
          ctx.track('cycle-done');
          play(snd.end, false, null);
          mediaSession(ui.cycle.done_title, artist, 0, null);
          screenDone(p, u);
        }
        function tick() {
          var now = Date.now(), dt = (now - last) * SPEED;
          last = now;
          if (paused || transitioning || !snd) return;
          var ended = advance(cy, dt);
          paintBar();
          if (ended) {
            if (nextPart(cy)) { save(); startPart(true); }
            else finish();
            return;
          }
          if (Math.floor(cy.el / 5000) !== Math.floor((cy.el - dt) / 5000)) save();
        }
        function stopTimers() {
          if (timer) clearInterval(timer);
          timer = null;
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
        }
        function pause(fromMedia) {
          if (paused) return;
          paused = true;
          stopAudio();
          save();
          if (!fromMedia || document.visibilityState === 'visible') showOverlay();
          if ('mediaSession' in navigator) try { navigator.mediaSession.playbackState = 'paused'; } catch (e) { /* ничего */ }
        }
        function resume() {
          if (!snd) return;
          paused = false;
          last = Date.now();
          hideOverlay();
          startPart(false);
          if ('mediaSession' in navigator) try { navigator.mediaSession.playbackState = 'playing'; } catch (e) { /* ничего */ }
        }
        function jump(d) {
          var target = cy.part + d;
          if (target < 0) target = 0;
          if (target > 3) { finish(); return; }
          cy.part = target; cy.el = 0; save();
          if (!paused) startPart(true); else { paint(); paintBar(); updateMedia(); }
        }

        // Визуальная фаза: звучит голос или идёт пауза (ваша очередь)
        function voiceNow() {
          var m = mode();
          if (paused || transitioning || listening) return listening;
          if (m.sound === 'voice') return true;
          if (m.sound === 'silence') return false;
          var t = audio.currentTime || 0;
          return t < snd.voiceSec;
        }
        function frame() {
          raf = requestAnimationFrame(frame);
          if (!stage) return;
          var v = voiceNow();
          if (v !== phaseVoice) { phaseVoice = v; stage.classList.toggle('pl-stage--turn', !v); }
          if (wavePath) {
            var t = audio.currentTime || 0;
            var amp = 0;
            if (v && snd && snd.env.length) amp = snd.env[Math.min(snd.env.length - 1, Math.floor((t % Math.max(0.01, snd.voiceSec)) * 50))] || 0;
            var pts = [], ph = performance.now() / 180;
            for (var x = 0; x <= 300; x += 6) {
              var w = Math.sin(x / 300 * Math.PI);
              pts.push(x + ',' + (24 + (reduced ? 0 : 1) * amp * 14 * w * Math.sin(x / 9 + ph)).toFixed(1));
            }
            wavePath.setAttribute('points', pts.join(' '));
          }
        }

        function paintBar() { if (barFill) barFill.style.width = (100 * cy.el / (cy.lens[cy.part] * 60000)).toFixed(2) + '%'; }
        function paint() {
          if (!stage) return;
          Array.prototype.forEach.call(dots.children, function (d, i) { d.className = 'pl-dot' + (i === cy.part ? ' pl-dot--on' : i < cy.part ? ' pl-dot--past' : ''); });
          dots.setAttribute('aria-label', fmt(ui.aria.part, { n: cy.part + 1 }));
          while (stage.firstChild) stage.removeChild(stage.firstChild);
          stage.className = 'pl-stage pl-stage--p' + (cy.part + 1);
          wavePath = null; dot = null; textBox = null; phaseVoice = true;
          var m = mode();
          if (m.text) {
            textBox = unitTexts(p, u, '');
            stage.appendChild(textBox);
          } else if (cy.part === 2) {
            var ph = h('div', 'pl-ph');
            ph.appendChild(h('div', 'pl-ph-bar'));
            ph.appendChild(h('div', 'pl-ph-bar pl-ph-bar--s'));
            stage.appendChild(ph);
            textBox = unitTexts(p, u, 'pl-texts--peek');
            stage.appendChild(textBox);
          }
          if (cy.part < 2) {
            var ws = svg('svg', { width: 300, height: 48, viewBox: '0 0 300 48', class: 'pl-wave', 'aria-hidden': 'true' });
            wavePath = svg('polyline', { points: '0,24 300,24', fill: 'none', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
            ws.appendChild(wavePath);
            stage.appendChild(ws);
          }
          if (cy.part >= 1 && cy.part <= 2) { dot = h('div', 'pl-breath'); dot.appendChild(h('span', 'pl-breath-dot')); stage.appendChild(dot); }
          if (cy.part === 2) { var eye = h('div', 'pl-eye'); eye.appendChild(icon('eye', 26)); stage.appendChild(eye); }
          if (cy.part === 3) {
            var lb = button('pl-listen', null, null);
            lb.setAttribute('aria-label', ui.aria.hold_listen);
            lb.appendChild(icon('ear', 30));
            holdable(lb, function () { listening = true; play(snd.voice, false, function () { listening = false; if (!paused) play(snd.silence, true); }); },
              function () { if (listening) { listening = false; if (!paused) play(snd.silence, true); } });
            stage.appendChild(lb);
          }
        }
        // Нажать и держать: start — после 250 мс удержания, end — когда отпустили; короткое касание не считается
        function holdable(node, start, end) {
          var t = 0, held = false;
          node.addEventListener('pointerdown', function (e) { e.stopPropagation(); held = false; clearTimeout(t); t = setTimeout(function () { held = true; start(); }, 250); });
          ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (ev) {
            node.addEventListener(ev, function (e) { e.stopPropagation(); clearTimeout(t); if (held) { held = false; end(); } });
          });
          node.addEventListener('click', function (e) { e.stopPropagation(); });
          node.addEventListener('contextmenu', function (e) { e.preventDefault(); });
        }

        function showOverlay() {
          if (overlay) return;
          overlay = h('div', 'pl-over');
          overlay.appendChild(topBar(icoButton('close', ui.aria.exit_cycle, function () { stopAudio(); stopTimers(); save(); screenToday(); })));
          var mid = h('div', 'pl-over-mid');
          mid.appendChild(h('div', 'pl-over-part', fmt(ui.cycle.part, { n: ctx.num(cy.part + 1) })));
          mid.appendChild(h('div', 'pl-over-left', fmt(ui.cycle.left, { n: ctx.num(Math.max(1, Math.ceil(partLeft(cy) / 60000))) })));
          var pb = button('pl-big-play', null, function () { resume(); });
          pb.setAttribute('aria-label', ui.aria.play);
          pb.appendChild(icon('play', 34));
          mid.appendChild(pb);
          mid.appendChild(h('div', 'pl-over-note', ui.cycle.paused));
          overlay.appendChild(mid);
          var sheet = h('div', 'pl-sheet');
          var lenRow = h('div', 'pl-sheet-row pl-sheet-row--quiet');
          lenRow.appendChild(h('span', 'pl-grow', ui.cycle.length));
          lenRow.appendChild(stepper(function () { return cy.lens[cy.part]; }, function (v) { setLen(cy, v); save(); paintBar(); overlay.querySelector('.pl-over-left').textContent = fmt(ui.cycle.left, { n: ctx.num(Math.max(1, Math.ceil(partLeft(cy) / 60000))) }); }));
          sheet.appendChild(lenRow);
          overlay.appendChild(sheet);
          var cw = app.querySelector('.pl-cycle');
          cw.classList.add('pl-cycle--paused');
          cw.appendChild(overlay);
          setTimeout(function () { try { pb.focus({ preventScroll: true }); } catch (e) { /* ничего */ } }, 30);
        }
        function hideOverlay() {
          if (overlay && overlay.parentNode) { overlay.parentNode.classList.remove('pl-cycle--paused'); overlay.parentNode.removeChild(overlay); }
          overlay = null;
        }

        show(function () {
          var wrap = h('div', 'pl-cycle');
          dots = h('div', 'pl-dots');
          for (var i = 0; i < 4; i++) dots.appendChild(h('span', 'pl-dot'));
          wrap.appendChild(dots);
          stage = h('div', 'pl-stage');
          wrap.appendChild(stage);
          var bar = h('div', 'pl-bar');
          barFill = h('div', 'pl-bar-fill');
          bar.appendChild(barFill);
          wrap.appendChild(bar);
          // Касание — пауза и меню; в части 3 нажать и держать — подсмотреть текст
          var downAt = 0;
          wrap.addEventListener('pointerdown', function (e) {
            if (overlay || e.target.closest('.pl-listen')) return;
            downAt = Date.now();
            if (cy.part === 2 && !paused) {
              clearTimeout(peekTimer);
              peekTimer = setTimeout(function () { peeking = true; stage.classList.add('pl-stage--peek'); }, 250);
            }
          });
          ['pointerup', 'pointercancel'].forEach(function (ev) {
            wrap.addEventListener(ev, function (e) {
              clearTimeout(peekTimer);
              if (peeking) { peeking = false; stage.classList.remove('pl-stage--peek'); return; }
              if (ev === 'pointerup' && !overlay && downAt && Date.now() - downAt < 600 && !e.target.closest('.pl-listen')) {
                if (snd) pause(false);
              }
              downAt = 0;
            });
          });
          wrap.addEventListener('contextmenu', function (e) { e.preventDefault(); });
          app.appendChild(wrap);
          paint(); paintBar();
          var loading = h('div', 'pl-loading', '…');
          stage.appendChild(loading);
          buildSound(p, u).then(function (s) {
            snd = s;
            if (loading.parentNode) loading.parentNode.removeChild(loading);
            timer = setInterval(tick, 1000);
            audio.ontimeupdate = tick;
            raf = requestAnimationFrame(frame);
            if (fresh) { last = Date.now(); paused = false; startPart(true); }
            else { paused = true; updateMedia(); showOverlay(); }
          }).catch(function (err) { ctx.reportError(err); });
          return { cleanup: function () { stopTimers(); stopAudio(); audio.ontimeupdate = null; save(); hideOverlay(); } };
        });
      }

      // --- Цикл пройден ---
      function screenDone(p, u) {
        show(function () {
          app.appendChild(topBar(icoButton('close', ui.aria.close, screenToday)));
          var body = h('div', 'pl-body pl-body--center');
          body.appendChild(h('div', 'pl-h1', ui.cycle.done_title));
          body.appendChild(h('p', 'pl-lead', fmt(ui.cycle.done_text, { unit: unitLabel(ui, u, 'acc') })));
          body.appendChild(button('pl-btn pl-btn--pri', ui.cycle.done_btn, screenToday));
          app.appendChild(body);
          app.appendChild(foot());
        });
      }

      // --- 5–6. Проверка и её итог ---
      function screenCheck(p, u) {
        show(function () {
          app.appendChild(topBar(icoButton('close', ui.aria.close, screenToday)));
          var body = h('div', 'pl-body pl-body--check');
          var k = h('div', 'pl-kicker2');
          k.appendChild(thaiNode(p.prayer.name_pali_phonetic_thai, 'pl-inline-th'));
          k.appendChild(document.createTextNode(' · ' + unitLabel(ui, u, '')));
          body.appendChild(k);
          body.appendChild(h('div', 'pl-h1', ui.check.title));
          var what = u.kind === 'phrase' ? unitLabel(ui, u, 'cap') : fmt(ui.check.what_range, { a: ctx.num(u.from), b: ctx.num(u.to) });
          body.appendChild(h('p', 'pl-lead', fmt(u.kind === 'phrase' ? ui.check.text_one : ui.check.text, { what: what })));
          var mid = h('div', 'pl-grow pl-center');
          var b = h('div', 'pl-breath'); b.appendChild(h('span', 'pl-breath-dot')); mid.appendChild(b);
          body.appendChild(mid);
          body.appendChild(button('pl-btn pl-btn--ok pl-btn--big', ui.check.yes, function () { answer(true); }));
          body.appendChild(button('pl-btn pl-btn--big', ui.check.no, function () { answer(false); }));
          app.appendChild(body);
          app.appendChild(foot());
          function answer(ok) {
            saveProg(p, answerCheck(progOf(p), u.id, ok, today()));
            ctx.track(ok ? 'check-yes' : 'check-no');
            screenCheckDone(p, u, ok);
          }
        });
      }
      function screenCheckDone(p, u, ok) {
        show(function () {
          var snd = null;
          app.appendChild(topBar(icoButton('close', ui.aria.close, screenToday)));
          var body = h('div', 'pl-body pl-body--check');
          var st = h('div', ok ? 'pl-status pl-status--ok' : 'pl-status');
          st.appendChild(h('span', 'pl-status-dot'));
          st.appendChild(document.createTextNode(ok ? fmt(u.kind === 'pair' ? ui.check.learned : ui.check.learned_m, { unit: unitLabel(ui, u, 'cap') }) : fmt(ui.check.again, { unit: unitLabel(ui, u, 'cap') })));
          body.appendChild(st);
          body.appendChild(h('div', 'pl-kicker2', ui.check.compare));
          body.appendChild(unitTexts(p, u, 'pl-texts--left pl-texts--small'));
          var lis = button('pl-btn pl-btn--inline', null, function () {
            var go = function () { play(snd, false, null); };
            if (snd) go();
            else buildSound(p, u).then(function (s) { snd = s.voice; go(); }).catch(function (err) { ctx.reportError(err); });
          });
          lis.appendChild(icon('ear', 20));
          lis.appendChild(document.createTextNode(ui.prayer.listen));
          body.appendChild(lis);
          body.appendChild(h('div', 'pl-grow'));
          var pl = plan(units(p.phrases.length), progOf(p), today());
          var nextU = ok ? (pl.cycle || pl.next) : u;
          if (nextU) {
            body.appendChild(h('div', 'pl-q', fmt(ui.check.next, { unit: unitLabel(ui, nextU, '') })));
            body.appendChild(button('pl-btn pl-btn--pri pl-btn--big', ui.check.now, function () { screenStart(p, nextU); }));
          }
          body.appendChild(button('pl-btn pl-btn--ghost', ui.check.later, screenToday));
          app.appendChild(body);
          app.appendChild(foot());
          return { cleanup: function () { stopAudio(); } };
        });
      }

      // Старт: незаконченный цикл — сразу к нему (на паузе), иначе «Сегодня»
      (function () {
        var cy = cleanCycle(ctx.storage.get(K.cyc));
        var p = cy && prayerById(cy.pid);
        var u = p && unitById(p, cy.uid);
        if (p && u && stateOf(progOf(p), u.id) === 'cycle') screenCycle(p, u, cy, false);
        else { if (cy) ctx.storage.remove(K.cyc); screenToday(); }
      })();

      return {
        unmount: function () {
          if (screenCleanup) { try { screenCleanup(); } catch (e) { /* ничего */ } }
          stopAudio();
          freeUrls();
          try { audio.removeAttribute('src'); audio.load(); } catch (e) { /* ничего */ }
          if (actx && actx.close) { try { actx.close(); } catch (e) { /* ничего */ } }
          mediaSession('', '', 0, null);
          if (app.parentNode) app.parentNode.removeChild(app);
        }
      };
    }
  });
})();
