// Плеер для заучивания: выучить наизусть на слух и отточить произношение по методу Индапаньо (часовой цикл из 4 частей,
// попарная связка, проверка после сна). ТЗ: claude/TZ_player.md, макет: «Плеер — макет» (экраны 1–26).
// Ключи данных (prayers, prayer.name_pali_*) остались от первой версии; в интерфейсе это «записи».
// Правила приложений сайта: без fetch и прямого хранилища — только ctx.storage, ctx.files и ctx.asset;
// разметка — через createElement.
// Версия 0.3: + «Молитва» (сама карта), касание предложения, «Трудное место», «Правка текста», «Вместе с диктором».
// Версия 0.4: + «Все молитвы», «Своя молитва» (аудио — ctx.files, файл молитвы), «Настройки и данные» (резервная копия).
// Версия 0.5: «молитва» → «запись»; обязателен только звук (текст, транскрипция, перевод — по желанию); перевод — третья строка.
(function () {
  'use strict';

  // =====================================================================
  // Мотор: чистые функции (их проверяет .github/scripts/test-player.js)
  // =====================================================================

  // Порядок шагов молитвы из n предложений (связка попарно, вся молитва — в конце):
  // 1, 2, 1–2, 3, 2–3, …, n, (n−1)–n, 1–n. Для одного предложения — только оно.
  // С разделами (длинные записи, 0.7): связки — только внутри раздела, в конце раздела — «раздел целиком»;
  // цикла по всей записи нет (45 минут в одну часть не помещаются).
  // Шаги записи: предложение, затем связка с предыдущим. Шага «вся запись» и «весь раздел» нет:
  // связки уже соединяют всю запись, а проверка целиком — это чтение вслух (с напарником или по диктофону).
  // Связки идут и через границу разделов: связка на стыке (10–11) относится к разделу предыдущего предложения.
  function units(n, sections) {
    var out = [], secOf = [];
    if (Array.isArray(sections) && sections.length) sections.forEach(function (sec, k) { for (var i = sec.from; i <= sec.to; i++) secOf[i] = k; });
    var has = secOf.length > 0;
    for (var j = 1; j <= n; j++) {
      var u = { id: 'p' + j, kind: 'phrase', from: j, to: j };
      if (has) u.sec = secOf[j];
      out.push(u);
      if (j > 1) {
        var pr = { id: 'j' + (j - 1) + '-' + j, kind: 'pair', from: j - 1, to: j };
        if (has) { pr.sec = secOf[j - 1]; if (secOf[j - 1] !== secOf[j]) pr.seam = true; }
        out.push(pr);
      }
    }
    return out;
  }
  // Разделы записи в данных: [{ from, to, title_ru|title_thai }] подряд от 1 до n; иначе — без разделов
  // Число предложений: у длинной записи до загрузки её файла — phrases_count
  function nPhr(p) { return Array.isArray(p.phrases) ? p.phrases.length : (p.phrases_count | 0); }
  function sectionsOf(p, lang) {
    var n = nPhr(p), S = p.sections;
    if (!Array.isArray(S) || !S.length) return null;
    var key = lang === 'ru' ? 'title_ru' : 'title_thai', at = 1, out = [];
    for (var i = 0; i < S.length; i++) {
      var x = S[i];
      if (!x || x.from !== at || !(x.to >= x.from) || x.to > n) return null;
      out.push({ from: x.from, to: x.to, title: typeof x[key] === 'string' ? x[key] : '', about: String(x[lang === 'ru' ? 'about_ru' : 'about_thai'] || '').trim(), rules: x.rules | 0 });
      at = x.to + 1;
    }
    // Один раздел — то же, что без разделов: сразу список предложений
    return at === n + 1 && out.length > 1 ? out : null;
  }
  function unitsOf(p, lang) { return units(nPhr(p), sectionsOf(p, lang)); }
  // «Уже знаю»: предложения from–to выучены, вместе со связками внутри участка
  function markKnown(prog, list, from, to, today) {
    list.forEach(function (u) {
      if ((u.kind === 'phrase' || u.kind === 'pair') && u.from >= from && u.to <= to) {
        var r = prog.u[u.id] || { c: 0, h: [] };
        r.s = 'learned'; r.d = today; r.k = 1; delete r.a; delete r.b;
        prog.u[u.id] = r;
      }
    });
    return prog;
  }
  // «Доучить»: только это место, без соседних связок. b — что было раньше, чтобы снять отметку;
  // a — занятие начато, но место ещё доучиваем (пока не пройдено целиком)
  function markAgain(prog, id) {
    var r = prog.u[id] || { c: 0, d: 0, h: [] };
    if (r.s === 'cycle') r.a = 1;
    else if (r.s !== 'again') { r.b = r.s || ''; r.s = 'again'; }
    prog.u[id] = r;
    return prog;
  }
  // Вернуть в начальное состояние, будто ещё не учили: ни проверки, ни «доучить»
  function markNew(prog, id) { delete prog.u[id]; return prog; }
  function unmarkAgain(prog, id) {
    var r = prog.u[id];
    if (!r) return prog;
    if (r.s === 'cycle') delete r.a;
    else if (r.s === 'again') { if (r.b) { r.s = r.b; delete r.b; } else delete prog.u[id]; }
    return prog;
  }
  // Для списков и фильтра: again | check | learned | new (начатое впервые — тоже «впереди»)
  function kindOf(prog, id) {
    var r = prog.u[id];
    if (!r) return 'new';
    return r.s === 'cycle' ? (r.a ? 'again' : 'new') : r.s;
  }
  function fmt(s, vars) {
    return String(s).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? String(vars[k]) : m; });
  }

  // Название шага: form — '' (в середине фразы), 'cap' (с заглавной), 'acc' (винительный: «вспомните связку 1–2»)
  function unitLabel(ui, u, form) {
    var U = ui.unit;
    if (u.kind === 'phrase') return fmt(form === 'cap' ? U.phrase_cap : U.phrase, { n: u.from });
    if (u.kind === 'pair') return fmt(form === 'cap' ? U.pair_cap : form === 'acc' ? U.pair_acc : U.pair, { a: u.from, b: u.to });
    if (u.kind === 'section') return fmt(form === 'cap' ? U.section_cap : U.section, { t: u.title || (u.from + '–' + u.to) });
    return form === 'cap' ? U.whole_cap : form === 'acc' ? U.whole_acc : U.whole;
  }

  // Кто читал, чей текст и перевод, откуда: list — [{role, by, place}] → строки [{roles, by, place}].
  // Один человек из одного места — одна строка; место у всех одно — последней строкой (roles: null), иначе под именем
  function creditRows(list) {
    var rows = [];
    list.forEach(function (x) {
      if (!x.by) return;
      var place = x.place || '', same = rows.filter(function (r) { return r.by === x.by && r.place === place; })[0];
      if (same) same.roles.push(x.role); else rows.push({ roles: [x.role], by: x.by, place: place });
    });
    var one = rows.length > 1 && rows[0].place && rows.every(function (r) { return r.place === rows[0].place; }) ? rows[0].place : '';
    if (one) { rows.forEach(function (r) { r.place = ''; }); rows.push({ roles: null, by: one, place: '' }); }
    return rows;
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
  var STATES = { cycle: 1, check: 1, learned: 1, again: 1 };

  function cleanProgress(raw, list) {
    var ids = {};
    list.forEach(function (u) { ids[u.id] = 1; });
    var out = { u: {} };
    var src = raw && typeof raw === 'object' && raw.u && typeof raw.u === 'object' ? raw.u : {};
    Object.keys(src).forEach(function (k) {
      var r = src[k];
      if (!ids[k] || !r || !STATES[r.s]) return;
      var o = out.u[k] = {
        s: r.s,
        c: isFinite(r.c) && r.c >= 0 ? Math.floor(r.c) : 0,
        d: isFinite(r.d) ? Math.floor(r.d) : 0,
        h: Array.isArray(r.h) ? r.h.filter(function (x) { return Array.isArray(x) && isFinite(x[0]) && (x[1] === 0 || x[1] === 1); }).slice(-30) : []
      };
      if (r.s === 'again' && STATES[r.b] && r.b !== 'again') o.b = r.b;
      if (r.s === 'cycle' && r.a) o.a = 1;
    });
    return out;
  }

  function stateOf(prog, id) { return prog.u[id] ? prog.u[id].s : 'new'; }

  // Что делать сейчас: проверки (по давности), шаг в цикле, следующий новый шаг
  function plan(list, prog, today) {
    var checks = [], cycle = null, next = null, learned = 0, rep = [], first = null;
    list.forEach(function (u) {
      var s = stateOf(prog, u.id);
      if (s === 'learned') learned++;
      else if (s === 'check') checks.push({ unit: u, d: prog.u[u.id].d, slept: prog.u[u.id].d < today });
      else if (s === 'cycle') { if (!cycle) cycle = u; }
      else if (s === 'again') { if (!first) first = u; }
      else if (s === 'new' && !next) next = u;
      if (kindOf(prog, u.id) === 'again') rep.push(u);
    });
    checks.sort(function (a, b) { return a.d - b.d; });
    return { checks: checks, cycle: cycle, next: first || next, rep: rep, learned: learned, total: list.length, done: learned === list.length };
  }

  // Сколько предложений выучено — одно число для всех экранов (связки сюда не входят)
  function phrDone(prog, list) { return list.filter(function (u) { return u.kind === 'phrase' && kindOf(prog, u.id) === 'learned'; }).length; }
  function ofWord(m, forms) { return m % 10 === 1 && m % 100 !== 11 ? forms[0] : forms[1]; }

  function startCycle(prog, id) {
    var r = prog.u[id] || { c: 0, d: 0, h: [] };
    if (r.s === 'again') r.a = 1;
    r.s = 'cycle'; delete r.b;
    prog.u[id] = r;
    return prog;
  }
  function finishCycle(prog, id, today) {
    var r = prog.u[id] || { c: 0, h: [] };
    r.s = 'check'; r.c = (r.c || 0) + 1; r.d = today; delete r.a;
    prog.u[id] = r;
    return prog;
  }
  // Ответ проверки: вспомнил — шаг выучен; не вспомнил — шаг снова ждёт цикла
  function answerCheck(prog, id, ok, today) {
    var r = prog.u[id];
    if (!r) return prog;
    r.h = (r.h || []).concat([[today, ok ? 1 : 0]]).slice(-30);
    r.s = ok ? 'learned' : 'again';
    if (!ok) r.b = 'check';
    return prog;
  }

  // --- Цикл: 4 части; длина части в минутах (1–15), своя у каждой части (меняется внутри цикла) ---
  var MIN_LEN = 1, MAX_LEN = 15;
  function clampLen(n) { n = Math.round(Number(n)); return isFinite(n) ? Math.max(MIN_LEN, Math.min(MAX_LEN, n)) : 15; }
  function newCycle(pid, uid, len) {
    var l = clampLen(len);
    return { pid: pid, uid: uid, lens: [l, l, l, l], part: 0, el: 0, done: [false, false, false, false] };
  }
  function cleanCycle(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.pid !== 'string' || typeof raw.uid !== 'string') return null;
    var lens = Array.isArray(raw.lens) && raw.lens.length === 4 ? raw.lens.map(clampLen) : null;
    var part = Math.floor(raw.part);
    if (!lens || !(part >= 0 && part <= 3)) return null;
    var el = isFinite(raw.el) && raw.el > 0 ? Math.min(raw.el, lens[part] * 60000) : 0;
    // Какие части прошли своё время целиком. В циклах до 0.9.7 этого поля нет — тогда пройдены все части до текущей
    var done = [0, 1, 2, 3].map(function (i) { return Array.isArray(raw.done) ? raw.done[i] === true : i < part; });
    return { pid: raw.pid, uid: raw.uid, lens: lens, part: part, el: el, done: done };
  }
  // Цикл засчитывается, только если каждая часть прошла своё время целиком — без перехода вперёд кнопкой
  function cycleFull(cy) { return !!cy.done && cy.done.every(function (x) { return x === true; }); }
  // Перейти кнопкой ⏮/⏭: часть начинается с начала; вперёд за часть 4 — конец цикла (ended: true)
  function jumpPart(cy, d) {
    var t = cy.part + d;
    if (t > 3) return true;
    cy.part = Math.max(0, t); cy.el = 0;
    return false;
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
    if (cy.el >= cap) { cy.el = cap; if (cy.done) cy.done[cy.part] = true; return true; }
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
  // Неслышный шум вместо полной тишины в частях без голоса: с цифровой тишиной iOS на заблокированном экране
  // может перестать будить страницу — и часть не заканчивается. Уровень — ±1 младший бит 16-битного звука (≈ −90 дБ)
  function hush(sec, rate) {
    var f = silence(sec, rate), seed = 12345;
    for (var i = 0; i < f.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; f[i] = (seed & 0x10000 ? 1.5 : -1.5) / 32768; }
    return f;
  }
  function bellSec(n) { return (n - 1) * 0.75 + 1.6; }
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
  // Конец цикла: три восходящих аккорда — не спутать с колокольчиком части
  function endPcm(rate) {
    var chords = [[523.25, 659.25, 783.99], [659.25, 783.99, 1046.5], [783.99, 1046.5, 1318.5]], step = 0.8, len = 2 * step + 3.4;
    var out = new Float32Array(Math.round(len * rate));
    chords.forEach(function (ch, k) {
      var off = Math.round(k * step * rate);
      for (var i = 0; off + i < out.length; i++) {
        var t = i / rate, env = Math.exp(-t * 1.8) * Math.min(1, t * 400), v = 0;
        ch.forEach(function (f) { v += Math.sin(2 * Math.PI * f * t) + 0.45 * Math.sin(2 * Math.PI * f * 1.5 * t) + 0.25 * Math.sin(2 * Math.PI * f * 2.52 * t); });
        out[off + i] += 0.18 * env * v;
      }
    });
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
    units: units, sectionsOf: sectionsOf, unitsOf: unitsOf, markKnown: markKnown, markAgain: markAgain, markNew: markNew, unmarkAgain: unmarkAgain, kindOf: kindOf, unitLabel: unitLabel, fmt: fmt, plural: plural, dayOf: dayOf,
    cleanProgress: cleanProgress, stateOf: stateOf, plan: plan, startCycle: startCycle, finishCycle: finishCycle, answerCheck: answerCheck,
    newCycle: newCycle, cleanCycle: cleanCycle, partLeft: partLeft, cycleLeft: cycleLeft, advance: advance, nextPart: nextPart, jumpPart: jumpPart, cycleFull: cycleFull, setLen: setLen, clampLen: clampLen,
    creditRows: creditRows, PARTS: PARTS, voicePcm: voicePcm, withPause: withPause, bellPcm: bellPcm, endPcm: endPcm, hush: hush, bellSec: bellSec, wavBytes: wavBytes, envelope: envelope, silence: silence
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
      file: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5', 'M12 11v6', 'M9 14l3 3 3-3'],
      eye: ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z'],
      sliders: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8'],
      verify: ['M4 6h16', 'M4 12h8', 'M4 18h6', 'M13.5 16l3 3 5-6'],
      ver_none: ['M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z'],
      ver_part: ['M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z', 'M12 3a9 9 0 0 1 0 18z'],
      ver_all: ['M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z', 'M8 12.3l2.8 2.8 5.2-5.8'],
      ver_bad: ['M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z', 'M12 7.5v5.5', 'M12 16.5v.1'],
      pin: ['M9 3h6', 'M10 3v6l-3 4v2h10v-2l-3-4V3', 'M12 15v6'],
      chev: ['M9 6l6 6-6 6'], link: ['M9 7H7a5 5 0 0 0 0 10h2', 'M15 7h2a5 5 0 0 1 0 10h-2', 'M8 12h8'], link_open: ['M7.5 7H6.5a5 5 0 0 0 0 10h1', 'M16.5 7h1a5 5 0 0 1 0 10h-1'], check: ['M5 12.5l4.5 4.5L19 7.5'], info: ['M12 11v5', 'M12 7.5v.01'], again: ['M4 12a8 8 0 0 1 13.7-5.6L20 8.7', 'M20 4v4.7h-4.7', 'M20 12a8 8 0 0 1-13.7 5.6L4 15.3', 'M4 20v-4.7h4.7'], list: ['M8 6h12', 'M8 12h12', 'M8 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01']
    }[name] || [];
    P.forEach(function (d) { s.appendChild(svg('path', { d: d })); });
    if (name === 'eye') s.appendChild(svg('circle', { cx: 12, cy: 12, r: 3 }));
    if (name === 'info') s.appendChild(svg('circle', { cx: 12, cy: 12, r: 9 }));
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
  // vary — слова, которые меняются от собрания к собранию: подчёркиваем точками
  function thaiNode(text, cls, vary) {
    var e = h('div', cls);
    String(text || '').split(' ').forEach(function (w, i) {
      if (i) e.appendChild(document.createTextNode(' '));
      e.appendChild(h('span', 'pl-nb' + (vary && vary.indexOf(w.replace(/[.,;:]+$/, '')) >= 0 ? ' pl-vary' : ''), w));
    });
    return e;
  }
  // То же для перевода: слово ищем внутри строки
  function varyNode(text, cls, vary) {
    var e = h('div', cls), rest = String(text || '');
    // Каждое слово — отдельно: его можно отметить
    function put(box, t) { t.split(/( +)/).forEach(function (x) { if (!x) return; box.appendChild(/^ /.test(x) ? document.createTextNode(x) : h('span', 'pl-nb', x)); }); }
    (vary || []).forEach(function (w) {
      var at = rest.indexOf(w); if (!w || at < 0) return;
      put(e, rest.slice(0, at));
      var v = h('span', 'pl-vary'); put(v, w); e.appendChild(v);
      rest = rest.slice(at + w.length);
    });
    put(e, rest);
    return e;
  }
  // Место отметки ищем по буквам, без пробелов и дефисов: так оно переживает правку транскрипции
  function letters(t) { return String(t || '').replace(/[\s\-–—.,;:!?«»"()\u200b]/g, '').toLowerCase(); }
  function wordStart(line, w) { var n = 0, all = line.querySelectorAll('.pl-nb'); for (var i = 0; i < all.length && all[i] !== w; i++) n += letters(all[i].textContent).length; return n; }
  // Слово перенеслось на вторую строку — волну рисует сам браузер, под буквами
  function wrapMarks(box) { [].forEach.call(box.querySelectorAll('.pl-mark'), function (w) { w.classList.remove('pl-mark--wrap'); if (w.getClientRects().length > 1) w.classList.add('pl-mark--wrap'); }); }
  // Подчеркнуть отмеченное слово в строке; false — такого места в строке больше нет
  function showMark(line, m) {
    var ws = [].slice.call(line.querySelectorAll('.pl-nb')), all = ws.map(function (w) { return letters(w.textContent); }), s = all.join(''), q = letters(m.word);
    var best = -1, at = q ? s.indexOf(q) : -1;
    while (at >= 0) { if (best < 0 || (m.o >= 0 && Math.abs(at - m.o) < Math.abs(best - m.o))) best = at; at = s.indexOf(q, at + 1); }
    if (best < 0) return false;
    var n = 0;
    ws.forEach(function (w, i) { var a = n; n += all[i].length; if (all[i] && a < best + q.length && n > best) w.classList.add('pl-mark'); });
    return true;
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
      var cur = ctx.storage.get('cur:' + ctx.lang);
      var own = ctx.storage.get('own:' + ctx.lang);
      var all = ctx.data.prayers.concat(Array.isArray(own) ? own.filter(function (x) { return x && x.id && Array.isArray(x.phrases) && x.phrases.length; }) : []);
      var p = all.filter(function (x) { return x.id === cur; })[0] || all[0];
      var list = unitsOf(p, ctx.lang);
      var prog = cleanProgress((ctx.storage.get('prog:' + ctx.lang) || {})[p.id], list);
      var started = Object.keys(prog.u).length > 0;
      if (!started) return { text: '', started: false };
      var nd = phrDone(prog, list), np = nPhr(p);
      return { text: fmt(ui.prayer.learned, { n: ctx.num(nd), m: ctx.num(np), w: ofWord(np, ui.unit.phr_of) }), started: true, short: fmt(ui.card.short, { n: ctx.num(nd), m: ctx.num(np) }) };
    },

    mount: function (root, ctx) {
      var ui = ctx.data.ui;
      var L = ctx.lang;
      var K = { prog: 'prog:' + L, cyc: 'cyc:' + L, set: 'set:' + L, edit: 'edit:' + L, frag: 'frag:' + L, own: 'own:' + L, cur: 'cur:' + L, fix: 'fix:' + L, ver: 'ver:' + L, mark: 'mark:' + L, who: 'who:' + L, yrs: 'yrs:' + L };
      var OWN_ID_RE = /^own-[a-z0-9]{4,16}$/;
      var SPEED = Number(window.__plSpeed) > 0 ? Number(window.__plSpeed) : 1; // только для проверки у себя (_preview)
      var reduced = !!ctx.reducedMotion;
      var app = h('div', 'pl');
      root.appendChild(app);

      // ---------- Хранение ----------
      // Данные читателя — святое. Имена ключей не менять: по ним новая версия находит то, что сохранила старая.
      // Всё пишем через keep/drop0: браузер отказал — говорим об этом; после записи обновляем запасную копию в IndexedDB
      var SAFE = 'safe/' + L, PRECIOUS = ['prog', 'edit', 'fix', 'ver', 'mark', 'frag', 'own'], safeT = 0, refused = false, touched = false;
      function keep(k, v) {
        touched = true;
        var ok = ctx.storage.set(k, v) !== false;
        if (ok) { refused = false; safeSoon(); } else if (!refused) { refused = true; setTimeout(function () { toast(ui.set.refused); }, 60); }
        return ok;
      }
      function drop0(k) { touched = true; ctx.storage.remove(k); safeSoon(); }
      function safeSoon() { clearTimeout(safeT); safeT = setTimeout(safeNow, 1500); }
      function safeData() { var o = { at: Date.now(), v: String(ctx.data.version || ''), data: {} }, any = false; Object.keys(K).forEach(function (n) { var v = ctx.storage.get(K[n]); if (v !== null && v !== undefined) { o.data[n] = v; if (PRECIOUS.indexOf(n) >= 0) any = true; } }); return any ? o : null; }
      function safeNow() { clearTimeout(safeT); if (!ctx.files.available) return Promise.resolve(); var o = safeData(); return (o ? ctx.files.set(SAFE, o) : touched ? ctx.files.remove(SAFE) : Promise.resolve()).catch(function () { /* нет места — основная запись на месте */ }); }
      // Основные данные пропали целиком, а копия есть — возвращаем (сброс читателем копию стирает сам)
      function safeBack() {
        if (!ctx.files.available || safeData()) return Promise.resolve(false);
        return ctx.files.get(SAFE).then(function (o) {
          if (!o || !o.data || safeData()) return false;
          Object.keys(o.data).forEach(function (n) { if (K[n]) ctx.storage.set(K[n], o.data[n]); });
          return true;
        }).catch(function () { return false; });
      }
      // Молитвы: встроенные (данные приложения) и свои (описание — ctx.storage, аудио — ctx.files)
      function ownList() {
        var o = ctx.storage.get(K.own);
        return Array.isArray(o) ? o.filter(function (x) { return x && typeof x.id === 'string' && OWN_ID_RE.test(x.id) && Array.isArray(x.phrases) && x.phrases.length; }) : [];
      }
      function saveOwnList(list) { return keep(K.own, list); }
      function builtIn() { return ctx.data.prayers.filter(function (p) { return nPhr(p) > 0; }); }
      // Текст длинной записи (records/*.json) грузим, только когда он понадобился: число предложений известно и без него.
      // loadText — один раз на запись; после ошибки следующий вызов пробует снова
      var textJobs = {};
      function hasText(p) { return Array.isArray(p.phrases); }
      function loadText(p) {
        if (hasText(p)) return Promise.resolve();
        if (!textJobs[p.id]) {
          textJobs[p.id] = ctx.asset(p.phrases_file).then(function (buf) {
            var o = JSON.parse(new TextDecoder('utf-8').decode(buf));
            if (!o || !Array.isArray(o.phrases) || o.phrases.length !== p.phrases_count) throw new Error('records: ' + p.id);
            p.phrases = o.phrases;
          });
          textJobs[p.id].catch(function () { delete textJobs[p.id]; });
        }
        return textJobs[p.id];
      }
      // Экрану нужен текст записей ps, а он ещё не загружен: ждём и открываем экран. true — ждём, false — всё уже есть
      function textWait(ps, open) {
        var need = ps.filter(function (p) { return !hasText(p); });
        if (!need.length) return false;
        var on = true;
        show(function () {
          app.appendChild(topBar(icoButton('back', ui.aria.back, wayBack)));
          var box = h('div', 'pl-loading pl-loading--start', '…'); box.setAttribute('role', 'status');
          app.appendChild(box);
          Promise.all(need.map(loadText)).then(function () { if (on) open(); }, function () {
            if (!on) return;
            clear(box); box.classList.add('pl-loading--err');
            box.appendChild(h('p', 'pl-lead', ui.load.err));
            box.appendChild(button('pl-btn pl-btn--pri', ui.load.retry, open));
          });
          return { cleanup: function () { on = false; } };
        }, true);
        return true;
      }
      // Порядок показа: закреплённые, затем новые сверху (в данных новые — в конце). Стартовая запись новичка — по-прежнему первая в данных
      function libOrder() { var l = builtIn(); return l.filter(function (p) { return p.pinned; }).concat(l.filter(function (p) { return !p.pinned; }).reverse()); }
      function prayers() { return builtIn().concat(ownList()); }
      function isOwn(p) { return OWN_ID_RE.test(p.id); }
      function current() { var id = ctx.storage.get(K.cur); return prayerById(id) || prayers()[0]; }
      function prayerById(id) { for (var i = 0; i < prayers().length; i++) if (prayers()[i].id === id) return prayers()[i]; return null; }
      function allProg() { var r = ctx.storage.get(K.prog); return r && typeof r === 'object' ? r : {}; }
      function progOf(p) { return cleanProgress(allProg()[p.id], unitsOf(p, L)); }
      function saveProg(p, prog) { var all = allProg(); all[p.id] = prog; keep(K.prog, all); }
      function settings() { var s = ctx.storage.get(K.set) || {}; return { len: clampLen(s.len || 15), tl: s.tl === true, markHint: !!s.markHint }; }
      function saveSettings(s) { var o = ctx.storage.get(K.set); o = o && typeof o === 'object' ? o : {}; Object.keys(s).forEach(function (k) { o[k] = s[k]; }); keep(K.set, o); }
      function edits() { var e = ctx.storage.get(K.edit); return e && typeof e === 'object' ? e : {}; }
      // Найденные ошибки (fix), проверка «верно / не так» (ver), отметки во время занятия (mark)
      function fixes() { var e = ctx.storage.get(K.fix); return e && typeof e === 'object' ? e : {}; }
      function fixOf(p, i) { var f = fixes()[p.id]; return f && f[i] && typeof f[i] === 'object' ? f[i] : null; }
      function setFix(p, i, v) { var all = fixes(); all[p.id] = all[p.id] || {}; if (v) all[p.id][i] = v; else delete all[p.id][i]; if (!Object.keys(all[p.id]).length) delete all[p.id]; keep(K.fix, all); }
      function verifs() { var e = ctx.storage.get(K.ver); return e && typeof e === 'object' ? e : {}; }
      function marks() { var e = ctx.storage.get(K.mark); return Array.isArray(e) ? e.filter(function (m) { return m && typeof m.pid === 'string' && m.i > 0; }) : []; }
      // Отметки, к которым можно перейти: запись на месте и такое предложение в ней есть
      function liveMarks() { return marks().filter(function (m) { var p = prayerById(m.pid); return p && m.i <= nPhr(p); }); }
      function foundFixes() {
        var all = fixes(), out = [];
        Object.keys(all).forEach(function (pid) {
          var p = prayerById(pid); if (!p) return;
          Object.keys(all[pid]).forEach(function (i) { if (Number(i) >= 1 && Number(i) <= nPhr(p)) out.push({ p: p, i: Number(i), f: all[pid][i] }); });
        });
        return out;
      }
      // «сегодня», «вчера» или число и месяц; дата отметки — местная
      function localDate(ms) { return new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
      function dateText(iso) {
        if (iso === localDate(Date.now())) return ui.marks.today;
        if (iso === localDate(Date.now() - 86400000)) return ui.marks.yesterday;
        var d = new Date(String(iso) + 'T12:00:00');
        return isNaN(d) ? '' : d.toLocaleDateString(L === 'ru' ? 'ru-RU' : 'th-TH', { day: 'numeric', month: 'long' });
      }
      // Перевод предложения: поле данных по языку интерфейса
      var TLK = L === 'ru' ? 'translation_russian' : 'translation_thai';
      // Предложение с правками читателя поверх исходного текста. Обязателен только звук: текст, транскрипция и перевод могут быть пустыми
      function phrase(p, i) {
        var f = p.phrases[i - 1];
        var e = (edits()[p.id] || {})[i] || {};
        function pick(k, orig) { return typeof e[k] === 'string' && e[k] ? e[k] : (typeof orig === 'string' ? orig : ''); }
        return { th: pick('th', f.pali_phonetic_thai), tr: L === 'ru' ? pick('tr', f.pali_phonetic_cyrillic) : '', tl: pick('tl', f[TLK]), audio: f.audio, vary: f.vary || null };
      }
      // Что меняется в шаге: у предложения и связки; в длинных шагах хватает подчёркивания
      function varyNote(p, u) {
        var out = [];
        if (u.to - u.from > 1) return '';
        for (var i = u.from; i <= u.to; i++) { var v = phrase(p, i).vary; if (v && out.indexOf(v.note) < 0) out.push(v.note); }
        return out.join(', ');
      }
      function unitHasText(p, u) { for (var i = u.from; i <= u.to; i++) { var f = phrase(p, i); if (f.th || f.tr) return true; } return false; }
      // Перевод у шага: переключатель в паузе нужен, только если есть что показать
      function unitHasTl(p, u) { for (var i = u.from; i <= u.to; i++) if (phrase(p, i).tl) return true; return false; }
      // Предложение без текста — только звук: сверять и подсматривать нечего
      function bare(p, i) { return !unitHasText(p, { from: i, to: i }); }
      function anyText(p) { for (var i = 1; i <= p.phrases.length; i++) if (!bare(p, i)) return true; return false; }
      // Название записи: в русском интерфейсе — русское (у своей записи — как её назвали)
      function titleOf(p) {
        var pr = p.prayer || {};
        if (isOwn(p) || L !== 'ru') return pr.name_pali_phonetic_thai || '';
        return pr.name_russian || pr.name_pali_phonetic_cyrillic || pr.name_pali_phonetic_thai || '';
      }
      function titleNode(p, cls) { var t = titleOf(p); return /[\u0E00-\u0E7F]/.test(t) ? thaiNode(t, cls) : h('div', cls + ' pl-title-ru', t); }
      function hasTl(p) { for (var i = 1; i <= p.phrases.length; i++) if (phrase(p, i).tl) return true; return false; }
      function unitById(p, id) { var l = unitsOf(p, L); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
      function today() { return dayOf(Date.now()); }
      function learnedLine(n, m) { return fmt(ui.prayer.learned, { n: ctx.num(n), m: ctx.num(m), w: ofWord(m, ui.unit.phr_of) }); }
      function phrCount(n) { return ctx.num(n) + ' ' + plural(n, ui.unit.phr_forms); }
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
        var src = path.indexOf('file:') === 0
          ? ctx.files.get(path.slice(5)).then(function (blob) {
            if (!blob) throw new Error('аудиофайл своей молитвы не найден на этом устройстве');
            return blob.arrayBuffer ? blob.arrayBuffer() : new Response(blob).arrayBuffer();
          })
          : ctx.asset(path);
        pcmCache[path] = src.then(decode).then(function (b) {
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
      // Голос шага (Float32): предложения подряд
      function voiceOf(p, u) {
        var paths = [];
        for (var i = u.from; i <= u.to; i++) paths.push(p.phrases[i - 1].audio);
        return Promise.all(paths.map(loadPcm)).then(function (list) { return voicePcm(list, rate); });
      }
      // Один раз прослушать шаг
      function noSound(p) { toast(isOwn(p) ? ui.load.no_file : ui.load.no_sound); }
      function listenOnce(p, u) {
        var at = screenNo; // ушли с экрана, пока звук грузился, — он уже не нужен
        return voiceOf(p, u).then(function (v) { if (at !== screenNo || dead) return; freeUrls(); play(blobUrl(v), false, null); }, function () { if (at === screenNo && !dead) noSound(p); });
      }
      // Звук шага: голос, голос с паузой, тишина, колокольчики 1–4 и конец
      // Сигнал конца — один на всё приложение: freeUrls его не трогает, поэтому он доигрывает и после ухода с экрана
      var endU = null;
      function endUrl() { if (!endU) endU = URL.createObjectURL(new Blob([wavBytes(endPcm(rate), rate)], { type: 'audio/wav' })); return endU; }
      function buildSound(p, u) {
        return voiceOf(p, u).then(function (voice) {
          freeUrls();
          var wp = withPause(voice, rate);
          return {
            voiceSec: voice.length / rate,
            voice: blobUrl(voice), pause: blobUrl(wp), silence: blobUrl(hush(2, rate)),
            bells: [1, 2, 3, 4].map(function (n) { return blobUrl(bellPcm(n, rate)); }),
            env: envelope(voice, rate)
          };
        });
      }
      var playing = { url: null, loop: false };
      // Звук идёт, только если его включил открытый экран. Телефон умеет включить его и сам — кнопкой на экране
      // блокировки, в «острове», наушниками, после звонка: тогда сразу глушим
      var soundOn = false;
      audio.addEventListener('ended', function () { soundOn = false; });
      ['play', 'playing'].forEach(function (n) { audio.addEventListener(n, function () { if (!soundOn) { try { audio.pause(); } catch (e) { /* ничего */ } } }); });
      function play(url, loop, onEnded) {
        soundOn = true;
        playing = { url: url, loop: loop };
        audio.loop = !!loop;
        audio.onended = onEnded || null;
        if (audio.getAttribute('src') !== url) audio.src = url;
        else { try { audio.currentTime = 0; } catch (e) { /* ничего */ } }
        var pr = audio.play();
        if (pr && pr.catch) pr.catch(function () { /* без жеста пользователя звук может не начаться — кнопка «Играть» на паузе */ });
      }
      function stopAudio() {
        soundOn = false;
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
          // Квадрат: прозрачные углы iOS заливает белым, круг не получается
          g.fillStyle = '#D98E3E'; g.fillRect(0, 0, 256, 256);
          g.fillStyle = '#14110F'; g.font = '600 150px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
          // Центр по самой цифре (её контуру), а не по строке шрифта — иначе «1» садится ниже и правее
          var mt = g.measureText(String(n));
          var l = mt.actualBoundingBoxLeft || 0, r = mt.actualBoundingBoxRight || mt.width, up = mt.actualBoundingBoxAscent || 108, dn = mt.actualBoundingBoxDescent || 0;
          g.fillText(String(n), 128 - (r - l) / 2, 128 + (up - dn) / 2);
          artCache[n] = c.toDataURL('image/png');
        } catch (e) { artCache[n] = null; }
        return artCache[n];
      }
      function mediaSession(title, artist, n, handlers) {
        if (!('mediaSession' in navigator)) return;
        try {
          var art = n ? artwork(n) : null;
          navigator.mediaSession.metadata = title ? new window.MediaMetadata({ title: title, artist: artist, artwork: art ? [{ src: art, sizes: '256x256', type: 'image/png' }] : [] }) : null;
          if (!title) navigator.mediaSession.playbackState = 'none';
          ['play', 'pause', 'previoustrack', 'nexttrack'].forEach(function (a) {
            try { navigator.mediaSession.setActionHandler(a, handlers && handlers[a] ? handlers[a] : null); } catch (e) { /* действие не поддерживается */ }
          });
        } catch (e) { /* ничего */ }
      }

      // ---------- Экраны ----------
      // Размер изменился — перерисовать. При повороте айфон шлёт «resize» раньше, чем экран принял новую ширину,
      // поэтому следим за самим блоком (ResizeObserver), а в старых браузерах — перепроверяем, пока поворот не закончится
      function onSize(el, fn) {
        if (window.ResizeObserver) {
          var ro = new ResizeObserver(function () { requestAnimationFrame(fn); });
          ro.observe(el);
          return function () { ro.disconnect(); };
        }
        var ts = [];
        function again() { ts.forEach(clearTimeout); fn(); ts = [120, 350, 800].map(function (ms) { return setTimeout(fn, ms); }); }
        window.addEventListener('resize', again); window.addEventListener('orientationchange', again);
        return function () { ts.forEach(clearTimeout); window.removeEventListener('resize', again); window.removeEventListener('orientationchange', again); };
      }
      var screenCleanup = null, screenNo = 0;
      // --- Шаги: один экран (и один открытый лист) — один шаг истории браузера ---
      // Стрелка, «Назад» телефона и свайп возвращают на прежний шаг: тот же экран на том же месте; «Вперёд» — обратно.
      // Экран перед show() называет себя: step(ключ, как показать снова). Ключ прежний — экран обновился; ключ есть
      // раньше в цепочке — вернулись на него; нового ключа нет — новый шаг. Всё занятие (выбор времени, цикл, итог) — один шаг
      var steps = [], at = -1, pend = null, upward = false, replay = false, shown = null, hold = null;
      function step(key, fn, o) { pend = { key: key, fn: fn, ok: o && o.ok, focus: o && o.focus }; }
      function baseOf(k) { while (k > 0 && steps[k].sheet) k--; return k; }
      function inPath(key) { for (var k = at; k >= 0; k--) if (!steps[k].sheet && steps[k].key === key) return k; return -1; }
      function tell(fresh) { if (ctx.depth) ctx.depth(at + 1, !!fresh); }
      function live(p) { return prayerById(p.id) || p; }
      function alive(p) { return function () { return !!prayerById(p.id); }; }
      function bodyEl() { var a = app.querySelectorAll('.pl-body'); return a[a.length - 1] || null; }
      function keepTop() { var b = shown && bodyEl(); if (!b) return; steps[at].top = b.scrollTop; if (shown.measure) shown.hs = shown.measure(); }
      function wayBack() { if (inPath('lib') >= 0) screenLibrary(); else screenToday(); }
      // Лист поверх экрана — тоже шаг: «Назад» закрывает только его
      function openSheet(wrap, key, reopen) {
        if (replay) steps[at].wrap = wrap;
        else {
          keepTop();
          var nx = steps[at + 1], same = nx && nx.sheet && nx.key === key;
          if (!same) { steps.length = at + 1; steps.push({ sheet: true }); }
          at++;
          steps[at].key = key; steps[at].reopen = reopen; steps[at].wrap = wrap;
          tell(!same);
        }
        app.appendChild(wrap);
      }
      function closeSheet(wrap) {
        if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
        steps.forEach(function (x) { if (x.wrap === wrap) x.wrap = null; });
        // Кнопка листа сразу открыла другой экран — лист остаётся шагом, «Назад» вернёт к нему; просто закрыли — шаг убираем
        Promise.resolve().then(function () { var was = at; while (at > 0 && steps[at].sheet && !steps[at].wrap) at--; if (at !== was) tell(); });
      }
      // Показать шаг n (1 — первый). false — нельзя: правка не сохранена или показывать уже нечего
      function go(n) {
        var i = n - 1, k, after = null;
        if (!steps[i]) return false;
        var b = baseOf(i), S = steps[b];
        if (S.ok && !S.ok()) return false;
        if (hold && shown && S !== shown) { after = hold(); if (after === true) return false; }
        keepTop();
        replay = true;
        try {
          at = b;
          if (shown !== S) { S.ret = true; S.fn(); }
          else {
            stopAudio();
            for (k = i + 1; k < steps.length; k++) if (steps[k].wrap) { if (steps[k].wrap.parentNode) steps[k].wrap.parentNode.removeChild(steps[k].wrap); steps[k].wrap = null; }
          }
          if (i > b && shown === S && S.calm) S.calm();
          for (k = b + 1; k <= i && shown === S; k++) { at = k; if (!steps[k].wrap) steps[k].reopen(); }
          at = i;
          var y = bodyEl();
          if (y && shown === S && steps[i].top !== undefined) y.scrollTop = steps[i].top;
        } finally { replay = false; }
        if (typeof after === 'function') after();
        return true;
      }
      function show(build, loading) {
        var q = pend, up = upward, S, j;
        // Экран встал на место другого. Экраны впереди остаются, а лист прежнего экрана без него не показать
        function swap(k) { at = k; steps[k] = S; if (steps[k + 1] && steps[k + 1].sheet) steps.length = k + 1; tell(); }
        pend = null; upward = false;
        if (!replay) keepTop(); // go() уже запомнил
        if (q) {
          j = replay ? at : inPath(q.key);
          if (j >= 0) {
            if (j < baseOf(at) || q.focus) steps[j].ret = true;
            at = j; S = steps[j]; S.key = q.key; S.fn = q.fn; S.ok = q.ok;
            if (!replay) tell();
          } else {
            S = { key: q.key, fn: q.fn, ok: q.ok };
            if (at < 0 || q.key === 'today') { at = Math.max(at, 0); swap(0); }
            else if (up || steps[baseOf(at)].gone) swap(baseOf(at));
            else { steps.length = at + 1; steps.push(S); at++; tell(true); } // запись в истории — раньше, чем сменится экран: на снимке Safari останется прежний
          }
        } else S = steps[at];
        steps.forEach(function (x) { x.wrap = null; });
        screenNo++;
        hold = null; shown = null;
        if (screenCleanup) { try { screenCleanup(); } catch (e) { /* ничего */ } screenCleanup = null; }
        stopAudio(); mediaSession('', '', 0, null); // ушли с экрана — ни звука, ни кнопок на экране блокировки
        while (app.firstChild) app.removeChild(app.firstChild);
        S.measure = S.calm = null;
        var no = screenNo, r = build(S);
        if (no !== screenNo) return; // экран по ходу дела открыл другой
        if (r && typeof r.cleanup === 'function') screenCleanup = r.cleanup;
        app.scrollTop = 0;
        if (loading) return; // текст ещё грузится: место вернём, когда экран построится
        shown = S;
        var body = bodyEl();
        if (body && S.ret && S.top !== undefined && !S.measure) body.scrollTop = S.top;
        S.ret = false;
        var row = q && q.focus && body && body.querySelector('[data-n="' + q.focus + '"]');
        if (row) { var a = row.getBoundingClientRect(), z = body.getBoundingClientRect(); if (a.bottom < z.top + 8 || a.top > z.bottom - 8) row.scrollIntoView({ block: 'center' }); }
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
        // Стрелка и крестик ведут назад: если того экрана в цепочке нет, он встаёт на место этого
        t.addEventListener('click', function (e) { if (left && left.contains(e.target)) upward = true; }, true);
        t.addEventListener('click', function () { upward = false; });
        return t;
      }
      // Тексты шага: тайский, транскрипция и (если tl) перевод; без текста — крупный номер предложения
      function unitTexts(p, u, cls, tl) {
        var box = h('div', 'pl-texts ' + (cls || '') + (u.to - u.from >= 2 ? ' pl-texts--many' : u.to > u.from ? ' pl-texts--two' : ''));
        if (!unitHasText(p, u)) {
          box.classList.add('pl-texts--num');
          // На экране занятия — что именно учим; на остальных экранах это уже написано сверху
          if (!cls || cls === 'pl-texts--bare') box.appendChild(h('div', 'pl-num', unitLabel(ui, u, 'cap')));
          box.appendChild(h('div', 'pl-num-s', ui.unit.no_text));
          return box;
        }
        for (var i = u.from; i <= u.to; i++) {
          var f = phrase(p, i);
          // В шаге из нескольких предложений — черта между ними и подпись «Предложение N» (видны только на экране цикла)
          if (u.to > u.from) {
            if (i > u.from) box.appendChild(h('div', 'pl-pair-sep'));
            box.appendChild(h('div', 'pl-pair-lab', fmt(ui.unit.phrase_cap, { n: ctx.num(i) })));
          }
          var one = h('div', 'pl-pair'); one.dataset.i = String(i);
          if (tl && f.tl) one.appendChild(varyNode(f.tl, 'pl-tl', f.vary && f.vary.tl));
          if (f.th) one.appendChild(thaiNode(f.th, 'pl-th', f.vary && f.vary.th));
          if (f.tr) one.appendChild(thaiNode(f.tr, 'pl-tr', f.vary && f.vary.cy));
          if (!f.th && !f.tr) one.appendChild(h('div', 'pl-num-s', ui.unit.no_text));
          box.appendChild(one);
        }
        return box;
      }

      // --- 1. Сегодня ---
      function secTitle(p, u) { var S = sectionsOf(p, L); return S && u.sec !== undefined && S[u.sec] ? S[u.sec].title : ''; }
      // Когда прошли занятие: сегодня, вчера, N дней назад
      function agoText(d) { var n = today() - d; return n <= 0 ? ui.today.ago0 : n === 1 ? ui.today.ago1 : fmt(ui.today.ago_n, { n: ctx.num(n), w: plural(n, ui.today.day_forms) }); }
      // «Сегодня»: сверху плитки дел, на каждой — полный путь (запись · раздел, предложение или связка), внизу — «Учу сейчас».
      // Порядок: проверка после сна → незаконченное занятие или доучить и новое → сегодняшняя проверка → занятие из другой записи.
      // Пока занятие не закончено, новое не предлагаем: оно стёрло бы начатое. Всё, что ждёт, видно на экране (docs/apps/player.md)
      function screenToday() {
        step('today', screenToday);
        show(function () {
          var p = current(), prog = progOf(p), pl = plan(unitsOf(p, L), prog, today()), cy = cleanCycle(ctx.storage.get(K.cyc));
          var cx = icoButton('close', ui.aria.close, function () { ctx.close(); }); cx.setAttribute('data-root', '1');
          app.appendChild(topBar(cx, icoButton('sliders', ui.aria.settings, screenSettings)));
          var body = h('div', 'pl-body pl-body--today'); body.appendChild(h('h2', 'pl-h1', ui.today.title));
          function path(q, u) { var s = secTitle(q, u); return h('div', 'pl-next-p', titleOf(q) + (s ? ' · ' + s : '')); }
          var own = cy && cy.pid === p.id && unitById(p, cy.uid) && stateOf(prog, cy.uid) === 'cycle' ? unitById(p, cy.uid) : null;
          var old = pl.checks.filter(function (c) { return c.slept; }), rep = pl.rep.filter(function (u) { return !own || u.id !== own.id; }), nw = null;
          unitsOf(p, L).some(function (u) { if (kindOf(prog, u.id) === 'new' && (!own || own.id !== u.id)) { nw = u; return true; } return false; });
          function tile(q, u, head, sub, run) {
            var row = button('pl-next', null, run);
            row.appendChild(h('div', 'pl-next-num', u.kind === 'phrase' ? ctx.num(u.from) : ctx.num(u.from) + '–' + ctx.num(u.to)));
            var tx = h('div', 'pl-grow'); tx.appendChild(path(q, u)); tx.appendChild(h('div', 'pl-next-t', fmt(head, { unit: unitLabel(ui, u, '') }))); if (sub) tx.appendChild(h('div', 'pl-next-s', sub));
            row.appendChild(tx); row.appendChild(icon('play', 20)); body.appendChild(row);
          }
          function checkTile() {
            var c = (old.length ? old : pl.checks)[0], n = pl.checks.length - 1;
            var card = h('div', 'pl-card pl-card--check'); card.appendChild(h('div', 'pl-kicker', c.slept ? ui.today.check_label : ui.today.check_label_soon));
            card.appendChild(path(p, c.unit));
            var crow = h('div', 'pl-check-row'), ct = h('div', 'pl-check-t', unitLabel(ui, c.unit, 'cap'));
            ct.appendChild(h('span', 'pl-check-when', [c.slept ? agoText(c.d) : ui.today.soon_short, n ? fmt(ui.today.more, { n: ctx.num(n), w: plural(n, ui.today.place_forms) }) : ''].filter(Boolean).join(' · ')));
            crow.appendChild(ct); crow.appendChild(button('pl-btn pl-btn--sm' + (c.slept ? ' pl-btn--pri' : ''), ui.today.check_btn, function () { screenCheck(p, c.unit); }));
            card.appendChild(crow); body.appendChild(card);
          }
          function repLink() { var ra = button('pl-link pl-link--left pl-link--rep', null, function () { screenPrayer(p, null, { f: 'again', back: screenToday }); }); ra.appendChild(icon('again', 17)); ra.appendChild(document.createTextNode(fmt(ui.today.rep_line, { n: ctx.num(rep.length), w: plural(rep.length, ui.today.place_forms) }) + ' →')); body.appendChild(ra); }
          if (old.length) checkTile();
          if (own) { tile(p, own, ui.today.continue, fmt(ui.today.continue_sub, { n: ctx.num(cy.part + 1) }), function () { screenCycle(p, own, cy); }); if (rep.length) repLink(); }
          else {
            if (rep.length) { tile(p, rep[0], ui.today.again, '', function () { screenStart(p, rep[0]); }); if (rep.length > 1) repLink(); }
            if (nw) tile(p, nw, ui.today.next, '', function () { screenStart(p, nw); });
          }
          if (!old.length && pl.checks.length) checkTile();
          if (pl.done) {
            var dn = h('div', 'pl-card'); dn.appendChild(h('div', 'pl-next-p', titleOf(p))); dn.appendChild(h('div', 'pl-done-t', ui.today.done)); dn.appendChild(h('div', 'pl-done-s', ui.today.done_sub));
            dn.appendChild(button('pl-btn pl-btn--pri', ui.done.full_btn, function () { screenFull(p, screenToday); })); body.appendChild(dn);
          }
          var op = cy && cy.pid !== p.id ? prayerById(cy.pid) : null, ou = op && unitById(op, cy.uid);
          if (ou && stateOf(progOf(op), ou.id) === 'cycle') tile(op, ou, ui.today.continue, fmt(ui.today.continue_sub, { n: ctx.num(cy.part + 1) }), function () { screenCycle(op, ou, cy); });
          body.appendChild(h('div', 'pl-grow'));
          body.appendChild(h('div', 'pl-kicker2', ui.today.current));
          var nDone = phrDone(progOf(p), unitsOf(p, L));
          var meta = button('pl-today-prayer', null, function () { screenPrayer(p); }), mt = h('div', 'pl-meta-top'), mtt = h('div', 'pl-grow');
          mtt.appendChild(titleNode(p, 'pl-meta-th')); mtt.appendChild(h('div', 'pl-meta-s', learnedLine(nDone, nPhr(p)))); mt.appendChild(mtt); mt.appendChild(icon('chev', 20)); meta.appendChild(mt);
          var bar = h('div', 'pl-lib-bar'), fill = h('div', 'pl-lib-fill'); fill.style.width = (100 * nDone / Math.max(1, nPhr(p))).toFixed(1) + '%'; bar.appendChild(fill); meta.appendChild(bar);
          var ml = h('div', 'pl-meta-map'); ml.appendChild(icon('list', 18)); ml.appendChild(document.createTextNode(ui.today.map)); meta.appendChild(ml); body.appendChild(meta);
          var two = h('div', 'pl-today-links'); two.appendChild(button('pl-link pl-link--left', ui.today.all + ' →', screenLibrary));
          var nm = liveMarks().length;
          if (nm) { var mk = button('pl-link pl-link--marks', null, function () { screenMarks(screenToday); }); mk.appendChild(flagIcon(18)); mk.appendChild(document.createTextNode(ui.marks.title + ' · ' + ctx.num(nm))); two.appendChild(mk); }
          body.appendChild(two); app.appendChild(body); app.appendChild(foot()); loadText(p).catch(function () {});
        });
      }

      // --- 4. Старт цикла ---
      function screenStart(p, u, back) {
        step('flow', function () { screenStart(live(p), u, back); }, { ok: alive(p) });
        if (textWait([p], function () { screenStart(p, u, back); })) return;
        show(function () {
          var len = settings().len;
          app.appendChild(topBar(icoButton('close', ui.aria.close, back || screenToday)));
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
            keep(K.cyc, cy);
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

      // --- Не гасить экран: части 1 и 2 занятия, пока оно идёт (текст нужен перед глазами) ---
      // Телефон может отказать (низкий заряд, старая система) — тогда всё как обычно; из tick пробуем снова раз в 15 секунд
      var lockOn = false, lockHeld = null, lockWait = false, lockTry = 0;
      function drop1(s) { try { var r = s.release(); if (r && r['catch']) r['catch'](function () {}); } catch (e) { /* ничего */ } }
      function awake(on, soft) {
        lockOn = on;
        if (!on) { if (lockHeld) { var s = lockHeld; lockHeld = null; drop1(s); } return; }
        if (lockHeld || lockWait || !navigator.wakeLock || document.visibilityState !== 'visible') return;
        if (soft && Date.now() - lockTry < 15000) return;
        lockTry = Date.now(); lockWait = true;
        try {
          navigator.wakeLock.request('screen').then(function (s) {
            lockWait = false;
            if (!lockOn) { drop1(s); return; }
            lockHeld = s;
            // Свернули браузер — система снимает запрет сама; вернёмся — попросим снова
            s.addEventListener('release', function () { if (lockHeld === s) { lockHeld = null; lockTry = 0; } });
          }, function () { lockWait = false; });
        } catch (e) { lockWait = false; }
      }

      // --- 7–11. Цикл ---
      function screenCycle(p, u, cy, fresh, auto) {
        function begun() { var c = cleanCycle(ctx.storage.get(K.cyc)); return c && c.pid === p.id && c.uid === u.id && prayerById(p.id) ? c : null; }
        step('flow', function () { screenCycle(live(p), u, begun() || cy, false, true); }, { ok: function () { return !!begun(); } });
        if (textWait([p], function () { screenCycle(p, u, cy, fresh, auto); })) return;
        // «Учу сейчас» — запись, по которой идёт занятие: открыть её посмотреть или сверить — ещё не выбор
        if (!auto) keep(K.cur, p.id); // занятие, открытое само при запуске, выбор не меняет
        var gone = false, finished = false;
        var snd = null, timer = null, raf = 0, last = Date.now(), paused = !fresh, transitioning = false, bellEnd = 0, peekTimer = 0, peeking = false, listening = false;
        var dots, stage, barFill, overlay = null, wavePath = null, dot = null, textBox = null, phaseVoice = true;
        var artist = titleOf(p) + ' · ' + unitLabel(ui, u, '');
        // Обложки всех 4 частей заранее: при быстром листании ⏭ цифра не отстаёт от заголовка, пока рисуется картинка
        [1, 2, 3, 4].forEach(function (n) { artwork(n); });

        function save() { if (!finished) keep(K.cyc, cy); }
        function light(soft) { awake(!paused && !finished && !gone && cy.part <= 1, soft); }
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
            // Пока звенит колокольчик, время части не идёт. Конец звона — по событию звука или по часам,
            // что раньше: если звон оборвали (пауза, «голос»), часть всё равно продолжится
            transitioning = true;
            bellEnd = Date.now() + bellSec(cy.part + 1) * 1000 + 400;
            play(snd.bells[cy.part], false, bellDone);
          } else { transitioning = false; play(partSound(), true); }
        }
        function bellDone() {
          if (!transitioning) return;
          transitioning = false;
          last = Date.now();
          if (!paused && !listening) play(partSound(), true);
        }
        function finish() {
          stopTimers();
          finished = true;
          light();
          var full = cycleFull(cy);
          // Части пропускали кнопкой ⏭ — цикл не засчитывается: шаг остаётся в учёбе, прогресс не меняется
          if (full) { saveProg(p, finishCycle(progOf(p), u.id, today())); ctx.track('cycle-done'); }
          drop0(K.cyc);
          // Сначала экран «Цикл пройден»: уходя с экрана цикла, плеер глушит звук — иначе он оборвал бы и сигнал конца
          if (full) screenDone(p, u); else screenPartial(p, u, cy.lens[0]);
          play(endUrl(), false, null);
          mediaSession(full ? ui.cycle.done_title : ui.cycle.partial_title, artist, 0, null);
        }
        function tick() {
          var now = Date.now(), dt = (now - last) * SPEED;
          last = now;
          light(true);
          if (transitioning && now >= bellEnd) bellDone();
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
          light();
          transitioning = false;
          stopAudio();
          save();
          if (!fromMedia || document.visibilityState === 'visible') showOverlay();
          if ('mediaSession' in navigator) try { navigator.mediaSession.playbackState = 'paused'; } catch (e) { /* ничего */ }
        }
        function resume() {
          if (!snd || gone) return;
          paused = false;
          last = Date.now();
          light(); // сразу по касанию: без него браузер может отказать
          hideOverlay();
          startPart(false);
          if ('mediaSession' in navigator) try { navigator.mediaSession.playbackState = 'playing'; } catch (e) { /* ничего */ }
        }
        // ⏮/⏭ — из меню паузы, с экрана блокировки и из Dynamic Island
        function jump(d) {
          if (finished || gone) return;
          if (jumpPart(cy, d)) { finish(); return; }
          save();
          if (!paused) startPart(true);
          else { stopAudio(); transitioning = false; paint(); paintBar(); updateMedia(); if (overlay) { hideOverlay(); showOverlay(); } }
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

        // Вписать текст шага в экран: шрифт меньше ступенями, затем без подписей «Предложение N», в крайнем случае — прокрутка
        var FIT = ['pl-fit-1', 'pl-fit-2', 'pl-fit-3', 'pl-fit-nolab'];
        function fitStage() {
          if (!stage) return;
          FIT.forEach(function (c) { stage.classList.remove(c); });
          stage.classList.remove('pl-fit-scroll');
          stage.classList.remove('pl-fit-wrap');
          // Блок по центру выходит за край сверху и снизу — считаем высоту содержимого сами
          function need() {
            var cs = getComputedStyle(stage), kids = Array.prototype.filter.call(stage.children, function (c) { return getComputedStyle(c).display !== 'none'; });
            var sum = kids.reduce(function (a, c) { return a + c.getBoundingClientRect().height; }, 0);
            return sum + (parseFloat(cs.rowGap) || 0) * Math.max(0, kids.length - 1) + (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
          }
          function wide() { return Array.prototype.some.call(stage.querySelectorAll('.pl-th, .pl-tr'), function (e) { return e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1; }); }
          if (wide()) stage.classList.add('pl-fit-wrap');
          function over() { return need() > stage.clientHeight + 1 || wide(); }
          for (var k = 0; k < FIT.length && over(); k++) { stage.classList.add(FIT[k]); if (wide()) stage.classList.add('pl-fit-wrap'); }
          if (over()) stage.classList.add('pl-fit-scroll');
          wrapMarks(stage);
        }
        // Отметка «что-то не так»: долгое нажатие на слово, занятие не останавливается
        function markKey(m) { return m.pid + '|' + m.i + '|' + m.line + '|' + m.word + '|' + (m.o >= 0 ? m.o : ''); }
        function lineOf(w) { return w.closest('.pl-th, .pl-tr, .pl-tl'); }
        function lineKey(e) { return e.classList.contains('pl-th') ? 'th' : e.classList.contains('pl-tr') ? 'tr' : 'tl'; }
        function toggleMark(w) {
          var pair = w.closest('.pl-pair'); if (!pair) return;
          var ln = lineOf(w), key = lineKey(ln), i0 = Number(pair.dataset.i), had = w.classList.contains('pl-mark');
          var m = { pid: p.id, i: i0, uid: u.id, line: key, word: w.textContent, o: wordStart(ln, w), part: cy.part, at: localDate(Date.now()) };
          var all = marks();
          if (had) all = all.filter(function (x) {
            if (x.pid !== p.id || x.i !== i0 || x.line !== key) return true;
            var t = ln.cloneNode(true); [].forEach.call(t.querySelectorAll('.pl-mark'), function (q) { q.classList.remove('pl-mark'); });
            showMark(t, x); return !t.querySelectorAll('.pl-nb')[[].indexOf.call(ln.querySelectorAll('.pl-nb'), w)].classList.contains('pl-mark');
          });
          else all.push(m);
          keep(K.mark, all.slice(-60));
          paintMarks();
          if (navigator.vibrate) try { navigator.vibrate(15); } catch (er) { /* ничего */ }
          if (!had) showToast(w, m);
        }
        function showToast(w, m) {
          note(app.querySelector('.pl-cycle'), ui.mark.toast, ui.mark.undo, function () { toggleMark(w); }, 4000);
        }
        function paintMarks() {
          if (!textBox) return;
          var mine = marks().filter(function (x) { return x.pid === p.id; });
          [].forEach.call(textBox.querySelectorAll('.pl-mark'), function (w) { w.classList.remove('pl-mark'); });
          [].forEach.call(textBox.querySelectorAll('.pl-pair'), function (pr) {
            mine.forEach(function (x) { if (x.i !== Number(pr.dataset.i)) return; var ln = pr.querySelector('.pl-' + x.line); if (ln) showMark(ln, x); });
          });
          wrapMarks(textBox);
        }
        function paintBar() { if (barFill) barFill.style.width = (100 * cy.el / (cy.lens[cy.part] * 60000)).toFixed(2) + '%'; }
        function paint() {
          if (!stage) return;
          light();
          Array.prototype.forEach.call(dots.children, function (d, i) { d.className = 'pl-dot' + (i === cy.part ? ' pl-dot--on' : i < cy.part ? ' pl-dot--past' : ''); });
          dots.setAttribute('aria-label', fmt(ui.aria.part, { n: cy.part + 1 }));
          while (stage.firstChild) stage.removeChild(stage.firstChild);
          stage.className = 'pl-stage pl-stage--p' + (cy.part + 1);
          wavePath = null; dot = null; textBox = null; phaseVoice = true;
          var m = mode(), noText = !unitHasText(p, u);
          if (m.text || noText) {
            textBox = unitTexts(p, u, noText ? 'pl-texts--bare' : '', settings().tl);
            stage.appendChild(textBox);
            paintMarks();
          } else if (cy.part === 2) {
            var ph = h('div', 'pl-ph');
            ph.appendChild(h('div', 'pl-ph-bar'));
            ph.appendChild(h('div', 'pl-ph-bar pl-ph-bar--s'));
            stage.appendChild(ph);
            textBox = unitTexts(p, u, 'pl-texts--peek', settings().tl); // перевод включён — виден вместе со словами, как в частях 1 и 2
            stage.appendChild(textBox);
          }
          if (cy.part < 2) {
            var ws = svg('svg', { width: 300, height: 48, viewBox: '0 0 300 48', class: 'pl-wave', 'aria-hidden': 'true' });
            wavePath = svg('polyline', { points: '0,24 300,24', fill: 'none', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
            ws.appendChild(wavePath);
            stage.appendChild(ws);
          }
          // «Число меняется»: в частях с голосом и с текстом; в последней, по памяти, подсказки нет
          var vn = cy.part < 3 ? varyNote(p, u) : '';
          if (vn) stage.appendChild(h('div', 'pl-vary-note pl-vary-note--stage', vn));
          if (cy.part >= 1 && cy.part <= 2) { dot = h('div', 'pl-breath'); dot.appendChild(h('span', 'pl-breath-dot')); stage.appendChild(dot); }
          if (cy.part === 2 && !noText) { var eye = h('div', 'pl-eye'); eye.appendChild(icon('eye', 26)); stage.appendChild(eye); }
          if (cy.part === 3) {
            if (!noText) { textBox = unitTexts(p, u, 'pl-texts--peek', settings().tl); stage.appendChild(textBox); }
            var pr = h('div', 'pl-listen-row');
            var eb = button('pl-listen', null, null);
            eb.setAttribute('aria-label', ui.aria.hold_peek);
            eb.appendChild(icon('eye', 28));
            holdable(eb, function () { stage.classList.add('pl-stage--peek'); eb.classList.add('pl-listen--on'); fitStage(); },
              function () { stage.classList.remove('pl-stage--peek'); eb.classList.remove('pl-listen--on'); fitStage(); });
            var lb = button('pl-listen', null, null);
            lb.setAttribute('aria-label', ui.aria.hold_listen);
            lb.appendChild(icon('ear', 28));
            holdable(lb, function () { transitioning = false; listening = true; lb.classList.add('pl-listen--on'); play(snd.voice, true); },
              function () { lb.classList.remove('pl-listen--on'); if (listening) { listening = false; if (!paused) play(snd.silence, true); } });
            [[lb, ui.cycle.peek_voice]].concat(noText ? [] : [[eb, ui.cycle.peek_text]]).forEach(function (x) {
              var col = h('div', 'pl-listen-col'); col.appendChild(x[0]); col.appendChild(h('span', 'pl-listen-l', x[1])); pr.appendChild(col);
            });
            stage.appendChild(pr);
          }
          fitStage();
        }
        // Нажать и держать: start — после 250 мс удержания, end — когда отпустили; короткое касание не считается
        function holdable(node, start, end) {
          var t = 0, held = false;
          node.addEventListener('pointerdown', function (e) { e.stopPropagation(); try { node.setPointerCapture(e.pointerId); } catch (x) { /* ничего */ } held = false; clearTimeout(t); t = setTimeout(function () { held = true; start(); }, 250); });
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
          var partEl = h('div', 'pl-over-part', fmt(ui.cycle.part, { n: ctx.num(cy.part + 1) }));
          partEl.appendChild(h('span', 'pl-over-what', ' · ' + ui.cycle.part_short[cy.part]));
          mid.appendChild(partEl);
          mid.appendChild(h('div', 'pl-over-left', fmt(ui.cycle.left, { n: ctx.num(Math.max(1, Math.ceil(partLeft(cy) / 60000))) })));
          var pb = button('pl-big-play', null, function () { resume(); });
          pb.setAttribute('aria-label', ui.aria.play);
          pb.appendChild(icon('play', 34));
          // ⏮ ▶ ⏭: перейти к соседней части (доска 74a). Пропущенная вперёд часть — цикл не засчитается
          var prow = h('div', 'pl-over-row');
          function skipBtn(d) {
            var col = h('div', 'pl-skip');
            var off = d < 0 && cy.part === 0;
            var lab = off ? '\u00a0' : d > 0 && cy.part === 3 ? ui.cycle.skip_end : fmt(ui.cycle.skip_part, { n: ctx.num(cy.part + 1 + d) });
            var b = button('pl-skip-b', null, function () { if (!off) jump(d); });
            b.setAttribute('aria-label', d < 0 ? ui.aria.prev_part : ui.aria.next_part);
            if (off) { b.disabled = true; col.classList.add('pl-skip--off'); }
            b.appendChild(skipIcon(d));
            col.appendChild(b);
            col.appendChild(h('div', 'pl-skip-l', lab));
            return col;
          }
          prow.appendChild(skipBtn(-1));
          prow.appendChild(pb);
          prow.appendChild(skipBtn(1));
          mid.appendChild(prow);
          mid.appendChild(h('div', 'pl-over-note', ui.cycle.paused));
          overlay.appendChild(mid);
          var sheet = h('div', 'pl-sheet');
          // О записи: название и номер шага из всех; касание — та же карточка, что в списке предложений (aboutSheet)
          var where = stepWhere(p, u);
          var infoRow = button('pl-sheet-row pl-sheet-row--info', null, function () {
            save(); aboutSheet(p, u);
          });
          infoRow.appendChild(icon('info', 20));
          var infoT = h('span', 'pl-grow');
          infoT.appendChild(h('span', 'pl-info-row-h', ui.info.title));
          infoT.appendChild(h('span', 'pl-info-row-s', titleOf(p) + ' · ' + fmt(ui.info.step, { n: ctx.num(where.n), m: ctx.num(where.m) })));
          infoRow.appendChild(infoT);
          infoRow.appendChild(icon('chev', 18));
          sheet.appendChild(infoRow);
          sheet.appendChild(button('pl-sheet-row', unitHasText(p, u) ? ui.cycle.edit : ui.cycle.add_text, function () {
            stopTimers(); save(); var back = function () { screenCycle(p, u, cleanCycle(ctx.storage.get(K.cyc)) || cy, false); };
            screenEdit(p, u.from, back, u);
          }));
          sheet.appendChild(button('pl-sheet-row', ui.cycle.hard, function () {
            stopTimers(); save(); var back = function () { screenCycle(p, u, cleanCycle(ctx.storage.get(K.cyc)) || cy, false); };
            screenHard(p, u, back);
          }));
          if (unitHasTl(p, u)) {
            var tlRow = h('div', 'pl-sheet-row pl-sheet-row--sw');
            var tlLab = h('span', 'pl-grow', ui.cycle.translation); tlLab.id = 'pl-tl-lab';
            var tlSw = button('pl-switch', null, function () { saveSettings({ tl: !settings().tl }); tlSw.setAttribute('aria-checked', String(settings().tl)); paint(); });
            tlSw.setAttribute('role', 'switch'); tlSw.setAttribute('aria-labelledby', 'pl-tl-lab'); tlSw.setAttribute('aria-checked', String(settings().tl));
            tlSw.appendChild(h('span', 'pl-switch-knob'));
            tlRow.appendChild(tlLab); tlRow.appendChild(tlSw);
          }
          sheet.appendChild(button('pl-sheet-row', ui.cycle.together, function () {
            stopTimers(); save(); screenTogether(p, u, function () { screenCycle(p, u, cleanCycle(ctx.storage.get(K.cyc)) || cy, false); });
          }));
          if (tlRow) sheet.appendChild(tlRow);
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

        show(function (S) {
          S.calm = function () { if (snd && !paused && !finished) pause(); }; // лист поверх занятия — занятие на паузе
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
          var downAt = 0, markTimer = 0;
          wrap.addEventListener('pointerdown', function (e) {
            if (overlay || e.target.closest('.pl-listen') || e.target.closest('.pl-toast')) return;
            downAt = Date.now();
            var w = cy.part <= 1 && !paused && e.target.closest && e.target.closest('.pl-th .pl-nb, .pl-tr .pl-nb, .pl-tl .pl-nb');
            if (w) { clearTimeout(markTimer); markTimer = setTimeout(function () { downAt = 0; toggleMark(w); }, 550); }
            if (cy.part === 2 && !paused && unitHasText(p, u)) {
              clearTimeout(peekTimer);
              peekTimer = setTimeout(function () { peeking = true; stage.classList.add('pl-stage--peek'); fitStage(); }, 250);
            }
          });
          ['pointerup', 'pointercancel'].forEach(function (ev) {
            wrap.addEventListener(ev, function (e) {
              clearTimeout(peekTimer); clearTimeout(markTimer);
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
          // Пока звук не пришёл, паузы нет — значит, нужен свой выход
          var wx = topBar(icoButton('close', ui.aria.close, screenToday)); wx.classList.add('pl-wait-top'); wrap.appendChild(wx);
          buildSound(p, u).then(function (s) {
            if (gone) return; // вышли раньше, чем пришёл звук
            snd = s;
            if (loading.parentNode) loading.parentNode.removeChild(loading);
            if (wx.parentNode) wx.parentNode.removeChild(wx);
            timer = setInterval(tick, 1000);
            audio.ontimeupdate = tick;
            raf = requestAnimationFrame(frame);
            if (fresh) { last = Date.now(); paused = false; startPart(true); }
            else { paused = true; updateMedia(); showOverlay(); }
          }, function () { if (!gone) soundFail(p, screenToday, function () { screenCycle(p, u, cy, fresh); }, true); }).catch(function (err) { ctx.reportError(err); });
          // Вернулись в плеер (с экрана блокировки, из другой вкладки): досчитать время и, если цикл на паузе, показать меню паузы
          function onVisible() {
            if (document.visibilityState !== 'visible' || finished || !snd) return;
            tick(); light();
            if (!finished && paused && !overlay) showOverlay();
            fitStage();
          }
          document.addEventListener('visibilitychange', onVisible);
          window.addEventListener('pageshow', onVisible);
          var unwatch = onSize(wrap, fitStage);
          return { cleanup: function () { gone = true; light(); stopTimers(); stopAudio(); audio.ontimeupdate = null; save(); hideOverlay();
            document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('pageshow', onVisible); unwatch(); } };
        });
      }

      // Звук не загрузился: говорим почему, даём повторить и выйти. Начатое занятие остаётся
      function soundFail(p, back, again, saved) {
        show(function () {
          app.appendChild(topBar(icoButton('close', ui.aria.close, back)));
          var box = h('div', 'pl-loading pl-loading--start pl-loading--err'); box.setAttribute('role', 'status');
          box.appendChild(h('p', 'pl-lead', isOwn(p) ? ui.load.err_own : ui.load.err_sound + (saved ? ' ' + ui.load.saved : '')));
          box.appendChild(button('pl-btn pl-btn--pri', isOwn(p) ? ui.load.open_own : ui.load.retry, isOwn(p) ? function () { screenOwn(p, back); } : again));
          app.appendChild(box);
        });
      }

      // --- Цикл пройден ---
      function screenDone(p, u) {
        step('flow', function () { screenDone(live(p), u); }, { ok: alive(p) });
        show(function () {
          app.appendChild(topBar(icoButton('close', ui.aria.close, screenToday)));
          var body = h('div', 'pl-body pl-body--center');
          body.appendChild(h('div', 'pl-h1', ui.cycle.done_title));
          body.appendChild(h('p', 'pl-lead', fmt(ui.cycle.done_text, { unit: unitLabel(ui, u, 'acc') })));
          var mb = marksBlock(p, function () { screenDone(p, u); });
          if (mb) body.appendChild(mb);
          // Добор после часа: ещё немного вместе с диктором; прогресс не меняется
          var ex = h('div', 'pl-card pl-extra');
          ex.appendChild(h('div', 'pl-extra-h', ui.cycle.extra_title));
          ex.appendChild(h('div', 'pl-extra-t', ui.cycle.extra_text));
          var exr = h('div', 'pl-extra-row');
          [3, 5, 10].forEach(function (m) {
            exr.appendChild(button('pl-btn pl-btn--sm' + (m === 5 ? ' pl-btn--accent' : ''), fmt(ui.cycle.extra_min, { n: ctx.num(m) }), function () {
              screenTogether(p, u, function () { screenDone(p, u); }, m);
            }));
          });
          ex.appendChild(exr);
          body.appendChild(ex);
          body.appendChild(button('pl-btn pl-btn--pri', ui.cycle.done_btn, screenToday));
          body.appendChild(button('pl-link', ui.today.map_btn, function () { steps[at].gone = true; screenPrayer(p); }));
          if (!mb && !settings().markHint) { body.appendChild(h('p', 'pl-note0 pl-hint', ui.mark.hint)); saveSettings({ markHint: 1 }); }
          app.appendChild(body);
          app.appendChild(foot());
        });
      }
      // Проверка записи: послушать предложение, сверить с текстом, «Верно» / «Не так»
      // Итог сверки записи: сколько предложений сверено и у скольких ответ «Не так»
      function verSum(p) {
        var mine = verifs()[p.id] || {}, nums = Object.keys(mine).filter(function (k) { return +k >= 1 && +k <= nPhr(p); });
        return { k: nums.length, bad: nums.filter(function (k) { return mine[k] !== 'ok'; }).length };
      }
      function setVer(p, i, val) { var all = verifs(); all[p.id] = all[p.id] || {}; if (val) all[p.id][i] = val; else delete all[p.id][i]; if (!Object.keys(all[p.id]).length) delete all[p.id]; keep(K.ver, all); }
      function screenVerify(p, from, to, back, skipped, last) {
        var self = function (l) { return function () { screenVerify(p, from, to, back, skipped, l); }; };
        step('ver:' + p.id + ':' + from, self(last), { ok: alive(p) });
        skipped = skipped || {};
        var v = verifs(), mine = v[p.id] || {};
        var m = to - from + 1, done = 0, i = 0;
        for (var k = from; k <= to; k++) { if (mine[k]) done++; else if (!i && !skipped[k]) i = k; }
        show(function () {
          app.appendChild(topBar(icoButton('close', ui.aria.close, back)));
          app.querySelector('.pl-top .pl-grow').appendChild(h('div', 'pl-top-title', ui.verify.title));
          var body = h('div', 'pl-body pl-body--edit');
          var bar = h('div', 'pl-bar pl-ver-bar'); var fill = h('div', 'pl-bar-fill'); fill.style.width = (100 * done / m).toFixed(1) + '%'; bar.appendChild(fill);
          var vh = h('div', 'pl-ver-top'); vh.appendChild(h('span', 'pl-note0 pl-grow', fmt(ui.verify.count, { k: ctx.num(done), m: ctx.num(m) })));
          if (done) vh.appendChild(button('pl-link', ui.verify.look, function () { screenChecked(function () { screenVerify(p, from, to, back, skipped); }, p); }));
          body.appendChild(vh);
          body.appendChild(bar);
          // Промахнулись — отменяем последний ответ и возвращаемся к этому предложению
          if (last && mine[last]) {
            var ls = h('div', 'pl-ver-last'); ls.appendChild(h('span', 'pl-grow', fmt(mine[last] === 'ok' ? ui.verify.last_ok : ui.verify.last_no, { n: ctx.num(last) })));
            ls.appendChild(button('pl-link', ui.prayer.undo, function () { setVer(p, last, ''); delete skipped[last]; screenVerify(p, from, to, back, skipped); }));
            body.appendChild(ls);
          }
          if (!i) {
            body.appendChild(h('div', 'pl-h2', done === m ? ui.verify.all_done : ui.verify.rest_skipped));
            body.appendChild(h('p', 'pl-note0', ui.verify.thanks));
            body.appendChild(button('pl-btn pl-btn--pri', ui.verify.back, back));
            app.appendChild(body); app.appendChild(foot());
            return;
          }
          body.appendChild(h('div', 'pl-label0 pl-q', fmt(ui.verify.phrase, { n: ctx.num(i) })));
          var lis = button('pl-btn pl-btn--inline', null, function () { listenOnce(p, { from: i, to: i }); });
          lis.appendChild(icon('ear', 20)); lis.appendChild(document.createTextNode(ui.verify.listen));
          body.appendChild(lis);
          var f = phrase(p, i);
          if (f.tl) body.appendChild(h('div', 'pl-sheet-tl', f.tl));
          if (f.th) body.appendChild(thaiNode(f.th, 'pl-sheet-th pl-ver-th'));
          if (f.tr) body.appendChild(thaiNode(f.tr, 'pl-sheet-tr'));
          body.appendChild(h('p', 'pl-note0', ui.verify.q));
          var row = h('div', 'pl-ver-row');
          row.appendChild(button('pl-btn pl-btn--pri', ui.verify.ok, function () { setVer(p, i, 'ok'); screenVerify(p, from, to, back, skipped, i); }));
          row.appendChild(button('pl-btn', ui.verify.no, function () { setVer(p, i, 'no'); steps[at].fn = self(i); screenEdit(p, i, function () { screenVerify(p, from, to, back, skipped, i); }, null, { fixOn: true }); }));
          body.appendChild(row);
          body.appendChild(button('pl-link', ui.verify.skip, function () { skipped[i] = 1; screenVerify(p, from, to, back, skipped); }));
          app.appendChild(body);
          app.appendChild(foot());
          return { cleanup: function () { stopAudio(); } };
        });
      }
      // --- Сверенное: по записям, у длинных — по разделам. only — показать одну запись (пришли из её сверки) ---
      // Длинный список не строим целиком: разделы свёрнуты, пока их не откроют (слабые телефоны)
      function screenChecked(back, only, openKey) {
        var all = verifs(), ps = (only ? [only] : Object.keys(all).map(prayerById)).filter(function (p) { return p && all[p.id] && Object.keys(all[p.id]).length; });
        var again = function (key) { screenChecked(back, only, key || openKey); };
        step('chk:' + (only ? only.id : ''), function () { screenChecked(back, only); });
        if (textWait(ps, again)) return;
        show(function (me) {
          var opened = me.open = me.open || {};
          app.appendChild(topBar(icoButton('back', ui.aria.back, back)));
          var body = h('div', 'pl-body pl-body--marks');
          body.appendChild(h('h2', 'pl-h1', ui.checked.title));
          body.appendChild(h('p', ps.length ? 'pl-note0' : 'pl-lead', ps.length ? ui.checked.lead : ui.checked.empty));
          ps.forEach(function (p) {
            var mine = all[p.id], nums = Object.keys(mine).map(Number).filter(function (i) { return i >= 1 && i <= nPhr(p); }).sort(function (a, b) { return a - b; });
            var hd = h('div', 'pl-marks-h'); hd.appendChild(h('span', 'pl-grow', titleOf(p))); hd.appendChild(h('span', '', ctx.num(nums.length))); body.appendChild(hd);
            var S = sectionsOf(p, L);
            if (!S || nums.length <= 20) { var few = h('div', 'pl-chk-list'); nums.forEach(function (i) { few.appendChild(row(p, i, mine[i], '')); }); body.appendChild(few); return; }
            var secs = h('div', 'pl-chk-list'); body.appendChild(secs);
            S.forEach(function (s, k) {
              var part = nums.filter(function (i) { return i >= s.from && i <= s.to; }), key = p.id + ':' + k;
              if (!part.length) return;
              var bad = part.filter(function (i) { return mine[i] !== 'ok'; }).length;
              var b = button('pl-chk-sec', null, function () { if (box.firstChild) { clear(box); b.setAttribute('aria-expanded', 'false'); opened[key] = 0; } else fill(); });
              b.appendChild(h('span', 'pl-grow', s.title)); if (bad) b.appendChild(h('span', 'pl-chk-no', fmt(ui.checked.bad, { n: ctx.num(bad) }))); b.appendChild(h('span', '', ctx.num(part.length))); b.appendChild(icon('chev', 18));
              var box = h('div', 'pl-chk-list');
              function fill() { opened[key] = 1; part.forEach(function (i) { box.appendChild(row(p, i, mine[i], key)); }); b.setAttribute('aria-expanded', 'true'); }
              b.setAttribute('aria-expanded', 'false'); secs.appendChild(b); secs.appendChild(box);
              if (openKey === key || opened[key]) fill();
            });
          });
          function row(p, i, v, key) {
            var f = phrase(p, i), b = button('pl-chk-r', null, function () { sheet(p, i, v, key); });
            b.appendChild(h('span', 'pl-row-n', ctx.num(i)));
            b.appendChild(f.th ? thaiNode(f.th, 'pl-grow pl-chk-th') : h('span', 'pl-grow pl-chk-tr', f.tr || fmt(ui.unit.phrase_cap, { n: i })));
            b.appendChild(h('span', v === 'ok' ? 'pl-chk-ok' : 'pl-chk-no', v === 'ok' ? ui.checked.ok : ui.checked.no));
            b.appendChild(icon('chev', 16)); return b;
          }
          // Лист предложения: прослушать, поменять ответ, убрать из сверенных
          function sheet(p, i, v, key) {
            var wrap = h('div', 'pl-modal'), sc = button('pl-scrim', null, close); sc.setAttribute('aria-label', ui.aria.close); wrap.appendChild(sc);
            var sh = h('div', 'pl-sheet pl-sheet--line'); sh.setAttribute('role', 'dialog'); sh.appendChild(h('span', 'pl-grab')); dragClose(sh, close);
            function close() { stopAudio(); closeSheet(wrap); }
            function set(nv) { close(); setVer(p, i, nv); again(key); toast(fmt(nv === 'ok' ? ui.verify.last_ok : nv ? ui.verify.last_no : ui.checked.removed, { n: ctx.num(i) }), function () { setVer(p, i, v); again(key); }); }
            var f = phrase(p, i);
            sh.appendChild(h('div', 'pl-kicker2', fmt(ui.unit.phrase_cap, { n: ctx.num(i) }) + ' · ' + (v === 'ok' ? ui.checked.ok : ui.checked.no)));
            if (f.th) sh.appendChild(thaiNode(f.th, 'pl-sheet-th')); if (f.tr) sh.appendChild(thaiNode(f.tr, 'pl-sheet-tr'));
            var lis = button('pl-btn pl-btn--inline', null, function () { listenOnce(p, { from: i, to: i }); }); lis.appendChild(icon('ear', 20)); lis.appendChild(document.createTextNode(ui.verify.listen)); sh.appendChild(lis);
            // Найденная ошибка записана отдельно — ведём к ней, чтобы ответ «верно» ей не противоречил
            if (fixOf(p, i)) sh.appendChild(button('pl-btn', ui.checked.open_fix, function () { close(); screenEdit(p, i, function () { again(key); }, null, { fixOn: true }); }));
            else if (v === 'ok') sh.appendChild(button('pl-btn', ui.checked.to_no, function () { close(); setVer(p, i, 'no'); screenEdit(p, i, function () { again(key); }, null, { fixOn: true }); }));
            else sh.appendChild(button('pl-btn', ui.checked.to_ok, function () { set('ok'); }));
            sh.appendChild(button('pl-link pl-link--left', ui.checked.remove, function () { set(''); }));
            wrap.appendChild(sh); openSheet(wrap, 'chk:' + p.id + i, function () { sheet(p, i, (verifs()[p.id] || {})[i] || v, key); });
          }
          app.appendChild(body); app.appendChild(foot());
          return { cleanup: function () { stopAudio(); } };
        });
      }
      // --- Все отметки: непросмотренные и найденные ошибки, из любой записи ---
      function screenMarks(back) {
        step('marks', function () { screenMarks(back); });
        var again = function () { screenMarks(back); };
        var used = {}; liveMarks().forEach(function (m) { used[m.pid] = 1; }); foundFixes().forEach(function (x) { used[x.p.id] = 1; });
        if (textWait(Object.keys(used).map(prayerById), again)) return;
        show(function () {
          app.appendChild(topBar(icoButton('back', ui.aria.back, back)));
          var body = h('div', 'pl-body pl-body--marks');
          body.appendChild(h('h2', 'pl-h1', ui.marks.title));
          var ms = liveMarks().reverse(), fs = foundFixes();
          function group(title, n) { var g = h('div', 'pl-marks-h'); g.appendChild(h('span', 'pl-grow', title)); g.appendChild(h('span', '', ctx.num(n))); body.appendChild(g); }
          function row(p, i, m, sub, open) {
            var f = phrase(p, i), b = button('pl-marks-r', null, open), g = h('span', 'pl-grow');
            b.appendChild(h('span', 'pl-row-n', ctx.num(i)));
            var seen = !m;
            [['th', f.th, 'pl-marks-th'], ['tr', f.tr, 'pl-marks-tr'], ['tl', m && m.line === 'tl' ? f.tl : '', 'pl-marks-tr']].forEach(function (x) {
              if (!x[1]) return;
              var n = thaiNode(x[1], x[2]);
              if (m && x[0] === m.line && showMark(n, m)) seen = true;
              g.appendChild(n);
            });
            if (!seen) { var ws = h('div', 'pl-marks-was', ui.marks.was + ' '); ws.appendChild(h('span', 'pl-nb pl-mark', m.word)); g.appendChild(ws); }
            g.appendChild(h('div', 'pl-note0', titleOf(p) + (sub ? ' · ' + sub : '')));
            b.appendChild(g); b.appendChild(icon('chev', 18));
            body.appendChild(b);
          }
          if (!ms.length && !fs.length) body.appendChild(h('p', 'pl-lead', ui.marks.empty));
          if (ms.length) {
            body.appendChild(h('p', 'pl-note0', ui.marks.lead));
            group(ui.marks.fresh, ms.length);
            ms.forEach(function (m) { var p = prayerById(m.pid); row(p, m.i, m, dateText(m.at), function () { screenTriage([m], 0, again); }); });
          }
          if (fs.length) {
            group(ui.marks.found, fs.length);
            fs.forEach(function (x) {
              var w = x.f.tradition ? ui.marks.kinds[2] : (x.f.changed || []).length ? ui.marks.kinds[0] : x.f.audio !== null && x.f.audio !== undefined ? ui.marks.kinds[1] : ui.marks.kinds[3];
              row(x.p, x.i, null, w + ', ' + (x.f.sent ? ui.marks.sent : ui.marks.unsent), function () { screenEdit(x.p, x.i, again, null, { fixOn: !x.f.sent }); });
            });
          }
          app.appendChild(body);
          wrapMarks(body);
          app.appendChild(foot());
        });
      }
      // Блок «N отметок» после занятия
      function marksBlock(p, back) {
        var mine = marks().filter(function (x) { return x.pid === p.id; });
        if (!mine.length) return null;
        var b = h('div', 'pl-card pl-marks');
        var hd = h('div', 'pl-fix-h'); hd.appendChild(flagIcon(18)); hd.appendChild(document.createTextNode(ctx.num(mine.length) + ' ' + plural(mine.length, ui.mark.forms)));
        b.appendChild(hd);
        b.appendChild(h('div', 'pl-note0', ui.mark.done_text));
        var r = h('div', 'pl-extra-row');
        r.appendChild(button('pl-btn pl-btn--sm pl-btn--accent', ui.mark.look, function () { screenTriage(mine, 0, back); }));
        r.appendChild(button('pl-btn pl-btn--sm', ui.mark.later, function () { b.parentNode.removeChild(b); }));
        b.appendChild(r);
        return b;
      }
      // Разбор отметок: звук предложения, слово подсвечено, «Что не так?»
      function screenTriage(list, idx, back) {
        list = list.filter(function (m) { var q = prayerById(m.pid); return q && m.i <= nPhr(q); });
        if (idx >= list.length) { back(); return; }
        var m = list[idx], p = prayerById(m.pid), i = m.i;
        step('tri', function () { screenTriage(list, idx, back); }, { ok: function () { return marks().some(function (x) { return x.pid === m.pid && x.i === m.i && x.line === m.line && x.word === m.word && x.o === m.o; }); } });
        function drop() { keep(K.mark, marks().filter(function (x) { return !(x.pid === m.pid && x.i === m.i && x.line === m.line && x.word === m.word && x.o === m.o); })); }
        function next() { drop(); screenTriage(list, idx + 1, back); }
        show(function () {
          app.appendChild(topBar(icoButton('close', ui.aria.close, back)));
          app.querySelector('.pl-top .pl-grow').appendChild(h('div', 'pl-top-title', list.length > 1 ? fmt(ui.mark.title, { n: ctx.num(idx + 1), m: ctx.num(list.length) }) : titleOf(p) + ' · ' + ctx.num(i)));
          var body = h('div', 'pl-body pl-body--edit');
          var lis = button('pl-btn pl-btn--inline', null, function () { listenOnce(p, { from: i, to: i }); });
          lis.appendChild(icon('ear', 20)); lis.appendChild(document.createTextNode(fmt(ui.mark.listen, { n: ctx.num(i) })));
          body.appendChild(lis);
          var f = phrase(p, i);
          var seen = false;
          [['tl', f.tl, 'pl-sheet-tl'], ['th', f.th, 'pl-sheet-th'], ['tr', f.tr, 'pl-sheet-tr']].forEach(function (x) {
            if (!x[1]) return;
            var n = thaiNode(x[1], x[2]);
            if (x[0] === m.line && showMark(n, m)) seen = true;
            body.appendChild(n);
          });
          if (!seen) { var ws = h('div', 'pl-marks-was', ui.marks.was + ' '); ws.appendChild(h('span', 'pl-nb pl-mark', m.word)); body.appendChild(ws); }
          body.appendChild(h('div', 'pl-label0 pl-q', ui.mark.q));
          var opts = h('div', 'pl-opts');
          function opt(k, fn) { var b = button('pl-opt-row', null, fn); b.appendChild(h('b', '', ui.mark.opts[k][0])); b.appendChild(h('span', 'pl-note0', ui.mark.opts[k][1])); opts.appendChild(b); }
          // Отметка уходит, только если исправление сохранено; закрыли без изменений — вернёмся к ней же
          function toEdit(audioFocus) {
            var state = function () { return JSON.stringify([fixOf(p, i), (edits()[p.id] || {})[i] || null]); }, before = state();
            screenEdit(p, i, function () { if (state() !== before) next(); else screenTriage(list, idx, back); }, null, { fixOn: true, audioFocus: audioFocus, left: function () { if (state() !== before) next(); } });
          }
          opt(0, function () { toEdit(false); });
          opt(1, function () { toEdit(true); });
          opt(2, function () {
            var prev = fixOf(p, i) || { audio: null, note: '', changed: [], base: { th: (p.phrases[i - 1] || {}).pali_phonetic_thai || '', tr: (p.phrases[i - 1] || {}).pali_phonetic_cyrillic || '', tl: (p.phrases[i - 1] || {})[TLK] || '' }, ver: String(ctx.data.version || ''), at: new Date().toISOString().slice(0, 10) };
            prev.tradition = true; prev.sent = false; prev.note = prev.note || (ui.mark.trad_note + ' ' + m.word);
            setFix(p, i, prev); next();
          });
          opt(3, next);
          body.appendChild(opts);
          app.appendChild(body);
          wrapMarks(body);
          app.appendChild(foot());
          return { cleanup: function () { stopAudio(); } };
        });
      }

      // --- О записи из цикла: сейчас (шаг N из M, раздел), прогресс полосой — длина экрана не зависит от длины записи ---
      function stepWhere(p, u) {
        var list = unitsOf(p, L), n = 0;
        list.forEach(function (x, i) { if (x.id === u.id) n = i + 1; });
        return { n: n || 1, m: list.length, list: list };
      }
      // ⏮ / ⏭ — черта и залитый треугольник, как на доске 74a
      function skipIcon(d) {
        var e = svg('svg', { width: 30, height: 30, viewBox: '0 0 24 24', 'aria-hidden': 'true' });
        e.appendChild(svg('path', { d: d < 0 ? 'M6 5v14' : 'M18 5v14', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', fill: 'none' }));
        e.appendChild(svg('path', { d: d < 0 ? 'M19 5L9 12l10 7z' : 'M5 5l10 7-10 7z', fill: 'currentColor' }));
        return e;
      }
      // Цикл закончен, но части пропускали кнопкой ⏭ — не засчитан, шаг остаётся в учёбе
      function screenPartial(p, u, len) {
        step('flow', function () { screenPartial(live(p), u, len); }, { ok: alive(p) });
        show(function () {
          app.appendChild(topBar(icoButton('close', ui.aria.close, screenToday)));
          var body = h('div', 'pl-body pl-body--center');
          body.appendChild(h('div', 'pl-h1', ui.cycle.partial_title));
          body.appendChild(h('p', 'pl-lead', fmt(ui.cycle.partial_text, { unit: unitLabel(ui, u, '') })));
          var mb = marksBlock(p, function () { screenPartial(p, u, len); });
          if (mb) body.appendChild(mb);
          else if (!settings().markHint) { body.appendChild(h('p', 'pl-note0 pl-hint', ui.mark.hint)); saveSettings({ markHint: 1 }); }
          body.appendChild(button('pl-btn pl-btn--pri', ui.cycle.partial_again, function () {
            var prog = startCycle(progOf(p), u.id);
            saveProg(p, prog);
            var cy2 = newCycle(p.id, u.id, len);
            keep(K.cyc, cy2);
            screenCycle(p, u, cy2, true);
          }));
          body.appendChild(button('pl-link', ui.today.map_btn, function () { steps[at].gone = true; screenPrayer(p); }));
          app.appendChild(body);
          app.appendChild(foot());
        });
      }
      // --- Весь текст: все предложения подряд, без звука — сверять, пока слушаешь запись себя ---
      function fullLink(p, back) {
        var b = button('pl-link pl-link--full', null, function () { screenFull(p, back); });
        b.appendChild(icon('list', 18));
        b.appendChild(document.createTextNode(ui.full.open));
        return b;
      }
      // «Весь текст» у предложения без текста: сверяемся на слух
      function earButton(p, i) {
        var b = button('pl-ico pl-full-ear', null, function (e) { if (e) e.stopPropagation(); listenOnce(p, { from: i, to: i }); });
        b.setAttribute('aria-label', ui.prayer.listen); b.appendChild(icon('ear', 20)); return b;
      }
      function clear(e) { while (e.firstChild) e.removeChild(e.firstChild); }
      function screenFull(p, back) {
        var top0 = 0, hs = null;
        step('full:' + p.id, function () { screenFull(live(p), back); }, { ok: alive(p) });
        if (textWait([p], function () { screenFull(p, back); })) return;
        show(function (S) {
          if (S.ret && S.top) { top0 = S.top; hs = S.hs; }
          var top = topBar(icoButton('back', ui.aria.back, back));
          top.querySelector('.pl-grow').appendChild(h('div', 'pl-top-title', ui.full.title));
          app.appendChild(top);
          var body = h('div', 'pl-body pl-body--full');
          // Пояснение: значки — те же, что у предложения и у стрелки в списке
          var how = h('div', 'pl-full-how'), hr = h('div', 'pl-full-how-r');
          how.appendChild(h('div', '', anyText(p) ? ui.full.how[0] : ui.full.how_bare));
          [['again', ui.full.how[1]], ['link', ui.full.how[2]]].forEach(function (x) { var s = h('span', 'pl-full-how-i'); s.appendChild(icon(x[0], 16)); s.appendChild(document.createTextNode(x[1])); hr.appendChild(s); });
          how.appendChild(hr); body.appendChild(how);
          var secs = sectionsOf(p, L), list = h('div', 'pl-full'), units = unitsOf(p, L), prog = progOf(p);
          var bar = h('div', 'pl-rep-bar'); bar.setAttribute('role', 'status');
          function paintRep() {
            var n = plan(units, prog, today()).rep.length; bar.hidden = !n; clear(bar); if (!n) return;
            var t = h('span', 'pl-rep-t'); t.appendChild(icon('again', 18)); t.appendChild(document.createTextNode(ui.filter.again + ': ' + ctx.num(n))); bar.appendChild(t);
            bar.appendChild(button('pl-btn pl-btn--pri pl-btn--sm', ui.full.look, function () { screenPrayer(p, null, { f: 'again', back: function () { screenFull(p, back); } }); }));
          }
          function mark(el, id) {
            el.setAttribute('role', 'button'); el.tabIndex = 0;
            function paint() { el.setAttribute('aria-pressed', String(kindOf(prog, id) === 'again')); }
            el.addEventListener('click', function () {
              prog = kindOf(prog, id) === 'again' ? unmarkAgain(prog, id) : markAgain(prog, id); saveProg(p, prog); paint(); paintRep();
              if (navigator.vibrate) { try { navigator.vibrate(12); } catch (e) { /* нет */ } }
            });
            el.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } });
            paint();
          }
          // Строим только то, что рядом с экраном: текст поделён на части по 12 предложений. У остальных — место
          // примерной высоты, поэтому полоса прокрутки сразу во всю длину и можно попасть в любое место
          var PART = 12, parts = [], perLetter = 300 / Math.max(250, (app.clientWidth || 390) - 30);
          function size(from, to) { for (var n = 0, i = from; i <= to; i++) { var f = p.phrases[i - 1]; n += 110 + (String(f.pali_phonetic_thai || '').length + String(f.pali_phonetic_cyrillic || '').length + String(f[TLK] || '').length) * perLetter; } return Math.round(n); }
          for (var s = 1; s <= p.phrases.length; s += PART) {
            var part = { from: s, to: Math.min(p.phrases.length, s + PART - 1), el: h('div', 'pl-full-part'), done: false };
            part.el.style.height = (hs && hs[parts.length] || size(part.from, part.to)) + 'px';
            parts.push(part); list.appendChild(part.el);
          }
          function build(b) {
            b.done = true; b.el.style.height = '';
            for (var i = b.from; i <= b.to; i++) {
              if (secs) secs.forEach(function (x, k) { if (x.from === i) b.el.appendChild(h('div', 'pl-full-sec', ctx.num(k + 1) + ' · ' + (x.title || (x.from + '–' + x.to)))); });
              var f = phrase(p, i), it = h('div', 'pl-full-it');
              it.appendChild(h('div', 'pl-full-n', ctx.num(i)));
              var tx = h('div', 'pl-grow');
              if (f.tl) tx.appendChild(h('div', 'pl-full-tl', f.tl));
              if (f.th) tx.appendChild(thaiNode(f.th, 'pl-full-th'));
              if (f.tr) tx.appendChild(thaiNode(f.tr, 'pl-full-tr'));
              if (!f.th && !f.tr) tx.appendChild(h('div', 'pl-full-tl', fmt(ui.unit.phrase_cap, { n: ctx.num(i) })));
              tx.appendChild(h('div', 'pl-full-tag', ui.filter.again));
              it.appendChild(tx); if (bare(p, i)) it.appendChild(earButton(p, i)); var ic = h('span', 'pl-full-ic'); ic.appendChild(icon('again', 16)); it.appendChild(ic);
              mark(it, 'p' + i); b.el.appendChild(it);
              if (i < p.phrases.length) {
                var j = h('div', 'pl-full-j'); j.appendChild(h('span', 'pl-full-jl'));
                var jt = h('span', 'pl-full-jt'); jt.appendChild(icon('link', 15)); jt.appendChild(document.createTextNode(ctx.num(i) + ' → ' + ctx.num(i + 1))); j.setAttribute('aria-label', fmt(ui.unit.pair_cap, { a: ctx.num(i), b: ctx.num(i + 1) })); jt.appendChild(h('span', 'pl-full-jr', ' · ' + ui.filter.again.toLowerCase())); j.appendChild(jt);
                j.appendChild(h('span', 'pl-full-jl')); mark(j, 'j' + i + '-' + (i + 1)); b.el.appendChild(j);
              }
            }
          }
          // Часть выше экрана построилась и стала другой высоты — сдвигаем прокрутку, чтобы текст не прыгнул
          function fill() {
            var top = body.scrollTop, end = top + body.clientHeight, base = Math.round(list.getBoundingClientRect().top - body.getBoundingClientRect().top + top);
            for (var k = 0, y = base; k < parts.length; k++) {
              var b = parts[k], was = b.el.offsetHeight;
              if (!b.done && y + was > top - 700 && y < end + 900) {
                build(b);
                var now = b.el.offsetHeight;
                if (y + was <= top) { top += now - was; end += now - was; body.scrollTop = top; }
                was = now;
              }
              y += was;
              if (y > end + 900) break;
            }
          }
          var ticking = false;
          body.addEventListener('scroll', function () { if (ticking) return; ticking = true; requestAnimationFrame(function () { ticking = false; if (body.isConnected !== false) fill(); }); }, { passive: true });
          body.appendChild(list);
          app.appendChild(body);
          paintRep(); app.appendChild(bar);
          app.appendChild(foot());
          S.measure = function () { return parts.map(function (b) { return b.el.offsetHeight; }); };
          if (top0) body.scrollTop = top0;
          fill();
        });
      }
      // Запись выучена: вместо шага «вся запись» — как проверить себя целиком
      // --- 5–6. Проверка и её итог ---
      function screenCheck(p, u, back) {
        step('flow', function () { screenCheck(live(p), u, back); }, { ok: function () { return !!prayerById(p.id) && kindOf(progOf(p), u.id) === 'check'; } });
        if (textWait([p], function () { screenCheck(p, u, back); })) return;
        show(function () {
          app.appendChild(topBar(icoButton('close', ui.aria.close, back || screenToday)));
          var body = h('div', 'pl-body pl-body--check');
          var k = h('div', 'pl-kicker2');
          k.appendChild(titleNode(p, 'pl-inline-th'));
          k.appendChild(document.createTextNode(' · ' + unitLabel(ui, u, '')));
          body.appendChild(k);
          body.appendChild(h('div', 'pl-h1', ui.check.title));
          var what = u.kind === 'phrase' ? unitLabel(ui, u, 'cap') : fmt(ui.check.what_range, { a: ctx.num(u.from), b: ctx.num(u.to) });
          body.appendChild(h('p', 'pl-lead', fmt(u.kind === 'phrase' ? (unitHasText(p, u) ? ui.check.text_one : ui.check.bare_one) : (unitHasText(p, u) ? ui.check.text : ui.check.bare), { what: what })));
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
            keep(K.cur, p.id);
            screenCheckDone(p, u, ok);
          }
        });
      }
      function screenCheckDone(p, u, ok) {
        step('flow', function () { screenCheckDone(live(p), u, ok); }, { ok: alive(p) });
        show(function () {
          var snd = null;
          app.appendChild(topBar(icoButton('close', ui.aria.close, screenToday)));
          var body = h('div', 'pl-body pl-body--check');
          var st = h('div', ok ? 'pl-status pl-status--ok' : 'pl-status');
          st.appendChild(h('span', 'pl-status-dot'));
          st.appendChild(document.createTextNode(ok ? fmt(u.kind === 'pair' ? ui.check.learned : ui.check.learned_m, { unit: unitLabel(ui, u, 'cap') }) : fmt(ui.check.again, { unit: unitLabel(ui, u, 'cap') })));
          body.appendChild(st);
          if (unitHasText(p, u)) {
            body.appendChild(h('div', 'pl-kicker2', ui.check.compare));
            body.appendChild(unitTexts(p, u, 'pl-texts--left pl-texts--small', true));
          }
          var lis = button('pl-btn pl-btn--inline', null, function () {
            var go = function () { play(snd, false, null); };
            if (snd) go();
            else { var at = screenNo; buildSound(p, u).then(function (s) { if (at !== screenNo || dead) return; snd = s.voice; go(); }, function () { if (at === screenNo && !dead) noSound(p); }); }
          });
          lis.appendChild(icon('ear', 20));
          lis.appendChild(document.createTextNode(ui.prayer.listen));
          body.appendChild(lis);
          body.appendChild(h('div', 'pl-grow'));
          var pl = plan(unitsOf(p, L), progOf(p), today());
          var nextU = ok ? (pl.cycle || pl.next) : u;
          if (nextU) {
            body.appendChild(h('div', 'pl-q', fmt(ui.check.next, { unit: unitLabel(ui, nextU, '') })));
            body.appendChild(button('pl-btn pl-btn--pri pl-btn--big', ui.check.now, function () { screenStart(p, nextU); }));
          }
          body.appendChild(button('pl-btn pl-btn--ghost', ui.check.later, screenToday));
          body.appendChild(button('pl-link', ui.today.map_btn, function () { steps[at].gone = true; screenPrayer(p); }));
          app.appendChild(body);
          app.appendChild(foot());
          return { cleanup: function () { stopAudio(); } };
        });
      }


      // --- 2. Запись: сама карта (с разделами — сначала список разделов, затем раздел) ---
      function screenPrayer(p, sheetFor, extra) {
        extra = extra || {};
        if (!hasText(p)) step('map:' + p.id, function () { screenPrayer(live(p), sheetFor, extra); }, { ok: alive(p) });
        if (textWait([p], function () { steps[at].gone = true; screenPrayer(p, sheetFor, extra); })) return;
        if (extra.f) return screenFilter(p, sheetFor, extra);
        var secs = sectionsOf(p, L);
        var secIdx = null;
        if (secs) {
          if (sheetFor) secs.forEach(function (x, k) { if (x.from <= sheetFor && sheetFor <= x.to) secIdx = k; });
          if (typeof extra.sec === 'number') secIdx = extra.sec;
          if (secIdx === null) return screenSections(p, extra);
        }
        step('map:' + p.id + (secs ? ':' + secIdx : ''), function () { screenPrayer(live(p), null, { sec: secs ? secIdx : undefined, jump: extra.jump, all: extra.all }); }, { ok: alive(p), focus: sheetFor });
        show(function (S) {
          if (S.ret && S.all) extra.all = true; // раскрытое начало списка остаётся раскрытым
          S.all = extra.all;
          var list = unitsOf(p, L);
          var prog = progOf(p);
          var pl = plan(list, prog, today());
          var target = pl.cycle || pl.next;
          var vb = isOwn(p) ? null : button('pl-link pl-link--strong pl-link--ver', null, function () { screenVerify(p, from, to, function () { screenPrayer(p, null, { sec: secIdx === null ? undefined : secIdx }); }); });
          if (vb) { vb.appendChild(icon('verify', 18)); vb.appendChild(document.createTextNode(ui.verify.btn)); }
          app.appendChild(topBar(icoButton('back', ui.aria.back, function () { if (secs) screenSections(p); else wayBack(); }), vb));
          var body = h('div', 'pl-body pl-body--map');
          var head = h('div', 'pl-map-head');
          var from = 1, to = p.phrases.length;
          if (secs) {
            from = secs[secIdx].from; to = secs[secIdx].to;
            head.appendChild(h('div', 'pl-map-sub', titleOf(p)));
            head.appendChild(h('div', 'pl-map-title pl-title-ru', ctx.num(secIdx + 1) + ' · ' + (secs[secIdx].title || (from + '–' + to))));
            if (secs[secIdx].about) head.appendChild(moreLink(secs[secIdx].about, secKicker(secs, secIdx), function () { sectionSheet(p, secs, secIdx); }));
            else head.appendChild(h('div', 'pl-map-sub', phrCount(to - from + 1)));
          } else {
            head.appendChild(titleNode(p, 'pl-map-title'));
            if (aboutOf(p)) head.appendChild(aboutLink(p));
            else head.appendChild(h('div', 'pl-map-sub', phrCount(to - from + 1) + ' · ' + fmt(anyText(p) ? ui.prayer.source : ui.prayer.source_voice, { name: p.author.source_audio })));
          }
          body.appendChild(head);
          // Длинный выученный участок в начале раздела сворачивается
          var lead = from;
          while (lead <= to && stateOf(prog, 'p' + lead) === 'learned' && !(lead > 1 && kindOf(prog, 'j' + (lead - 1) + '-' + lead) === 'again')) lead++;
          var hideTo = secs && !extra.all && lead - from > 3 && !(sheetFor && sheetFor < lead) ? lead - 1 : from - 1;
          if (hideTo >= from) {
            var fold = button('pl-fold', fmt(ui.prayer.folded, { a: ctx.num(from), b: ctx.num(hideTo) }), function () { screenPrayer(p, null, { sec: secIdx, all: true }); });
            body.appendChild(fold);
          }
          if (!secs) body.appendChild(filterBar(p, list, prog, ''));
          var map = h('div', 'pl-map' + (hasTl(p) ? ' pl-map--tl' : ''));
          var back = { sec: secIdx === null ? undefined : secIdx, all: extra.all };
          // Связка i–(i+1): отдельная строка между предложениями; на стыке разделов — с меткой, в обоих разделах
          function pairRow(i, seam) {
            var jid = 'j' + i + '-' + (i + 1);
            var jnow = target && target.id === jid;
            var js = rowState(prog, jid, jnow);
            var pr = h('div', 'pl-prow pl-prow--' + stepClass(js, jnow) + (seam ? ' pl-prow--seam' : ''));
            pr.setAttribute('data-j', String(i));
            pr.appendChild(knowToggle(p, list, jid, i, i + 1, js, jnow, back));
            var pm = button('pl-prow-main', null, function () { pairSheet(p, i, back); });
            // Связка впереди — звенья разомкнуты; пройдена или учим сейчас — сомкнуты
            pm.appendChild(icon(js === 'new' && !jnow ? 'link_open' : 'link', 16));
            pm.appendChild(h('span', 'pl-prow-t', fmt(ui.unit.pair, { a: ctx.num(i), b: ctx.num(i + 1) })));
            if (seam) pm.appendChild(h('span', 'pl-prow-seam', ui.prayer.seam));
            pm.appendChild(h('span', 'pl-prow-line'));
            pr.appendChild(pm);
            return pr;
          }
          if (secs && from > 1 && hideTo < from) map.appendChild(pairRow(from - 1, true));
          for (var i = hideTo + 1; i <= to; i++) {
            (function (i) {
              var now = target && target.kind === 'phrase' && target.from === i;
              var st = rowState(prog, 'p' + i, now);
              var row = h('div', 'pl-row pl-row--' + stepClass(st, now));
              row.setAttribute('data-n', String(i));
              row.appendChild(knowToggle(p, list, 'p' + i, i, i, st, now, back));
              var main = button('pl-row-main', null, function () { screenPrayer(p, i, back); });
              main.appendChild(h('span', 'pl-row-n', ctx.num(i)));
              var tx = h('div', 'pl-grow');
              var f = phrase(p, i);
              if (f.tl) tx.appendChild(h('div', 'pl-row-tl', f.tl));
              if (f.th || f.tr) {
                if (f.th) tx.appendChild(f.vary ? thaiNode(f.th, 'pl-row-th', f.vary.th) : h('div', 'pl-row-th', f.th));
                if (f.tr) tx.appendChild(f.vary ? thaiNode(f.tr, 'pl-row-tr', f.vary.cy) : h('div', f.th ? 'pl-row-tr' : 'pl-row-th pl-row-th--plain', f.tr));
                if (f.vary) tx.appendChild(h('div', 'pl-vary-note', f.vary.note));
              } else tx.appendChild(h('div', 'pl-row-th pl-row-th--plain', fmt(ui.unit.phrase_cap, { n: ctx.num(i) })));
              main.appendChild(tx);
              main.appendChild(icon('chev', 18));
              row.appendChild(main);
              map.appendChild(row);
              // Связка i–(i+1): отдельная строка между предложениями
              if (i < to) map.appendChild(pairRow(i, false));
              else if (secs && i < p.phrases.length) map.appendChild(pairRow(i, true));
            })(i);
          }
          // Весь раздел свёрнут — связка на стыке со следующим всё равно видна
          if (secs && hideTo >= to && to < p.phrases.length) map.appendChild(pairRow(to, true));
          body.appendChild(map);
          var footRow = h('div', 'pl-map-foot');
          var nl = 0; for (var q = 1; q <= p.phrases.length; q++) if (stateOf(prog, 'p' + q) === 'learned') nl++;
          if (secs) footRow.appendChild(h('span', '', learnedLine(nl, p.phrases.length)));
          if (pl.checks.length) footRow.appendChild(button('pl-link pl-map-due', ui.today.check_btn + ' →', function () { screenCheck(p, pl.checks[0].unit, function () { screenPrayer(p, null, { sec: secIdx === null ? undefined : secIdx, all: extra.all }); }); }));
          body.appendChild(footRow);
          body.appendChild(fullLink(p, function () { screenPrayer(p, null, { sec: secIdx === null ? undefined : secIdx, all: extra.all }); }));
          app.appendChild(body);
          app.appendChild(foot());
          var focusN = sheetFor || (extra.jump && target ? target.from : null);
          if (focusN) { var el = map.querySelector('[data-n="' + focusN + '"]'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' }); }
          if (sheetFor && !extra.noSheet) lineSheet(p, sheetFor, secIdx);
          if (extra.toast) toast(extra.toast, extra.undo);
        });
      }
      // --- 2а. Длинная запись: список разделов ---
      function screenSections(p, extra) {
        step('sec:' + p.id, function () { screenSections(live(p)); }, { ok: alive(p) });
        var secs = sectionsOf(p, L);
        show(function () {
          var list = unitsOf(p, L);
          var prog = progOf(p);
          var pl = plan(list, prog, today());
          var target = pl.cycle || pl.next;
          app.appendChild(topBar(icoButton('back', ui.aria.back, wayBack)));
          var body = h('div', 'pl-body pl-body--map');
          var head = h('div', 'pl-map-head');
          head.appendChild(titleNode(p, 'pl-map-title'));
          if (aboutOf(p)) head.appendChild(aboutLink(p));
          else head.appendChild(h('div', 'pl-map-sub', ctx.num(secs.length) + ' ' + plural(secs.length, ui.unit.sec_forms) + ' · ' + phrCount(p.phrases.length)));
          body.appendChild(head);
          body.appendChild(filterBar(p, list, prog, ''));
          secs.forEach(function (x, k) {
            var n = x.to - x.from + 1, l = 0;
            for (var i = x.from; i <= x.to; i++) if (stateOf(prog, 'p' + i) === 'learned') l++;
            var cur = target && target.sec === k;
            var row = button('pl-secrow' + (cur ? ' pl-secrow--cur' : l === n && !pl.rep.some(function (u) { return u.sec === k; }) ? ' pl-secrow--ok' : l ? '' : ' pl-secrow--future'), null, function () { screenPrayer(p, null, { sec: k, jump: cur }); });
            row.appendChild(h('span', 'pl-row-num', ctx.num(k + 1)));
            var t = h('div', 'pl-grow');
            t.appendChild(h('div', 'pl-secrow-t', x.title || (x.from + '–' + x.to)));
            var bar = h('div', 'pl-secrow-bar'); var fl = h('div', 'pl-lib-fill'); fl.style.width = (100 * l / n).toFixed(1) + '%'; bar.appendChild(fl);
            var line = h('div', 'pl-secrow-line'); line.appendChild(bar); line.appendChild(h('span', 'pl-secrow-n', fmt(ui.prayer.sec_count, { l: ctx.num(l), n: ctx.num(n) })));
            var rp = pl.rep.filter(function (u) { return u.sec === k; }).length;
            if (rp) { var rb = h('span', 'pl-secrow-rep'); rb.appendChild(icon('again', 14)); rb.appendChild(document.createTextNode(ctx.num(rp))); line.appendChild(rb); }
            t.appendChild(line);
            row.appendChild(t);
            row.appendChild(icon('chev', 18));
            body.appendChild(row);
          });
          body.appendChild(fullLink(p, function () { screenSections(p); }));
          app.appendChild(body);
          app.appendChild(foot());
          if (extra && extra.toast) toast(extra.toast, extra.undo);
        });
      }
      // Плашка внизу на 5 с, по желанию с «Отменить»
      function dropToast() { [].forEach.call(app.querySelectorAll('.pl-toast'), function (t) { t.parentNode.removeChild(t); }); }
      // Всплывающее уведомление — вверху: внизу у нас листы и главные кнопки. Одно на экране: новое заменяет старое.
      // Смахнули вверх — убралось, не дожидаясь срока
      function note(box, text, label, act, ms) {
        dropToast();
        var t = h('div', 'pl-toast'), timer = setTimeout(gone, ms), y0 = 0, dy = 0, t0 = 0, on = false, live = false;
        t.setAttribute('role', 'status');
        t.appendChild(h('span', 'pl-grow', text));
        if (act) t.appendChild(button('pl-toast-b', label, function () { gone(); act(); }));
        function gone() { clearTimeout(timer); window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', end); if (t.parentNode) t.parentNode.removeChild(t); }
        function start(y) { on = true; live = false; y0 = y; dy = 0; t0 = Date.now(); }
        function move(y, ev) {
          if (!on) return;
          dy = Math.min(0, y - y0);
          if (!live && dy > -6) return;
          live = true; clearTimeout(timer); t.classList.add('pl-toast--drag');
          if (ev && ev.cancelable) ev.preventDefault();
          t.style.transform = 'translateY(' + dy + 'px)';
        }
        function end() {
          if (!on) return;
          on = false;
          if (!live) return;
          t.classList.remove('pl-toast--drag');
          // Палец, отпущенный после смахивания, не нажимает «Отменить» и не ставит занятие на паузу
          var eat = function (e) { e.stopPropagation(); e.preventDefault(); };
          t.addEventListener('click', eat, true);
          setTimeout(function () { t.removeEventListener('click', eat, true); }, 0);
          if (dy < -24 || (dy < -10 && -dy / Math.max(1, Date.now() - t0) > 0.4)) { t.style.transform = 'translateY(-160%)'; setTimeout(gone, 180); }
          else { t.style.transform = ''; timer = setTimeout(gone, 2500); }
        }
        function mm(e) { move(e.clientY, e); }
        t.addEventListener('touchstart', function (e) { if (e.touches.length === 1) start(e.touches[0].clientY); }, { passive: true });
        t.addEventListener('touchmove', function (e) { if (e.touches.length === 1) move(e.touches[0].clientY, e); }, { passive: false });
        t.addEventListener('touchend', end);
        t.addEventListener('touchcancel', end);
        t.addEventListener('mousedown', function (e) { if (e.button === 0) start(e.clientY); });
        window.addEventListener('mousemove', mm);
        window.addEventListener('mouseup', end);
        box.appendChild(t);
      }
      function toast(text, undo) { note(app, text, ui.prayer.undo, undo, 5000); }
      // Строка с выделением: подстановка {unit} и **слово** — жирным, цветом текста
      function richText(tag, cls, tpl, vars) {
        var el = h(tag, cls);
        String(tpl).split(/(\{\w+\}|\*\*[^*]+\*\*)/).forEach(function (part) {
          if (!part) return;
          var m = /^\{(\w+)\}$/.exec(part), b = /^\*\*([^*]+)\*\*$/.exec(part);
          if (m && vars && vars[m[1]] !== undefined) el.appendChild(h('b', 'pl-em', String(vars[m[1]])));
          else if (b) el.appendChild(h('b', 'pl-em', b[1]));
          else el.appendChild(document.createTextNode(part));
        });
        return el;
      }
      // Нижние листы: тянуть вниз за лист — закрыть. Палец ведёт лист; отпустили дальше порога или быстро смахнули — закрыт, иначе вернулся.
      // Тянется только с верхнего края прокрутки, поэтому прокрутка и кнопки работают как раньше.
      function dragClose(sh, close) {
        var y0 = 0, x0 = 0, t0 = 0, dy = 0, on = false, live = false, scrim = null;
        function start(x, y, target) {
          if (sh.scrollTop > 0 && !(target && target.classList && target.classList.contains('pl-grab'))) return;
          on = true; live = false; x0 = x; y0 = y; dy = 0; t0 = Date.now();
          scrim = sh.parentNode && sh.parentNode.querySelector('.pl-scrim');
        }
        function move(x, y, ev) {
          if (!on) return;
          var d = y - y0;
          if (!live) {
            if (Math.abs(x - x0) > 10 && Math.abs(x - x0) > Math.abs(d)) { on = false; return; }
            if (d < 8) { if (d < -4) on = false; return; }
            live = true; sh.classList.add('pl-sheet--drag'); if (sh.parentNode) sh.parentNode.classList.add('pl-modal--drag');
          }
          if (ev && ev.cancelable) ev.preventDefault();
          dy = Math.max(0, d - 8);
          sh.style.transform = 'translateY(' + dy + 'px)';
          if (scrim) scrim.style.opacity = String(Math.max(0.2, 1 - dy / (sh.offsetHeight || 400)));
        }
        function end() {
          if (!on) return;
          on = false;
          if (!live) return;
          sh.classList.remove('pl-sheet--drag'); if (sh.parentNode) sh.parentNode.classList.remove('pl-modal--drag');
          var fast = dy > 40 && dy / Math.max(1, Date.now() - t0) > 0.6;
          if (dy > Math.min(140, (sh.offsetHeight || 400) * 0.3) || fast) {
            sh.style.transform = 'translateY(100%)';
            setTimeout(close, 180);
          } else { sh.style.transform = ''; if (scrim) scrim.style.opacity = ''; }
          // Отпущенный после протяжки палец не должен нажать кнопку под собой
          var eat = function (e) { e.stopPropagation(); e.preventDefault(); };
          sh.addEventListener('click', eat, true);
          setTimeout(function () { sh.removeEventListener('click', eat, true); }, 0);
        }
        sh.addEventListener('touchstart', function (e) { if (e.touches.length === 1) start(e.touches[0].clientX, e.touches[0].clientY, e.target); }, { passive: true });
        sh.addEventListener('touchmove', function (e) { if (e.touches.length === 1) move(e.touches[0].clientX, e.touches[0].clientY, e); }, { passive: false });
        sh.addEventListener('touchend', end);
        sh.addEventListener('touchcancel', end);
        sh.addEventListener('mousedown', function (e) { if (e.button === 0) start(e.clientX, e.clientY, e.target); });
        window.addEventListener('mousemove', function (e) { if (on) move(e.clientX, e.clientY, e); });
        window.addEventListener('mouseup', end);
      }
      // --- О записи: описание (своё у каждой записи) + общие сведения ---
      function aboutOf(p) {
        var v = isOwn(p) ? p.prayer.about : p.prayer[L === 'ru' ? 'about_russian' : 'about_thai'];
        return typeof v === 'string' && v.trim() ? v.trim() : '';
      }
      // Строка описания под названием: одна строка и «ещё»
      function moreLink(text, label, open) {
        var b = button('pl-map-about', null, open);
        b.appendChild(h('span', 'pl-map-about-t', text.split('\n')[0]));
        b.appendChild(h('span', 'pl-map-about-more', ui.about.more));
        b.setAttribute('aria-label', label);
        return b;
      }
      function aboutLink(p) { return moreLink(aboutOf(p), ui.about.kicker, function () { aboutSheet(p); }); }
      function factRow(facts, k, v, sub) {
        if (!v) return;
        var r = h('div', 'pl-about-fact'), val = h('div', 'pl-about-v', v);
        if (sub) val.appendChild(h('div', 'pl-about-sub', sub));
        r.appendChild(h('div', 'pl-about-k', k)); r.appendChild(val); facts.appendChild(r);
      }
      // Сведения о записи: свои строки записи, длина, кто читал, чей текст и перевод, откуда (creditRows)
      function aboutFacts(p, u) {
        var facts = h('div', 'pl-about-facts');
        // Из занятия: первой строкой — где мы сейчас (и раздел у длинной записи)
        if (u) {
          var w = stepWhere(p, u), ss = sectionsOf(p, L), sc = ss && typeof u.sec === 'number' ? ss[u.sec] : null;
          factRow(facts, ui.info.now, unitLabel(ui, u, '') + ', ' + fmt(ui.info.step, { n: ctx.num(w.n), m: ctx.num(w.m) }).replace(/ /g, '\u00a0'), sc && sc.title);
          facts.lastChild.classList.add('pl-about-fact--now');
        }
        function fact(k, v) { factRow(facts, k, v); }
        var own = isOwn(p) ? [] : (p.prayer[L === 'ru' ? 'facts_russian' : 'facts_thai'] || []);
        own.forEach(function (f) { fact(f.k, f.v); });
        var secs = sectionsOf(p, L);
        fact(ui.about.len, phrCount(p.phrases.length) + (secs ? ' · ' + ctx.num(secs.length) + ' ' + plural(secs.length, ui.unit.sec_forms) : ''));
        var a = p.author || {}, ru = L === 'ru', pl = ru ? '_russian' : '_thai';
        creditRows([
          { role: 'voice', by: a.source_audio, place: a['place_audio' + pl] },
          { role: 'text', by: anyText(p) ? a.source_pali_phonetic_thai || a.source_pali_thai : '', place: a['place_text' + pl] },
          { role: 'tl', by: hasTl(p) ? a['source_translation' + pl] : '', place: a['place_translation' + pl] }
        ]).forEach(function (r) { factRow(facts, r.roles ? ui.about[r.roles.join('_')] : ui.about.place, r.by, r.place); });
        return facts;
      }
      function aboutSheet(p, u) {
        var orig = p.prayer.name_pali_phonetic_thai;
        infoSheet(ui.about.kicker, titleNode(p, 'pl-about-title'), orig && orig !== titleOf(p) ? thaiNode(orig, 'pl-about-orig') : null, aboutOf(p), aboutFacts(p, u));
      }
      // О разделе: описание, число правил (если они в разделе есть) и длина с номерами предложений
      function secKicker(secs, k) { return fmt(ui.about.sec_kicker, { a: ctx.num(k + 1), n: ctx.num(secs.length) }); }
      function sectionSheet(p, secs, k) {
        var x = secs[k], facts = h('div', 'pl-about-facts'), ch = [];
        factRow(facts, ui.about.rules, x.rules ? ctx.num(x.rules) : '');
        for (var i = x.from; i <= x.to; i++) if (phrase(p, i).vary) ch.push(ctx.num(i));
        var last = ch.pop();
        factRow(facts, ui.vary.fact_k, last ? fmt(ch.length ? ui.vary.fact_many : ui.vary.fact_one, { a: ch.join(', '), b: last }) : '');
        factRow(facts, ui.about.len, phrCount(x.to - x.from + 1) + ', ' + ctx.num(x.from) + '–' + ctx.num(x.to));
        infoSheet(secKicker(secs, k), h('div', 'pl-about-title pl-title-ru', x.title), null, x.about, facts);
      }
      // Варианты меняющегося слова: какое слово в каком сезоне и на какой упосатхе
      function varySheet(i, v) {
        var box = h('div', 'pl-vary-box'), pane = h('div', 'pl-vary-pane'), btns = [];
        function open(k) {
          var t = v.tabs[k];
          btns.forEach(function (b, j) { b.setAttribute('aria-checked', String(j === k)); });
          while (pane.firstChild) pane.removeChild(pane.firstChild);
          if (t.text) t.text.split('\n').forEach(function (x) { pane.appendChild(h('p', 'pl-vary-p', x)); });
          var list = h('div', 'pl-about-facts' + (t.rows.some(function (r) { return r.k.length > 5; }) ? ' pl-vary-wide' : ''));
          t.rows.forEach(function (r) {
            if (r.head) { list.appendChild(h('div', 'pl-vary-h', r.head)); return; }
            var row = h('div', 'pl-about-fact pl-vary-f' + (r.rec ? ' pl-vary-f--rec' : ''));
            if (r.k) row.appendChild(h('div', 'pl-about-k pl-vary-k', r.k));
            var val = h('div', 'pl-about-v');
            if (r.text) val.appendChild(h('div', 'pl-vary-t', r.text));
            else { val.appendChild(thaiNode(r.th, 'pl-vary-th')); var cy = thaiNode(r.cy, 'pl-vary-t'); if (r.rec) cy.appendChild(document.createTextNode(' · ' + ui.vary.rec.replace(/ /g, '\u00a0'))); val.appendChild(cy); }
            if (!r.text && r.th.indexOf(' ') < 0) val.classList.add('pl-vary-v--line');
            row.appendChild(val);
            list.appendChild(row);
          });
          pane.appendChild(list);
        }
        if (v.tabs.length > 1) {
          var seg = h('div', 'pl-seg pl-vary-seg');
          seg.setAttribute('role', 'radiogroup');
          seg.setAttribute('aria-label', ui.vary.season);
          v.tabs.forEach(function (t, k) { var b = button('pl-seg-b', t.name, function () { open(k); }); b.setAttribute('role', 'radio'); btns.push(b); seg.appendChild(b); });
          box.appendChild(seg);
        }
        box.appendChild(pane);
        open(0);
        infoSheet(fmt(ui.vary.kicker, { n: ctx.num(i) }), h('div', 'pl-about-title pl-title-ru', v.title), null, v.lead, box);
      }
      function infoSheet(kicker, title, orig, text, facts) {
        var wrap = h('div', 'pl-modal');
        var scrim = button('pl-scrim', null, function () { close(); });
        scrim.setAttribute('aria-label', ui.aria.close);
        wrap.appendChild(scrim);
        var sh = h('div', 'pl-sheet pl-sheet--about');
        sh.setAttribute('role', 'dialog');
        sh.setAttribute('aria-label', kicker);
        sh.appendChild(h('span', 'pl-grab'));
        dragClose(sh, function () { close(); });
        sh.appendChild(h('div', 'pl-kicker2', kicker));
        sh.appendChild(title);
        if (orig) sh.appendChild(orig);
        text.split(/\n+/).forEach(function (para) { sh.appendChild(h('p', 'pl-about-p', para)); });
        sh.appendChild(facts);
        wrap.appendChild(sh);
        openSheet(wrap, 'info:' + kicker, function () { infoSheet(kicker, title, orig, text, facts); });
        function close() { closeSheet(wrap); }
      }
      // Начатое, но не законченное «доучить» в списке остаётся «доучить», если его не учим прямо сейчас
      function rowState(prog, id, now) { return !now && kindOf(prog, id) === 'again' ? 'again' : stateOf(prog, id); }
      // Состояние шага для карты: learned | again | check | now | new
      function stepClass(st, now) { return st === 'learned' ? 'ok' : st === 'again' ? 'again' : st === 'check' ? 'check' : now ? 'now' : 'new'; }
      function dot(k) { var e = h('span', 'pl-know-c pl-know-c--' + k); if (k === 'again') e.appendChild(icon('again', 14)); return e; }
      // Фильтр: он же объясняет кружки. Кнопок с нулём нет
      var FILTERS = [['learned', 'ok'], ['again', 'again'], ['check', 'check'], ['new', 'new']];
      // Над списком одна строка: сколько выучено, справа «Все ▾» (лист «Что показать») и «Доучить N», если есть что
      function filterBar(p, list, prog, cur, back) {
        var n = { again: 0, check: 0, new: 0, learned: 0 }; list.forEach(function (u) { n[kindOf(prog, u.id)]++; });
        var box = h('div', 'pl-filter pl-filter--v' + (cur ? ' pl-filter--on' : '')); var nl = list.filter(function (u) { return u.kind === 'phrase' && kindOf(prog, u.id) === 'learned'; }).length; box.appendChild(h('span', 'pl-grow pl-filter-l', learnedLine(nl, p.phrases.length).replace(/ (?=.* )/g, '\u00a0')));
        var many = FILTERS.filter(function (x) { return n[x[0]]; }).length > 1;
        function name(k) { return k ? ui.filter[k] : ui.filter.all; }
        function go(k) { screenPrayer(p, null, k ? { f: k, back: back } : {}); }
        var main = cur && cur !== 'again' ? cur : '';
        var mb = button('pl-fchip', null, openList);
        function openList() {
          var wrap = h('div', 'pl-modal'), close = function () { closeSheet(wrap); };
          var sc = button('pl-scrim', null, close); sc.setAttribute('aria-label', ui.aria.close); wrap.appendChild(sc);
          var sh = h('div', 'pl-sheet pl-sheet--line'); sh.setAttribute('role', 'dialog'); sh.appendChild(h('span', 'pl-grab')); dragClose(sh, close);
          sh.appendChild(h('div', 'pl-kicker2', ui.filter.aria));
          [['', '']].concat(FILTERS).forEach(function (x) {
            var c = x[0] ? n[x[0]] : list.length; if (!c) return;
            var r = button('pl-frow', null, function () { close(); go(x[0]); }); r.setAttribute('aria-pressed', String((cur || '') === x[0]));
            r.appendChild(x[1] ? dot(x[1]) : h('span', 'pl-know-c pl-know-c--none')); r.appendChild(h('span', 'pl-grow', name(x[0]))); r.appendChild(h('span', 'pl-fchip-n', ctx.num(c))); sh.appendChild(r);
          });
          wrap.appendChild(sh); openSheet(wrap, 'filter', openList);
        }
        mb.setAttribute('aria-haspopup', 'dialog'); mb.setAttribute('aria-pressed', String(!!main));
        mb.appendChild(h('span', '', name(main)));
        var ch = icon('chev', 15); ch.classList.add('pl-fchip-v'); mb.appendChild(ch); if (many || cur) box.appendChild(mb);
        if (n.again) { var on = cur === 'again', ab = button('pl-fchip', null, function () { go(on ? '' : 'again'); }); ab.setAttribute('aria-pressed', String(cur === 'again')); ab.appendChild(on ? h('span', 'pl-fchip-x', '×') : dot('again')); ab.appendChild(h('span', '', name('again'))); ab.appendChild(h('b', 'pl-fchip-n', ctx.num(n.again))); box.appendChild(ab); }
        return box;
      }
      // Концы связки: последнее слово первого предложения → первое слово второго
      function pairEnds(p, i) {
        var a = phrase(p, i), b = phrase(p, i + 1), k = a.th && b.th ? 'th' : 'tr';
        if (!a[k] || !b[k]) return null;
        var x = a[k].trim().split(/\s+/), y = b[k].trim().split(/\s+/);
        return { cls: k === 'th' ? 'pl-row-th' : 'pl-row-th pl-row-th--plain', t: '… ' + x[x.length - 1] + ' → ' + y[0] + ' …' };
      }
      function screenFilter(p, sheetFor, extra) {
        var list = unitsOf(p, L), prog = progOf(p), secs = sectionsOf(p, L);
        var hit = list.filter(function (u) { return kindOf(prog, u.id) === extra.f; }).sort(function (a, b) { return a.from - b.from || a.to - b.to; });
        if (!hit.length && at >= 0 && steps[baseOf(at)].key === 'filt:' + p.id) steps[baseOf(at)].gone = true; // показывать стало нечего: запись встаёт на место фильтра
        if (!hit.length) return screenPrayer(p, null, { toast: extra.toast, undo: extra.undo });
        step('filt:' + p.id, function () { screenPrayer(live(p), null, { f: extra.f, back: extra.back }); }, { focus: sheetFor, ok: function () { return !!prayerById(p.id) && unitsOf(p, L).some(function (u) { return kindOf(progOf(p), u.id) === extra.f; }); } });
        show(function (S) {
          app.appendChild(topBar(icoButton('back', ui.aria.back, extra.back || function () { screenPrayer(p); })));
          var body = h('div', 'pl-body pl-body--map');
          var head = h('div', 'pl-map-head'); head.appendChild(titleNode(p, 'pl-map-title')); body.appendChild(head);
          body.appendChild(filterBar(p, list, prog, extra.f, extra.back));
          var pl = plan(list, prog, today()), target = pl.cycle || pl.next, back = { f: extra.f, back: extra.back };
          var map = h('div', 'pl-map pl-map--f'), sec = -1, shown = 0, STEP = 60;
          function more(n) { hit.slice(shown, n).forEach(addRow); shown = Math.max(shown, Math.min(n, hit.length)); back.shown = S.shown = shown; }
          function addRow(u) {
            if (secs && u.sec !== sec) { sec = u.sec; map.appendChild(h('div', 'pl-full-sec', ctx.num(sec + 1) + ' · ' + secs[sec].title)); }
            var now = target && target.id === u.id, st = rowState(prog, u.id, now), pr = u.kind === 'pair';
            var row = h('div', 'pl-row pl-row--' + stepClass(st, now) + (pr ? ' pl-row--pair' : ''));
            row.setAttribute('data-n', String(u.from));
            row.appendChild(knowToggle(p, list, u.id, u.from, u.to, st, now, back));
            var main = button('pl-row-main', null, function () { if (pr) pairSheet(p, u.from, back); else lineSheet(p, u.from, null, back); });
            var tx = h('div', 'pl-grow');
            if (pr) {
              var k = h('div', 'pl-row-k'); k.appendChild(icon('link', 15)); k.appendChild(document.createTextNode(unitLabel(ui, u, 'cap'))); tx.appendChild(k);
              var e = pairEnds(p, u.from); if (e) tx.appendChild(h('div', e.cls, e.t));
            } else {
              var f = phrase(p, u.from);
              tx.appendChild(h('div', 'pl-row-k', unitLabel(ui, u, 'cap')));
              if (f.th) tx.appendChild(h('div', 'pl-row-th', f.th));
              if (f.tr) tx.appendChild(h('div', f.th ? 'pl-row-tr' : 'pl-row-th pl-row-th--plain', f.tr));
            }
            main.appendChild(tx); main.appendChild(icon('chev', 18)); row.appendChild(main); map.appendChild(row);
          }
          more(Math.max(STEP, extra.shown || 0, S.ret && S.shown || 0));
          body.appendChild(map);
          app.appendChild(body); app.appendChild(foot());
          if (extra.top) body.scrollTop = extra.top;
          body.addEventListener('scroll', function () { back.top = body.scrollTop; if (shown < hit.length && body.scrollTop + body.clientHeight > body.scrollHeight - 800) more(shown + STEP); }, { passive: true });
          if (sheetFor && !extra.noSheet) lineSheet(p, sheetFor, null, back);
          if (extra.toast) toast(extra.toast, extra.undo);
        });
      }
      // Кружок слева: касание — «знаю» / «не знаю» (с «Отменить» на 5 с)
      function knowToggle(p, list, id, a, b, st, now, back) {
        var known = st === 'learned';
        var label = id.charAt(0) === 'p' ? fmt(ui.unit.phrase_cap, { n: ctx.num(a) }) : fmt(ui.unit.pair_cap, { a: ctx.num(a), b: ctx.num(b) });
        var c = button('pl-know-t', null, function () { setStatus(p, list, id, a, b, known ? 'again' : 'learned', back); });
        c.setAttribute('role', 'switch');
        c.setAttribute('aria-checked', String(known));
        c.setAttribute('aria-label', fmt(ui.prayer.know_aria, { u: label }));
        c.appendChild(dot(stepClass(st, now)));
        return c;
      }
      // Статус шага — «впереди», «доучить» или «знаю»: выбирает читатель. Правки текста, отметки и трудные места не трогаем
      var STATUS = [['new', 'new'], ['again', 'again'], ['learned', 'ok']];
      function statusBox(p, list, u, close, back) {
        var k = kindOf(progOf(p), u.id), busy = stateOf(progOf(p), u.id) === 'cycle';
        var box = h('div', 'pl-status3'); box.setAttribute('role', 'radiogroup'); box.setAttribute('aria-label', ui.prayer.status);
        STATUS.forEach(function (x) {
          var on = k === x[0] && !busy;
          var b = button('pl-status3-b', null, function () { if (on) return; close(); setStatus(p, list, u.id, u.from, u.to, x[0], back); });
          b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(on));
          b.appendChild(dot(x[1])); b.appendChild(h('span', '', ui.filter[x[0]].toLowerCase()));
          box.appendChild(b);
        });
        return box;
      }
      function statusWord(p, u) { var pg = progOf(p), s = stateOf(pg, u.id); return s === 'cycle' ? ui.prayer.in_cycle : s === 'check' ? ui.prayer.st_check : ''; }
      function setStatus(p, list, id, a, b, to, back) {
        var before = progOf(p);
        var prev = JSON.parse(JSON.stringify(before));
        var pg = to === 'learned' ? markKnown(progOf(p), list, a, b, today()) : to === 'again' ? markAgain(progOf(p), id) : markNew(progOf(p), id);
        saveProg(p, pg);
        // Занятие по этому шагу больше не нужно; «Отменить» вернёт и его
        var cyc0 = ctx.storage.get(K.cyc), cyc = cleanCycle(cyc0), gone = cyc && cyc.pid === p.id && stateOf(pg, cyc.uid) !== 'cycle';
        if (gone) drop0(K.cyc);
        var label = id.charAt(0) === 'p' ? fmt(ui.unit.phrase_cap, { n: ctx.num(a) }) : fmt(ui.unit.pair_cap, { a: ctx.num(a), b: ctx.num(b) });
        var nx = plan(list, pg, today());
        var t = nx.cycle || nx.next;
        var msg = fmt(to === 'learned' ? ui.prayer.known_t : to === 'again' ? ui.prayer.unknown_t : ui.prayer.new_t, { u: label }) + (t ? ' ' + fmt(ui.prayer.now_t, { u: unitLabel(ui, t, 'one') }) : '');
        var opts = {}; Object.keys(back || {}).forEach(function (k) { opts[k] = back[k]; });
        opts.noSheet = true; opts.toast = msg;
        opts.undo = function () { saveProg(p, prev); if (gone) keep(K.cyc, cyc0); screenPrayer(p, a, { sec: opts.sec, all: opts.all, f: opts.f, back: opts.back, top: opts.top, shown: opts.shown, noSheet: true }); };
        stopAudio();
        screenPrayer(p, a, opts);
      }
      // --- 3б. Касание связки ---
      function pairSheet(p, i, back) {
        dropToast(); // на невысоком экране сообщение закроет верх листа
        var list = unitsOf(p, L);
        var u = null; list.forEach(function (x) { if (x.id === 'j' + i + '-' + (i + 1)) u = x; });
        if (!u) return;
        var prog0 = progOf(p);
        var st = stateOf(prog0, u.id);
        var wrap = h('div', 'pl-modal');
        var scrim = button('pl-scrim', null, function () { close(); });
        scrim.setAttribute('aria-label', ui.aria.close);
        wrap.appendChild(scrim);
        var sh = h('div', 'pl-sheet pl-sheet--line');
        sh.setAttribute('role', 'dialog');
        sh.appendChild(h('span', 'pl-grab'));
        dragClose(sh, function () { close(); });
        var k = h('div', 'pl-kicker2 pl-kicker2--ic');
        k.appendChild(icon('link', 16));
        k.appendChild(document.createTextNode(unitLabel(ui, u, 'cap') + (statusWord(p, u) ? ' · ' + statusWord(p, u) : '')));
        sh.appendChild(k);
        sh.appendChild(unitTexts(p, u, 'pl-texts--left pl-texts--small', true));
        sh.appendChild(button('pl-btn pl-btn--pri', ui.prayer.start_pair, function () { stopAudio(); screenStart(p, u, function () { var x = { noSheet: true }; Object.keys(back || {}).forEach(function (k) { x[k] = back[k]; }); screenPrayer(p, i, x); }); }));
        var row = h('div', 'pl-know-row');
        var lb = button('pl-btn pl-btn--inline', null, function () { listenOnce(p, u); });
        lb.appendChild(icon('ear', 18)); lb.appendChild(document.createTextNode(ui.prayer.listen));
        row.appendChild(lb);
        sh.appendChild(row);
        sh.appendChild(statusBox(p, list, u, close, back));
        sh.appendChild(h('p', 'pl-note0', ui.prayer.start_note));
        wrap.appendChild(sh);
        openSheet(wrap, 'pair:' + p.id + i, function () { pairSheet(p, i, back); });
        function close() { stopAudio(); closeSheet(wrap); }
        setTimeout(function () { try { sh.querySelector('.pl-btn').focus({ preventScroll: true }); } catch (e) { /* ничего */ } }, 30);
      }
      // --- 3. Касание предложения ---
      function lineSheet(p, i, secIdx, bk) {
        dropToast(); // на невысоком экране сообщение закроет верх листа
        var u = unitById(p, 'p' + i) || { id: 'p' + i, kind: 'phrase', from: i, to: i };
        var here = function (x) { x = x || {}; x.sec = typeof secIdx === 'number' ? secIdx : undefined; if (bk) ['f', 'back', 'top', 'shown'].forEach(function (k) { x[k] = bk[k]; }); return x; };
        var back = function (extra) { screenPrayer(p, i, extra || here()); };
        var wrap = h('div', 'pl-modal');
        var scrim = button('pl-scrim', null, function () { close(); });
        scrim.setAttribute('aria-label', ui.aria.close);
        wrap.appendChild(scrim);
        var sh = h('div', 'pl-sheet pl-sheet--line');
        sh.setAttribute('role', 'dialog');
        sh.appendChild(h('span', 'pl-grab'));
        dragClose(sh, function () { close(); });
        sh.appendChild(h('div', 'pl-kicker2', unitLabel(ui, u, 'cap') + (statusWord(p, u) ? ' · ' + statusWord(p, u) : '')));
        var ff = phrase(p, i);
        var vr = ff.vary;
        if (ff.tl) sh.appendChild(varyNode(ff.tl, 'pl-sheet-tl', vr && vr.tl));
        if (ff.th) sh.appendChild(thaiNode(ff.th, 'pl-sheet-th', vr && vr.th));
        if (ff.tr) sh.appendChild(vr ? thaiNode(ff.tr, 'pl-sheet-tr', vr.cy) : h('div', 'pl-sheet-tr', ff.tr));
        if (vr) {
          var vb = button('pl-map-about pl-vary-row', null, function () { varySheet(i, vr); });
          vb.appendChild(h('span', 'pl-map-about-t', vr.line));
          vb.appendChild(h('span', 'pl-map-about-more', ui.vary.more));
          sh.appendChild(vb);
        }
        var fxs = fixOf(p, i);
        if (fxs && !fxs.sent) {
          var bd = h('div', 'pl-fix-badge');
          bd.appendChild(flagIcon(18));
          var bt = h('div', ''); bt.appendChild(h('b', '', ui.fix.badge_t)); bt.appendChild(h('div', 'pl-note0', ui.fix.badge));
          bd.appendChild(bt);
          sh.appendChild(bd);
        }
        sh.appendChild(button('pl-btn pl-btn--pri', ui.prayer.start, function () { stopAudio(); screenStart(p, u, function () { back(here({ noSheet: true })); }); }));
        var tiles = h('div', 'pl-tiles');
        function tile(ic, label, fn) { var b = button('pl-tile', null, fn); b.appendChild(ic); b.appendChild(h('span', '', label)); tiles.appendChild(b); }
        tile(icon('ear', 22), ui.prayer.listen, function () { listenOnce(p, u); });
        tile(waveIcon(), ui.prayer.hard, function () { stopAudio(); screenHard(p, u, function () { back(); }); });
        tile(penIcon(), bare(p, i) ? ui.cycle.add_text : ui.prayer.edit, function () { stopAudio(); screenEdit(p, i, function () { back(); }); });
        sh.appendChild(tiles);
        // «Уже знаю наизусть»: отметить без циклов / вернуть в учёбу
        var list = unitsOf(p, L);
        var prog0 = progOf(p);
        var secs = sectionsOf(p, L);
        var sfrom = 1;
        if (secs) secs.forEach(function (x) { if (x.from <= i && i <= x.to) sfrom = x.from; });
        var after = function (msg, before) {
          stopAudio();
          var cyc = cleanCycle(ctx.storage.get(K.cyc));
          var pg = progOf(p);
          if (cyc && cyc.pid === p.id && stateOf(pg, cyc.uid) === 'learned') drop0(K.cyc);
screenPrayer(p, i, here({ noSheet: true, toast: msg, undo: function () { saveProg(p, before); screenPrayer(p, i, here({ noSheet: true })); } }));
        };
        var kb = h('div', 'pl-know');
        kb.appendChild(statusBox(p, list, u, close, here()));
        // «Уже знаю» сразу до этого места — пока там есть что отмечать
        if (i > sfrom && list.some(function (x) { return x.from >= sfrom && x.to <= i && stateOf(prog0, x.id) !== 'learned'; })) kb.appendChild(button('pl-btn pl-btn--know', '✓ ' + fmt(ui.prayer.know_upto, { a: ctx.num(sfrom), b: ctx.num(i) }), function () {
          var before = JSON.parse(JSON.stringify(prog0));
          saveProg(p, markKnown(progOf(p), list, sfrom, i, today()));
          after(fmt(ui.prayer.known_range, { a: ctx.num(sfrom), b: ctx.num(i) }), before);
        }));
        sh.appendChild(kb);
        wrap.appendChild(sh);
        openSheet(wrap, 'line:' + p.id + i, function () { lineSheet(p, i, secIdx, bk); });
        function close() { stopAudio(); closeSheet(wrap); }
        setTimeout(function () { try { sh.querySelector('.pl-btn').focus({ preventScroll: true }); } catch (e) { /* ничего */ } }, 30);
      }
      function waveIcon() { var s = svg('svg', { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'aria-hidden': 'true' }); s.appendChild(svg('path', { d: 'M3 12h2l2-5 3 10 3-12 3 9 2-2h3' })); return s; }
      function penIcon() { var s = svg('svg', { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }); s.appendChild(svg('path', { d: 'M4 20h4L19 9l-4-4L4 16z' })); return s; }

      // --- 15. Трудное место ---
      function frags() { var f = ctx.storage.get(K.frag); return f && typeof f === 'object' ? f : {}; }
      function screenHard(p, u, back) {
        step('hard', function () { screenHard(live(p), u, back); }, { ok: alive(p) });
        show(function () {
          var voice = null, dur = 1, a = 0.3, b = 0.6, withP = false, looping = false, hardGone = false;
          app.appendChild(topBar(icoButton('back', ui.aria.back, function () { stopAudio(); back(); })));
          var title = h('div', 'pl-hard-title');
          title.appendChild(h('div', 'pl-hard-h', ui.hard.title));
          title.appendChild(h('div', 'pl-hard-sub', unitLabel(ui, u, '')));
          app.querySelector('.pl-top .pl-grow').appendChild(title);
          var body = h('div', 'pl-body pl-body--hard');
          body.appendChild(unitTexts(p, u, 'pl-texts--small'));
          var wf = h('div', 'pl-wf');
          var bars = h('div', 'pl-wf-bars');
          wf.appendChild(bars);
          var sel = h('div', 'pl-wf-sel');
          var ha = h('div', 'pl-wf-handle'), hb = h('div', 'pl-wf-handle');
          [ha, hb].forEach(function (x) { x.setAttribute('role', 'slider'); x.tabIndex = 0; x.appendChild(h('span', 'pl-wf-knob')); x.appendChild(h('span', 'pl-wf-knob pl-wf-knob--b')); });
          wf.appendChild(sel); wf.appendChild(ha); wf.appendChild(hb);
          body.appendChild(wf);
          var times = h('div', 'pl-wf-time');
          body.appendChild(times);
          body.appendChild(h('div', 'pl-hint', ui.hard.hint));
          var ctrl = h('div', 'pl-hard-ctrl');
          var loopB = button('pl-big-play pl-big-play--loop', null, function () { toggleLoop(); });
          loopB.setAttribute('aria-label', ui.hard.loop);
          loopB.appendChild(loopIcon());
          ctrl.appendChild(loopB);
          var seg = h('div', 'pl-seg');
          seg.setAttribute('role', 'radiogroup');
          var s1 = button('pl-seg-b', ui.hard.no_pause, function () { withP = false; paintSeg(); if (looping) startLoop(); });
          var s2 = button('pl-seg-b', ui.hard.with_pause, function () { withP = true; paintSeg(); if (looping) startLoop(); });
          [s1, s2].forEach(function (x) { x.setAttribute('role', 'radio'); seg.appendChild(x); });
          ctrl.appendChild(seg);
          body.appendChild(ctrl);
          body.appendChild(h('div', 'pl-grow'));
          var savedHead = h('div', 'pl-saved-head');
          var savedL = h('span', 'pl-grow', ''); savedHead.appendChild(savedL);
          savedHead.appendChild(button('pl-link', ui.hard.save, function () {
            var all = frags(); var k = p.id + ':' + u.id;
            all[k] = (all[k] || []).concat([[Math.round(a * 100) / 100, Math.round(b * 100) / 100]]).slice(-12);
            keep(K.frag, all); paintSaved();
          }));
          body.appendChild(savedHead);
          var chips = h('div', 'pl-frag-chips');
          body.appendChild(chips);
          app.appendChild(body);
          app.appendChild(foot());

          function paintSeg() { s1.setAttribute('aria-checked', String(!withP)); s2.setAttribute('aria-checked', String(withP)); }
          function sec(x) { return fmt(ui.hard.sec, { n: x.toFixed(1).replace('.', ',') }); }
          function paintSel() {
            var l = a / dur * 100, r = b / dur * 100;
            sel.style.left = l + '%'; sel.style.width = (r - l) + '%';
            ha.style.left = l + '%'; hb.style.left = r + '%';
            ha.setAttribute('aria-valuenow', a.toFixed(2)); hb.setAttribute('aria-valuenow', b.toFixed(2));
            ha.setAttribute('aria-valuetext', sec(a)); hb.setAttribute('aria-valuetext', sec(b));
            times.textContent = sec(a) + ' – ' + sec(b);
            Array.prototype.forEach.call(bars.children, function (bar, i) { var t = (i + 0.5) / bars.children.length * dur; bar.classList.toggle('pl-wf-bar--on', t >= a && t <= b); });
          }
          function paintSaved() {
            savedL.textContent = (frags()[p.id + ':' + u.id] || []).length ? ui.hard.saved : '';
            while (chips.firstChild) chips.removeChild(chips.firstChild);
            (frags()[p.id + ':' + u.id] || []).forEach(function (f, idx) {
              var c = h('div', 'pl-frag');
              var pb = button('pl-frag-play', sec(f[0]) + ' – ' + sec(f[1]), function () { a = f[0]; b = f[1]; paintSel(); startLoop(); });
              var del = button('pl-frag-del', '×', function () { var all = frags(); var k = p.id + ':' + u.id; (all[k] || []).splice(idx, 1); keep(K.frag, all); paintSaved(); });
              del.setAttribute('aria-label', ui.hard.remove);
              c.appendChild(pb); c.appendChild(del);
              chips.appendChild(c);
            });
          }
          function startLoop() {
            if (!voice) return;
            var s = Math.floor(a * rate), e = Math.max(s + 1, Math.floor(b * rate));
            var part = voice.slice(s, e);
            freeUrls();
            play(blobUrl(withP ? withPause(part, rate) : part), true, null);
            looping = true; loopB.classList.add('pl-big-play--on');
          }
          function toggleLoop() { if (looping) { stopAudio(); looping = false; loopB.classList.remove('pl-big-play--on'); } else startLoop(); }
          function drag(handle, which) {
            handle.addEventListener('pointerdown', function (e) {
              e.preventDefault(); handle.setPointerCapture && handle.setPointerCapture(e.pointerId);
              var rect = wf.getBoundingClientRect();
              function mv(ev) {
                var t = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)) * dur;
                if (which === 'a') a = Math.min(t, b - 0.15); else b = Math.max(t, a + 0.15);
                a = Math.max(0, a); b = Math.min(dur, b); paintSel();
              }
              function up() { handle.removeEventListener('pointermove', mv); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); if (looping) startLoop(); }
              handle.addEventListener('pointermove', mv); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
            });
            handle.addEventListener('keydown', function (e) {
              var d = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -0.1 : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 0.1 : 0;
              if (!d) return;
              e.preventDefault();
              if (which === 'a') a = Math.max(0, Math.min(b - 0.15, a + d)); else b = Math.min(dur, Math.max(a + 0.15, b + d));
              paintSel();
            });
          }
          drag(ha, 'a'); drag(hb, 'b');
          ha.setAttribute('aria-label', ui.hard.start_edge); hb.setAttribute('aria-label', ui.hard.end_edge);
          paintSeg(); paintSaved();
          voiceOf(p, u).then(function (v) {
            if (hardGone) return;
            voice = v; dur = v.length / rate;
            a = dur * 0.35; b = dur * 0.6;
            ha.setAttribute('aria-valuemin', '0'); ha.setAttribute('aria-valuemax', dur.toFixed(2));
            hb.setAttribute('aria-valuemin', '0'); hb.setAttribute('aria-valuemax', dur.toFixed(2));
            drawBars();
          }, function () { if (!hardGone) soundFail(p, back, function () { screenHard(p, u, back); }); }).catch(function (err) { ctx.reportError(err); });
          // Полоски одной толщины при любой ширине: экран шире — полосок больше, волна подробнее
          function drawBars() {
            if (!voice) return;
            var v = voice, N = Math.max(40, Math.round(wf.clientWidth / 6)), step = Math.floor(v.length / N), peaks = [], mx = 0.0001;
            if (bars.children.length === N) return;
            clear(bars);
            for (var i = 0; i < N; i++) { var m = 0; for (var j = i * step; j < (i + 1) * step; j += 8) { var q = Math.abs(v[j] || 0); if (q > m) m = q; } peaks.push(m); if (m > mx) mx = m; }
            peaks.forEach(function (pk) { var bar = h('span', 'pl-wf-bar'); bar.style.height = Math.max(6, Math.round(pk / mx * 100)) + '%'; bars.appendChild(bar); });
            paintSel();
          }
          var unwatch = onSize(wf, drawBars);
          return { cleanup: function () { hardGone = true; unwatch(); stopAudio(); } };
        });
      }
      function loopIcon() {
        var s = svg('svg', { width: 34, height: 34, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
        ['M17 2l3 3-3 3', 'M4 11V9a4 4 0 0 1 4-4h12', 'M7 22l-3-3 3-3', 'M20 13v2a4 4 0 0 1-4 4H4'].forEach(function (d) { s.appendChild(svg('path', { d: d })); });
        return s;
      }

      // --- 16. Правка текста ---
      // u — шаг цикла (из меню паузы): у связки и раздела переключатель предложений
      // Блок «Ошибка в записи» на экране правки: правка для всех, а не только для себя
      function fixBlock(p, i, orig, fields, body, opt) {
        var prev = fixOf(p, i);
        var on = !!(prev && !prev.sent) || !!(opt && opt.fixOn);
        var box = h('div', 'pl-fix');
        var top = h('div', 'pl-fix-top');
        var tt = h('div', 'pl-grow');
        var hd = h('div', 'pl-fix-h'); hd.id = 'pl-fix-h'; hd.appendChild(flagIcon(18)); hd.appendChild(document.createTextNode(ui.fix.flag));
        tt.appendChild(hd);
        var sub = h('div', 'pl-note0');
        tt.appendChild(sub);
        top.appendChild(tt);
        var sw = button('pl-switch', null, function () { on = !on; paint(); });
        sw.setAttribute('role', 'switch'); sw.setAttribute('aria-labelledby', 'pl-fix-h'); sw.appendChild(h('span', 'pl-switch-knob'));
        top.appendChild(sw);
        box.appendChild(top);
        var more = h('div', 'pl-fix-more');
        var st = h('div', 'pl-fix-st');
        more.appendChild(st);
        more.appendChild(h('div', 'pl-label0', ui.fix.audio_q));
        var aud = (prev && prev.audio) || '';
        var radios = h('div', 'pl-radios'); radios.setAttribute('role', 'radiogroup');
        var AUD = ['other', 'cut', 'extra'];
        AUD.forEach(function (key, k) {
          var r = button('pl-radio', ui.fix.audio[k], function () { aud = aud === key ? '' : key; paintR(); });
          r.setAttribute('role', 'radio'); r.dataset.k = key; radios.appendChild(r);
        });
        more.appendChild(radios);
        var nl = h('label', 'pl-label0', ui.fix.note); nl.htmlFor = 'pl-fix-note'; nl.appendChild(h('span', 'pl-opt', ' · ' + ui.edit.optional));
        more.appendChild(nl);
        var ta = h('textarea', 'pl-ta pl-ta--note'); ta.id = 'pl-fix-note'; ta.rows = 2; ta.maxLength = 400; ta.value = (prev && prev.note) || '';
        more.appendChild(ta);
        var warn = h('div', 'pl-msg'); warn.setAttribute('role', 'status');
        more.appendChild(warn);
        box.appendChild(more);
        body.appendChild(box);
        function changed() {
          var out = [];
          fields.forEach(function (f) {
            if (!f[0]) return;
            var v = f[0].value.replace(/\s+/g, ' ').trim(), o = (orig[f[1]] || '').replace(/\s+/g, ' ').trim();
            var lab = f[0].previousSibling;
            var isCh = v !== o;
            if (lab && lab.classList) lab.classList.toggle('pl-label--ch', on && isCh);
            if (isCh) out.push(f[2]);
          });
          return out;
        }
        function paintR() { [].forEach.call(radios.children, function (r) { r.setAttribute('aria-checked', String(r.dataset.k === aud)); }); paintSt(); }
        function paintSt() {
          var ch = changed();
          st.textContent = '';
          st.appendChild(h('span', 'pl-fix-k', ui.fix.text_label + ' '));
          st.appendChild(h('span', ch.length ? 'pl-fix-v' : '', ch.length ? ui.fix.text_changed.replace('{list}', ch.map(function (c) { return ui.fix.fields[c]; }).join(', ')) : ui.fix.text_none));
          warn.textContent = on && !ch.length && !aud && !ta.value.trim() ? ui.fix.empty : '';
        }
        function paint() {
          sw.setAttribute('aria-checked', String(on));
          box.classList.toggle('pl-fix--on', on);
          sub.textContent = on ? ui.fix.flag_on : ui.fix.flag_off;
          more.hidden = !on;
          paintR();
          if (api.onChange) api.onChange(on);
        }
        fields.forEach(function (f) { if (f[0]) f[0].addEventListener('input', paintSt); });
        ta.addEventListener('input', paintSt);
        var api = {
          refresh: paintSt,
          on: function () { return on; },
          save: function () {
            var ch = changed(), note = ta.value.replace(/\s+/g, ' ').trim().slice(0, 400);
            if (!on || (!ch.length && !aud && !note)) { if (!prev || !prev.sent) setFix(p, i, null); return; }
            setFix(p, i, { audio: aud || null, note: note, changed: ch, tradition: !!(prev && prev.tradition), base: { th: orig.pali_phonetic_thai || '', tr: orig.pali_phonetic_cyrillic || '', tl: orig[TLK] || '' }, ver: String(ctx.data.version || ''), at: new Date().toISOString().slice(0, 10), sent: false });
          }
        };
        paint();
        if (opt && opt.audioFocus) setTimeout(function () { try { radios.firstChild.focus(); box.scrollIntoView({ block: 'center' }); } catch (e) { /* ничего */ } }, 60);
        return api;
      }
      function flagIcon(n) { var s = svg('svg', { width: n, height: n, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }); s.appendChild(svg('path', { d: 'M5 21V4' })); s.appendChild(svg('path', { d: 'M5 4h11l-2 4 2 4H5' })); return s; }
      function screenEdit(p, i, back, u, opt) {
        step('edit', function () { screenEdit(live(p), i, back, u, opt); }, { ok: function () { var q = prayerById(p.id); return !!q && i <= nPhr(q); } });
        show(function () {
          var orig = p.phrases[i - 1];
          var cur = phrase(p, i);
          var many = u && u.to > u.from;
          var done = button('pl-link pl-link--strong', ui.edit.done, function () { if (saved()) back(); });
          app.appendChild(topBar(icoButton('close', ui.aria.close, leave), done));
          app.querySelector('.pl-top .pl-grow').appendChild(h('div', 'pl-top-title', many ? unitLabel(ui, u, 'cap') : fmt(ui.unit.phrase_cap, { n: ctx.num(i) })));
          var body = h('div', 'pl-body pl-body--edit');
          if (many) {
            var chips = h('div', 'pl-chips pl-chips--wrap');
            chips.setAttribute('role', 'radiogroup');
            for (var k = u.from; k <= u.to; k++) {
              (function (k) {
                var c = button('pl-chip', u.to - u.from === 1 ? fmt(ui.unit.phrase_cap, { n: ctx.num(k) }) : ctx.num(k), function () { if (k !== i) { saveEdit(); screenEdit(p, k, back, u); } });
                c.setAttribute('role', 'radio'); c.setAttribute('aria-checked', String(k === i));
                chips.appendChild(c);
              })(k);
            }
            body.appendChild(chips);
          }
          function lab(text, id) { var l = h('label', 'pl-label', text); l.htmlFor = id; l.appendChild(h('span', 'pl-opt', ' · ' + ui.edit.optional)); return l; }
          var t1 = h('textarea', 'pl-ta pl-ta--th'); t1.id = 'pl-ed-th'; t1.rows = 2; t1.value = cur.th; t1.lang = 'th';
          body.appendChild(lab(isOwn(p) ? ui.edit.own : ui.edit.thai, 'pl-ed-th')); body.appendChild(t1);
          var t2 = null;
          if (L === 'ru') {
            t2 = h('textarea', 'pl-ta'); t2.id = 'pl-ed-tr'; t2.rows = 2; t2.value = cur.tr;
            body.appendChild(lab(ui.edit.translit, 'pl-ed-tr')); body.appendChild(t2);
          }
          var t3 = h('textarea', 'pl-ta pl-ta--tl'); t3.id = 'pl-ed-tl'; t3.rows = 2; t3.value = cur.tl;
          body.appendChild(lab(ui.edit.translation, 'pl-ed-tl')); body.appendChild(t3);
          var lis = button('pl-btn pl-btn--inline', null, function () { listenOnce(p, { from: i, to: i }); });
          lis.appendChild(icon('ear', 20)); lis.appendChild(document.createTextNode(ui.edit.listen));
          body.appendChild(lis);
          var fx = isOwn(p) ? null : fixBlock(p, i, orig, [[t1, 'pali_phonetic_thai', 'th'], [t2, 'pali_phonetic_cyrillic', 'tr'], [t3, TLK, 'tl']], body, opt);
          body.appendChild(h('div', 'pl-grow'));
          var note = h('div', 'pl-edit-note');
          var noteText = h('div', 'pl-note', u ? ui.edit.from_cycle : isOwn(p) ? ui.own.texts_note : ui.edit.note);
          note.appendChild(noteText);
          if (fx) fx.onChange = function (on) { noteText.textContent = on ? ui.fix.edit_note_on : (u ? ui.edit.from_cycle : ui.edit.note); };
          if (fx) fx.onChange(fx.on());
          // Вернуть исходный текст — только если он менялся; сразу можно передумать
          if (!isOwn(p) && (edits()[p.id] || {})[i]) {
            var rs = button('pl-link', ui.edit.restore, function () {
              var was = [t1.value, t2 ? t2.value : '', t3.value];
              fill([orig.pali_phonetic_thai || '', orig.pali_phonetic_cyrillic || '', orig[TLK] || '']);
              rs.hidden = true; msg.textContent = ui.edit.restored + ' ';
              msg.appendChild(button('pl-link', ui.prayer.undo, function () { fill(was); msg.textContent = ''; rs.hidden = false; }));
            });
            note.appendChild(rs);
          }
          var msg = h('div', 'pl-msg'); msg.setAttribute('role', 'status');
          note.appendChild(msg);
          body.appendChild(note);
          app.appendChild(body);
          app.appendChild(foot());
          function fill(v) { t1.value = v[0]; if (t2) t2.value = v[1]; t3.value = v[2]; if (fx) fx.refresh(); saveEdit(); }
          // Сохраняем, пока печатаем: крестик, закрытая вкладка и звонок правку не теряют
          var before = JSON.stringify([(edits()[p.id] || {})[i] || null, fixOf(p, i)]), autoT = 0;
          function autosave() { clearTimeout(autoT); autoT = setTimeout(saveEdit, 400); }
          function onHide() { saveEdit(); safeNow(); }
          body.addEventListener('input', autosave); window.addEventListener('pagehide', onHide);
          // Не записалось — один раз остаёмся на экране, чтобы текст не пропал молча
          var warned = false;
          function saved() { refused = false; if (saveEdit() || warned) return true; warned = true; return false; }
          function leave() {
            if (!saved()) return;
            var note = keptNote(); back(); note();
          }
          hold = function () { if (!saved()) return true; var note = keptNote(); return function () { if (opt && opt.left) opt.left(); note(); }; };
          function keptNote() {
            var now = JSON.stringify([(edits()[p.id] || {})[i] || null, fixOf(p, i)]);
            return function () { if (now !== before) toast(ui.edit.kept, function () {
              var o = JSON.parse(before), all = edits(); all[p.id] = all[p.id] || {};
              if (o[0]) all[p.id][i] = o[0]; else delete all[p.id][i];
              keep(K.edit, all); setFix(p, i, o[1]); back();
            }); };
          }
          function saveEdit() {
            clearTimeout(autoT);
            var all = edits();
            var th = t1.value.replace(/\s+/g, ' ').trim(), tr = t2 ? t2.value.replace(/\s+/g, ' ').trim() : '', tl = t3.value.replace(/\s+/g, ' ').trim();
            var e = {};
            if (th && th !== (orig.pali_phonetic_thai || '')) e.th = th.slice(0, 400);
            if (t2 && tr && tr !== (orig.pali_phonetic_cyrillic || '')) e.tr = tr.slice(0, 400);
            if (tl && tl !== (orig[TLK] || '')) e.tl = tl.slice(0, 400);
            all[p.id] = all[p.id] || {};
            if (e.th || e.tr || e.tl) all[p.id][i] = e; else delete all[p.id][i];
            var ok = keep(K.edit, all);
            if (fx) fx.save();
            return ok;
          }
          return { cleanup: function () { clearTimeout(autoT); window.removeEventListener('pagehide', onHide); stopAudio(); } };
        });
      }

      // --- 17. Вместе с диктором: 5 минут, текста нет, голос с паузой; время цикла не идёт ---
      function screenTogether(p, u, back, mins) {
        var quiet = replay; // пришли свайпом «Вперёд» — ждём на паузе, звук сам не включается
        step('tog', function () { screenTogether(live(p), u, back, mins); }, { ok: alive(p) });
        show(function () {
          var LEN = (mins || 5) * 60000, el = 0, last = Date.now(), timer = null, snd = null, raf = 0, paused = false, over = null, gone = false;
          var wrap = h('div', 'pl-cycle pl-together');
          var lab = h('div', 'pl-tog-label', ui.cycle.together_label);
          wrap.appendChild(lab);
          var stage = h('div', 'pl-stage');
          var ws = svg('svg', { width: 300, height: 48, viewBox: '0 0 300 48', class: 'pl-wave', 'aria-hidden': 'true' });
          var pv = svg('polyline', { points: '0,24 300,24', fill: 'none', 'stroke-width': '2.4', 'stroke-linecap': 'round' });
          var py = svg('polyline', { points: '0,24 300,24', fill: 'none', 'stroke-width': '2.4', 'stroke-linecap': 'round', 'stroke-dasharray': '2 5', class: 'pl-wave-you' });
          ws.appendChild(pv); ws.appendChild(py);
          stage.appendChild(ws);
          var leg = h('div', 'pl-legend');
          var a1 = h('span', 'pl-leg'); a1.appendChild(h('i', 'pl-leg-v')); a1.appendChild(document.createTextNode(ui.cycle.voice));
          var a2 = h('span', 'pl-leg'); a2.appendChild(h('i', 'pl-leg-y')); a2.appendChild(document.createTextNode(ui.cycle.you));
          leg.appendChild(a1); leg.appendChild(a2);
          stage.appendChild(leg);
          wrap.appendChild(stage);
          var bar = h('div', 'pl-bar'); var fill = h('div', 'pl-bar-fill'); bar.appendChild(fill); wrap.appendChild(bar);
          app.appendChild(wrap);
          function end() { stop(); back(); }
          function stop() { if (timer) clearInterval(timer); timer = null; if (raf) cancelAnimationFrame(raf); raf = 0; stopAudio(); }
          function tick() {
            var now = Date.now(); var dt = (now - last) * SPEED; last = now;
            if (paused || !snd) return;
            el += dt; fill.style.width = Math.min(100, el / LEN * 100).toFixed(2) + '%';
            if (el >= LEN) { back(); play(endUrl(), false, null); } // сначала экран: уход с него глушит звук
          }
          function frame() {
            raf = requestAnimationFrame(frame);
            if (!snd) return;
            var t = audio.currentTime || 0, v = t < snd.voiceSec && !paused;
            var amp = v ? (snd.env[Math.min(snd.env.length - 1, Math.floor(t * 50))] || 0) : 0, ph = performance.now() / 180;
            [pv, py].forEach(function (pl, k) {
              var pts = [];
              for (var x = 0; x <= 300; x += 6) pts.push(x + ',' + (24 + (reduced ? 0 : 1) * amp * 14 * Math.sin(x / 300 * Math.PI) * Math.sin(x / 9 + ph - k * 0.5)).toFixed(1));
              pl.setAttribute('points', pts.join(' '));
            });
          }
          wrap.addEventListener('click', function () {
            if (over) return;
            paused = true; stopAudio();
            over = h('div', 'pl-over');
            over.appendChild(topBar(icoButton('close', ui.aria.exit_cycle, end)));
            var mid = h('div', 'pl-over-mid');
            mid.appendChild(h('div', 'pl-over-part', ui.cycle.together_label));
            mid.appendChild(h('div', 'pl-over-left', fmt(ui.cycle.left, { n: ctx.num(Math.max(1, Math.ceil((LEN - el) / 60000))) })));
            var pb = button('pl-big-play', null, function (e) { e.stopPropagation(); paused = false; last = Date.now(); over.parentNode.removeChild(over); over = null; wrap.classList.remove('pl-cycle--paused'); play(snd.voice, true); });
            pb.setAttribute('aria-label', ui.aria.play); pb.appendChild(icon('play', 34));
            mid.appendChild(pb);
            over.appendChild(mid);
            wrap.classList.add('pl-cycle--paused');
            wrap.appendChild(over);
          });
          buildSound(p, u).then(function (s) {
            if (gone) return;
            snd = s; last = Date.now();
            timer = setInterval(tick, 1000);
            raf = requestAnimationFrame(frame);
            mediaSession(ui.cycle.together, titleOf(p) + ' · ' + unitLabel(ui, u, ''), 0, { pause: function () { paused = true; stopAudio(); }, play: function () { if (gone) return; paused = false; last = Date.now(); play(snd.voice, true); } });
            if (quiet) wrap.click(); else play(snd.voice, true);
          }, function () { if (!gone) soundFail(p, back, function () { screenTogether(p, u, back, mins); }); }).catch(function (err) { ctx.reportError(err); });
          return { cleanup: function () { gone = true; stop(); } };
        });
      }


      // =====================================================================
      // Часть 5: все записи, своя запись, настройки и данные
      // =====================================================================

      // Сохранить файл — js/save-file.js: на айфоне окно «Поделиться» поверх плеера, иначе обычное скачивание.
      // make() → текст (или Promise): пока он готовится, айфон может забыть о касании — тогда держим файл до второго касания.
      // done() — только если файл действительно сохранён или отправлен, а не когда окно закрыли
      var fileWait = null;
      function saveFile(name, make, m, done) {
        var text = fileWait && fileWait.name === name ? fileWait.text : null; fileWait = null;
        function put(t) {
          return window.SiteFile.save(name, t).then(function (r) {
            if (r === 'again') { fileWait = { name: name, text: t }; say(m, ui.set.again); } else if (r) done(); else say(m, '');
          });
        }
        if (text !== null) return put(text);
        var t = make(); return typeof t === 'string' ? put(t) : t.then(put);
      }
      function pickFile(accept, multiple, onFiles) {
        var inp = h('input'); inp.type = 'file'; inp.accept = accept; inp.multiple = !!multiple; inp.style.display = 'none';
        inp.addEventListener('change', function () { var f = Array.prototype.slice.call(inp.files || []); if (inp.parentNode) inp.parentNode.removeChild(inp); if (f.length) onFiles(f); });
        app.appendChild(inp); inp.click();
      }
      function blobToB64(blob) {
        return new Promise(function (res, rej) {
          var r = new FileReader();
          r.onload = function () { res(String(r.result).split(',')[1] || ''); };
          r.onerror = function () { rej(r.error); };
          r.readAsDataURL(blob);
        });
      }
      function b64ToBlob(b64, type) {
        var bin = atob(b64), n = bin.length, u = new Uint8Array(n);
        for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i);
        return new Blob([u], { type: type || 'audio/mpeg' });
      }
      function newOwnId() { return 'own-' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36); }
      // Проверка своей записи: нужны название и хотя бы одно предложение-аудиофайл; тексты необязательны
      function ownProblems(p) {
        var out = [];
        if (!p.prayer || !String(p.prayer.name_pali_phonetic_thai || '').trim()) out.push(ui.own.err_name);
        if (!p.phrases.length) out.push(ui.own.err_none);
        return out;
      }
      function msgBox() { var m = h('div', 'pl-msg'); m.setAttribute('role', 'status'); return m; }
      function say(m, text, bad) { m.textContent = text; m.classList.toggle('pl-msg--bad', !!bad); }

      // --- Все молитвы ---
      function screenLibrary() {
        step('lib', screenLibrary);
        show(function () {
          var cur = current();
          app.appendChild(topBar(icoButton('back', ui.aria.back, screenToday)));
          var body = h('div', 'pl-body');
          body.appendChild(h('h2', 'pl-h1', ui.lib.title));
          // Строка о сверке — только тем, кто уже сверял: есть хоть один ответ. Остальным экран прежний. У своих записей сверки нет
          var verOn = builtIn().some(function (p) { return verSum(p).k > 0; });
          function verLine(p) {
            var s = verSum(p), m = nPhr(p), st = s.bad ? 'bad' : !s.k ? 'none' : s.k < m ? 'part' : 'all';
            var r = h('div', 'pl-lib-s pl-lib-ver pl-lib-ver--' + st);
            r.appendChild(icon('ver_' + st, 16));
            var x = h('span', '', !s.k ? ui.lib.ver_none : s.k < m ? fmt(ui.lib.ver_part, { k: ctx.num(s.k), m: ctx.num(m) }) : ui.lib.ver_all);
            if (s.bad) { x.appendChild(document.createTextNode(' · ')); x.appendChild(h('b', '', fmt(ui.lib.ver_bad, { n: ctx.num(s.bad) }))); }
            r.appendChild(x);
            return r;
          }
          function item(p) {
            var list = unitsOf(p, L);
            var nd = phrDone(progOf(p), list);
            var b = button('pl-lib' + (p.id === cur.id ? ' pl-lib--cur' : ''), null, function () { screenPrayer(p); });
            var t = h('div', 'pl-grow');
            var tn = titleNode(p, 'pl-lib-th');
            if (p.pinned) { var pi = icon('pin', 17), pw = h('span', 'pl-lib-pin'); pi.setAttribute('stroke-width', '1.8'); pw.setAttribute('role', 'img'); pw.setAttribute('aria-label', ui.lib.pinned); pw.appendChild(pi); tn.appendChild(pw); }
            var tr = h('div', 'pl-lib-head'); tr.appendChild(tn);
            if (p.id === cur.id) tr.appendChild(h('span', 'pl-lib-cur', ui.lib.current));
            t.appendChild(tr);
            t.appendChild(h('div', 'pl-lib-s', learnedLine(nd, nPhr(p))));
            var bar = h('div', 'pl-lib-bar'); var f = h('div', 'pl-lib-fill'); f.style.width = (100 * nd / Math.max(1, nPhr(p))).toFixed(1) + '%'; bar.appendChild(f); t.appendChild(bar);
            if (verOn && !isOwn(p)) t.appendChild(verLine(p));
            b.appendChild(t);
            return b;
          }
          libOrder().forEach(function (p) { body.appendChild(item(p)); });
          body.appendChild(h('div', 'pl-kicker2 pl-sec', ui.lib.own));
          var own = ownList();
          own.forEach(function (p) {
            var row = h('div', 'pl-lib-row');
            row.appendChild(item(p));
            var ed = button('pl-ico', null, function () { screenOwn(p); });
            ed.setAttribute('aria-label', fmt(ui.lib.edit, { name: titleOf(p) }));
            ed.appendChild(penIcon());
            row.appendChild(ed);
            body.appendChild(row);
          });
          if (!own.length) body.appendChild(h('p', 'pl-note', ui.lib.own_none));
          body.appendChild(button('pl-btn pl-btn--dashed', ui.lib.add, function () { screenOwn(null); }));
          var imp = button('pl-link pl-link--left', ui.lib.import, function () {
            pickFile('application/json,.json', false, function (files) { importOwn(files[0], m); });
          });
          var ib = h('div', 'pl-imp');
          ib.appendChild(imp);
          ib.appendChild(h('p', 'pl-note', ui.lib.import_note));
          body.appendChild(ib);
          var m = msgBox();
          body.appendChild(m);
          body.appendChild(h('p', 'pl-note', ui.lib.device_note));
          var req = h('div', 'pl-req');
          req.appendChild(h('div', 'pl-req-t', ui.lib.request_title));
          req.appendChild(h('p', 'pl-note', ui.lib.request_text));
          var ra = h('a', 'pl-link pl-link--strong', ui.lib.request_link + ' →');
          ra.href = ui.set.help_url; ra.target = '_blank'; ra.rel = 'noopener noreferrer';
          req.appendChild(ra);
          body.appendChild(req);
          app.appendChild(body);
          app.appendChild(foot());
        });
      }

      // --- Своя молитва: аудиофайлы предложений и тексты ---
      function screenOwn(orig, back) {
        var done = false;
        step('own', function () { screenOwn(orig && live(orig), back); }, { ok: function () { return !done && (!orig || !!prayerById(orig.id)); } });
        var leave = back || function () { screenLibrary(); };
        show(function () {
          var p = orig ? JSON.parse(JSON.stringify(orig)) : { id: newOwnId(), prayer: { name_pali_phonetic_thai: '', name_pali_phonetic_cyrillic: '' }, author: { source_audio: ui.own.source_me }, phrases: [] };
          var pending = {}; // новые файлы: номер записи → Blob (сохраняются в ctx.files при «Сохранить»)
          var seq = 0;
          p.phrases.forEach(function (f) { f._k = 'k' + (seq++); f._src = f.audio; });
          var clean0 = JSON.stringify(p);
          app.appendChild(topBar(icoButton('back', ui.aria.back, function () { if (JSON.stringify(p) === clean0) leave(); else leaveSheet(); })));
          hold = function () { if (JSON.stringify(p) === clean0) return null; var m = app.querySelector('.pl-modal'); if (m) app.removeChild(m); else leaveSheet(); return true; };
          app.querySelector('.pl-top .pl-grow').appendChild(h('div', 'pl-top-title', orig ? ui.own.title_edit : ui.own.title_new));
          var body = h('div', 'pl-body pl-body--edit');
          function field(label, val, th, onIn) {
            var id = 'pl-own-' + Math.random().toString(36).slice(2, 8);
            var l = h('label', 'pl-label', label); l.htmlFor = id;
            var i = h('input', 'pl-inp' + (th ? ' pl-inp--th' : '')); i.id = id; i.value = val || ''; if (th) i.lang = 'th';
            i.addEventListener('input', function () { onIn(i.value); });
            body.appendChild(l); body.appendChild(i);
          }
          field(ui.own.name_th, p.prayer.name_pali_phonetic_thai, false, function (v) { p.prayer.name_pali_phonetic_thai = v; });
          (function () {
            var id = 'pl-own-about';
            var l = h('label', 'pl-label', ui.own.about); l.htmlFor = id;
            var ta = h('textarea', 'pl-inp pl-inp--area'); ta.id = id; ta.rows = 3; ta.maxLength = 1500; ta.value = p.prayer.about || ''; ta.placeholder = ui.own.about_ph;
            ta.addEventListener('input', function () { p.prayer.about = ta.value; });
            body.appendChild(l); body.appendChild(ta);
          })();
          body.appendChild(h('div', 'pl-kicker2 pl-sec', ui.own.phrases));
          body.appendChild(h('p', 'pl-note', ui.own.texts_note));
          // Чужой язык — редкий случай: один переключатель на всю запись открывает «Как читается» и «Перевод»
          var foreign = p.phrases.some(function (f) { return f.pali_phonetic_cyrillic || f[TLK]; });
          var fr = h('div', 'pl-own-foreign'), fl = h('div', 'pl-grow'), ft = h('div', '', ui.own.foreign); ft.id = 'pl-own-foreign';
          fl.appendChild(ft); fl.appendChild(h('div', 'pl-note0', ui.own.foreign_note));
          var fs = button('pl-switch', null, function () { foreign = !foreign; fs.setAttribute('aria-checked', String(foreign)); paintList(); });
          fs.setAttribute('role', 'switch'); fs.setAttribute('aria-labelledby', 'pl-own-foreign'); fs.setAttribute('aria-checked', String(foreign)); fs.appendChild(h('span', 'pl-switch-knob'));
          fr.appendChild(fl); fr.appendChild(fs); body.appendChild(fr);
          var listBox = h('div', 'pl-own-list');
          body.appendChild(listBox);
          var add = button('pl-btn pl-btn--dashed', ui.own.add_files, function () {
            pickFile('audio/*', true, function (files) {
              files.sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
              files.forEach(function (file) {
                if (p.phrases.length >= 40) return;
                if (file.size > 5 * 1024 * 1024) { say(m, fmt(ui.own.err_big, { name: file.name }), true); return; }
                var k = 'k' + (seq++);
                pending[k] = file;
                var nf = { _k: k, _name: file.name, pali_phonetic_thai: '', pali_phonetic_cyrillic: '' }; nf[TLK] = '';
                p.phrases.push(nf);
              });
              paintList();
            });
          });
          body.appendChild(add);
          body.appendChild(h('p', 'pl-note', ui.own.files_note));
          var m = msgBox();
          body.appendChild(m);
          var save = button('pl-btn pl-btn--pri pl-btn--big', ui.own.save, doSave);
          body.appendChild(save);
          if (orig) {
            var row = h('div', 'pl-own-actions');
            row.appendChild(button('pl-link', ui.own.export, function () { exportOwn(orig, m); }));
            var del = button('pl-link pl-link--danger', ui.own.delete, function () {
              if (!del.getAttribute('data-sure')) { del.setAttribute('data-sure', '1'); del.textContent = ui.own.delete_sure; return; }
              removeOwn(orig).then(screenLibrary);
            });
            row.appendChild(del);
            body.appendChild(row);
          }
          app.appendChild(body);
          app.appendChild(foot());

          function paintList() {
            while (listBox.firstChild) listBox.removeChild(listBox.firstChild);
            p.phrases.forEach(function (f, i) {
              var card = h('div', 'pl-own-card');
              var top = h('div', 'pl-own-top');
              top.appendChild(h('span', 'pl-own-n', ctx.num(i + 1)));
              top.appendChild(h('span', 'pl-grow pl-own-file', f._name || ''));
              var lis = button('pl-ico', null, function () {
                var pr = pending[f._k] ? (pending[f._k].arrayBuffer ? pending[f._k].arrayBuffer() : new Response(pending[f._k]).arrayBuffer()).then(decode).then(function (b) { return new Float32Array(b.getChannelData(0)); }) : loadPcm(f._src);
                pr.then(function (v) { freeUrls(); play(blobUrl(v), false, null); }).catch(function () { say(m, ui.own.err_audio, true); });
              });
              lis.setAttribute('aria-label', ui.prayer.listen); lis.appendChild(icon('ear', 20));
              var up = button('pl-ico', '↑', function () { if (i > 0) { var t = p.phrases[i - 1]; p.phrases[i - 1] = f; p.phrases[i] = t; paintList(); } });
              up.setAttribute('aria-label', ui.own.up); up.disabled = i === 0;
              var rm = button('pl-ico', '×', function () { p.phrases.splice(i, 1); delete pending[f._k]; paintList(); });
              rm.setAttribute('aria-label', ui.own.remove);
              top.appendChild(lis); top.appendChild(up); top.appendChild(rm);
              card.appendChild(top);
              var th = h('input', 'pl-inp pl-inp--th'); th.lang = 'th'; th.value = f.pali_phonetic_thai || ''; th.placeholder = ui.own.ph_th;
              th.setAttribute('aria-label', fmt(ui.own.aria_th, { n: i + 1 }));
              th.addEventListener('input', function () { f.pali_phonetic_thai = th.value; });
              if (foreign) card.appendChild(h('div', 'pl-own-cap', ui.own.ph_th));
              card.appendChild(th);
              var more = h('div', 'pl-own-more');
              function cap(text) { more.appendChild(h('div', 'pl-own-cap', text)); }
              if (foreign && L === 'ru') cap(ui.own.ph_tr);
              if (L === 'ru') {
                var tr = h('input', 'pl-inp'); tr.value = f.pali_phonetic_cyrillic || ''; 
                tr.setAttribute('aria-label', fmt(ui.own.aria_tr, { n: i + 1 }));
                tr.addEventListener('input', function () { f.pali_phonetic_cyrillic = tr.value; });
                more.appendChild(tr);
              }
              cap(ui.own.ph_tl);
              var tl = h('input', 'pl-inp pl-inp--tl'); tl.value = f[TLK] || ''; 
              tl.setAttribute('aria-label', fmt(ui.own.aria_tl, { n: i + 1 }));
              tl.addEventListener('input', function () { f[TLK] = tl.value; });
              more.appendChild(tl);
              if (foreign) card.appendChild(more);
              listBox.appendChild(card);
            });
          }
          paintList();

          function isBare(f) { return !String(f.pali_phonetic_thai || '').trim() && !String(f.pali_phonetic_cyrillic || '').trim(); }
          function leaveSheet() {
            var wrap = h('div', 'pl-modal'), sc = button('pl-scrim', null, close); sc.setAttribute('aria-label', ui.aria.close); wrap.appendChild(sc);
            var sh = h('div', 'pl-sheet pl-sheet--line'); sh.setAttribute('role', 'dialog'); sh.appendChild(h('span', 'pl-grab')); dragClose(sh, close);
            function close() { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }
            sh.appendChild(h('div', 'pl-h2', ui.own.leave_t));
            sh.appendChild(button('pl-btn pl-btn--pri', ui.own.save, function () { close(); doSave(); }));
            sh.appendChild(button('pl-btn', ui.own.leave_no, function () { close(); leave(); }));
            wrap.appendChild(sh); app.appendChild(wrap);
          }
          function bareSheet(all) {
            var wrap = h('div', 'pl-modal'), sc = button('pl-scrim', null, close); sc.setAttribute('aria-label', ui.aria.close); wrap.appendChild(sc);
            var sh = h('div', 'pl-sheet pl-sheet--line'); sh.setAttribute('role', 'dialog'); sh.appendChild(h('span', 'pl-grab')); dragClose(sh, close);
            function close() { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }
            sh.appendChild(h('div', 'pl-h2', all ? ui.own.bare_t : ui.own.bare_some));
            sh.appendChild(h('p', 'pl-lead', ui.own.bare));
            sh.appendChild(button('pl-btn pl-btn--pri', ui.cycle.add_text, function () {
              close(); var k = p.phrases.findIndex(isBare), c = listBox.children[k]; if (c) { c.scrollIntoView({ block: 'center' }); c.querySelector('input').focus(); }
            }));
            sh.appendChild(button('pl-btn', ui.own.bare_save, function () { close(); doSave(true); }));
            wrap.appendChild(sh); app.appendChild(wrap);
          }
          function doSave(force) {
            force = force === true;
            say(m, '');
            var probs = ownProblems(p);
            if (probs.length) { say(m, probs.slice(0, 3).join(' '), true); return; }
            save.disabled = true;
            if (!ctx.files.available) { say(m, ui.own.err_store, true); save.disabled = false; return; }
            // Без текста метод слабее: говорим один раз, при сохранении, и не запрещаем
            var bareNow = p.phrases.filter(isBare), had = orig ? orig.phrases.filter(isBare).length : 0;
            if (bareNow.length > had && !force) { save.disabled = false; bareSheet(bareNow.length === p.phrases.length); return; }
            // Аудио: каждый файл под ключом <молитва>/<запись>; старые записи, которых больше нет, удаляются
            var live = {}, jobs = [];
            p.phrases.forEach(function (f, i) {
              var key = p.id + '/' + f._k + '-' + Date.now().toString(36);
              if (pending[f._k]) { jobs.push(ctx.files.set(key, pending[f._k])); f.audio = 'file:' + key; }
              else f.audio = f._src;
              live[f.audio] = 1;
              f.id = i + 1;
            });
            Promise.all(jobs).then(function () {
              (orig ? orig.phrases : []).forEach(function (f) { if (!live[f.audio] && f.audio.indexOf('file:') === 0) ctx.files.remove(f.audio.slice(5)).catch(function () {}); });
              var clean = { id: p.id, prayer: { name_pali_phonetic_thai: p.prayer.name_pali_phonetic_thai.trim(), name_pali_phonetic_cyrillic: (p.prayer.name_pali_phonetic_cyrillic || '').trim(), about: String(p.prayer.about || '').trim().slice(0, 1500) },
                author: { source_audio: p.author && p.author.source_audio ? p.author.source_audio : ui.own.source_me },
                phrases: p.phrases.map(function (f) { var o = { id: f.id, audio: f.audio, _name: f._name || '', pali_phonetic_thai: String(f.pali_phonetic_thai || '').trim(), pali_phonetic_cyrillic: String(f.pali_phonetic_cyrillic || '').trim() }; o[TLK] = String(f[TLK] || '').trim(); return o; }) };
              var list = ownList().filter(function (x) { return x.id !== clean.id; }).concat([clean]);
              if (!saveOwnList(list)) throw new Error('storage');
              // Число предложений поменялось — прогресс шагов этой молитвы начинается заново
              if (orig && orig.phrases.length !== clean.phrases.length) { var all = allProg(); delete all[clean.id]; keep(K.prog, all); }
              pcmCache = {};
              ctx.files.persist();
              ctx.track('own-saved'); done = true; hold = null;
              // Правили готовую запись — назад, откуда пришли; новая — сразу к учёбе
              if (orig) leave(); else { keep(K.cur, clean.id); screenToday(); }
            }).catch(function () { save.disabled = false; say(m, ui.own.err_store, true); });
          }
          return { cleanup: function () { stopAudio(); } };
        });
      }
      function removeOwn(p) {
        var jobs = p.phrases.map(function (f) { return f.audio.indexOf('file:') === 0 ? ctx.files.remove(f.audio.slice(5)).catch(function () {}) : Promise.resolve(); });
        return Promise.all(jobs).then(function () {
          saveOwnList(ownList().filter(function (x) { return x.id !== p.id; }));
          var all = allProg(); delete all[p.id]; keep(K.prog, all);
          if (ctx.storage.get(K.cur) === p.id) drop0(K.cur);
          var cy = cleanCycle(ctx.storage.get(K.cyc)); if (cy && cy.pid === p.id) drop0(K.cyc);
        });
      }
      // Файл своей молитвы: JSON с аудио в base64 — им можно поделиться и загрузить на другом устройстве
      function ownToJson(p) {
        return Promise.all(p.phrases.map(function (f) {
          var g = f.audio.indexOf('file:') === 0 ? ctx.files.get(f.audio.slice(5)) : Promise.resolve(null);
          return g.then(function (blob) { return blob ? blobToB64(blob).then(function (b) { return { b: b, t: blob.type || 'audio/mpeg' }; }) : null; });
        })).then(function (aud) {
          return { app: 'player', kind: 'prayer', version: 1, prayer: p.prayer, author: p.author,
            phrases: p.phrases.map(function (f, i) { var o = { pali_phonetic_thai: f.pali_phonetic_thai || '', pali_phonetic_cyrillic: f.pali_phonetic_cyrillic || '', name: f._name || '', audio_type: aud[i] ? aud[i].t : '', audio_base64: aud[i] ? aud[i].b : '' }; o[TLK] = f[TLK] || ''; return o; }) };
        });
      }
      function exportOwn(p, m) {
        saveFile('player-' + p.id + '.json', function () { return ownToJson(p).then(function (o) { return JSON.stringify(o); }); }, m, function () { say(m, ui.own.exported); })
          .catch(function () { say(m, ui.own.err_store, true); });
      }
      function ownFromJson(o) {
        if (!o || o.app !== 'player' || o.kind !== 'prayer' || !Array.isArray(o.phrases) || !o.phrases.length || o.phrases.length > 40) return null;
        var p = { id: newOwnId(), prayer: { name_pali_phonetic_thai: String((o.prayer || {}).name_pali_phonetic_thai || '').slice(0, 200), name_pali_phonetic_cyrillic: String((o.prayer || {}).name_pali_phonetic_cyrillic || '').slice(0, 200), about: String((o.prayer || {}).about || '').slice(0, 1500) },
          author: { source_audio: String((o.author || {}).source_audio || ui.own.source_me).slice(0, 200) }, phrases: [] };
        var blobs = [];
        for (var i = 0; i < o.phrases.length; i++) {
          var f = o.phrases[i] || {};
          if (typeof f.audio_base64 !== 'string' || !f.audio_base64) return null;
          try { blobs.push(b64ToBlob(f.audio_base64, /^audio\/[a-z0-9.+-]+$/.test(f.audio_type || '') ? f.audio_type : 'audio/mpeg')); } catch (e) { return null; }
          var nf = { id: i + 1, _name: String(f.name || '').slice(0, 120), pali_phonetic_thai: String(f.pali_phonetic_thai || '').slice(0, 400), pali_phonetic_cyrillic: String(f.pali_phonetic_cyrillic || '').slice(0, 400) };
          nf[TLK] = String(f[TLK] || '').slice(0, 400);
          p.phrases.push(nf);
        }
        return ownProblems(p).length ? null : { p: p, blobs: blobs };
      }
      function storeOwn(r) {
        return Promise.all(r.blobs.map(function (b, i) { var key = r.p.id + '/k' + i + '-' + Date.now().toString(36); r.p.phrases[i].audio = 'file:' + key; return ctx.files.set(key, b); }))
          .then(function () { if (!saveOwnList(ownList().concat([r.p]))) throw new Error('storage'); ctx.files.persist(); return r.p; })
          .catch(function () { var x = new Error('store'); x.store = true; throw x; });
      }
      function importOwn(file, m) {
        if (file.size > 60 * 1024 * 1024) { say(m, ui.own.err_file, true); return; }
        file.text().then(function (t) {
          var r = ownFromJson(JSON.parse(t));
          if (!r) { say(m, ui.own.err_file, true); return; }
          return storeOwn(r).then(function (p) { keep(K.cur, p.id); ctx.track('own-import'); screenToday(); });
        }).catch(function (e) { say(m, e && e.store ? ui.own.err_store : ui.own.err_file, true); });
      }

      // --- Настройки и данные ---
      function screenSettings(to) {
        step('set', function () { screenSettings(to); });
        show(function () {
          app.appendChild(topBar(icoButton('back', ui.aria.back, screenToday)));
          var body = h('div', 'pl-body');
          body.appendChild(h('h2', 'pl-h1', ui.set.title));
          var c1 = h('div', 'pl-card pl-card--set');
          var r1 = h('div', 'pl-set-row');
          var t1 = h('div', 'pl-grow'); t1.appendChild(h('div', '', ui.set.len)); t1.appendChild(h('div', 'pl-note0', ui.set.len_note));
          r1.appendChild(t1);
          r1.appendChild(stepper(function () { return settings().len; }, function (v) { saveSettings({ len: v }); }));
          c1.appendChild(r1);
          body.appendChild(c1);

          var c2 = h('div', 'pl-card pl-card--set');
          c2.appendChild(h('div', 'pl-set-h', ui.set.data));
          c2.appendChild(h('p', 'pl-note0', ui.set.data_note));
          var row = h('div', 'pl-set-btns');
          var m = msgBox();
          row.classList.add('pl-copy-row'); row.appendChild(button('pl-btn', ui.set.export, function () { exportAll(m); }));
          var imp = button('pl-btn', ui.set.import, function () {
            pickFile('application/json,.json', false, function (files) {
              files[0].text().then(function (t) {
                var o = JSON.parse(t);
                if (!o || o.app !== 'player' || o.kind !== 'backup') throw new Error('bad');
                if (!imp.getAttribute('data-sure')) { pendingBackup = o; imp.setAttribute('data-sure', '1'); say(m, ui.set.import_sure); imp.textContent = ui.set.import_ok; return; }
              }).catch(function () { say(m, ui.set.err_file, true); });
            });
          });
          var pendingBackup = null;
          imp.addEventListener('click', function (e) {
            if (imp.getAttribute('data-sure') && pendingBackup) { e.stopImmediatePropagation(); importAll(pendingBackup, m); }
          }, true);
          row.appendChild(imp);
          c2.appendChild(row);
          c2.appendChild(m);
          var home = h('details', 'pl-details');
          home.appendChild(h('summary', '', ui.set.home));
          ui.set.home_steps.forEach(function (s) { home.appendChild(h('p', 'pl-note0', s)); });
          c2.appendChild(home);
          body.appendChild(c2);

          var cc = contribCard();
          body.appendChild(cc);
          if (to === 'contrib') setTimeout(function () { body.scrollTop += cc.getBoundingClientRect().top - body.getBoundingClientRect().top; }, 0);

          var c3 = h('div', 'pl-card pl-card--set');
          c3.appendChild(h('div', 'pl-set-h', ui.set.help));
          c3.appendChild(h('p', 'pl-note0', ui.set.help_about));
          var hp = h('p', 'pl-note0');
          var parts = String(ui.set.help_text).split('{link}');
          hp.appendChild(document.createTextNode(parts[0] || ''));
          var a = h('a', '', ui.set.help_link); a.href = ui.set.help_url; a.target = '_blank'; a.rel = 'noopener';
          hp.appendChild(a);
          hp.appendChild(document.createTextNode(parts[1] || ''));
          c3.appendChild(hp);
          body.appendChild(c3);

          var c4 = h('div', 'pl-card pl-card--set');
          c4.appendChild(h('div', 'pl-set-h', ui.set.reset));
          c4.appendChild(h('p', 'pl-note0', ui.set.reset_note));
          c4.appendChild(button('pl-btn pl-btn--danger', ui.set.reset_btn, resetSheet));
          body.appendChild(c4);
          app.appendChild(body);
          app.appendChild(foot());
        });
      }
      // Начать с чистого листа: только прогресс или всё
      function resetSheet() {
        var what = 'prog';
        var wrap = h('div', 'pl-modal');
        var scrim = button('pl-scrim', null, function () { close(); });
        scrim.setAttribute('aria-label', ui.aria.close);
        wrap.appendChild(scrim);
        var sh = h('div', 'pl-sheet pl-sheet--line');
        sh.setAttribute('role', 'dialog');
        sh.appendChild(h('span', 'pl-grab'));
        dragClose(sh, function () { close(); });
        sh.appendChild(h('div', 'pl-h2', ui.set.reset_q));
        var opts = h('div', 'pl-choice-list');
        opts.setAttribute('role', 'radiogroup');
        [['prog', ui.set.reset_prog, ui.set.reset_prog_note], ['all', ui.set.reset_all, ui.set.reset_all_note]].forEach(function (o) {
          var b = button('pl-choice', null, function () { what = o[0]; paint(); });
          b.setAttribute('role', 'radio');
          b.setAttribute('data-v', o[0]);
          b.appendChild(h('span', 'pl-choice-c'));
          var t = h('div', 'pl-grow'); t.appendChild(h('div', 'pl-choice-t', o[1])); t.appendChild(h('div', 'pl-note0', o[2]));
          b.appendChild(t);
          opts.appendChild(b);
        });
        function paint() { Array.prototype.forEach.call(opts.children, function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-v') === what)); }); }
        paint();
        sh.appendChild(opts);
        sh.appendChild(h('p', 'pl-warn', ui.set.reset_warn));
        var m = msgBox();
        sh.appendChild(button('pl-btn', ui.set.export, function () { exportAll(m); }));
        sh.appendChild(m);
        var row = h('div', 'pl-know-row');
        row.appendChild(button('pl-btn', ui.set.reset_cancel, function () { close(); }));
        row.appendChild(button('pl-btn pl-btn--danger-fill', ui.set.reset_go, function () {
          stopAudio();
          drop0(K.prog); drop0(K.cyc);
          var done = ctx.files.available ? ctx.files.remove(SAFE).catch(function () {}) : Promise.resolve();
          if (what === 'all') {
            done = done.then(function () { return Promise.all(ownList().map(removeOwn)); }).then(function () {
              drop0(K.own);
              BACKUP_KEYS.forEach(function (k) { drop0(K[k]); });
              drop0(K.prog); drop0(K.cyc);
              pcmCache = {};
            });
          }
          done.catch(function (err) { ctx.reportError(err); }).then(function () { ctx.track('reset-' + what); screenToday(); });
        }));
        sh.appendChild(row);
        wrap.appendChild(sh);
        openSheet(wrap, 'reset', resetSheet);
        function close() { closeSheet(wrap); }
      }
      // Карточка «Ошибки в записях»: счётчики, «кто вы», файл для сообщества
      function contribStats() {
        var all = fixes(), nFix = 0, nNew = 0, nVer = 0;
        Object.keys(all).forEach(function (pid) { Object.keys(all[pid]).forEach(function (i) { nFix++; if (!all[pid][i].sent) nNew++; }); });
        var v = verifs();
        Object.keys(v).forEach(function (pid) { Object.keys(v[pid]).forEach(function () { nVer++; }); });
        return { fix: nFix, fresh: nNew, ver: nVer, marks: liveMarks().length };
      }
      function contribCard() {
        var c = h('div', 'pl-card pl-card--set pl-contrib');
        c.appendChild(h('div', 'pl-set-h', ui.contrib.title));
        var s0 = contribStats();
        var stats = h('div', 'pl-stats'), here = function () { screenSettings('contrib'); };
        // Есть что показать — строка ведёт к списку; ноль — просто счёт
        function stat(n, forms, cls, open) {
          var d = n ? button('pl-stat ' + cls, null, open) : h('div', 'pl-stat pl-stat--0');
          d.appendChild(h('span', 'pl-stat-n', ctx.num(n))); d.appendChild(h('span', 'pl-grow', plural(n, forms))); if (n) d.appendChild(icon('chev', 18)); stats.appendChild(d);
        }
        stat(s0.fix, ui.contrib.f_fix, 'pl-stat--fix', function () { screenMarks(here); });
        stat(s0.ver, ui.contrib.f_ver, 'pl-stat--ver', function () { screenChecked(here); });
        stat(s0.marks, ui.contrib.f_mark, '', function () { screenMarks(here); });
        c.appendChild(stats);
        c.appendChild(h('p', 'pl-note0', ui.contrib.text));
        var lab = h('div', 'pl-label0 pl-who-h', ui.contrib.who); lab.appendChild(h('span', 'pl-opt', ' · ' + ui.contrib.who_opt));
        c.appendChild(lab);
        c.appendChild(h('p', 'pl-note0 pl-who-why', ui.contrib.who_why));
        // Выбор одной кнопки из ряда; второе нажатие снимает выбор
        function picker(cls, keys, names, store, after, pick) {
          var box = h('div', cls); box.setAttribute('role', 'radiogroup');
          function paint() { var v = ctx.storage.get(store) || ''; [].forEach.call(box.children, function (b) { b.setAttribute('aria-checked', String(b.dataset.k === v)); }); if (after) after(v); }
          keys.forEach(function (k, idx) {
            var b = button('pl-who-c', names[idx], function () { if (ctx.storage.get(store) === k) drop0(store); else keep(store, k); if (pick) pick(); paint(); });
            b.setAttribute('role', 'radio'); b.dataset.k = k; box.appendChild(b);
          });
          return { box: box, paint: paint };
        }
        var yrs = h('div', 'pl-yrs');
        var yl = h('div', 'pl-label0'); yrs.appendChild(yl);
        var yp = picker('pl-who pl-who--2 pl-who--yrs', ['0', '1-4', '5-9', '10+'], ui.contrib.years_list, K.yrs);
        yrs.appendChild(yp.box); yp.paint();
        var wp = picker('pl-who pl-who--2', WHO, ui.contrib.who_list, K.who, function (v) { var k = ['monk', 'nun', 'novice', 'novice_f'].indexOf(v); yrs.hidden = k < 0; yl.textContent = k < 0 ? '' : ui.contrib.years[k]; }, function () { drop0(K.yrs); yp.paint(); });
        wp.paint();
        c.appendChild(wp.box); c.appendChild(yrs);
        var m = msgBox();
        var sb = button('pl-btn pl-btn--pri', null, function () {
          var st = contribStats();
          if (!st.fix && !st.ver) { say(m, ui.contrib.nothing, true); return; }
          saveFile('player-oshibki-' + new Date().toISOString().slice(0, 10) + '.json', function () { return JSON.stringify(fixFile()); }, m, function () {
            var all = fixes(); Object.keys(all).forEach(function (pid) { Object.keys(all[pid]).forEach(function (i) { all[pid][i].sent = true; }); });
            keep(K.fix, all);
            ctx.track('fixes-export');
            say(m, fmt(ui.contrib.saved, { n: ctx.num(st.fix) }));
          }).catch(function () { say(m, ui.set.err_save, true); });
        });
        sb.appendChild(icon('file', 20)); sb.appendChild(document.createTextNode(ui.contrib.save));
        c.appendChild(sb);
        c.appendChild(m);
        var sp = h('p', 'pl-note0');
        var parts = String(ui.contrib.send).split('{link}');
        sp.appendChild(document.createTextNode(parts[0] || ''));
        var a = h('a', '', ui.set.help_link); a.href = ui.set.help_url; a.target = '_blank'; a.rel = 'noopener';
        sp.appendChild(a);
        sp.appendChild(document.createTextNode(parts[1] || ''));
        c.appendChild(sp);
        return c;
      }
      // Файл для сообщества: только исправления и проверки, без прогресса
      var WHO = ['monk', 'nun', 'novice', 'novice_f', 'layman', 'laywoman'];
      function fixFile() {
        var who = WHO.indexOf(ctx.storage.get(K.who)) < 0 ? null : ctx.storage.get(K.who);
        var o = { app: 'player', kind: 'fixes', version: 1, lang: L, app_version: String(ctx.data.version || ''), date: new Date().toISOString().slice(0, 10), who: who, years: who ? ctx.storage.get(K.yrs) || null : null, fixes: [], checks: [] };
        var all = fixes(), v = verifs(), ed = edits();
        Object.keys(all).forEach(function (pid) {
          var p = prayerById(pid);
          Object.keys(all[pid]).forEach(function (i) {
            var f = all[pid][i], e = (ed[pid] || {})[i] || {};
            o.fixes.push({ record: pid, record_name: p ? titleOf(p) : '', n: Number(i), audio: f.audio || null, tradition: !!f.tradition, note: f.note || '', changed: f.changed || [], base: f.base || {}, now: { th: e.th || (f.base || {}).th || '', tr: e.tr || (f.base || {}).tr || '', tl: e.tl || (f.base || {}).tl || '' }, record_version: f.ver || '', date: f.at || '' });
          });
        });
        Object.keys(v).forEach(function (pid) { Object.keys(v[pid]).forEach(function (i) { o.checks.push({ record: pid, n: Number(i), ok: v[pid][i] === 'ok' }); }); });
        return o;
      }
      var BACKUP_KEYS = ['prog', 'set', 'edit', 'frag', 'cur', 'fix', 'ver', 'mark', 'who', 'yrs'];
      function exportAll(m) {
        var o = { app: 'player', kind: 'backup', version: 1, lang: L, date: new Date().toISOString().slice(0, 10), data: {}, own: [] };
        BACKUP_KEYS.forEach(function (k) { var v = ctx.storage.get(K[k]); if (v !== null && v !== undefined) o.data[k] = v; });
        saveFile('player-backup-' + o.date + '.json', function () {
          var own = ownList();
          if (!own.length) return JSON.stringify(o);
          return Promise.all(own.map(ownToJson)).then(function (list) {
            o.own = list.map(function (x, i) { x.id = own[i].id; return x; });
            return JSON.stringify(o);
          });
        }, m, function () { say(m, ui.set.exported); }).catch(function () { say(m, ui.set.err_save, true); });
      }
      function importAll(o, m) {
        var parsed = (Array.isArray(o.own) ? o.own : []).map(function (x) { var r = ownFromJson(x); if (r && typeof x.id === 'string' && OWN_ID_RE.test(x.id)) r.p.id = x.id; return r; });
        if (parsed.some(function (r) { return !r; })) { say(m, ui.set.err_file, true); return; }
        // Заменить всё: старые записи убираем, только когда новые уже сохранены; не вышло — возвращаем как было
        var old = ownList(); saveOwnList([]);
        parsed.reduce(function (pr, r) { return pr.then(function () { return storeOwn(r); }); }, Promise.resolve()).then(function () {
          var live = {}; ownList().forEach(function (p) { p.phrases.forEach(function (f) { live[f.audio] = 1; }); });
          return Promise.all([].concat.apply([], old.map(function (p) { return p.phrases; })).filter(function (f) { return !live[f.audio] && f.audio.indexOf('file:') === 0; }).map(function (f) { return ctx.files.remove(f.audio.slice(5)).catch(function () {}); }));
        }, function (e) { saveOwnList(old); throw e;
        }).then(function () {
          BACKUP_KEYS.forEach(function (k) { if (o.data && o.data[k] !== undefined) keep(K[k], o.data[k]); else drop0(K[k]); });
          drop0(K.cyc);
          pcmCache = {};
          ctx.track('backup-import');
          screenToday();
        }).catch(function (e) { say(m, e && e.store ? ui.own.err_store : ui.set.err_file, true); });
      }

      var dead = false;
      // Старт: незаконченное занятие — сразу к нему (на паузе), иначе «Сегодня». Тексты записей здесь не ждём
      var cy = cleanCycle(ctx.storage.get(K.cyc));
      var p = cy && prayerById(cy.pid);
      var u = p && unitById(p, cy.uid);
      if (p && u && stateOf(progOf(p), u.id) === 'cycle') screenCycle(p, u, cy, false, true);
      else { if (cy) drop0(K.cyc); screenToday(); }
      safeBack().then(function (ok) { if (ok && !dead && shown) { screenToday(); toast(ui.set.back); } else safeSoon(); });
      if (safeData() && ctx.files.available) ctx.files.persist();
      function onAway() { if (document.visibilityState === 'hidden') safeNow(); }
      document.addEventListener('visibilitychange', onAway);

      return {
        go: go,
        hold: function () { return !!hold && hold() === true; },
        keep: keepTop, // окно сейчас закроется: запомнить место, пока экран виден
        // Окно закрыли, но «Вперёд» может вернуть: гасим экран и звук, цепочку шагов помним
        hide: function () {
          safeNow();
          if (screenCleanup) { try { screenCleanup(); } catch (e) { /* ничего */ } screenCleanup = null; }
          screenNo++; shown = null; hold = null;
          steps.forEach(function (x) { x.wrap = null; });
          stopAudio(); mediaSession('', '', 0, null); freeUrls(); pcmCache = {};
          clear(app);
        },
        unmount: function () {
          dead = true; document.removeEventListener('visibilitychange', onAway); safeNow();
          if (screenCleanup) { try { screenCleanup(); } catch (e) { /* ничего */ } }
          stopAudio();
          freeUrls(); if (endU) URL.revokeObjectURL(endU);
          try { audio.removeAttribute('src'); audio.load(); } catch (e) { /* ничего */ }
          if (actx && actx.close) { try { actx.close(); } catch (e) { /* ничего */ } }
          mediaSession('', '', 0, null);
          if (app.parentNode) app.parentNode.removeChild(app);
        }
      };
    }
  });
})();
