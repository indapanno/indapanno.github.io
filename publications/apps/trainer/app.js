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
  var NEW_PER_DAY = 10;                // порция дня: новых карточек
  var MORE_NEW = 5;                    // «Заниматься дальше»: ещё столько новых за раз (без потолка)
  var MORE_SCN = 2;                    // и до стольких новых сценариев
  var AHEAD_MAX = 20;                  // «Повторить наперёд»: карточек за раз
  var GOALS = [15, 20, 30, 45];        // дневная цель, минут; ниже 15 нельзя
  // Время занятия идёт только на экранах, где вспоминают и сверяют. Без касаний, прокрутки и клавиш таймер встаёт
  // на паузу: на вопросе и ответе карточки через 15 с, в сценарии (вопрос и разбор) через 45 с
  var IDLE_BY_SCREEN = { front: 15000, answer: 15000, scn: 45000, scnres: 45000 };
  function countsTime(screenName) { return Object.prototype.hasOwnProperty.call(IDLE_BY_SCREEN, screenName); }
  function idleMs(screenName) { return countsTime(screenName) ? IDLE_BY_SCREEN[screenName] : 0; }
  var UNDO_MS = 5000;   // сколько висит «Отменить» после отметки
  var PRACTICE_MAX = 3;                // «Не помню» в одном занятии — не больше трёх повторов карточки
  var USER_SETS_MAX = 20;              // своих наборов
  var FILE_MAX = 200 * 1024;           // файл своего набора и своих слов
  var BACKUP_MAX = 5 * 1024 * 1024;   // файл резервной копии (2000 отметок колокольчика и 500 записей не влезают в 200 КБ)
  var NOTE_MAX = 2000;                 // символов в одной записи «Ваш случай»
  var OWN_MEANING_MAX = 60, OWN_WORD_MAX = 40, OWN_WORDS_MAX = 8;
  var USER_COLL = 'my';                // коллекция своих наборов
  var SCN_INTERVALS = [7, 30];         // сценарий решён верно — через 7, потом через 30 дней; с ошибкой — завтра
  var SCN_NEW_PER_DAY = 3;             // новых сценариев в день
  var NOTES_MAX = 500;                 // записей «Ваш случай»
  var BELL_MIN = 5;                    // с этого числа отметок за период — главный ответ («чаще всего»)
  var BELL_MAX = 2000;                 // отметок колокольчика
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
  // Есть ли у объекта собственный ключ (не унаследованный: «__proto__», «constructor» в загруженном файле — не карточки)
  function own(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function cleanSrs(rec, validKeys) {
    var out = {}, src = rec && typeof rec === 'object' && rec.c && typeof rec.c === 'object' ? rec.c : {};
    Object.keys(src).forEach(function (k) {
      if (!own(validKeys, k)) return;
      var x = src[k] || {}, y = {};
      if (validSide(x.f)) y.f = x.f;
      if (validSide(x.r) && y.f) y.r = x.r;
      if (y.f) out[k] = y;
    });
    return out;
  }

  // День: { d: номер дня, s: секунды живого времени, nw: новых сегодня, rv: ответов сегодня, ns / sc: новых / всех сценариев сегодня,
  //         ex / xs: сколько новых карточек / сценариев добавлено сверх порции («Заниматься дальше»), gs: показан ли экран минимума,
  //         done: [номера дней, когда цель набрана] }
  function rollDay(rec, today) {
    var done = rec && Array.isArray(rec.done) ? rec.done.filter(function (x) { return typeof x === 'number' && x > today - 400 && x <= today; }) : [];
    var pos = function (v) { return typeof v === 'number' && v > 0 ? v : 0; };
    if (rec && rec.d === today && typeof rec.s === 'number') {
      return { d: today, s: Math.max(0, rec.s), nw: pos(rec.nw), rv: pos(rec.rv), ns: pos(rec.ns), sc: pos(rec.sc), ex: pos(rec.ex), xs: pos(rec.xs), gs: !!rec.gs, done: done };
    }
    return { d: today, s: 0, nw: 0, rv: 0, ns: 0, sc: 0, ex: 0, xs: 0, gs: false, done: done };
  }
  // Слияние дня с записанным другой копией тренажёра (вторая вкладка, старая версия из кэша): каждая держит день
  // в памяти и записывает его целиком. Для того же дня счётчики берём большие, отметку «экран минимума показан» не снимаем,
  // дни целей объединяем. mem меняется на месте; другой день в хранилище не трогает mem
  function mergeDay(mem, stored) {
    if (!mem || !stored || typeof stored !== 'object' || stored.d !== mem.d) return mem;
    ['s', 'nw', 'rv', 'ns', 'sc', 'ex', 'xs'].forEach(function (k) {
      if (typeof stored[k] === 'number' && isFinite(stored[k]) && stored[k] > (mem[k] || 0)) mem[k] = stored[k];
    });
    if (stored.gs === true) mem.gs = true;
    var seen = {}, done = [];
    (mem.done || []).concat(Array.isArray(stored.done) ? stored.done : []).forEach(function (x) {
      if (typeof x === 'number' && x <= mem.d && !seen[x]) { seen[x] = true; done.push(x); }
    });
    mem.done = done.sort(function (a, b) { return a - b; });
    return mem;
  }
  // Записи прогресса для ключей, которых в каталоге нет (набор переименован в новой версии, свой набор временно невалиден):
  // их не стираем, а храним как есть — вернётся карточка, вернётся и прогресс
  function unknownEntries(src, validKeys) {
    var out = {};
    if (!src || typeof src !== 'object') return out;
    Object.keys(src).forEach(function (k) {
      if (k === '__proto__' || own(validKeys, k)) return;
      if (src[k] && typeof src[k] === 'object') out[k] = src[k];
    });
    return out;
  }
  function withUnknown(extra, c) {
    var o = {};
    Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; });
    Object.keys(c || {}).forEach(function (k) { o[k] = c[k]; });
    return o;
  }
  // Резервная копия перед записью: только известные ключи, только объекты; записи «Ваш случай» — строки разумной длины
  function cleanBackup(data, keys) {
    var out = {};
    if (!data || typeof data !== 'object') return out;
    keys.forEach(function (k) {
      if (!own(data, k)) return;
      var v = data[k];
      if (!v || typeof v !== 'object' || Array.isArray(v)) return;
      if (k === 'notes') {
        var items = Array.isArray(v.items) ? v.items.filter(function (x) {
          return x && typeof x === 'object' && typeof x.s === 'string' && x.s.length <= 200 && typeof x.t === 'string' && x.t.length <= NOTE_MAX && typeof x.at === 'number' && isFinite(x.at);
        }).map(function (x) { return { s: x.s, t: x.t, at: x.at }; }).slice(-NOTES_MAX) : [];
        if (items.length) out[k] = { v: 1, items: items };
        return;
      }
      out[k] = v;
    });
    return out;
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
  // Варианты ответов: на пали (название карточки) или по-русски (смысл). Сценарии — проверка, по умолчанию на пали;
  // колокольчик — быстрая отметка мгновения, по умолчанию по-русски
  var LABELS_DEFAULT = { scn: 'pali', bell: 'ru' };
  function cleanLabels(r) {
    var x = r && typeof r === 'object' ? r : {};
    return { scn: x.scn === 'ru' || x.scn === 'pali' ? x.scn : LABELS_DEFAULT.scn, bell: x.bell === 'ru' || x.bell === 'pali' ? x.bell : LABELS_DEFAULT.bell };
  }
  // Подпись ответа: name — название карточки, meaning — смысл (свой, если есть); full — с другим в скобках (для разбора)
  function answerText(mode, name, meaning, full) {
    var a = mode === 'pali' ? name : meaning, b = mode === 'pali' ? meaning : name;
    return full ? a + ' (' + b + ')' : a;
  }
  // Сегодня в днях цели — только если набрано не меньше текущей цели (цель меняли — пересчитываем).
  // Прошлые дни не трогаем. Возвращает true, если список изменился
  function goalToday(day, goalSec) {
    var met = day.s >= goalSec, has = day.done.indexOf(day.d) !== -1;
    if (met === has) return false;
    if (met) day.done.push(day.d);
    else day.done = day.done.filter(function (x) { return x !== day.d; });
    day.done.sort(function (a, b) { return a - b; });
    return true;
  }

  // Проверка набора — те же правила, что checkSet в check.js (тест сверяет их на примерах).
  // Возвращает список проблем { code, n? } (n — номер карточки); тексты — в ui.my.issues.
  function validateSet(st) {
    var p = [];
    var str = function (v) { return typeof v === 'string' && v.trim() !== ''; };
    var strs = function (v, min, max) { return Array.isArray(v) && v.length >= min && v.length <= max && v.every(str); };
    if (!st || typeof st !== 'object' || Array.isArray(st)) return [{ code: 'object' }];
    if (!str(st.id) || !ID_RE.test(st.id)) p.push({ code: 'id' });
    if (!str(st.title)) p.push({ code: 'title' });
    if ('level' in st && [1, 2, 3, 4].indexOf(st.level) === -1) p.push({ code: 'level' });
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
    // Сценарии своего набора: вопросы только по этому набору (поле set можно не писать)
    if ('scenarios' in st) {
      if (!Array.isArray(st.scenarios)) p.push({ code: 'scenario', s: 1 });
      else {
        var sids = {};
        st.scenarios.forEach(function (x, i) {
          var bad = scenarioProblem(x, function (setId) { return !setId || setId === st.id ? ids : null; });
          if (!bad && sids[x.id]) bad = true;
          if (bad) p.push({ code: 'scenario', s: i + 1 }); else sids[x.id] = true;
        });
      }
    }
    return p;
  }

  // Отпечаток набора: cyrb53 от JSON с ключами по алфавиту. Так тренажёр узнаёт набор Индапаньо, загруженный из файла
  function canonical(v) {
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canonical(v[k]); }).join(',') + '}';
    return JSON.stringify(v);
  }
  function setHash(st) {
    var s = canonical(st), h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < s.length; i++) { var ch = s.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    var out = (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
    while (out.length < 14) out = '0' + out;
    return out;
  }

  // Сценарий: { id, context: life|practice, text, ask: [{ set?, q, answer: [id карточек], ok?, multi?, why? }], explain, prompt? }.
  // cardsOf(setId) — словарь id карточек набора или null. Возвращает true, если в сценарии ошибка.
  function scenarioProblem(x, cardsOf) {
    var str = function (v) { return typeof v === 'string' && v.trim() !== ''; };
    if (!x || typeof x !== 'object' || !str(x.id) || !ID_RE.test(x.id) || ['life', 'practice'].indexOf(x.context) === -1 || !str(x.text) || !str(x.explain)) return true;
    if ('prompt' in x && !str(x.prompt)) return true;
    if (!Array.isArray(x.ask) || !x.ask.length || x.ask.length > 6) return true;
    return x.ask.some(function (a) {
      if (!a || !str(a.q) || !Array.isArray(a.answer) || !a.answer.length) return true;
      var ids = cardsOf(a.set);
      if (!ids) return true;
      var all = a.answer.concat(Array.isArray(a.ok) ? a.ok : []);
      if ('ok' in a && (!Array.isArray(a.ok) || !a.ok.length)) return true;
      var seen = {};
      if (all.some(function (id) { var bad = typeof id !== 'string' || !ids[id] || seen[id]; seen[id] = true; return bad; })) return true;
      if ((a.answer.length > 1 || a.ok) && a.multi !== true) return true;
      if ('multi' in a && a.multi !== true) return true;
      if ('why' in a && !str(a.why)) return true;
      return false;
    });
  }

  // Ответ на вопрос сценария верен, если выбраны все карточки ответа и ничего, кроме ответа и допустимых (ok)
  function checkAsk(chosen, ask) {
    var allowed = {};
    ask.answer.concat(ask.ok || []).forEach(function (id) { allowed[id] = true; });
    return ask.answer.every(function (id) { return chosen.indexOf(id) !== -1; }) && chosen.every(function (id) { return allowed[id]; });
  }

  // Повтор сценария: { s: шаг (−1 — с ошибкой), d: день показа }
  function scenarioNext(st, today, ok) {
    if (!ok) return { s: -1, d: today + 1 };
    var s = !st || st.s < 0 ? 0 : Math.min(st.s + 1, SCN_INTERVALS.length - 1);
    return { s: s, d: today + SCN_INTERVALS[s] };
  }

  // Набор пройден, если у каждой карточки обе стороны хоть раз отмечены «Помню»
  function setPassed(cardKeys, srs) {
    return cardKeys.length > 0 && cardKeys.every(function (k) { var r = srs[k]; return !!(r && r.f && r.f.n >= 1 && r.r && r.r.n >= 1); });
  }

  // Очередь сценариев: открытые (есть хотя бы один вопрос по пройденному набору), которым пора, затем новые — до newLeft.
  // opt: { scenarios: [{ key, sets: [ключи наборов вопросов] }], passed: { ключ набора: true }, st: { key: { s, d } }, today, newLeft }
  function buildScenarioQueue(opt) {
    var due = [], fresh = [], st = opt.st || {};
    opt.scenarios.forEach(function (x) {
      if (!x.sets.some(function (k) { return opt.passed[k]; })) return;
      var r = st[x.key];
      if (r) { if (r.d <= opt.today) due.push({ key: x.key, d: r.d }); }
      else fresh.push({ key: x.key });
    });
    due.sort(function (a, b) { return a.d - b.d; });
    return { due: due.map(function (x) { return x.key; }), fresh: fresh.slice(0, Math.max(0, opt.newLeft || 0)).map(function (x) { return x.key; }),
      unseen: fresh.length };
  }

  // Есть ли в наборе новые (ещё не начатые) карточки
  function hasNew(cardKeys, srs) { return cardKeys.some(function (k) { return !(srs[k] && srs[k].f); }); }
  // Выбранный набор начат целиком — следующий выбирается сам: сначала следующий по порядку в той же коллекции,
  // затем любой по порядку с начала. sets: [{ key, coll, cards: [ключи] }]. Новых нигде нет — набор остаётся прежним
  function nextActive(sets, srs, current) {
    var cur = null, i;
    for (i = 0; i < sets.length; i++) if (sets[i].key === current) { cur = i; break; }
    if (cur !== null && hasNew(sets[cur].cards, srs)) return current;
    if (cur !== null) {
      for (i = cur + 1; i < sets.length; i++) if (sets[i].coll === sets[cur].coll && hasNew(sets[i].cards, srs)) return sets[i].key;
    }
    for (i = 0; i < sets.length; i++) if (hasNew(sets[i].cards, srs)) return sets[i].key;
    return cur !== null ? current : (sets.length ? sets[0].key : null);
  }

  // «Повторить наперёд»: начатые стороны, срок которых ещё не пришёл, — самые близкие первыми.
  // Расписание это не меняет: «Помню» оставляет срок, «Не помню» — честный сигнал, карточка вернётся завтра
  function aheadQueue(cards, srs, today, limit) {
    var out = [];
    cards.forEach(function (c, i) {
      var rec = srs[c.key];
      if (!rec) return;
      ['f', 'r'].forEach(function (sd) { if (rec[sd] && rec[sd].d > today) out.push({ key: c.key, side: sd, due: rec[sd].d, i: i }); });
    });
    out.sort(function (a, b) { return a.due - b.due || a.i - b.i || (a.side === 'f' ? -1 : 1); });
    return out.slice(0, Math.max(0, limit)).map(function (x) { return { key: x.key, side: x.side, ahead: true }; });
  }

  // Режим тестера: «завтра» без ожидания — все дни и время в записях тренажёра сдвигаются на n дней назад
  function shiftDays(dump, n) {
    var o = JSON.parse(JSON.stringify(dump || {})), ms = n * 864e5;
    var num = function (v) { return typeof v === 'number' && isFinite(v); };
    if (o.srs && o.srs.c) Object.keys(o.srs.c).forEach(function (k) {
      ['f', 'r'].forEach(function (sd) { var x = o.srs.c[k] && o.srs.c[k][sd]; if (x) { if (num(x.d)) x.d -= n; if (num(x.o)) x.o -= n; } });
    });
    if (o.day) { if (num(o.day.d)) o.day.d -= n; if (Array.isArray(o.day.done)) o.day.done = o.day.done.map(function (d) { return num(d) ? d - n : d; }); }
    if (o.scen && o.scen.c) Object.keys(o.scen.c).forEach(function (k) { if (o.scen.c[k] && num(o.scen.c[k].d)) o.scen.c[k].d -= n; });
    if (o.bell && Array.isArray(o.bell.items)) o.bell.items.forEach(function (x) { if (x && num(x.t)) x.t -= ms; });
    if (o.notes && Array.isArray(o.notes.items)) o.notes.items.forEach(function (x) { if (x && num(x.at)) x.at -= ms; });
    return o;
  }
  // Режим тестера: отметить карточки пройденными — у каждой обе стороны хоть раз «Помню» (открывает сценарии и колокольчик)
  function markPassed(cardKeys, srs, today) {
    cardKeys.forEach(function (k) {
      var rec = srs[k] || {};
      ['f', 'r'].forEach(function (sd) {
        var x = rec[sd];
        if (!x) rec[sd] = { s: 0, d: today + 1, n: 1, o: today - 1 };
        else if (!(x.n >= 1)) rec[sd] = remember(x, today);
      });
      if (typeof rec.f.o !== 'number') rec.f.o = today - 1;
      srs[k] = rec;
    });
    return srs;
  }
  // Режим тестера: начать все карточки — прямая сторона каждой новой карточки как после первого «Помню»
  function markStarted(cardKeys, srs, today) {
    cardKeys.forEach(function (k) { if (!(srs[k] && srs[k].f)) srs[k] = { f: { s: 0, d: today + 1, n: 1, o: today } }; });
    return srs;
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

  // «Мои случаи»: только верные записи { s, t, at }, новые сверху
  function casesList(items) {
    return (Array.isArray(items) ? items : []).filter(function (x) {
      return x && typeof x.s === 'string' && typeof x.t === 'string' && x.t && typeof x.at === 'number';
    }).sort(function (a, b) { return b.at - a.at; });
  }
  // Убрать одну запись (первую с теми же s, t, at); остальные — как были
  function dropCase(items, x) {
    var out = [], done = false;
    (Array.isArray(items) ? items : []).forEach(function (y) {
      if (!done && y && x && y.s === x.s && y.t === x.t && y.at === x.at) { done = true; return; }
      out.push(y);
    });
    return out;
  }
  // Ответы одного вопроса колокольчика: доли от всех отметок, по убыванию, «не ясно» (?) в конце;
  // top — самые частые ответы (кроме «не ясно»): один — главный, несколько — поровну
  function bellView(counts) {
    var keys = Object.keys(counts || {}).filter(function (k) { return typeof counts[k] === 'number' && counts[k] > 0; });
    var tot = keys.reduce(function (n, k) { return n + counts[k]; }, 0);
    keys.sort(function (a, b) { return (a === '?') - (b === '?') || counts[b] - counts[a]; });
    var real = keys.filter(function (k) { return k !== '?'; }), max = real.length ? counts[real[0]] : 0;
    return {
      tot: tot,
      rows: keys.map(function (k) { return { k: k, n: counts[k], p: tot ? Math.round(counts[k] * 100 / tot) : 0 }; }),
      top: real.filter(function (k) { return counts[k] === max; })
    };
  }
  // Часть суток по часу: утро 5–11, день 12–16, вечер 17–22, ночь 23–4
  function dayPart(hour) { return hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'day' : hour >= 17 && hour < 23 ? 'evening' : 'night'; }
  // Сводка отметок: items [{ t: мс, a: { вопрос: ответ } }] за период с since.
  // Возвращает { total, q: { вопрос: { ответ: число } }, when: { вопрос: { ответ: { часть суток: число } } } }
  function bellSummary(items, since) {
    var out = { total: 0, q: {}, when: {} };
    (items || []).forEach(function (it) {
      if (!it || typeof it.t !== 'number' || it.t < since || !it.a || typeof it.a !== 'object') return;
      out.total++;
      var part = dayPart(new Date(it.t).getHours());
      Object.keys(it.a).forEach(function (q) {
        var a = it.a[q];
        if (typeof a !== 'string') return;
        out.q[q] = out.q[q] || {}; out.q[q][a] = (out.q[q][a] || 0) + 1;
        out.when[q] = out.when[q] || {}; out.when[q][a] = out.when[q][a] || {};
        out.when[q][a][part] = (out.when[q][a][part] || 0) + 1;
      });
    });
    return out;
  }

  // --- Напоминания (уведомления сайта; рассылает .github/scripts/push/remind.js раз в час) ---
  // Метки подписчика: b — колокольчик «язык.первый час.шаг.сколько раз» (часы UTC), r — часы напоминания о занятии
  // «язык.часы UTC по возрастанию» (ru.1.6.12), g — до какого момента (секунды Unix, местная полночь) дневной минимум
  // выполнен; 0 — не выполнен. Меток у подписчика не больше 6 (бесплатный план OneSignal), поэтому все часы — в одной r.
  var REM_TIMES = [1, 2, 3];                       // колокольчиков в день
  var REM_FROM = [6, 7, 8, 9, 10, 11, 12];         // окно колокольчика: с
  var REM_TO = [18, 19, 20, 21, 22, 23];           // до (последний звонок — в предыдущий час)
  var REM_HOURS = [];                              // часы напоминания о занятии — любые, и ночью
  for (var rh = 0; rh <= 23; rh++) REM_HOURS.push(rh);
  var REM_STUDY_MAX = 3;                           // напоминаний о занятии в день (столько ждёт remind.js)
  var REM_STEP_MAX = 8;                            // шаг между колокольчиками не больше 8 часов (столько ждёт remind.js)
  var REM_DEFAULT = { bell: { on: false, n: 2, from: 9, to: 21 }, study: { on: false, hours: [19] } };
  function pickOf(list, v, def) { return list.indexOf(v) !== -1 ? v : def; }
  function cleanRem(r) {
    var b = r && r.bell && typeof r.bell === 'object' ? r.bell : {}, st = r && r.study && typeof r.study === 'object' ? r.study : {};
    var D0 = REM_DEFAULT;
    return {
      bell: { on: b.on === true, n: pickOf(REM_TIMES, b.n, D0.bell.n), from: pickOf(REM_FROM, b.from, D0.bell.from), to: pickOf(REM_TO, b.to, D0.bell.to) },
      study: { on: st.on === true, hours: cleanHours(Array.isArray(st.hours) ? st.hours : [st.hour], D0.study.hours) }
    };
  }
  // Часы напоминания о занятии: разные, по возрастанию, не больше REM_STUDY_MAX; прежнее «hour» — первый час списка
  function cleanHours(list, def) {
    var out = [];
    (list || []).forEach(function (x) { if (REM_HOURS.indexOf(x) !== -1 && out.indexOf(x) === -1 && out.length < REM_STUDY_MAX) out.push(x); });
    return out.length ? out.sort(function (a, b) { return a - b; }) : def.slice();
  }
  // Час для «+ ещё время»: первый свободный через 3 часа после последнего (по кругу), иначе любой свободный
  function nextFreeHour(hours) {
    var last = hours.length ? hours[hours.length - 1] : 19;
    for (var i = 0; i < 24; i++) { var x = (last + 3 + i) % 24; if (hours.indexOf(x) === -1) return x; }
    return null;
  }
  // Напоминания выключились сами (браузер отозвал подписку): что было включено — для кнопки «Включить снова»
  function cleanLost(x) {
    if (!x || typeof x !== 'object' || (x.bell !== true && x.study !== true)) return null;
    return { bell: x.bell === true, study: x.study === true };
  }
  // Случайное расписание колокольчика в окне [from, to): первый час s и шаг k (местное время)
  function bellPlan(n, from, to, rnd) {
    var span = to - 1 - from;
    if (n <= 1) return { s: from + Math.floor(rnd() * (span + 1)), k: 0, n: 1 };
    var kmax = Math.min(REM_STEP_MAX, Math.floor(span / (n - 1)));
    if (kmax < 1) return bellPlan(1, from, to, rnd);
    var kmin = Math.min(2, kmax);
    var k = kmin + Math.floor(rnd() * (kmax - kmin + 1));
    return { s: from + Math.floor(rnd() * (span - (n - 1) * k + 1)), k: k, n: n };
  }
  // Местный час → час UTC; offsetMin — как Date.getTimezoneOffset() (UTC − местное, в минутах)
  function utcHour(hour, offsetMin) { return ((Math.floor((hour * 60 + offsetMin) / 60) % 24) + 24) % 24; }
  // Ближайшая местная полночь после момента ms — в секундах Unix
  function nextMidnight(ms) { var d = new Date(ms); d.setHours(24, 0, 0, 0); return Math.floor(d.getTime() / 1000); }
  // Метки для включённых напоминаний; o = { lang, offsetMin, goalUntil (сек, 0 — минимум не выполнен), rnd }
  function remindTags(rem, o) {
    var t = {};
    if (rem.bell.on) {
      var p = bellPlan(rem.bell.n, rem.bell.from, rem.bell.to, o.rnd || Math.random);
      t.b = o.lang + '.' + utcHour(p.s, o.offsetMin) + '.' + p.k + '.' + p.n;
    }
    if (rem.study.on) {
      var hs = [];
      rem.study.hours.forEach(function (x) { var u = utcHour(x, o.offsetMin); if (hs.indexOf(u) === -1) hs.push(u); });
      t.r = o.lang + '.' + hs.sort(function (a, b) { return a - b; }).join('.');
      t.g = String(o.goalUntil || 0);
    }
    return t;
  }

  var ENGINE = {
    INTERVALS: INTERVALS, LEARNED_STEP: LEARNED_STEP, NEW_PER_DAY: NEW_PER_DAY, GOALS: GOALS,
    dayNum: dayNum, remember: remember, forget: forget, nextDays: nextDays, sideLearned: sideLearned, sideState: sideState,
    cardState: cardState, reverseOpen: reverseOpen, buildQueue: buildQueue, cleanSrs: cleanSrs, rollDay: rollDay, streak: streak,
    cleanGoal: cleanGoal, goalToday: goalToday, cleanLabels: cleanLabels, answerText: answerText, LABELS_DEFAULT: LABELS_DEFAULT, validateSet: validateSet, setHash: setHash, countsTime: countsTime, idleMs: idleMs, askPool: askPool, dmy: dmy, cleanOwnEntry: cleanOwnEntry, rangeText: rangeText,
    MORE_NEW: MORE_NEW, MORE_SCN: MORE_SCN, AHEAD_MAX: AHEAD_MAX, hasNew: hasNew, nextActive: nextActive, aheadQueue: aheadQueue,
    shiftDays: shiftDays, markPassed: markPassed, markStarted: markStarted,
    scenarioProblem: scenarioProblem, checkAsk: checkAsk, scenarioNext: scenarioNext, setPassed: setPassed, buildScenarioQueue: buildScenarioQueue,
    dayPart: dayPart, bellSummary: bellSummary, bellView: bellView, BELL_MIN: BELL_MIN, casesList: casesList, dropCase: dropCase,
    mergeDay: mergeDay, unknownEntries: unknownEntries, withUnknown: withUnknown, cleanBackup: cleanBackup, BACKUP_MAX: BACKUP_MAX,
    cleanRem: cleanRem, bellPlan: bellPlan, utcHour: utcHour, nextMidnight: nextMidnight, remindTags: remindTags,
    REM_TIMES: REM_TIMES, REM_FROM: REM_FROM, REM_TO: REM_TO, REM_HOURS: REM_HOURS, REM_STEP_MAX: REM_STEP_MAX,
    REM_STUDY_MAX: REM_STUDY_MAX, cleanHours: cleanHours, nextFreeHour: nextFreeHour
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
  // Текст с выделением: **жирное** → <b>; разметку не вставляем, только узлы текста
  function richText(node, text) {
    String(text).split(/\*\*/).forEach(function (part, i) {
      if (!part) return;
      node.appendChild(i % 2 ? h('b', '', part) : document.createTextNode(part));
    });
    return node;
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
    I_GRID = ['M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'], I_SWAP = ['M4 7h11M4 17h7M17 4v6M13 14v6M17 7h3M13 17h7'],
    I_HELP = ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.1-2.5 3.8', 'M12 17.2v.1'];
  function clockIcon() {
    var s = svg('svg', { viewBox: '0 0 14 14', width: 14, height: 14, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'aria-hidden': 'true', focusable: 'false' });
    s.appendChild(svg('circle', { cx: 7, cy: 7.5, r: 5.5 }));
    s.appendChild(svg('path', { d: 'M7 4.5v3l2 1.5' }));
    return s;
  }
  // Галочка в кружке — часы, когда дневной минимум набран
  function checkIcon() {
    var s = svg('svg', { viewBox: '0 0 14 14', width: 14, height: 14, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' });
    s.appendChild(svg('circle', { cx: 7, cy: 7, r: 5.8 }));
    s.appendChild(svg('path', { d: 'M4.6 7.2l1.7 1.7 3.2-3.4', 'stroke-width': 1.7 }));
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
  // Дата «дд.мм.гггг»; в тайском — год по буддийскому календарю (2026 → 2569)
  function dmy(ms, lang) {
    var d = new Date(ms), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + (d.getFullYear() + (lang === 'thai' ? 543 : 0));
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
  function pickFile(cb, max) {
    var inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json';
    inp.style.display = 'none';
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0];
      if (inp.parentNode) inp.parentNode.removeChild(inp);
      if (!f) return;
      if (f.size > (max || FILE_MAX)) { cb('big'); return; }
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
    var cards = [], sets = [], byKey = Object.create(null), setByKey = Object.create(null), scns = [], scnByKey = Object.create(null), colls = (D.collections || []).slice();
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
        // Сценарии своего набора: вопросы по этому набору
        (st.scenarios || []).forEach(function (x) { addScn(col.id + '/' + st.id + '/' + x.id, col, x, function () { return sk; }); });
      });
      (col.scenarios || []).forEach(function (x) { addScn(col.id + '/' + x.id, col, x, function (setId) { return col.id + '/' + setId; }); });
    });
    function addScn(key, col, x, setKeyOf) {
      var asks = x.ask.map(function (a) {
        return { setKey: setKeyOf(a.set), q: a.q, answer: a.answer, ok: a.ok || [], multi: !!a.multi, why: a.why || '' };
      }).filter(function (a) { return setByKey[a.setKey]; });
      if (!asks.length) return;
      var o = { key: key, coll: col, sc: x, asks: asks };
      scns.push(o); scnByKey[key] = o;
    }
    return { cards: cards, sets: sets, byKey: byKey, setByKey: setByKey, colls: colls, scns: scns, scnByKey: scnByKey };
  }

  // ===================== Хранилище (через ctx.storage, приставка terms-app:trainer:) =====================

  var KEYS = ['srs', 'day', 'settings', 'own', 'usersets', 'scen', 'notes', 'bell'];

  function loadUserSets(ctx) {
    var r = ctx.storage.get('usersets:' + ctx.lang);
    if (!r || typeof r !== 'object' || !Array.isArray(r.sets)) return [];
    return r.sets.filter(function (st) { return validateSet(st).length === 0; }).slice(0, USER_SETS_MAX);
  }
  function userCollection(ctx) {
    var sets = loadUserSets(ctx);
    if (!sets.length) return null;
    // Наборы Индапаньо среди своих: отпечаток совпал с одним из official_hashes
    var known = {}, official = {};
    (ctx.data.official_hashes || []).forEach(function (x) { known[x] = true; });
    sets.forEach(function (st) { if (known[setHash(st)]) official[st.id] = true; });
    return { id: USER_COLL, title: ctx.data.ui.my.coll, sets: sets, user: true, official: official };
  }

  // onFull — хранилище браузера переполнено (запись не прошла): прогресс перестал сохраняться
  function store(ctx, cat, onFull) {
    var L = ctx.lang, S = ctx.storage;
    var validKeys = Object.create(null);
    cat.cards.forEach(function (c) { validKeys[c.key] = true; });
    // Записи незнакомых ключей, прочитанные при загрузке: при записи возвращаются на место
    var extra = { srs: {}, own: {}, scen: {} };
    function put(key, val) {
      var ok = S.set(key, val);
      if (ok === false && S.available !== false && onFull) onFull();
      return ok;
    }
    return {
      loadSrs: function () {
        var rec = S.get('srs:' + L);
        extra.srs = unknownEntries(rec && rec.c, validKeys);
        return { c: cleanSrs(rec, validKeys), updated: rec && typeof rec.updated === 'number' ? rec.updated : null };
      },
      saveSrs: function (c) { put('srs:' + L, { v: 1, c: withUnknown(extra.srs, c), updated: Date.now() }); },
      loadDay: function (today) { return rollDay(S.get('day:' + L), today); },
      // День пишется слиянием с записанным (см. mergeDay); exact — записать как есть (цель подняли: отметку снимаем намеренно)
      saveDay: function (d, exact) { if (!exact) mergeDay(d, S.get('day:' + L)); put('day:' + L, d); },
      // Подтянуть в день в памяти то, что записала другая копия тренажёра, ничего не записывая
      syncDay: function (d) { return mergeDay(d, S.get('day:' + L)); },
      loadSettings: function () {
        var r = S.get('settings:' + L) || {};
        var mixed = {};
        if (r.mixed && typeof r.mixed === 'object') Object.keys(r.mixed).forEach(function (k) { if (r.mixed[k] === true && own(cat.setByKey, k)) mixed[k] = true; });
        var active = typeof r.active === 'string' && own(cat.setByKey, r.active) ? r.active : null;
        // keep — выбранный набор, которого сейчас нет в каталоге: не теряем выбор, вернётся набор — вернётся и выбор
        var keep = typeof r.active === 'string' && !active ? r.active : null;
        return { goal: cleanGoal(r.goal), active: active, keepActive: keep, mixed: mixed, rem: cleanRem(r.rem), lost: cleanLost(r.lost), labels: cleanLabels(r.labels) };
      },
      saveSettings: function (s) {
        var o = { v: 1, goal: s.goal, active: s.active || s.keepActive || null, mixed: s.mixed, rem: s.rem, labels: s.labels };
        if (s.lost) o.lost = s.lost;
        put('settings:' + L, o);
      },
      loadOwn: function () {
        var r = S.get('own:' + L), out = {};
        extra.own = unknownEntries(r && r.c, validKeys);
        if (!r || typeof r !== 'object' || !r.c || typeof r.c !== 'object') return out;
        Object.keys(r.c).forEach(function (k) { var x = cleanOwnEntry(r.c[k]); if (own(validKeys, k) && x) out[k] = x; });
        return out;
      },
      saveOwn: function (o) {
        var all = withUnknown(extra.own, o);
        if (Object.keys(all).length) put('own:' + L, { v: 1, c: all }); else S.remove('own:' + L);
      },
      saveUserSets: function (sets) { if (sets.length) put('usersets:' + L, { v: 1, sets: sets }); else S.remove('usersets:' + L); },
      loadScen: function () {
        var r = S.get('scen:' + L), out = {};
        if (!r || typeof r !== 'object' || !r.c || typeof r.c !== 'object') return out;
        Object.keys(r.c).forEach(function (k) {
          var x = r.c[k];
          if (own(cat.scnByKey, k)) { if (x && typeof x.s === 'number' && typeof x.d === 'number') out[k] = { s: x.s, d: x.d }; }
          else if (k !== '__proto__' && x && typeof x === 'object') extra.scen[k] = x;
        });
        return out;
      },
      saveScen: function (c) { put('scen:' + L, { v: 1, c: withUnknown(extra.scen, c) }); },
      // Набор удалён читателем — его прогресс стираем намеренно (ключи начинаются с prefix)
      forget: function (prefix) {
        ['srs', 'own', 'scen'].forEach(function (k) {
          Object.keys(extra[k]).forEach(function (key) { if (key.indexOf(prefix) === 0) delete extra[k][key]; });
        });
      },
      loadBell: function () {
        var r = S.get('bell:' + L);
        return r && Array.isArray(r.items) ? r.items.filter(function (x) { return x && typeof x.t === 'number' && x.a && typeof x.a === 'object'; }) : [];
      },
      addBell: function (answers) {
        var items = this.loadBell();
        items.push({ t: Date.now(), a: answers });
        put('bell:' + L, { v: 1, items: items.slice(-BELL_MAX) });
      },
      addNote: function (key, text) {
        var r = S.get('notes:' + L), items = r && Array.isArray(r.items) ? r.items : [];
        items.push({ s: key, t: String(text).slice(0, NOTE_MAX), at: Date.now() });
        put('notes:' + L, { v: 1, items: items.slice(-NOTES_MAX) });
      },
      loadNotes: function () { var r = S.get('notes:' + L); return casesList(r && r.items); },
      removeNote: function (x) {
        var r = S.get('notes:' + L), items = r && Array.isArray(r.items) ? r.items : [];
        put('notes:' + L, { v: 1, items: dropCase(items, x) });
      },
      // Резервная копия: все записи тренажёра этого языка как есть
      dump: function () { var o = {}; KEYS.forEach(function (k) { var v = S.get(k + ':' + L); if (v !== null) o[k] = v; }); return o; },
      // Загрузка копии: только проверенное (cleanBackup); не влезло в хранилище — false, прежние данные не трогаем
      restore: function (o) {
        var c = cleanBackup(o, KEYS), before = this.dump(), ok = true;
        KEYS.forEach(function (k) { if (ok && own(c, k)) ok = S.set(k + ':' + L, c[k]) !== false; });
        if (!ok) {   // откат: вернуть всё как было
          KEYS.forEach(function (k) { if (own(before, k)) S.set(k + ':' + L, before[k]); else S.remove(k + ':' + L); });
          return false;
        }
        KEYS.forEach(function (k) { if (!own(c, k)) S.remove(k + ':' + L); });
        return true;
      }
    };
  }

  // Варианты ответа в сценарии (1.20, 22.12.2026). В большом наборе (больше POOL_MIN_SET карточек) с группами —
  // только карточки групп верных и допустимых ответов. Все карточки — если набор маленький, у ответа нет группы
  // или среди карточек его групп нет ни одного неверного варианта.
  var POOL_MIN_SET = 12;
  function askPool(entry, a) {
    if (entry.cards.length <= POOL_MIN_SET) return entry.cards;
    var ids = (a.answer || []).concat(a.ok || []), groups = {}, all = true;
    ids.forEach(function (id) {
      var c = entry.cards.filter(function (x) { return x.card.id === id; })[0];
      if (c && c.card.group) groups[c.card.group] = true; else all = false;
    });
    if (!all) return entry.cards;
    var pool = entry.cards.filter(function (c) { return c.card.group && groups[c.card.group]; });
    var wrong = pool.some(function (c) { return ids.indexOf(c.card.id) === -1; });
    return wrong ? pool : entry.cards;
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
    var cat, db, srs, day, settings, own, scen;
    var today = dayNum(Date.now());

    // Состояние из хранилища (при запуске и после загрузки резервной копии)
    function loadState() {
      cat = catalog(D, userCollection(ctx));
      db = store(ctx, cat, storageFull);
      srs = db.loadSrs().c;
      day = db.loadDay(today);
      settings = db.loadSettings();
      ensureActive(true);
      own = db.loadOwn();
      scen = db.loadScen();
    }
    // Хранилище браузера переполнено — сказать один раз за запуск (иначе прогресс молча перестаёт сохраняться)
    var fullTold = false;
    function storageFull() {
      if (fullTold || !U.storage_full) return;
      fullTold = true;
      timers.push(setTimeout(function () { toast(U.storage_full); }, 0));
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
    // Safari на iPhone: щипок внутри окна тренажёра не увеличивает экран (вместе с touch-action в app.css)
    function onGesture(e) { if (e.cancelable) e.preventDefault(); }
    root.addEventListener('gesturestart', onGesture, { passive: false });
    root.addEventListener('gesturechange', onGesture, { passive: false });
    document.addEventListener('pointerdown', onPointer, true);
    // Прокрутка — тоже действие: читаем длинный ответ или разбор, таймер идёт
    function onScroll() { lastAct = Date.now(); }
    body.addEventListener('scroll', onScroll, { passive: true });
    wrap.addEventListener('wheel', onScroll, { passive: true });
    wrap.addEventListener('touchmove', onScroll, { passive: true });
    function focusTo(el) { if (el) { try { el.focus({ preventScroll: true }); } catch (e) { /* ничего */ } } }
    function focusQuiet(el) { focusTo(keyboard && el ? el : wrap); }

    // --- Таймер живого времени ---
    var timerChips = [];          // узлы «6:12 / 15:00» на текущем экране
    var goalPending = false;      // цель набрана — показать экран минимума после ответа
    var onTick = null;            // обновление текущего экрана раз в секунду (кольцо на «Сегодня»)
    var ticks = 0;
    function goalSec() { return settings.goal * 60; }
    function checkGoal() {
      if (day.s >= goalSec() && day.done.indexOf(day.d) === -1) { day.done.push(day.d); db.saveDay(day); remGoalState(); }
      if (day.s >= goalSec() && !day.gs) { db.syncDay(day); if (!day.gs) goalPending = true; }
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
      if (!visible || !screen || !countsTime(screen.name) || Date.now() - lastAct > idleMs(screen.name)) return;
      day.s++;
      ticks++;
      if (ticks % 5 === 0) db.saveDay(day);
      checkGoal();
      paintTimers();
      if (onTick) onTick();
    }, 1000);
    // Минимум набран — часы тихо становятся зелёными, вместо часов галочка; в сам момент — одна мягкая вспышка
    // (без неё при «уменьшить движение»). Учёбу не прерывает: большой экран минимума — между карточками
    function paintTimers() {
      var done = day.s >= goalSec();
      timerChips.forEach(function (c) {
        var m = Math.floor(day.s / 60);
        c.val.textContent = N(mmss(day.s));
        var lbl = done && U.aria.timer_done ? U.aria.timer_done : U.aria.timer;
        c.node.setAttribute('aria-label', fill(lbl, { n: N(m), m: plural(m, U.forms.minutes, lang), g: N(settings.goal) }));
        if (done === c.done) return;
        var icon = done ? checkIcon() : clockIcon();
        c.node.replaceChild(icon, c.icon); c.icon = icon;
        c.node.classList.toggle('tr-timer-done', done);
        if (done && c.done === false && !RM) {
          c.node.classList.add('tr-timer-pop');
          var n = c.node;
          timers.push(setTimeout(function () { n.classList.remove('tr-timer-pop'); }, 700));
        }
        c.done = done;
      });
    }
    function timerChip() {
      var node = h('div', 'tr-chip tr-timer');
      node.setAttribute('role', 'timer');
      var icon = clockIcon();
      node.appendChild(icon);
      var val = h('b', '', '');
      node.appendChild(val); node.appendChild(h('span', '', ' / ' + N(settings.goal + ':00')));
      // done: null — ещё не рисовали (минимум, набранный раньше, показывается сразу, без вспышки)
      timerChips.push({ node: node, val: val, icon: icon, done: null });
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
    // Плашка; **так** в тексте — жирным (главное: что изменилось и название)
    function toast(text) {
      var old = wrap.querySelector('.tr-toast');
      if (old && old.parentNode) old.parentNode.removeChild(old);
      var long = /\*\*/.test(String(text));   // плашка с названием висит дольше: её надо успеть прочитать
      var t = h('div', 'tr-toast' + (RM ? '' : long ? ' tr-toast-anim tr-toast-long' : ' tr-toast-anim'));
      richText(t, text);
      t.setAttribute('role', 'status');
      wrap.appendChild(t);
      timers.push(setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, long ? 4000 : 2600));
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
      box.setAttribute('tabindex', '-1');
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
      focusTo(keyboard ? no : box);
    }
    function closeModal(silent) {
      if (!modal) return;
      var m = modal; modal = null;
      if (m.node.parentNode) m.node.parentNode.removeChild(m.node);
      if (!silent && keyboard) focusTo(m.ret);
    }

    // --- Очередь ---
    // Выбранный набор начат целиком — следующий выбирается сам и запоминается сразу (без перезапуска).
    // quiet — при запуске: без сообщения о смене набора
    var switched = null;   // { from, to } — показать на «Сегодня» один раз
    function ensureActive(quiet) {
      var prev = settings.active;
      var nx = nextActive(cat.sets.map(function (e) { return { key: e.key, coll: e.coll.id, cards: e.cards.map(function (c) { return c.key; }) }; }), srs, prev);
      if (nx === prev) return;
      settings.active = nx;
      db.saveSettings(settings);
      if (!quiet && prev && cat.setByKey[prev] && nx) switched = { from: prev, to: nx };
    }
    function queueNow() {
      ensureActive();
      return buildQueue({ cards: cat.cards, srs: srs, today: today, active: settings.active, newLeft: NEW_PER_DAY + day.ex - day.nw, mixed: settings.mixed });
    }
    function newInActive() {
      var e = cat.setByKey[settings.active];
      return e ? e.cards.filter(function (c) { return !(srs[c.key] && srs[c.key].f); }).length : 0;
    }
    function anyNew() { return cat.cards.some(function (c) { return !(srs[c.key] && srs[c.key].f); }); }
    // Что даст «Заниматься дальше», когда очередь дня пройдена: новые из выбранного набора (+ сценарии),
    // новые сценарии, повтор наперёд; null — заниматься нечем (карточек нет)
    function moreInfo() {
      ensureActive();
      var nNew = newInActive();
      var unseen = buildScenarioQueue({ scenarios: scnList(), passed: passedSets(), st: scen, today: today, newLeft: 0 }).unseen;
      if (nNew > 0) return { kind: 'new', n: Math.min(MORE_NEW, nNew), scn: Math.min(MORE_SCN, unseen), set: cat.setByKey[settings.active].set.title };
      if (unseen > 0) return { kind: 'scn', n: Math.min(MORE_SCN, unseen), scn: Math.min(MORE_SCN, unseen) };
      var ah = aheadQueue(cat.cards, srs, today, AHEAD_MAX).length;
      return ah ? { kind: 'ahead', n: ah } : null;
    }
    function startMore(info) {
      if (!info) { showToday(); return; }
      if (info.kind === 'ahead') { startSession(aheadQueue(cat.cards, srs, today, AHEAD_MAX)); return; }
      // Порция сверх дневной: ровно столько новых и сценариев, сколько обещано на кнопке
      if (info.kind === 'new') day.ex = Math.max(day.ex, day.nw + info.n - NEW_PER_DAY);
      if (info.scn) day.xs = Math.max(day.xs, day.ns + info.scn - SCN_NEW_PER_DAY);
      db.saveDay(day);
      startSession(sessionOrder(queueNow()), null, true);
    }
    // Кнопка продолжения: надпись и подпись — что именно будет
    function moreButton(info, cls) {
      var T = U.today, b = btn(cls || 'tr-btn tr-btn-pri tr-btn-2l');
      b.appendChild(h('span', 'tr-btn-main', info.kind === 'ahead' ? T.ahead : T.more));
      var sub = info.kind === 'new' ? fill(T.more_new, { n: N(info.n), w: plural(info.n, U.forms.new, lang), set: info.set })
        : info.kind === 'scn' ? fill(T.more_scn, { n: N(info.n), s: plural(info.n, U.forms.scenarios, lang) })
        : fill(T.ahead_sub, { n: N(info.n), c: plural(info.n, U.forms.cards, lang) });
      b.appendChild(h('span', 'tr-btn-sub', sub));
      b.addEventListener('click', function () { startMore(info); });
      return b;
    }
    function passedSets() {
      var out = {};
      cat.sets.forEach(function (e) { if (setPassed(e.cards.map(function (c) { return c.key; }), srs)) out[e.key] = true; });
      return out;
    }
    function scnList() { return cat.scns.map(function (x) { return { key: x.key, sets: x.asks.map(function (a) { return a.setKey; }) }; }); }
    function scnQueueNow() {
      return buildScenarioQueue({ scenarios: scnList(), passed: passedSets(), st: scen, today: today, newLeft: SCN_NEW_PER_DAY + day.xs - day.ns });
    }
    function scnItems() {
      var q = scnQueueNow();
      return q.due.map(function (k) { return { kind: 'scn', key: k }; }).concat(q.fresh.map(function (k) { return { kind: 'scn', key: k, fresh: true }; }));
    }
    // Порядок в занятии: просроченные первыми; внутри одного дня — вперемешку
    function sessionOrder(q) {
      var groups = {}, days = [];
      q.reviews.forEach(function (x) { if (!groups[x.due]) { groups[x.due] = []; days.push(x.due); } groups[x.due].push(x); });
      days.sort(function (a, b) { return a - b; });
      var out = [];
      days.forEach(function (d) { out = out.concat(shuffle(groups[d])); });
      return out.concat(q.fresh).concat(scnItems());
    }

    // Слова карточки: свои, если есть, иначе — слова Индапаньо (у своих наборов — слова из файла)
    function words(c) {
      var x = own[c.key];
      return x ? { meaning: x.meaning, cloud: x.cloud, own: true } : { meaning: c.card.meaning, cloud: c.card.cloud, own: false };
    }
    function srcLabel(c, w) {
      if (w.own) return h('div', 'tr-src tr-src-own', U.session.src_own);
      if (c.coll.user && !isOfficial(c.coll, c.setObj)) return null;
      return h('div', 'tr-src', U.session.src_monk);
    }

    function isOfficial(col, st) { return !!(col && col.official && col.official[st.id]); }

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

        var q = queueNow(), nScn = scnItems().length;
        var act = cat.setByKey[settings.active], fresh = anyNew();
        // Строка: сколько осталось; когда всё сделано — сколько сделано сегодня, с галочкой
        function row(label, doneLabel, left, done, extra) {
          var r = h('div', 'tr-row' + (extra ? ' tr-row-note' : '')), top = extra ? h('div', 'tr-row-top') : r;
          var l = h('span', '', left > 0 || !done ? label : doneLabel);
          return { r: r, top: top, l: l, val: left > 0 || !done ? h('b', '', N(left)) : h('b', 'tr-ok', N(done) + ' ✓') };
        }
        function addRow(x, extra) {
          x.top.appendChild(x.l); x.top.appendChild(x.val);
          if (x.top !== x.r) { x.r.appendChild(x.top); x.r.appendChild(extra); }
          rows.appendChild(x.r);
        }
        var rows = h('div', 'tr-rows');
        addRow(row(T.review, T.reviewed, q.reviews.length, Math.max(0, day.rv - day.nw)));
        var note = null;
        if (switched && act && switched.to === act.key && cat.setByKey[switched.from]) {
          note = h('div', 'tr-row-sub');
          note.appendChild(document.createTextNode(fill(T.switched, { name: cat.setByKey[switched.from].set.title }) + ' '));
          var chg = btn('tr-link', T.change);
          chg.addEventListener('click', function () { showCollection(act.coll.id); });
          note.appendChild(chg);
        }
        var r2 = row(T.new, T.new, q.fresh.length, day.nw, note);
        if (fresh && act && q.fresh.length) { r2.l.appendChild(document.createTextNode(' · ')); r2.l.appendChild(h('span', 'tr-muted', act.set.title)); }
        if (!fresh && !q.fresh.length) r2.val = h('span', 'tr-muted', T.all_started);
        addRow(r2, note);
        addRow(row(T.scen, T.scen, nScn, day.sc));
        panel.appendChild(rows);
        var start = null, info = null;
        if (q.reviews.length || q.fresh.length || nScn) {
          start = btn('tr-btn tr-btn-pri', T.start);
          start.addEventListener('click', function () { startSession(sessionOrder(queueNow()), null, true); });
          panel.appendChild(start);
        } else if ((info = moreInfo())) {
          panel.appendChild(h('div', 'tr-today-next', info.kind === 'ahead' ? T.ahead_title : T.more_title));
          start = moreButton(info);
          panel.appendChild(start);
          if (info.kind !== 'scn') panel.appendChild(h('p', 'tr-note tr-small', info.kind === 'ahead' ? T.ahead_note : T.more_note));
          if (info.kind === 'new' && act) {
            var other = btn('tr-link tr-link-row', T.other_set);
            other.addEventListener('click', function () { showCollection(act.coll.id); });
            panel.appendChild(other);
          }
        } else panel.appendChild(h('div', 'tr-empty-title', T.empty));
        b.appendChild(panel);
        if (switched) {
          if (act && switched.to === act.key) toast(fill(U.coll.picked, { name: act.set.title }));
          switched = null;
        }
        // Все карточки начаты — где взять новые наборы
        if (info && info.kind === 'ahead') {
          var nsTile = btn('tr-tile');
          var nb = h('span', 'tr-tile-body');
          nb.appendChild(h('span', 'tr-tile-name', T.new_sets));
          nb.appendChild(h('span', 'tr-tile-line', T.new_sets_line));
          nsTile.appendChild(nb);
          nsTile.appendChild(icon(I_CHEV, 18));
          nsTile.addEventListener('click', function () { showMine(); });
          b.appendChild(nsTile);
        }
        b.appendChild(bellTile());
        var ct = casesTile();
        if (ct) b.appendChild(ct);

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
        mb.appendChild(h('span', 'tr-tile-line', T.my_line));
        my.appendChild(mb);
        my.appendChild(icon(I_CHEV, 18));
        my.addEventListener('click', function () { showMine(); });
        b.appendChild(my);
        if (U.help) b.appendChild(helpTile());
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
      if (isOfficial(e.coll, e.set)) line.appendChild(document.createTextNode(' · ' + U.my.official));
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
        var cs = cat.scns.filter(function (x) { return x.coll.id === col.id; });
        if (cs.length) {
          var passed = passedSets();
          var open = cs.filter(function (x) { return x.asks.some(function (a) { return passed[a.setKey]; }); }).length;
          var line = h('p', 'tr-note tr-small tr-center', fill(U.scn.coll_line, { n: N(open), t: N(cs.length) }));
          if (!open) line.appendChild(document.createTextNode(' ' + U.scn.locked));
          b.appendChild(line);
        }
        var entries = cat.sets.filter(function (e) { return e.coll.id === col.id; });
        var levels = [[], [], [], [], []];
        entries.forEach(function (e) { var lv = e.set.level >= 1 && e.set.level <= 4 ? e.set.level : 0; levels[lv].push(e); });
        var first = null;
        [1, 2, 3, 4, 0].forEach(function (lv) {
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
        var badges = h('div', 'tr-badges');
        if (e.set.level >= 1 && e.set.level <= 4) badges.appendChild(h('span', 'tr-badge', U.coll.levels[e.set.level - 1]));
        if (isOfficial(e.coll, e.set)) badges.appendChild(h('span', 'tr-badge tr-badge-official', U.my.official));
        if (badges.children.length) head.appendChild(badges);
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

    // Подписанная часть карточки: маленькая подпись («смысл», «облако») над содержимым
    // frame — серая пунктирная рамка, как у полей лицевой стороны: то, что вспоминали, — то, что сверяем
    function part(label, node, frame) {
      var p = h('div', 'tr-part' + (frame ? ' tr-part-frame' : ''));
      p.appendChild(h('div', 'tr-part-l', label));
      p.appendChild(node);
      return p;
    }

    // Карточка целиком (ответ, просмотр с карты). side — сторона ответа: 'f' (вспоминали смысл и облако) или 'r'
    // (вспоминали название и подпись); эти поля — в рамках, как на лицевой стороне. Без side (карта набора) — без рамок
    function cardBody(c, w, side) {
      var card = h('div', 'tr-card tr-card-back');
      var rv = side === 'r', fw = side === 'f';
      if (rv) {
        card.appendChild(part(U.session.ph_name, h('div', 'tr-term tr-term-back', c.card.name), true));
        if (c.card.sub) card.appendChild(part(U.session.ph_sub, h('div', 'tr-sub tr-sub-framed', c.card.sub), true));
      } else {
        card.appendChild(h('div', 'tr-term tr-term-back', c.card.name));
        if (c.card.sub) card.appendChild(h('div', 'tr-sub', c.card.sub));
      }
      card.appendChild(part(U.session.ph_meaning, h('div', 'tr-mean', w.meaning), fw));
      var cl = h('div', 'tr-cloud');
      w.cloud.forEach(function (x) { cl.appendChild(h('span', 'tr-word', x)); });
      card.appendChild(part(U.session.ph_cloud, cl, fw));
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
      // Внизу под линией — справка, не для запоминания: из какого набора карточка и чьи слова
      var foot = h('div', 'tr-card-foot');
      foot.appendChild(h('div', 'tr-card-set', c.setObj.title));
      var src = srcLabel(c, w);
      if (src) foot.appendChild(src);
      card.appendChild(foot);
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
          if (s && s.d > today) txt += ' · ' + fill(U.view.next, { date: N(dmy(Date.now() + (s.d - today) * 864e5, lang)) });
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

    // daily — очередь дня (с «Сегодня»): если занятие пережило полночь, остаток пересобирается по новому дню
    function startSession(items, onEnd, daily) {
      if (!items.length) { showToday(); return; }
      sess = { items: items, i: 0, counts: {}, onEnd: onEnd || null, rv: 0, nw: 0, sc: 0, daily: !!daily, day: today };
      showItem();
    }
    // Сколько осталось: карточки и сценарии очереди отдельно от повторов после «Не помню» —
    // первое число совпадает с «Сегодня», повторы на «Сегодня» не видны (21.12.2026)
    function sessionLeft() {
      var n = 0, k = 0;
      if (sess) for (var j = sess.i; j < sess.items.length; j++) { if (sess.items[j].practice) k++; else n++; }
      return { n: n, k: k };
    }
    function queueText() {
      var x = sessionLeft(), S = U.session;
      if (!x.k || !S.queue_rep) return fill(S.queue, { n: N(x.n + (S.queue_rep ? 0 : x.k)) });
      var r = plural(x.k, U.forms.repeats || ['', '', ''], lang);
      return x.n ? fill(S.queue_rep, { n: N(x.n), k: N(x.k), r: r }) : fill(S.queue_rep_only, { k: N(x.k), r: r });
    }
    function endSession() {
      var cb = sess && sess.onEnd;
      saveAll(); sess = null;
      if (cb) cb(); else showToday();
    }

    function sessionTop() {
      var close = roundBtn(I_X, U.aria.end_session, function () { endSession(); });
      var mid = h('div', 'tr-queue', queueText());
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
      if (sess.day !== today) {
        // Наступил новый день, а занятие открыто: очередь дня — заново, повторы «ещё раз» остаются в конце
        if (sess.daily) {
          var rep = sess.items.slice(sess.i).filter(function (x) { return x.practice; });
          sess.items = sess.items.slice(0, sess.i).concat(sessionOrder(queueNow()), rep);
        }
        sess.day = today;
      }
      if (sess.i >= sess.items.length) { if (sess.onEnd) endSession(); else showDone(); return; }
      var it = sess.items[sess.i];
      if (it.kind === 'scn') { showScenario(it); return; }
      var c = cat.byKey[it.key];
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
          card.appendChild(part(U.session.ph_meaning, h('div', 'tr-mean tr-mean-big', w.meaning)));
          card.appendChild(part(U.session.ph_cloud, cloudNode(w.cloud)));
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
        var card = cardBody(c, w, it.side);
        if (it.side === 'r') card.className += ' tr-card-r';
        b.appendChild(card);
        var row = h('div', 'tr-actions tr-actions-2');
        // Подпись — только когда она что-то сообщает; без подписи слово стоит по центру кнопки
        var no = btn('tr-btn tr-btn-no tr-btn-2l');
        no.appendChild(h('span', 'tr-btn-main', U.session.not_yet));
        var again = (sess.counts[it.key + '|' + it.side] || 0) < PRACTICE_MAX;
        var noSub = it.practice ? (again ? U.session.again_end : '') : U.session.next_tomorrow;
        if (noSub) no.appendChild(h('span', 'tr-btn-sub', noSub));
        var yes = btn('tr-btn tr-btn-ok tr-btn-2l');
        yes.appendChild(h('span', 'tr-btn-main', U.session.remembered));
        var nd = it.practice || it.ahead ? null : nextDays(st);
        if (nd !== null) yes.appendChild(h('span', 'tr-btn-sub', nd === 1 ? U.session.next_tomorrow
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
      var ck0 = it.key + '|' + it.side;
      // Снимок до отметки — для «Отменить» (5 с, пока на экране следующая карточка)
      var snap = { i: sess.i, len: sess.items.length, ck: ck0, cnt: sess.counts[ck0], nw: sess.nw, rv: sess.rv,
        dnw: day.nw, drv: day.rv, rec: srs[it.key] ? JSON.parse(JSON.stringify(srs[it.key])) : null, practice: !!it.practice };
      var rec = {};
      if (srs[it.key]) { rec.f = srs[it.key].f; if (srs[it.key].r) rec.r = srs[it.key].r; }
      if (!it.practice) {
        var isNew = it.fresh && !rec.f;
        if (isNew) { day.nw++; sess.nw++; } else sess.rv++;
        // Повтор наперёд: «Помню» срок не меняет; «Не помню» — карточка вернётся завтра
        if (!(it.ahead && ok)) rec[it.side] = ok ? remember(rec[it.side], today) : forget(rec[it.side], today);
        if (rec.f) { srs[it.key] = rec; db.saveSrs(srs); }
        day.rv++;
        db.saveDay(day);
      }
      var ck = ck0, again = false;
      if (!ok) {
        sess.counts[ck] = (sess.counts[ck] || 0) + 1;
        if (sess.counts[ck] <= PRACTICE_MAX) {
          sess.items.push({ key: it.key, side: it.side, practice: true });
          again = true;
        }
      } else if (it.fresh && settings.mixed[c.set] && !rec.r) {
        // «Вперемешку»: обратная сторона новой карточки — в этом же занятии
        sess.items.push({ key: it.key, side: 'r' });
      }
      sess.i++;
      checkGoal();
      if (goalPending) { goalPending = false; day.gs = true; db.saveDay(day); showGoal(); return; }
      showItem();
      // Плашка после смены экрана (setScreen убирает плашки прошлого экрана)
      var S = U.session;
      if (sess && sess.i === snap.i + 1 && S.undo) {
        undoToast(ok ? S.marked_ok : again ? S.marked_again : S.marked_no, function () { undoAnswer(snap, it); });
      } else if (again) toast(fill(S.again_later, { name: it.side === 'r' ? words(c).meaning : c.card.name }));
    }
    function undoAnswer(snap, it) {
      if (!sess || sess.i !== snap.i + 1) return;
      sess.items.length = snap.len;
      sess.i = snap.i;
      if (snap.cnt === undefined) delete sess.counts[snap.ck]; else sess.counts[snap.ck] = snap.cnt;
      sess.nw = snap.nw; sess.rv = snap.rv;
      if (!snap.practice) {
        if (snap.rec) srs[it.key] = snap.rec; else delete srs[it.key];
        db.saveSrs(srs);
        day.nw = snap.dnw; day.rv = snap.drv;
        db.saveDay(day, true);   // без слияния: иначе слияние вернёт отменённую отметку в счётчики дня
      }
      showAnswer();
      toast(U.session.undone);
    }
    // Плашка с кнопкой «Отменить»: над кнопками, 5 с; исчезает и при переходе на другой экран
    function undoToast(text, fn) {
      var old = wrap.querySelector('.tr-toast');
      if (old && old.parentNode) old.parentNode.removeChild(old);
      var t = h('div', 'tr-toast tr-toast-undo' + (RM ? '' : ' tr-toast-anim tr-toast-anim-undo'));
      t.setAttribute('role', 'status');
      t.appendChild(h('span', '', text));
      var b = btn('tr-toast-btn', U.session.undo);
      b.addEventListener('click', function () { if (t.parentNode) t.parentNode.removeChild(t); fn(); });
      t.appendChild(b);
      wrap.appendChild(t);
      timers.push(setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, UNDO_MS));
    }

    // ===================== Сценарий =====================
    function chipLabel(setKey, id) {
      var c = cat.byKey[setKey + '/' + id];
      return c ? answerText(settings.labels.scn, c.card.name, words(c).meaning) : id;
    }
    function chipFull(setKey, id) {
      var c = cat.byKey[setKey + '/' + id];
      return c ? answerText(settings.labels.scn, c.card.name, words(c).meaning, true) : id;
    }
    // Подсказка под ответами: какие сейчас и где сменить (⋯ → «Занятия»)
    function labelsHint(mode) {
      var L = U.labels, p = h('p', 'tr-ans-hint');
      if (!L) return null;
      p.appendChild(icon(I_SWAP, 14));
      p.appendChild(h('span', '', mode === 'pali' ? L.hint_pali : L.hint_ru));
      return p;
    }

    function showScenario(it) {
      var x = cat.scnByKey[it.key];
      if (!x) { sess.i++; showItem(); return; }
      if (!it.asks) {
        var passed = passedSets();
        it.asks = x.asks.filter(function (a) { return passed[a.setKey]; });
        it.answers = [];
        if (!it.asks.length) { sess.i++; showItem(); return; }
      }
      var S = U.scn, a = it.asks[it.answers.length], entry = cat.setByKey[a.setKey];
      setScreen('scn', function (b) {
        b.appendChild(sessionTop());
        var row = h('div', 'tr-siderow');
        row.appendChild(h('div', 'tr-chip tr-ctx', x.sc.context === 'practice' ? S.label_practice : S.label_life));
        row.appendChild(timerChip());
        b.appendChild(row);
        var card = h('div', 'tr-panel tr-scn');
        card.appendChild(h('p', 'tr-scn-text', x.sc.text));
        b.appendChild(card);
        var dots = h('div', 'tr-dots');
        dots.setAttribute('aria-label', fill(S.step, { i: N(it.answers.length + 1), n: N(it.asks.length) }));
        it.asks.forEach(function (q, i) {
          var r = it.answers[i];
          dots.appendChild(h('span', 'tr-dot' + (r ? (r.ok ? ' tr-dot-ok' : ' tr-dot-no') : i === it.answers.length ? ' tr-dot-now' : '')));
        });
        b.appendChild(dots);
        it.answers.forEach(function (r, i) {
          var q = it.asks[i];
          var line = h('div', 'tr-done-q ' + (r.ok ? 'tr-done-ok' : 'tr-done-no'));
          line.appendChild(h('span', 'tr-done-mark', r.ok ? '✓' : '✗'));
          line.appendChild(h('span', '', r.chosen.map(function (id) { return chipLabel(q.setKey, id); }).join(', ')));
          b.appendChild(line);
        });
        var fs = h('fieldset', 'tr-ask');
        fs.appendChild(h('legend', 'tr-ask-q', a.q));
        fs.appendChild(h('div', 'tr-ask-hint', entry.set.title + ' · ' + (a.multi ? S.many : S.one)));
        var chips = h('div', 'tr-chips');
        var chosen = [];
        var check = btn('tr-btn tr-btn-pri', S.check);
        check.disabled = true;
        var pool = askPool(entry, a);
        pool.forEach(function (c) {
          var id = c.card.id;
          var ch = btn('tr-pick', chipLabel(a.setKey, id));
          ch.setAttribute('aria-pressed', 'false');
          ch.setAttribute('aria-label', answerText(settings.labels.scn, c.card.name, words(c).meaning) + ', ' + answerText(settings.labels.scn === 'pali' ? 'ru' : 'pali', c.card.name, words(c).meaning));
          ch.addEventListener('click', function () {
            var i = chosen.indexOf(id);
            if (a.multi) { if (i === -1) chosen.push(id); else chosen.splice(i, 1); }
            else chosen = i === -1 ? [id] : [];
            Array.prototype.forEach.call(chips.children, function (el, j) {
              var on = chosen.indexOf(pool[j].card.id) !== -1;
              el.setAttribute('aria-pressed', on ? 'true' : 'false');
              el.classList.toggle('tr-pick-on', on);
            });
            check.disabled = !chosen.length;
          });
          chips.appendChild(ch);
        });
        fs.appendChild(chips);
        var sh = labelsHint(settings.labels.scn);
        if (sh) fs.appendChild(sh);
        b.appendChild(fs);
        var shownAt = Date.now();
        check.addEventListener('click', function () {
          if (!chosen.length || Date.now() - shownAt < 300) return;
          it.answers.push({ chosen: chosen.slice(), ok: checkAsk(chosen, a) });
          if (it.answers.length < it.asks.length) showScenario(it); else showScenarioResult(it);
        });
        b.appendChild(h('div', 'tr-actions')).appendChild(check);
        return chips.firstChild;
      });
    }

    function showScenarioResult(it) {
      var x = cat.scnByKey[it.key], S = U.scn;
      var okN = it.answers.filter(function (r) { return r.ok; }).length, allOk = okN === it.asks.length;
      if (!it.applied) {
        it.applied = true;
        scen[it.key] = scenarioNext(scen[it.key], today, allOk);
        db.saveScen(scen);
        if (it.fresh) day.ns++;
        day.sc++;
        if (sess) sess.sc++;
        // Ошибки переносят карточки правильного ответа в очередь на завтра
        var moved = false;
        it.answers.forEach(function (r, i) {
          if (r.ok) return;
          it.asks[i].answer.forEach(function (id) {
            var rec = srs[it.asks[i].setKey + '/' + id];
            if (!rec) return;
            ['f', 'r'].forEach(function (sd) { if (rec[sd] && rec[sd].d > today + 1) { rec[sd] = { s: rec[sd].s, d: today + 1, n: rec[sd].n, o: rec[sd].o }; moved = true; } });
          });
        });
        if (moved) db.saveSrs(srs);
        db.saveDay(day);
      }
      setScreen('scnres', function (b) {
        var close = roundBtn(I_X, U.aria.end_session, function () { endSession(); });
        b.appendChild(topBar(close, h('div', 'tr-queue', fill(S.result, { ok: N(okN), n: N(it.asks.length) })), null));
        b.appendChild(h('p', 'tr-scn-text tr-scn-muted', x.sc.text));
        it.asks.forEach(function (q, i) {
          var r = it.answers[i];
          var box = h('div', 'tr-res ' + (r.ok ? 'tr-res-ok' : 'tr-res-no'));
          box.appendChild(h('div', 'tr-res-q', (r.ok ? '✓ ' : '✗ ') + q.q));
          var ans = h('div', 'tr-res-a');
          if (r.ok) ans.textContent = r.chosen.map(function (id) { return chipFull(q.setKey, id); }).join(', ');
          else {
            ans.appendChild(h('s', 'tr-muted', r.chosen.map(function (id) { return chipLabel(q.setKey, id); }).join(', ')));
            ans.appendChild(document.createTextNode(' → '));
            ans.appendChild(h('b', '', q.answer.map(function (id) { return chipFull(q.setKey, id); }).join(', ')));
          }
          box.appendChild(ans);
          if (q.why && !r.ok) box.appendChild(h('p', 'tr-res-why', q.why));
          b.appendChild(box);
        });
        var ex = h('div', 'tr-example');
        ex.appendChild(h('p', '', x.sc.explain));
        b.appendChild(ex);
        var st = scen[it.key], days = st.d - today;
        b.appendChild(h('p', 'tr-note tr-small', (allOk ? '' : S.tomorrow_cards + ' ') + (days <= 1 ? S.back_tomorrow : fill(S.back_in, { n: N(days), d: plural(days, U.forms.days, lang) }))));
        var lab = h('label', 'tr-field');
        var lt = h('span', 'tr-field-l', S.case_label);
        lt.appendChild(h('span', 'tr-muted tr-small', ' · ' + S.optional));
        lab.appendChild(lt);
        var ta = h('textarea', 'tr-input tr-textarea');
        ta.rows = 3; ta.maxLength = 1000;
        ta.placeholder = x.sc.prompt || S.case_ph;
        lab.appendChild(ta);
        lab.appendChild(h('span', 'tr-muted tr-small', S.case_note));
        b.appendChild(lab);
        var next = btn('tr-btn tr-btn-pri', S.next);
        next.addEventListener('click', function () {
          var t = ta.value.trim();
          if (t) db.addNote(it.key, t);
          sess.i++;
          checkGoal();
          if (goalPending) { goalPending = false; day.gs = true; db.saveDay(day); showGoal(); return; }
          showItem();
        });
        b.appendChild(h('div', 'tr-actions')).appendChild(next);
        return next;
      });
    }

    // Итог занятия: «Повторили 18 карточек, новых — 10, сценариев — 2.»
    function sessSummary(x) {
      var S = U.session, parts = [];
      if (x.rv) parts.push(fill(S.sum_rv, { n: N(x.rv), c: plural(x.rv, U.forms.cards, lang) }));
      if (x.nw) parts.push(fill(S.sum_nw, { n: N(x.nw), w: plural(x.nw, U.forms.new_acc, lang) }));
      if (x.sc) parts.push(fill(S.sum_sc, { n: N(x.sc), s: plural(x.sc, U.forms.scenarios, lang) }));
      if (!parts.length) return '';
      var t = parts.join(', ');
      return t.charAt(0).toUpperCase() + t.slice(1) + (typeof U.period === 'string' ? U.period : '.');   // в тайском точки нет
    }
    // Конец порции — не тупик: сразу можно заниматься дальше
    function showDone() {
      var x = sess || { rv: 0, nw: 0, sc: 0 };
      sess = null;
      setScreen('done', function (b) {
        b.appendChild(topBar(roundBtn(I_X, U.aria.end_session, function () { showToday(); }), null, null));
        var box = h('div', 'tr-panel tr-done');
        var m = Math.floor(day.s / 60);
        box.appendChild(ring(120, day.s / goalSec(), fill(U.today.minutes, { n: N(m), g: N(settings.goal) }), N(m), 10));
        box.appendChild(h('h1', 'tr-h1', U.session.done_title));
        var left = Math.max(1, settings.goal - m);
        var goalLine = day.s >= goalSec() ? U.session.done_goal : fill(U.session.done_left, { n: N(left), m: plural(left, U.forms.minutes, lang) });
        box.appendChild(h('p', 'tr-note', (sessSummary(x) + ' ' + goalLine).trim()));
        var info = moreInfo(), first = null;
        if (info) { first = moreButton(info); box.appendChild(first); }
        var back = btn(info ? 'tr-btn tr-btn-sec' : 'tr-btn tr-btn-pri', U.session.done_back);
        back.addEventListener('click', function () { showToday(); });
        box.appendChild(back);
        b.appendChild(box);
        return first || back;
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
        var cont = null;
        if (sess && sess.i < sess.items.length) {
          cont = btn('tr-btn tr-btn-pri', G.continue);
          cont.addEventListener('click', function () { showItem(); });
        } else {
          // Очередь кончилась вместе с минимумом — продолжить всё равно можно
          var info = !sess || !sess.onEnd ? moreInfo() : null;
          if (info) { sess = null; cont = moreButton(info); }
        }
        row.appendChild(fin);
        if (cont) row.appendChild(cont);
        b.appendChild(row);
        return cont || fin;
      });
    }

    // ===================== Колокольчик =====================
    // Вопросы колокольчика из всех коллекций; открыты те, чей набор пройден
    function bellQuestions() {
      var passed = passedSets(), out = [];
      cat.colls.forEach(function (col) {
        (col.bell || []).forEach(function (bq) {
          var key = col.id + '/' + bq.set, e = cat.setByKey[key];
          if (e) out.push({ setKey: key, q: bq.q, entry: e, open: !!passed[key] });
        });
      });
      return out;
    }
    function bellLockedText(qs) {
      var names = qs.filter(function (x) { return !x.open; }).map(function (x) { return (U.quote || '«»').charAt(0) + x.entry.set.title + (U.quote || '«»').charAt(1); });
      return fill(U.bell.locked, { list: names.join(', ') });
    }
    function bellTile() {
      var B = U.bell, qs = bellQuestions(), open = qs.filter(function (x) { return x.open; });
      var tile = h('div', 'tr-tile tr-bell');
      var ic = svg('svg', { viewBox: '0 0 22 22', width: 22, height: 22, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'aria-hidden': 'true', focusable: 'false', 'class': 'tr-bell-ic' });
      ic.appendChild(svg('path', { d: 'M5 15V10a6 6 0 0 1 12 0v5l1.5 2h-15z' }));
      ic.appendChild(svg('path', { d: 'M9 19a2 2 0 0 0 4 0' }));
      tile.appendChild(ic);
      var tb = h('span', 'tr-tile-body');
      tb.appendChild(h('span', 'tr-tile-name', B.tile));
      var today0 = new Date(); today0.setHours(0, 0, 0, 0);
      var n = db.loadBell().filter(function (x) { return x.t >= today0.getTime(); }).length;
      tb.appendChild(h('span', 'tr-tile-line', !qs.length ? '' : open.length ? fill(B.tile_line, { n: N(n) }) : bellLockedText(qs)));
      tile.appendChild(tb);
      if (open.length) {
        var go = btn('tr-mini tr-mini-pri', B.tile_act);
        go.addEventListener('click', function () { showBell(); });
        tile.appendChild(go);
      }
      var hist = btn('tr-mini', B.history_link);
      hist.addEventListener('click', function () { showBellHistory('week'); });
      tile.appendChild(hist);
      return tile;
    }

    function showBell() {
      var B = U.bell, qs = bellQuestions().filter(function (x) { return x.open; });
      if (!qs.length) { showBellHistory('week'); return; }
      var answers = {};
      setScreen('bell', function (b) {
        b.appendChild(topBar(roundBtn(I_X, U.aria.back, function () { showToday(); }), h('div', 'tr-queue', B.tile), null));
        var head = h('div', 'tr-set-head');
        head.appendChild(h('h1', 'tr-h1', B.title));
        head.appendChild(h('p', 'tr-note tr-center', B.note));
        b.appendChild(head);
        var save = btn('tr-btn tr-btn-pri', B.save);
        save.disabled = true;
        var first = null;
        qs.forEach(function (x) {
          var fs = h('fieldset', 'tr-panel tr-bell-q');
          fs.appendChild(h('legend', 'tr-bell-legend', x.q));
          var chips = h('div', 'tr-chips');
          var opts = x.entry.cards.map(function (c) { return { id: c.card.id, label: answerText(settings.labels.bell, c.card.name, words(c).meaning), other: answerText(settings.labels.bell === 'pali' ? 'ru' : 'pali', c.card.name, words(c).meaning) }; });
          opts.push({ id: '?', label: B.unsure, unsure: true });
          opts.forEach(function (o) {
            var ch = btn('tr-pick' + (o.unsure ? ' tr-pick-unsure' : ''), o.label);
            ch.setAttribute('aria-pressed', 'false');
            if (o.other) ch.setAttribute('aria-label', o.label + ', ' + o.other);
            ch.addEventListener('click', function () {
              answers[x.setKey] = answers[x.setKey] === o.id ? undefined : o.id;
              if (answers[x.setKey] === undefined) delete answers[x.setKey];
              Array.prototype.forEach.call(chips.children, function (el, j) {
                var on = answers[x.setKey] === opts[j].id;
                el.classList.toggle('tr-pick-on', on);
                el.setAttribute('aria-pressed', on ? 'true' : 'false');
              });
              save.disabled = !Object.keys(answers).length;
            });
            chips.appendChild(ch);
            if (!first) first = ch;
          });
          fs.appendChild(chips);
          b.appendChild(fs);
        });
        var bh = labelsHint(settings.labels.bell);
        if (bh) b.appendChild(bh);
        var row = h('div', 'tr-actions tr-actions-2');
        var skip = btn('tr-btn tr-btn-sec', B.skip);
        skip.addEventListener('click', function () { showToday(); });
        save.addEventListener('click', function () {
          if (!Object.keys(answers).length) return;
          db.addBell(answers);
          showBellHistory('week');
          toast(B.saved);
        });
        row.appendChild(skip); row.appendChild(save);
        b.appendChild(row);
        return first;
      });
    }

    function showBellHistory(period) {
      var B = U.bell;
      setScreen('bellhist', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { showToday(); }), h('h1', 'tr-h1 tr-h1-top', B.history), null));
        var since = Date.now() - (period === 'month' ? 30 : 7) * 864e5;
        var sum = bellSummary(db.loadBell(), since);
        var tabs = h('div', 'tr-tabs');
        tabs.setAttribute('role', 'tablist');
        var first = null;
        [['week', B.week], ['month', B.month]].forEach(function (t) {
          var on = t[0] === period;
          var tb = btn('tr-tab' + (on ? ' tr-tab-on' : ''), on ? t[1] + ' · ' + N(sum.total) + ' ' + plural(sum.total, B.marks, lang) : t[1]);
          tb.setAttribute('role', 'tab');
          tb.setAttribute('aria-selected', on ? 'true' : 'false');
          tb.addEventListener('click', function () { if (!on) showBellHistory(t[0]); });
          tabs.appendChild(tb);
          if (on) first = tb;
        });
        b.appendChild(tabs);
        var qs = bellQuestions();
        if (!sum.total) {
          b.appendChild(h('p', 'tr-note', qs.some(function (x) { return x.open; }) ? B.empty : bellLockedText(qs)));
        } else {
          // Каждый вопрос — карточка своего цвета: главный ответ крупно (с BELL_MIN отметок), ниже доли всех ответов
          if (sum.total < BELL_MIN) b.appendChild(h('p', 'tr-note', fill(B.few, { n: N(sum.total), m: plural(sum.total, B.marks, lang), min: N(BELL_MIN) })));
          qs.forEach(function (x, qi) {
            var counts = sum.q[x.setKey];
            if (!counts) return;
            var v = bellView(counts), many = sum.total >= BELL_MIN;
            var label = function (k) { var c = cat.byKey[x.setKey + '/' + k]; return k === '?' ? B.unsure : c ? answerText(settings.labels.bell, c.card.name, words(c).meaning) : k; };
            var box = h('div', 'tr-panel tr-bq tr-bq-' + (qi % 3));
            box.appendChild(h('div', 'tr-bq-q', x.q));
            if (many && v.top.length === 1) {
              var top = v.top[0], parts = sum.when[x.setKey][top], best = null;
              Object.keys(parts).forEach(function (pt) { if (!best || parts[pt] > parts[best]) best = pt; });
              box.appendChild(h('p', 'tr-bq-big', label(top)));
              var sub = h('p', 'tr-bq-sub');
              sub.appendChild(h('b', '', fill(B.of, { n: N(counts[top]), t: N(v.tot) })));
              if (counts[top] >= 3 && best && parts[best] * 2 > counts[top]) sub.appendChild(document.createTextNode(' · ' + fill(B.when, { part: B.parts[best] })));
              box.appendChild(sub);
            } else if (many && v.top.length > 1) {
              box.appendChild(h('p', 'tr-bq-big', B.tie));
              box.appendChild(h('p', 'tr-bq-sub', v.top.map(label).join(B.tie_and)));
            }
            if (many && v.top.length) box.appendChild(h('div', 'tr-bq-sep'));
            v.rows.forEach(function (r) {
              var row = h('div', 'tr-bqrow' + (many && v.top.length === 1 && r.k === v.top[0] ? ' tr-bqrow-top' : '') + (r.k === '?' ? ' tr-bqrow-unsure' : ''));
              row.appendChild(h('span', 'tr-bqrow-l', label(r.k)));
              var nn = h('span', 'tr-bqrow-n');
              nn.appendChild(h('b', '', N(r.n)));
              nn.appendChild(document.createTextNode(' · ' + N(r.p) + '%'));
              row.appendChild(nn);
              var bar = h('span', 'tr-bqrow-bar'), bi = h('i');
              bi.style.width = r.p + '%';
              bar.appendChild(bi); row.appendChild(bar);
              box.appendChild(row);
            });
            b.appendChild(box);
          });
        }
        b.appendChild(h('p', 'tr-note tr-small tr-center', B.store_note));
        if (qs.some(function (x) { return x.open; })) {
          var go = btn('tr-btn tr-btn-pri', B.tile_act);
          go.addEventListener('click', function () { showBell(); });
          b.appendChild(go);
        }
        return first;
      });
    }

    // ===================== Мои случаи =====================
    // Записи «Свой случай» после сценариев: дата, сценарий, свой текст; новые сверху, удаление с подтверждением
    function casesTile() {
      var C = U.cases, n = C ? db.loadNotes().length : 0;
      if (!n) return null;
      var t = btn('tr-tile');
      var tb = h('span', 'tr-tile-body');
      var nm = h('span', 'tr-tile-name', C.tile);
      nm.appendChild(h('span', 'tr-muted', ' · ' + N(n)));
      tb.appendChild(nm);
      tb.appendChild(h('span', 'tr-tile-line', C.tile_line));
      t.appendChild(tb);
      t.appendChild(icon(I_CHEV, 18));
      t.addEventListener('click', function () { showCases(); });
      return t;
    }
    function caseWhen(ms) {
      var C = U.cases, d = new Date(ms), now = new Date(), loc = lang === 'thai' ? 'th-TH' : 'ru-RU';
      var hm = N(d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' }));   // в тайском — тайские цифры
      var dd = dayNum(ms), td = dayNum(now.getTime());
      if (dd === td) return fill(C.today, { t: hm });
      if (dd === td - 1) return fill(C.yesterday, { t: hm });
      var o = { day: 'numeric', month: 'long' };
      if (d.getFullYear() !== now.getFullYear()) o.year = 'numeric';
      return N(d.toLocaleDateString(loc, o));
    }
    function caseCut(text) {
      var s = String(text).replace(/\s+/g, ' ').trim(), w = s.split(' ');
      return w.length > 4 ? w.slice(0, 4).join(' ').replace(/[.,;:!?—–-]+$/, '') + '…' : s;
    }
    function showCases() {
      var C = U.cases;
      setScreen('cases', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { showToday(); }), h('h1', 'tr-h1 tr-h1-top', C.title), null));
        var list = db.loadNotes();
        if (!list.length) {
          var e = h('div', 'tr-panel');
          e.appendChild(h('div', 'tr-panel-title', C.empty_title));
          e.appendChild(h('p', 'tr-note', C.empty_text));
          b.appendChild(e);
          var go = btn('tr-btn tr-btn-pri', C.go);
          go.addEventListener('click', function () { showToday(); });
          b.appendChild(h('div', 'tr-actions')).appendChild(go);
          b.appendChild(h('p', 'tr-note tr-small tr-center', C.store));
          return go;
        }
        b.appendChild(h('p', 'tr-note', C.intro));
        list.forEach(function (x) {
          var p = h('div', 'tr-panel tr-case');
          var head = h('div', 'tr-case-head');
          head.appendChild(h('span', 'tr-case-when', caseWhen(x.at)));
          var del = btn('tr-link tr-case-del', C.del);
          del.addEventListener('click', function () {
            confirmBox({ title: C.del_q, text: fill(C.del_text, { x: caseCut(x.t) }), confirm: C.del_ok, cancel: U.my.cancel, danger: true,
              onConfirm: function () {
                db.removeNote(x);
                showCases();
                toast(C.deleted);
              } });
          });
          head.appendChild(del);
          p.appendChild(head);
          var sc = cat.scnByKey[x.s];
          if (sc && sc.sc && sc.sc.text) p.appendChild(h('p', 'tr-case-scn', sc.sc.text));
          p.appendChild(h('p', 'tr-case-text', x.t));
          b.appendChild(p);
        });
        b.appendChild(h('p', 'tr-note tr-small tr-center', C.store));
        return null;
      });
    }

    // ===================== Занятия (настройки) =====================
    // «Варианты ответов»: сценарии и колокольчик — на пали или по-русски
    function labelsPanel() {
      var L = U.labels, p = h('div', 'tr-panel tr-labels');
      p.appendChild(h('div', 'tr-panel-title', L.title));
      p.appendChild(h('p', 'tr-note', L.note));
      [['scn', L.scn, ['pali', 'ru']], ['bell', L.bell, ['ru', 'pali']]].forEach(function (r) {
        var key = r[0];
        p.appendChild(h('div', 'tr-label', r[1]));
        var g = h('div', 'tr-goals tr-goals-2');
        g.setAttribute('role', 'radiogroup');
        g.setAttribute('aria-label', r[1]);
        r[2].forEach(function (m) {
          var on = settings.labels[key] === m;
          var o = btn('tr-goal-opt' + (on ? ' tr-goal-on' : ''), m === 'pali' ? L.pali : L.ru);
          o.setAttribute('role', 'radio');
          o.setAttribute('aria-checked', on ? 'true' : 'false');
          o.addEventListener('click', function () {
            if (settings.labels[key] === m) return;
            settings.labels[key] = m; db.saveSettings(settings);
            showSettings();
            toast(fill(L.saved, { what: r[1], how: m === 'pali' ? L.pali : L.ru }));
          });
          g.appendChild(o);
        });
        p.appendChild(g);
      });
      return p;
    }
    function showSettings(remMessage) {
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
            // Выполнен ли сегодня минимум — решает новая цель. Подняли выше набранного — экран минимума покажется снова,
            // когда наберём новую цель, и напоминание о занятии снова в силе. День пишем без слияния: иначе слияние
            // вернёт прежнюю отметку «выполнено»; перед этим подтягиваем записанное другой копией
            db.syncDay(day);
            if (day.s < goalSec()) day.gs = false;
            goalToday(day, goalSec());
            db.saveDay(day, true);
            remGoalState();
            showSettings();
            toast(fill(Sx.saved, { n: N(g) }));
          });
          grid.appendChild(o);
          if (g === settings.goal) first = o;
        });
        p.appendChild(grid);
        b.appendChild(p);
        // Порядок: цель → напоминание о занятии → колокольчик → варианты ответов → помощь
        remPanels(b, remMessage);
        if (U.labels) b.appendChild(labelsPanel());
        if (U.help) b.appendChild(helpTile());
        if (tester) b.appendChild(testerPanel());
        return first;
      });
    }

    // ===================== Помощь =====================
    // Поддержка через сообщество: канал и все тексты — в данных (ui.help), внешних адресов в коде нет
    var helpFrom = null;   // откуда пришли: 'settings' или «Сегодня»
    function helpTile() {
      var Hp = U.help, t = btn('tr-tile tr-tile-help');
      t.appendChild(icon(I_HELP, 22));
      var tb = h('span', 'tr-tile-body');
      tb.appendChild(h('span', 'tr-tile-name', Hp.tile));
      tb.appendChild(h('span', 'tr-tile-line', Hp.tile_line));
      t.appendChild(tb);
      t.appendChild(icon(I_CHEV, 18));
      t.addEventListener('click', function () { helpFrom = screen && screen.name === 'settings' ? 'settings' : null; showHelp(); });
      return t;
    }
    function extLink(cls, text, url) {
      var a = h('a', cls, text);
      a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
      return a;
    }
    function showHelp() {
      var Hp = U.help;
      setScreen('help', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { if (helpFrom === 'settings') showSettings(); else showToday(); }),
          h('h1', 'tr-h1 tr-h1-top', Hp.title), null));
        var p = h('div', 'tr-panel');
        p.appendChild(h('div', 'tr-panel-title', Hp.who));
        var tx = h('p', 'tr-help-text'), parts = String(Hp.text).split('{link}');
        tx.appendChild(document.createTextNode(parts[0] || ''));
        // Название канала — обычным текстом: ведёт туда кнопка ниже, вторая ссылка не нужна
        tx.appendChild(document.createTextNode(Hp.link || ''));
        tx.appendChild(document.createTextNode(parts[1] || ''));
        p.appendChild(tx);
        var open = extLink('tr-btn tr-btn-pri tr-btn-link', Hp.open, Hp.url);
        p.appendChild(open);
        p.appendChild(h('p', 'tr-note', Hp.monk));
        b.appendChild(p);
        var tips = h('div', 'tr-panel tr-help-tips');
        tips.appendChild(h('div', 'tr-panel-title', Hp.tips_title));
        var ul = h('ul', 'tr-help-list');
        (Hp.tips || []).forEach(function (t) { ul.appendChild(h('li', '', fill(t, { v: ctx.version }))); });
        tips.appendChild(ul);
        b.appendChild(tips);
        b.appendChild(h('p', 'tr-note tr-small', Hp.pub));
        return open;
      });
    }

    // ===================== Режим тестера =====================
    // Включается ссылкой ?trainer-tester=1 и хранится в этом браузере; открывает то, что иначе ждёт дней и недель
    var tester = !!ctx.storage.get('tester');
    try { if (/[?&]trainer-tester=1\b/.test(String(location.search || ''))) { ctx.storage.set('tester', 1); tester = true; } } catch (e) { /* без адреса — как есть */ }
    function testerBtn(title, sub, fn) {
      var b = btn('tr-tbtn');
      b.appendChild(h('b', '', title));
      b.appendChild(h('span', 'tr-tbtn-sub', sub));
      b.addEventListener('click', fn);
      return b;
    }
    function allKeys() { return cat.cards.map(function (c) { return c.key; }); }
    function testerPanel() {
      var X = U.tester, p = h('div', 'tr-panel tr-tester');
      var head = h('div', 'tr-tester-head');
      head.appendChild(h('div', 'tr-panel-title', X.title));
      head.appendChild(h('span', 'tr-tester-tag', X.tag));
      p.appendChild(head);
      p.appendChild(h('p', 'tr-note tr-small', X.note));
      p.appendChild(testerBtn(X.day, X.day_sub, function () {
        saveAll();
        db.restore(shiftDays(db.dump(), 1));
        today = dayNum(Date.now());
        loadState();
        showSettings();
        toast(X.day_done);
      }));
      p.appendChild(testerBtn(X.pass, X.pass_sub, function () { showTesterSets(); }));
      p.appendChild(testerBtn(X.start_all, X.start_all_sub, function () {
        confirmBox({ title: X.start_all_q, text: X.start_all_text, confirm: X.start_all_ok, cancel: U.my.cancel, onConfirm: function () {
          markStarted(allKeys(), srs, today); db.saveSrs(srs); ensureActive(true);
          showSettings(); toast(X.start_all_done);
        } });
      }));
      p.appendChild(testerBtn(X.goal, X.goal_sub, function () {
        day.s = Math.max(day.s, goalSec()); db.saveDay(day);
        checkGoal();
        if (goalPending) { goalPending = false; day.gs = true; db.saveDay(day); showGoal(); } else { showSettings(); toast(X.goal_done); }
      }));
      var row = h('div', 'tr-actions tr-actions-2');
      var reset = btn('tr-btn tr-btn-danger', X.reset);
      reset.addEventListener('click', function () {
        confirmBox({ title: U.my.reset_title_q, text: U.my.reset_text, confirm: U.my.reset_ok, cancel: U.my.cancel, danger: true, onConfirm: function () {
          db.restore({}); today = dayNum(Date.now()); loadState(); showToday();
        } });
      });
      var off = btn('tr-btn tr-btn-sec', X.off);
      off.addEventListener('click', function () { ctx.storage.remove('tester'); tester = false; showSettings(); toast(X.off_done); });
      row.appendChild(reset); row.appendChild(off);
      p.appendChild(row);
      return p;
    }
    function showTesterSets() {
      var X = U.tester;
      setScreen('tester', function (b) {
        b.appendChild(topBar(roundBtn(I_BACK, U.aria.back, function () { showSettings(); }), h('h1', 'tr-h1 tr-h1-top', X.pass_title), null));
        b.appendChild(h('p', 'tr-note', X.pass_note));
        var passed = passedSets(), first = null;
        cat.sets.forEach(function (e) {
          var ok = !!passed[e.key];
          var t = btn('tr-tile' + (ok ? ' tr-tile-done' : ''));
          var tb = h('span', 'tr-tile-body');
          tb.appendChild(h('span', 'tr-tile-name', e.set.title));
          tb.appendChild(h('span', 'tr-tile-line', ok ? X.passed : fill(X.cards, { n: N(e.cards.length), c: plural(e.cards.length, U.forms.cards, lang) })));
          t.appendChild(tb);
          if (ok) t.appendChild(h('b', 'tr-ok', '✓'));
          t.addEventListener('click', function () {
            if (ok) return;
            markPassed(e.cards.map(function (c) { return c.key; }), srs, today); db.saveSrs(srs); ensureActive(true);
            showTesterSets(); toast(fill(X.pass_done, { name: e.set.title }));
          });
          b.appendChild(t);
          if (!first) first = t;
        });
        return first;
      });
    }

    // ===================== Напоминания =====================
    function pushApi() { var p = ctx.push ? ctx.push() : null; return p && typeof p === 'object' ? p : null; }
    function remOn(r) { r = r || settings.rem; return r.bell.on || r.study.on; }
    function goalUntil() { return day.done.indexOf(day.d) !== -1 ? nextMidnight(Date.now()) : 0; }
    function remTagsOf(r) { return remindTags(r, { lang: lang, offsetMin: new Date().getTimezoneOffset(), goalUntil: goalUntil() }); }
    // Напоминания выключились не по нашей воле (браузер отозвал подписку): запомнить, что было включено,
    // и сказать об этом в «Занятиях» с кнопкой «Включить снова»
    function remLost() {
      var was = { bell: settings.rem.bell.on, study: settings.rem.study.on };
      settings.rem.bell.on = false; settings.rem.study.on = false;
      settings.lost = cleanLost(was);
      db.saveSettings(settings);
      if (screen && screen.name === 'settings') showSettings();
    }
    // При запуске: подписка есть — обновить метки (новое случайное время колокольчика, часовой пояс, минимум).
    // Поставщик сразу после загрузки страницы может ответить «не подписан», хотя разрешение дано (iPhone, обновлённая
    // страница): тогда тихо подписываемся снова — keep() разрешения не спрашивает, раз оно уже есть.
    // Выключаем, только если браузер разрешение отозвал
    function remSync() {
      var p = pushApi();
      if (!remOn() || !p || !p.supported || !U.remind) return;
      if (p.denied()) { remLost(); return; }
      var granted = typeof p.granted === 'function' ? p.granted() : true;
      p.status().then(function (st) {
        if (!st.subscribed && !granted) { remLost(); return null; }
        return p.keep('trainer', remTagsOf(settings.rem));
      }).catch(function () { /* нет сети — обновим при следующем запуске */ });
    }
    // Метка g у поставщика: до какого момента минимум выполнен (0 — не выполнен). Минимум набран или цель сменили
    function remGoalState() {
      var p = pushApi();
      if (!settings.rem.study.on || !p || !p.supported) return;
      p.setTags({ g: String(goalUntil()) }).catch(function () { /* при следующем запуске */ });
    }
    function remSwitch(title, on, fn) {
      var R = U.remind;
      var sw = btn('tr-switch' + (on ? ' tr-switch-on' : ''), on ? R.on : R.off);
      sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-checked', on ? 'true' : 'false');
      sw.setAttribute('aria-label', title);
      sw.addEventListener('click', fn);
      return sw;
    }
    function remSelect(label, list, value, text, fn) {
      var s2 = document.createElement('select');
      s2.className = 'tr-input tr-sel';
      s2.setAttribute('aria-label', label);
      list.forEach(function (v) {
        var o = document.createElement('option');
        o.value = String(v); o.textContent = text(v);
        if (v === value) o.selected = true;
        s2.appendChild(o);
      });
      s2.addEventListener('change', function () { fn(Number(s2.value)); });
      return s2;
    }
    function hourText(v) { return fill(U.remind.hour, { h: N(v) }); }
    function remPanels(b, message) {
      var R = U.remind, p = pushApi(), rem = settings.rem;
      // Данные старее кода (страницу ещё не пересобрали) — без раздела напоминаний, но экран работает
      if (!R || !R.push) return;
      if (!p || (!p.supported && !p.iosHint)) { b.appendChild(h('p', 'tr-note tr-small tr-center', R.unsupported)); return; }
      if (!p.supported) { b.appendChild(h('p', 'tr-note tr-small tr-center', R.ios)); return; }
      if (p.denied()) { b.appendChild(h('p', 'tr-note tr-small tr-center', R.denied)); return; }
      // Подгрузить поставщика заранее: разрешение браузер спросит сразу по нажатию
      p.status().catch(function () { /* ничего */ });
      var msg = msgBox();
      var controls = [];
      function apply(change, okText) {
        var next = cleanRem(JSON.parse(JSON.stringify(rem)));
        change(next);
        controls.forEach(function (c) { c.disabled = true; });
        msg.say(remOn() || !remOn(next) ? R.busy : R.ask);
        var job;
        if (remOn(next)) {
          var drop = [];
          if (!next.bell.on) drop.push('b');
          if (!next.study.on) drop.push('r', 'g');
          job = p.keep('trainer', remTagsOf(next)).then(function () { return drop.length ? p.removeTags(drop) : null; });
        } else job = p.release('trainer', ['b', 'r', 'g']);
        job.then(function () {
          settings.rem = next; settings.lost = null; db.saveSettings(settings);
          showSettings();
          if (okText) toast(okText);
        }, function () {
          controls.forEach(function (c) { c.disabled = false; });
          msg.say(p.denied() ? R.denied : R.error, true);
        });
      }
      function optRow(list, value, fn) {
        var g = h('div', 'tr-goals tr-goals-' + list.length);
        g.setAttribute('role', 'radiogroup');
        list.forEach(function (v) {
          var o = btn('tr-goal-opt' + (v === value ? ' tr-goal-on' : ''), N(v));
          o.setAttribute('role', 'radio');
          o.setAttribute('aria-checked', v === value ? 'true' : 'false');
          o.addEventListener('click', function () { if (v !== value) fn(v); });
          g.appendChild(o); controls.push(o);
        });
        return g;
      }
      // Напоминания выключились сами — сказать здесь же и дать включить их одним нажатием
      if (settings.lost && R.restore) {
        var lp = h('div', 'tr-panel');
        lp.appendChild(h('p', 'tr-note', R.lost));
        var again = btn('tr-btn tr-btn-sec', R.restore);
        var was = settings.lost;
        again.addEventListener('click', function () {
          apply(function (n) { n.bell.on = was.bell && !locked; n.study.on = was.study; }, R.restored);
        });
        controls.push(again);
        lp.appendChild(again);
        b.appendChild(lp);
      }
      // Колокольчик
      var qs = bellQuestions(), locked = !qs.some(function (x) { return x.open; });
      var p1 = h('div', 'tr-panel');
      var hd = h('div', 'tr-rem-head');
      hd.appendChild(h('div', 'tr-panel-title', R.bell_title));
      var sw1 = remSwitch(R.bell_title, rem.bell.on, function () {
        apply(function (n) { n.bell.on = !rem.bell.on; }, rem.bell.on ? R.bell_off : R.bell_on);
      });
      if (locked && !rem.bell.on) sw1.disabled = true;
      controls.push(sw1);
      hd.appendChild(sw1);
      p1.appendChild(hd);
      p1.appendChild(h('p', 'tr-note', locked && qs.length ? bellLockedText(qs) : R.bell_note));
      if (rem.bell.on) {
        var times = h('div', 'tr-label', R.times);
        p1.appendChild(times);
        var tg = optRow(REM_TIMES, rem.bell.n, function (v) { apply(function (n) { n.bell.n = v; }, R.saved); });
        tg.setAttribute('aria-label', R.times);
        p1.appendChild(tg);
        p1.appendChild(h('div', 'tr-label', R.window));
        var w = h('div', 'tr-rem-row');
        w.appendChild(h('span', '', R.from));
        var sf = remSelect(R.window + ', ' + R.from, REM_FROM, rem.bell.from, hourText, function (v) { apply(function (n) { n.bell.from = v; }, R.saved); });
        w.appendChild(sf); controls.push(sf);
        w.appendChild(h('span', '', R.to));
        var st2 = remSelect(R.window + ', ' + R.to, REM_TO, rem.bell.to, hourText, function (v) { apply(function (n) { n.bell.to = v; }, R.saved); });
        w.appendChild(st2); controls.push(st2);
        p1.appendChild(w);
      }
      // Напоминание о занятии
      var p2 = h('div', 'tr-panel');
      var hd2 = h('div', 'tr-rem-head');
      hd2.appendChild(h('div', 'tr-panel-title', R.study_title));
      var sw2 = remSwitch(R.study_title, rem.study.on, function () {
        apply(function (n) { n.study.on = !rem.study.on; }, rem.study.on ? R.study_off : R.study_on);
      });
      controls.push(sw2);
      hd2.appendChild(sw2);
      p2.appendChild(hd2);
      p2.appendChild(h('p', 'tr-note', R.study_note));
      if (rem.study.on) {
        // До трёх часов. В списке часа нет тех, что уже выбраны в других строках, — одинаковых не выбрать
        var hrs = rem.study.hours;
        hrs.forEach(function (hv, i) {
          var w2 = h('div', 'tr-rem-row');
          w2.appendChild(h('span', '', R.at));
          var free = REM_HOURS.filter(function (x) { return x === hv || hrs.indexOf(x) === -1; });
          var sh = remSelect(fill(R.time_n, { n: N(i + 1) }), free, hv, hourText, function (v) {
            apply(function (n) { n.study.hours = cleanHours(hrs.map(function (x, j) { return j === i ? v : x; }), REM_DEFAULT.study.hours); }, R.saved);
          });
          w2.appendChild(sh); controls.push(sh);
          if (hrs.length > 1) {
            var del = btn('tr-round tr-round-sm tr-rem-del', null, fill(R.del_time, { h: hourText(hv) }));
            del.appendChild(icon(I_X, 16));
            del.addEventListener('click', function () {
              apply(function (n) { n.study.hours = hrs.filter(function (x, j) { return j !== i; }); }, R.saved);
            });
            w2.appendChild(del); controls.push(del);
          }
          p2.appendChild(w2);
        });
        if (hrs.length < REM_STUDY_MAX) {
          var add = btn('tr-rem-add', R.add_time);
          add.addEventListener('click', function () {
            var x = nextFreeHour(hrs);
            if (x !== null) apply(function (n) { n.study.hours = cleanHours(hrs.concat([x]), REM_DEFAULT.study.hours); }, R.saved);
          });
          p2.appendChild(add); controls.push(add);
        } else p2.appendChild(h('p', 'tr-note tr-rem-max', R.max_times));
      }
      // Порядок в «Занятиях»: напоминание о занятии, затем колокольчик (21.12.2026)
      b.appendChild(p2);
      b.appendChild(p1);
      if (message) msg.say(message, true);
      b.appendChild(msg);
      b.appendChild(h('p', 'tr-note tr-small tr-center', R.foot));
    }

    // ===================== Мои наборы и данные =====================
    function issueText(x) {
      var I = U.my.issues;
      var t = I[x.code] || I.other;
      if (x.s) return fill(I.scn, { n: N(x.s) }) + ' ' + t;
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
          var known = (D.official_hashes || []).indexOf(setHash(st)) !== -1;
          showMine(copied ? fill(M.copied, { name: st.title }) : idx >= 0 ? fill(M.replaced, { name: st.title })
            : fill(known ? M.recognized : M.loaded, { name: st.title, n: N(st.cards.length), c: plural(st.cards.length, U.forms.cards, lang) }));
        }
        if (idx >= 0) confirmBox({ title: fill(M.replace_title, { name: st.title }), text: M.replace_text, confirm: M.replace_ok, cancel: M.cancel, onConfirm: apply });
        else apply();
      });
    }

    // «Наборы Индапаньо»: углублённые наборы из данных тренажёра — добавить одним касанием
    function extraPanel() {
      var M = U.my, sets = loadUserSets(ctx), col = userCollection(ctx);
      var p = h('div', 'tr-panel');
      p.appendChild(h('div', 'tr-panel-title', M.extra_title));
      p.appendChild(h('p', 'tr-note', M.extra_note));
      var msg = msgBox();
      D.extra_sets.forEach(function (st) {
        var row = h('div', 'tr-extra');
        var body = h('div', 'tr-extra-body');
        body.appendChild(h('div', 'tr-extra-title', st.title));
        var lv = st.level >= 1 && st.level <= 4 ? U.coll.levels[st.level - 1] : '';
        body.appendChild(h('div', 'tr-extra-line', fill(M.extra_line, { level: lv, n: N(st.cards.length), c: plural(st.cards.length, U.forms.cards, lang) })));
        row.appendChild(body);
        var have = sets.filter(function (x) { return x.id === st.id; })[0];
        var same = have && col && isOfficial(col, have) && setHash(have) === setHash(st);
        var b2 = btn('tr-btn tr-btn-sec tr-btn-mini', same ? M.extra_added : have ? M.extra_update : M.extra_add);
        if (same) b2.disabled = true;
        else b2.addEventListener('click', function () { addExtra(st, msg); });
        row.appendChild(b2);
        p.appendChild(row);
      });
      p.appendChild(msg);
      return p;
    }
    function addExtra(src, msg) {
      var M = U.my, sets = loadUserSets(ctx), st = JSON.parse(JSON.stringify(src)), idx = -1;
      sets.forEach(function (x, i) { if (x.id === st.id) idx = i; });
      if (idx === -1 && sets.length >= USER_SETS_MAX) { msg.say(M.err_full, true); return; }
      function apply() {
        if (idx >= 0) sets[idx] = st; else sets.push(st);
        db.saveUserSets(sets);
        loadState();
        showMine(fill(M.extra_loaded, { name: st.title, n: N(st.cards.length), c: plural(st.cards.length, U.forms.cards, lang) }));
      }
      if (idx >= 0) confirmBox({ title: fill(M.replace_title, { name: st.title }), text: M.replace_text, confirm: M.replace_ok, cancel: M.cancel, onConfirm: apply });
      else apply();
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
          db.forget(e.key + '/');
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
          title: M.backup_title_q, text: fill(M.backup_text, { date: typeof obj.created === 'number' ? N(dmy(obj.created, lang)) : '—' }),
          confirm: M.backup_ok, cancel: M.cancel, danger: true,
          onConfirm: function () {
            if (!db.restore(obj.data)) { msg.say(U.storage_full || M.backup_err, true); return; }
            today = dayNum(Date.now());
            loadState();
            showMine(M.backup_loaded);
          }
        });
      }, BACKUP_MAX);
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

        if (Array.isArray(D.extra_sets) && D.extra_sets.length) b.appendChild(extraPanel());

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

        var rs = h('div', 'tr-panel');
        rs.appendChild(h('div', 'tr-panel-title', M.reset_title));
        rs.appendChild(h('p', 'tr-note', M.reset_note));
        var rb = btn('tr-btn tr-btn-danger', M.reset);
        rb.addEventListener('click', function () {
          confirmBox({
            title: M.reset_title_q, text: M.reset_text, confirm: M.reset_ok, cancel: M.cancel, danger: true,
            onConfirm: function () {
              db.restore({});
              today = dayNum(Date.now());
              loadState();
              showToday();
            }
          });
        });
        rs.appendChild(rb);
        b.appendChild(rs);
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

    // Экран по прямой ссылке (уведомление): bell — колокольчик, study и прочее — «Сегодня»
    function goRoute(r) {
      if (sess) { saveAll(); sess = null; }
      if (r === 'bell') showBell(); else if (r === 'cases') showCases(); else showToday();
    }
    goRoute(ctx.route || '');
    remSync();
    // Другая вкладка записала день — подтянуть (экран минимума не покажется дважды, время не откатится)
    function onStorage() { if (day) db.syncDay(day); }
    window.addEventListener('storage', onStorage);

    return {
      route: function (r) { closeModal(true); goRoute(r || ''); },
      unmount: function () {
        saveAll();
        clearInterval(tickTimer);
        timers.forEach(clearTimeout);
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('pointerdown', onPointer, true);
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('storage', onStorage);
        root.removeEventListener('gesturestart', onGesture);
        root.removeEventListener('gesturechange', onGesture);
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
      // short — короткая строка для плавающей кнопки в статье: «6 из 15 мин»
      var sh = U.card.short ? fill(U.card.short, { n: ctx.num(inf.min), g: ctx.num(inf.goal) }) : a;
      return { text: a + ' · ' + b, node: node, started: true, compact: true, short: sh };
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
