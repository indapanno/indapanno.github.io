#!/usr/bin/env node
// Тесты тренажёра различения (ТЗ: claude/TZ_trainer.md): «мотор» из app.js (интервалы, очередь, дни подряд,
// переживание обновлений) и проверка данных check.js. Запуск: node .github/scripts/test-trainer.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'publications', 'apps', 'trainer');
let passed = 0, failed = 0;
function check(name, ok, info) {
  if (ok) { passed++; return; }
  failed++;
  console.log('ПРОВАЛ: ' + name + (info ? ' — ' + info : ''));
}

// app.js в песочнице: берём то, что он регистрирует
let def = null;
vm.runInNewContext(fs.readFileSync(path.join(DIR, 'app.js'), 'utf8'), {
  window: { PubApps: { register: (n, d) => { if (n === 'trainer') def = d; } } },
  document: {}, Date, Math, JSON, Object, Array, String, Number, isFinite, setTimeout, clearTimeout, setInterval, clearInterval
});
check('app.js регистрирует trainer с mount и status', def && typeof def.mount === 'function' && typeof def.status === 'function');
const E = def && def.engine;
check('app.js отдаёт мотор для тестов', !!E);
if (!E) { console.log('ПРОВАЛЕНО: ' + failed); process.exit(1); }

// --- Интервалы ---
const T = 20000;
let s = E.remember(null, T);
check('первое «Помню» — через 1 день', s.s === 0 && s.d === T + 1 && s.n === 1 && s.o === T, JSON.stringify(s));
s = E.remember(s, T + 1); check('второе — через 3 дня', s.s === 1 && s.d === T + 4);
s = E.remember(s, T + 4); check('третье — через 7 дней', s.s === 2 && s.d === T + 11);
check('до 21 дня сторона ещё учится', !E.sideLearned(s));
s = E.remember(s, T + 11); check('четвёртое — через 21 день, сторона выучена', s.s === 3 && s.d === T + 32 && E.sideLearned(s));
s = E.remember(s, T + 32); check('пятое — через 60 дней', s.s === 4 && s.d === T + 92);
s = E.remember(s, T + 92); check('дальше 60 дней не растёт', s.s === 4 && s.d === T + 152);
check('день первого «Помню» сохраняется', s.o === T);
let f = E.forget(s, T + 152);
check('«Не помню» — завтра, шаг сброшен, первый день сохранён', f.s === -1 && f.d === T + 153 && f.o === T && f.n === s.n);
check('после «Не помню» следующий «Помню» — снова через 1 день', E.nextDays(f) === 1 && E.remember(f, T + 153).d === T + 154);
const f0 = E.forget(null, T);
check('«Не помню» на новой карточке: первого «Помню» ещё нет', f0.s === -1 && f0.d === T + 1 && !('o' in f0));
check('подсказка на кнопке: новая — 1, после 3 дней — 7', E.nextDays(null) === 1 && E.nextDays({ s: 1, d: 0 }) === 7);

// --- Состояния карточки ---
check('новая карточка', E.cardState(undefined) === 'new' && E.cardState({}) === 'new');
check('учится, пока обе стороны не выучены', E.cardState({ f: { s: 3, d: 1 }, r: { s: 2, d: 1 } }) === 'learning');
check('выучена, когда обе стороны от 21 дня', E.cardState({ f: { s: 3, d: 1 }, r: { s: 4, d: 1 } }) === 'learned');

// --- Обратная сторона ---
check('обратная сторона закрыта в день первого «Помню»', !E.reverseOpen({ s: 0, d: T + 1, o: T }, T, false));
check('обратная сторона открыта на следующий день', E.reverseOpen({ s: 0, d: T + 1, o: T }, T + 1, false));
check('во «вперемешку» — сразу', E.reverseOpen({ s: 0, d: T + 1, o: T }, T, true));
check('без «Помню» обратной стороны нет', !E.reverseOpen({ s: -1, d: T + 1 }, T + 5, true));

// --- Очередь ---
const cards = [];
['a', 'b'].forEach(set => { for (let i = 1; i <= 15; i++) cards.push({ key: 'c/' + set + '/' + i, set: 'c/' + set }); });
let q = E.buildQueue({ cards, srs: {}, today: T, active: 'c/a', newLeft: 10, mixed: {} });
check('новых не больше 10 в день и только из выбранного набора', q.fresh.length === 10 && q.fresh.every(x => x.key.startsWith('c/a/')) && q.reviews.length === 0);
check('новые — по порядку набора', q.fresh[0].key === 'c/a/1' && q.fresh[9].key === 'c/a/10');
q = E.buildQueue({ cards, srs: {}, today: T, active: 'c/a', newLeft: 3, mixed: {} });
check('лимит новых учитывает уже взятые сегодня', q.fresh.length === 3);
q = E.buildQueue({ cards, srs: {}, today: T, active: 'c/a', newLeft: -2, mixed: {} });
check('отрицательный остаток — ноль новых', q.fresh.length === 0);
const srs = {
  'c/a/1': { f: { s: 0, d: T - 5, o: T - 6 } },                       // просрочена на 5 дней, обратная открыта
  'c/a/2': { f: { s: 1, d: T, o: T - 3 }, r: { s: 0, d: T + 2 } },    // прямая сегодня, обратная позже
  'c/a/3': { f: { s: 2, d: T + 3, o: T - 10 }, r: { s: 1, d: T - 1 } }, // обратная просрочена на день
  'c/b/4': { f: { s: 0, d: T + 1, o: T } }                            // «Помню» сегодня: обратная завтра
};
q = E.buildQueue({ cards, srs, today: T, active: 'c/a', newLeft: 10, mixed: {} });
const order = q.reviews.map(x => x.key.split('/')[2] + x.side).join(',');
check('пора: просроченные первыми, затем по дню', order === '1f,1r,3r,2f', order);
check('начатые карточки не попадают в новые', !q.fresh.some(x => ['c/a/1', 'c/a/2', 'c/a/3'].includes(x.key)) && q.fresh.length === 10);
q = E.buildQueue({ cards, srs, today: T, active: 'c/a', newLeft: 0, mixed: { 'c/b': true } });
check('«вперемешку» в наборе: обратная сторона сразу', q.reviews.some(x => x.key === 'c/b/4' && x.side === 'r'));
q = E.buildQueue({ cards, srs, today: T + 1, active: 'c/a', newLeft: 0, mixed: {} });
check('на следующий день обратная сторона и прямая повтора', q.reviews.some(x => x.key === 'c/b/4' && x.side === 'r') && q.reviews.some(x => x.key === 'c/b/4' && x.side === 'f'));

// --- Переживание обновлений ---
const clean = E.cleanSrs({ v: 1, c: {
  'c/a/1': { f: { s: 0, d: 5 }, r: { s: 9, d: 5 } },  // обратная испорчена — отбрасывается
  'c/a/2': { r: { s: 0, d: 5 } },                      // без прямой — отбрасывается
  'c/x/9': { f: { s: 0, d: 5 } },                      // карточки больше нет
  'c/a/3': 'мусор'
} }, { 'c/a/1': true, 'c/a/2': true, 'c/a/3': true });
check('прогресс: неизвестные и испорченные записи отбрасываются, остальное остаётся',
  JSON.stringify(clean) === JSON.stringify({ 'c/a/1': { f: { s: 0, d: 5 } } }), JSON.stringify(clean));
check('прогресс: пустая или чужая запись — пустой прогресс', JSON.stringify(E.cleanSrs(null, {})) === '{}' && JSON.stringify(E.cleanSrs([1, 2], {})) === '{}');

// --- День, цель, дни подряд ---
let d = E.rollDay(null, T);
check('новый день — с нуля', d.d === T && d.s === 0 && d.nw === 0 && d.rv === 0 && d.gs === false && d.done.length === 0);
d = E.rollDay({ d: T, s: 400, nw: 4, rv: 20, gs: true, done: [T - 1] }, T);
check('тот же день сохраняется', d.s === 400 && d.nw === 4 && d.rv === 20 && d.gs === true && d.done[0] === T - 1);
d = E.rollDay({ d: T, s: 400, nw: 4, rv: 20, gs: true, done: [T - 1, T, T - 500, 'x'] }, T + 1);
check('после полуночи: время и счётчики с нуля, набранные дни остаются (старше 400 дней — нет)', d.s === 0 && d.nw === 0 && !d.gs && d.done.join() === [T - 1, T].join());
check('дни подряд: считается от сегодня', E.streak([T, T - 1, T - 2, T - 4], T) === 3);
check('дни подряд: сегодня ещё не набрано — от вчера', E.streak([T - 1, T - 2], T) === 2);
{
  // Варианты ответов: сценарии по умолчанию на пали, колокольчик — по-русски; мусор — значения по умолчанию
  const d0 = E.cleanLabels(undefined), j = E.cleanLabels({ scn: 'en', bell: 7 }), s = E.cleanLabels({ scn: 'ru', bell: 'pali' });
  check('варианты ответов: по умолчанию сценарии на пали, колокольчик по-русски', d0.scn === 'pali' && d0.bell === 'ru' && E.LABELS_DEFAULT.scn === 'pali' && E.LABELS_DEFAULT.bell === 'ru');
  check('варианты ответов: мусор → по умолчанию, выбор сохраняется', j.scn === 'pali' && j.bell === 'ru' && s.scn === 'ru' && s.bell === 'pali');
  check('варианты ответов: подпись на пали — название, по-русски — смысл; в разборе другое в скобках',
    E.answerText('pali', 'кая-двара', 'дверь тела') === 'кая-двара' && E.answerText('ru', 'кая-двара', 'дверь тела') === 'дверь тела'
    && E.answerText('pali', 'кая-двара', 'дверь тела', true) === 'кая-двара (дверь тела)' && E.answerText('ru', 'кая-двара', 'дверь тела', true) === 'дверь тела (кая-двара)');
}
{
  // Смена цели: сегодня в днях цели — только по текущей цели, прошлые дни не трогаются
  const dd = { d: T, s: 21 * 60, done: [T - 2, T - 1, T] };
  check('цель подняли выше набранного: сегодня снят, прошлые дни на месте', E.goalToday(dd, 30 * 60) === true && dd.done.join() === [T - 2, T - 1].join(), dd.done.join());
  check('цель подняли: дни подряд — от вчера', E.streak(dd.done, T) === 2);
  check('та же цель: без изменений', E.goalToday(dd, 30 * 60) === false && dd.done.join() === [T - 2, T - 1].join());
  check('цель опустили до набранного: сегодня снова в днях цели, по порядку', E.goalToday(dd, 20 * 60) === true && dd.done.join() === [T - 2, T - 1, T].join(), dd.done.join());
  check('набрано ровно по цели — выполнено', E.goalToday({ d: T, s: 900, done: [] }, 900) === true);
  check('цель опустили, но не набрано — не выполнено', E.goalToday({ d: T, s: 600, done: [T - 1] }, 900) === false);
}
check('дни подряд: вчера пропуск — ноль', E.streak([T - 2, T - 3], T) === 0);
check('цель: 15, 20, 30, 45; ниже 15 и чужое — 15', E.cleanGoal(30) === 30 && E.cleanGoal(10) === 15 && E.cleanGoal('20') === 15 && E.cleanGoal(undefined) === 15);
check('номер дня: полночь местного времени', E.dayNum(new Date(2026, 11, 11, 23, 59).getTime()) + 1 === E.dayNum(new Date(2026, 11, 12, 0, 1).getTime()));

// --- Данные ---
const app = JSON.parse(fs.readFileSync(path.join(DIR, 'app.json'), 'utf8'));
const checkData = require(path.join(DIR, 'check.js'));
app.langs.forEach(lang => {
  const data = JSON.parse(fs.readFileSync(path.join(DIR, 'data_' + lang + '.json'), 'utf8'));
  check('data_' + lang + ': версия совпадает с app.json', data.version === app.version && data.app === 'trainer' && data.lang === lang);
  const probs = checkData(data, { lang });
  check('data_' + lang + ': check.js без замечаний', probs.length === 0, probs.slice(0, 5).join('; '));
});
// Проверка самой проверки
const bad = checkData({ ui: {}, collections: [{ id: 'X', title: 'x', sets: [] }] });
check('check.js ловит пустой интерфейс и плохой id коллекции', bad.some(x => /ui\.title/.test(x)) && bad.some(x => /коллекция 1: id/.test(x)), bad.slice(0, 5).join('; '));
const badSet = checkData.checkSet({ id: 's', title: 't', level: 5, cards: [{ id: 'a', name: 'n', meaning: 'm', cloud: [] }, { id: 'a', name: '', meaning: 'm', cloud: ['w'], group: 'g' }] }, 'набор');
check('check.js ловит пустое облако, повтор id, пустое название, неизвестную группу, уровень',
  ['облако', 'повтор id', '«name»', 'группы «g»', 'level'].every(w => badSet.some(x => x.includes(w))), badSet.join('; '));
const okSet = checkData.checkSet({ id: 'my-set', title: 'Мой', cards: [{ id: 'one', name: 'один', meaning: 'смысл', cloud: ['слово'] }] }, 'свой');
check('check.js: минимальный свой набор проходит', okSet.length === 0, okSet.join('; '));

// --- Свои наборы: проверка в app.js совпадает с check.js ---
const samples = [
  okSetSample(),
  Object.assign(okSetSample(), { id: 'Bad Id' }),
  Object.assign(okSetSample(), { level: 5 }),
  Object.assign(okSetSample(), { order: 0 }),
  Object.assign(okSetSample(), { intro: ' ' }),
  Object.assign(okSetSample(), { groups: [] }),
  Object.assign(okSetSample(), { cards: [] }),
  Object.assign(okSetSample(), { cards: [{ id: 'a', name: 'n', meaning: 'm', cloud: ['1', '2', '3', '4', '5', '6', '7', '8', '9'] }] }),
  Object.assign(okSetSample(), { cards: [{ id: 'a', name: 'n', meaning: 'x'.repeat(61), cloud: ['w'] }] }),
  Object.assign(okSetSample(), { cards: [{ id: 'a', name: 'n', meaning: 'm', cloud: ['w'], group: 'nope' }] }),
  Object.assign(okSetSample(), { cards: [{ id: 'a', name: 'n', meaning: 'm', cloud: ['w'], fields: [{ label: 'x' }] }] }),
  Object.assign(okSetSample(), { cards: [{ id: 'a', name: 'n', meaning: 'm', cloud: ['w'] }, { id: 'a', name: 'n', meaning: 'm', cloud: ['w'] }] }),
  Object.assign(okSetSample(), { cards: [{ id: 'a', name: 'n', meaning: 'm', cloud: ['w'], count: 1.5 }] }),
  [1, 2], null, 'набор'
];
samples.forEach((smp, i) => {
  const a = E.validateSet(smp).length === 0, b = checkData.checkSet(smp, 'x').length === 0;
  check('свой набор ' + (i + 1) + ': app.js и check.js согласны (' + (a ? 'годен' : 'с ошибками') + ')', a === b, 'app.js: ' + a + ', check.js: ' + b);
});
app.langs.forEach(l => check('образец своего набора (' + l + ') проходит проверку app.js', E.validateSet(JSON.parse(fs.readFileSync(path.join(DIR, 'data_' + l + '.json'), 'utf8')).sample_set).length === 0));
function okSetSample() {
  return { id: 'my-set', title: 'Мой', level: 1, order: 2, intro: 'a', groups: [{ id: 'g', title: 'G' }],
    cards: [{ id: 'one', name: 'один', meaning: 'смысл', cloud: ['слово'], group: 'g', fields: [{ label: 'L', text: 'T' }], count: 2 }] };
}

// --- Свои слова, номера наборов, стороны ---
check('свои слова: обрезаются пробелы, пустые слова убираются', JSON.stringify(E.cleanOwnEntry({ meaning: ' смысл ', cloud: [' а ', '', 'б'] })) === JSON.stringify({ meaning: 'смысл', cloud: ['а', 'б'] }));
check('свои слова: пустой смысл, без облака, длинное слово, 9 слов — отбрасываются',
  E.cleanOwnEntry({ meaning: ' ', cloud: ['а'] }) === null && E.cleanOwnEntry({ meaning: 'м', cloud: [] }) === null
  && E.cleanOwnEntry({ meaning: 'м', cloud: ['x'.repeat(41)] }) === null && E.cleanOwnEntry({ meaning: 'м', cloud: Array(9).fill('a') }) === null);
check('номера наборов: 5, 6, 7 → «5–7»; 1, 3 → «1, 3»; 2 → «2»', E.rangeText([7, 5, 6]) === '5–7' && E.rangeText([3, 1]) === '1, 3' && E.rangeText([2]) === '2');
check('состояние стороны: новая, учится, выучена', E.sideState(null) === 'new' && E.sideState({ s: -1, d: 1 }) === 'learning' && E.sideState({ s: 3, d: 1 }) === 'learned');

// --- Сценарии ---
const askOne = { answer: ['domanassa'] }, askMany = { answer: ['dosa', 'moha'], multi: true }, askOk = { answer: ['alobha', 'adosa'], ok: ['amoha'], multi: true };
check('ответ: один верный', E.checkAsk(['domanassa'], askOne) && !E.checkAsk(['dukkha'], askOne) && !E.checkAsk(['domanassa', 'dukkha'], askOne));
check('ответ: несколько — нужны все, лишнее нельзя', E.checkAsk(['moha', 'dosa'], askMany) && !E.checkAsk(['dosa'], askMany) && !E.checkAsk(['dosa', 'moha', 'lobha'], askMany));
check('ответ: допустимый (ok) можно выбрать и не выбирать', E.checkAsk(['alobha', 'adosa'], askOk) && E.checkAsk(['alobha', 'adosa', 'amoha'], askOk) && !E.checkAsk(['alobha', 'amoha'], askOk));
let sn = E.scenarioNext(undefined, T, true);
check('сценарий верно: через 7, потом 30, дальше 30', sn.d === T + 7 && E.scenarioNext(sn, T + 7, true).d === T + 37 && E.scenarioNext({ s: 1, d: 0 }, T, true).d === T + 30);
check('сценарий с ошибкой: завтра, потом снова 7', E.scenarioNext(sn, T, false).d === T + 1 && E.scenarioNext({ s: -1, d: 0 }, T, true).d === T + 7);
const ps = { 'c/a/1': { f: { s: 0, d: 1, n: 1 }, r: { s: 0, d: 1, n: 1 } }, 'c/a/2': { f: { s: 0, d: 1, n: 1 } } };
check('набор пройден только когда у всех карточек обе стороны хоть раз «Помню»', E.setPassed(['c/a/1'], ps) && !E.setPassed(['c/a/1', 'c/a/2'], ps) && !E.setPassed([], ps));
const sq = E.buildScenarioQueue({ scenarios: [{ key: 's1', sets: ['A'] }, { key: 's2', sets: ['B', 'A'] }, { key: 's3', sets: ['B'] }, { key: 's4', sets: ['A'] }, { key: 's5', sets: ['A'] }],
  passed: { A: true }, st: { s1: { s: 0, d: T - 2 }, s4: { s: 0, d: T + 3 } }, today: T, newLeft: 1 });
check('сценарии: пора — открытые и срок наступил; новые — с лимитом; закрытые не попадают',
  JSON.stringify(sq) === JSON.stringify({ due: ['s1'], fresh: ['s2'], unseen: 2 }), JSON.stringify(sq));
const data0 = JSON.parse(fs.readFileSync(path.join(DIR, 'data_ru.json'), 'utf8'));
const col0 = data0.collections[0];
const cardsOf = id => { const st = col0.sets.find(x => x.id === id); return st ? Object.fromEntries(st.cards.map(c => [c.id, true])) : null; };
const cardsOfSet = id => { const st = col0.sets.find(x => x.id === id); return st ? new Set(st.cards.map(c => c.id)) : null; };
let agree = 0;
(col0.scenarios || []).forEach(x => { if (!E.scenarioProblem(x, cardsOf) && checkData.checkScenario(x, 'x', cardsOfSet).length === 0) agree++; });
check('все сценарии коллекции проходят проверку app.js и check.js', agree === (col0.scenarios || []).length && agree >= 80, agree + ' из ' + (col0.scenarios || []).length);
const badScn = [
  { id: 'x', context: 'life', text: 't', explain: 'e', ask: [{ set: 'vedana-5', q: 'q', answer: ['nope'] }] },
  { id: 'x', context: 'work', text: 't', explain: 'e', ask: [{ set: 'vedana-5', q: 'q', answer: ['sukha'] }] },
  { id: 'x', context: 'life', text: 't', explain: 'e', ask: [{ set: 'vedana-5', q: 'q', answer: ['sukha', 'dukkha'] }] },
  { id: 'x', context: 'life', text: 't', explain: 'e', ask: [] },
  { id: 'x', context: 'life', text: 't', explain: 'e', ask: [{ set: 'nope', q: 'q', answer: ['sukha'] }] }
];
badScn.forEach((x, i) => check('плохой сценарий ' + (i + 1) + ' ловят оба', E.scenarioProblem(x, cardsOf) === true && checkData.checkScenario(x, 'x', cardsOfSet).length > 0));
// Каждый сценарий спрашивает о разных наборах коллекции, а набор с вопросами существует
const setsUsed = new Set();
(col0.scenarios || []).forEach(x => x.ask.forEach(a => setsUsed.add(a.set)));
check('сценарии используют не меньше 8 наборов', setsUsed.size >= 8, [...setsUsed].join(', '));

// --- Наборы Индапаньо: отпечатки и файлы для скачивания (русские — trainer-sets/, тайские — trainer-sets/th/) ---
[['ru', ''], ['thai', 'th']].forEach(([LANG, SUB]) => {
  const data = JSON.parse(fs.readFileSync(path.join(DIR, 'data_' + LANG + '.json'), 'utf8'));
  const extra = data.extra_sets || [];
  check(LANG + ': есть углублённые наборы Индапаньо', extra.length >= 5);
  extra.forEach(st => {
    check('набор «' + st.id + '» проходит проверку app.js', E.validateSet(st).length === 0, JSON.stringify(E.validateSet(st)));
    check('отпечаток «' + st.id + '» одинаков в app.js и check.js', E.setHash(st) === checkData.setHash(st));
    check('отпечаток «' + st.id + '» есть в official_hashes', data.official_hashes.indexOf(E.setHash(st)) !== -1);
  });
  const one = extra[0];
  if (one) {
    const rev = v => Array.isArray(v) ? v.map(rev) : v && typeof v === 'object' ? Object.keys(v).reverse().reduce((o, k) => { o[k] = rev(v[k]); return o; }, {}) : v;
    const reordered = rev(one);
    check('отпечаток не зависит от порядка ключей и пробелов', E.setHash(reordered) === E.setHash(one) && E.setHash(JSON.parse(JSON.stringify(one, null, 4))) === E.setHash(one));
    const changed = JSON.parse(JSON.stringify(one)); changed.cards[0].meaning += '!';
    check('изменённый набор даёт другой отпечаток', E.setHash(changed) !== E.setHash(one));
  }
  const SETS_DIR = path.join(ROOT, 'publications', 'trainer-sets', SUB);
  if (fs.existsSync(SETS_DIR)) {
    const files = fs.readdirSync(SETS_DIR).filter(f => f.endsWith('.json'));
    check('файлов наборов столько же, сколько наборов Индапаньо', files.length === extra.length, files.length + ' / ' + extra.length);
    extra.forEach(st => {
      const fn = path.join(SETS_DIR, st.id + '.json');
      let obj = null;
      try { obj = JSON.parse(fs.readFileSync(fn, 'utf8')); } catch (e) { /* нет файла */ }
      check('файл ' + SUB + '/' + st.id + '.json совпадает с набором в данных', obj && E.setHash(obj) === E.setHash(st));
    });
  }
});

// --- Таймер: только экраны занятия ---
check('время идёт на карточке и сценарии', ['front', 'answer', 'scn', 'scnres'].every(E.countsTime));
check('время не идёт на остальных экранах', ['today', 'collection', 'set', 'setmap', 'view', 'own', 'mine', 'settings', 'bell', 'bellhist', 'done', 'goal', 'tester', 'help', 'cases', undefined].every(n => !E.countsTime(n)));
check('пауза без касаний: вопрос и ответ карточки 15 с, сценарий 45 с', E.idleMs('front') === 15000 && E.idleMs('answer') === 15000 && E.idleMs('scn') === 45000 && E.idleMs('scnres') === 45000 && E.idleMs('today') === 0);
// Все экраны из app.js известны тесту: новый экран должен осознанно попасть в список выше или в TIMED_SCREENS
{
  const names = Array.from(new Set((fs.readFileSync(path.join(DIR, 'app.js'), 'utf8').match(/setScreen\('([a-z_-]+)'/g) || []).map(x => x.slice(11, -1))));
  const known = ['front', 'answer', 'scn', 'scnres', 'today', 'collection', 'set', 'setmap', 'view', 'own', 'mine', 'settings', 'bell', 'bellhist', 'done', 'goal', 'tester', 'help', 'cases'];
  check('все экраны приложения учтены в правиле таймера', names.length > 10 && names.every(n => known.includes(n)), names.filter(n => !known.includes(n)).join(', '));
}

// --- 1.9: занятие без тупиков ---
{
  const sets = [
    { key: 'c/a', coll: 'c', cards: ['c/a/1', 'c/a/2'] },
    { key: 'c/b', coll: 'c', cards: ['c/b/1'] },
    { key: 'c/z', coll: 'c', cards: ['c/z/1'] },
    { key: 'my/x', coll: 'my', cards: ['my/x/1'] }
  ];
  const st = k => ({ f: { s: 0, d: T + 1, n: 1, o: T } });
  let srs1 = {};
  check('набор с новыми остаётся выбранным', E.nextActive(sets, srs1, 'c/a') === 'c/a');
  srs1 = { 'c/a/1': st(), 'c/a/2': st() };
  check('набор начат целиком — следующий по порядку в той же коллекции', E.nextActive(sets, srs1, 'c/a') === 'c/b');
  srs1['c/b/1'] = st(); srs1['c/z/1'] = st();
  check('коллекция начата целиком — следующий набор из других', E.nextActive(sets, srs1, 'c/a') === 'my/x');
  check('после конца списка — снова с начала (первый с новыми)', E.nextActive(sets, { 'my/x/1': st() }, 'my/x') === 'c/a');
  srs1['my/x/1'] = st();
  check('новых нигде нет — набор не меняется', E.nextActive(sets, srs1, 'c/b') === 'c/b');
  check('первый запуск — первый набор с новыми', E.nextActive(sets, { 'c/a/1': st(), 'c/a/2': st() }, null) === 'c/b');
  check('набор пропал (удалили) — первый с новыми', E.nextActive(sets, {}, 'my/gone') === 'c/a');
  check('hasNew', E.hasNew(['c/a/1'], {}) && !E.hasNew(['c/a/1'], { 'c/a/1': st() }));

  // Порция сверх дневной: очередь отдаёт ровно newLeft новых
  const cards2 = [];
  for (let i = 1; i <= 20; i++) cards2.push({ key: 'c/a/' + i, set: 'c/a' });
  const day1 = E.rollDay({ d: T, s: 600, nw: 10, rv: 30, ns: 3, sc: 3, ex: 0, xs: 0, done: [] }, T);
  check('день помнит добавленное сверх порции (ex, xs)', day1.ex === 0 && day1.xs === 0 && E.rollDay({ d: T, s: 1, ex: 5, xs: 2 }, T).ex === 5);
  check('новый день — добавленное сверх порции обнуляется', E.rollDay({ d: T - 1, s: 1, ex: 5, xs: 2 }, T).ex === 0);
  const s10 = {}; for (let i = 1; i <= 10; i++) s10['c/a/' + i] = st();
  let q2 = E.buildQueue({ cards: cards2, srs: s10, today: T, active: 'c/a', newLeft: 10 + 0 - 10, mixed: {} });
  check('порция дня взята — новых больше нет', q2.fresh.length === 0);
  q2 = E.buildQueue({ cards: cards2, srs: s10, today: T, active: 'c/a', newLeft: 10 + E.MORE_NEW - 10, mixed: {} });
  check('«Заниматься дальше» — ещё 5 новых', q2.fresh.length === 5 && q2.fresh[0].key === 'c/a/11', JSON.stringify(q2.fresh));

  // Повтор наперёд
  const sA = { 'c/a/1': { f: { s: 2, d: T + 5, n: 3, o: T - 10 }, r: { s: 1, d: T + 2, n: 2 } }, 'c/a/2': { f: { s: 0, d: T, n: 1, o: T - 1 } }, 'c/a/3': { f: { s: 1, d: T + 3, n: 2, o: T - 4 } } };
  const ah = E.aheadQueue(cards2, sA, T, 20);
  check('повтор наперёд: только стороны, срок которых не пришёл, ближайшие первыми',
    JSON.stringify(ah.map(x => x.key + x.side)) === JSON.stringify(['c/a/1r', 'c/a/3f', 'c/a/1f']) && ah.every(x => x.ahead), JSON.stringify(ah));
  check('повтор наперёд: не больше лимита', E.aheadQueue(cards2, sA, T, 2).length === 2);
  check('повтор наперёд: пусто, если ничего не начато', E.aheadQueue(cards2, {}, T, 20).length === 0);

  // Сценарий, решённый сегодня, сегодня не возвращается (ни верно, ни с ошибкой)
  const scs = [{ key: 's1', sets: ['A'] }, { key: 's2', sets: ['A'] }];
  let stS = { s1: E.scenarioNext(undefined, T, true) };
  let sq2 = E.buildScenarioQueue({ scenarios: scs, passed: { A: true }, st: stS, today: T, newLeft: 5 });
  check('решённый верно сценарий сегодня не возвращается', !sq2.due.includes('s1') && !sq2.fresh.includes('s1') && sq2.fresh[0] === 's2');
  stS = { s1: E.scenarioNext(undefined, T, false) };
  sq2 = E.buildScenarioQueue({ scenarios: scs, passed: { A: true }, st: stS, today: T, newLeft: 5 });
  check('сценарий с ошибкой сегодня не возвращается, завтра — да', !sq2.due.includes('s1') && !sq2.fresh.includes('s1')
    && E.buildScenarioQueue({ scenarios: scs, passed: { A: true }, st: stS, today: T + 1, newLeft: 5 }).due[0] === 's1');
  check('очередь сценариев знает, сколько новых ещё не видели', sq2.unseen === 1);

  // Режим тестера
  const dump = { srs: { v: 1, c: { k: { f: { s: 0, d: T + 1, n: 1, o: T }, r: { s: 0, d: T + 2, n: 1 } } } },
    day: { d: T, s: 100, done: [T - 1, T] }, scen: { v: 1, c: { s1: { s: 0, d: T + 7 } } },
    bell: { v: 1, items: [{ t: 1000 * 864e5, a: {} }] }, notes: { v: 1, items: [{ s: 'x', t: 'y', at: 500 * 864e5 }] }, settings: { goal: 15 } };
  const sh = E.shiftDays(dump, 1);
  check('день вперёд: сдвигаются дни карточек, дня, сценариев и время отметок',
    sh.srs.c.k.f.d === T && sh.srs.c.k.f.o === T - 1 && sh.srs.c.k.r.d === T + 1 && sh.day.d === T - 1 && sh.day.done[1] === T - 1
    && sh.scen.c.s1.d === T + 6 && sh.bell.items[0].t === 999 * 864e5 && sh.notes.items[0].at === 499 * 864e5 && sh.settings.goal === 15);
  check('день вперёд: исходные записи не меняются', dump.srs.c.k.f.d === T + 1);
  const mp = E.markPassed(['c/a/1', 'c/a/2'], { 'c/a/1': { f: { s: -1, d: T + 1, n: 0 } } }, T);
  check('пройти набор: обе стороны хоть раз «Помню» — набор пройден', E.setPassed(['c/a/1', 'c/a/2'], mp));
  const ms = E.markStarted(['c/a/1', 'c/a/2'], { 'c/a/1': { f: { s: 3, d: T + 9, n: 5, o: T - 30 } } }, T);
  check('начать все: начатые не трогаем, новые — как после первого «Помню»', ms['c/a/1'].f.s === 3 && ms['c/a/2'].f.s === 0 && ms['c/a/2'].f.d === T + 1);
}

// --- 1.10: помощь ---
{
  const dataH = JSON.parse(fs.readFileSync(path.join(DIR, 'data_ru.json'), 'utf8'));
  const launcher = fs.readFileSync(path.join(ROOT, 'js', 'app-launcher.js'), 'utf8');
  const m = launcher.match(/MAX_URL\s*=\s*'([^']+)'/);
  check('«Помощь»: ссылка на канал та же, что на экране ошибки', m && dataH.ui.help && dataH.ui.help.url === m[1], dataH.ui.help && dataH.ui.help.url);
  check('«Помощь»: в тексте есть место для ссылки на канал', dataH.ui.help && dataH.ui.help.text.includes('{link}'));
}

// --- Колокольчик ---
check('части суток: 5 — утро, 12 — день, 17 — вечер, 23 и 4 — ночь', E.dayPart(5) === 'morning' && E.dayPart(12) === 'day' && E.dayPart(17) === 'evening' && E.dayPart(23) === 'night' && E.dayPart(4) === 'night');
const ev = new Date(2026, 11, 10, 19, 0).getTime(), mo = new Date(2026, 11, 10, 8, 0).getTime();
const bs = E.bellSummary([{ t: ev, a: { r: 'dosa', d: 'mano' } }, { t: ev, a: { r: 'dosa' } }, { t: mo, a: { r: 'lobha' } }, { t: 1, a: { r: 'dosa' } }, { bad: 1 }], 1000);
check('сводка колокольчика: считает за период, по ответам и частям суток', bs.total === 3 && bs.q.r.dosa === 2 && bs.q.r.lobha === 1 && bs.when.r.dosa.evening === 2 && bs.q.d.mano === 1, JSON.stringify(bs));

// --- Напоминания: метки тренажёра и рассылка remind.js понимают друг друга ---
{
  const R = require(path.join(__dirname, 'push', 'remind.js'));
  const def0 = E.cleanRem(null);
  check('напоминания по умолчанию выключены: колокольчик 2 раза 9–21, занятие в 19', !def0.bell.on && !def0.study.on && def0.bell.n === 2 && def0.bell.from === 9 && def0.bell.to === 21 && def0.study.hours.join() === '19', JSON.stringify(def0));
  const junk = E.cleanRem({ bell: { on: 'yes', n: 7, from: 3, to: 30 }, study: { on: true, hour: 30 } });
  check('напоминания: мусор из хранилища заменяется значениями по умолчанию', junk.bell.on === false && junk.bell.n === 2 && junk.bell.from === 9 && junk.bell.to === 21 && junk.study.on === true && junk.study.hours.join() === '19', JSON.stringify(junk));
  check('занятие: прежний один час переходит в список', E.cleanRem({ study: { on: true, hour: 8 } }).study.hours.join() === '8');
  check('занятие: часы разные, по возрастанию, не больше трёх, ночь можно', E.cleanHours([19, 8, 8, 25, 13, 22], [19]).join() === '8,13,19' && E.cleanHours([2, 0], [19]).join() === '0,2' && E.cleanHours([], [19]).join() === '19' && E.REM_HOURS.length === 24);
  check('«+ ещё время»: свободный час через 3 после последнего, по кругу', E.nextFreeHour([8]) === 11 && E.nextFreeHour([8, 22]) === 1 && E.nextFreeHour([22, 23]) === 2);
  check('занятие: столько же часов, сколько ждёт рассылка', E.REM_STUDY_MAX === R.STUDY_TIMES_MAX);
  check('час UTC: Бангкок 9 → 2, Москва 19 → 16, Индия 9 → 3, Бангкок 2 → 19 (вчера)',
    E.utcHour(9, -420) === 2 && E.utcHour(19, -180) === 16 && E.utcHour(9, -330) === 3 && E.utcHour(2, -420) === 19 && E.utcHour(23, 300) === 4);
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  let bad = [];
  E.REM_TIMES.forEach(n => E.REM_FROM.forEach(from => E.REM_TO.forEach(to => {
    for (let i = 0; i < 20; i++) {
      const p = E.bellPlan(n, from, to, rnd);
      const hours = Array.from({ length: p.n }, (_, j) => p.s + j * p.k);
      const ok = p.n === n && new Set(hours).size === n && hours.every(x => x >= from && x <= to - 1) && p.k <= E.REM_STEP_MAX && (n === 1 ? p.k === 0 : p.k >= 1);
      if (!ok) bad.push(JSON.stringify({ n, from, to, p }));
    }
  })));
  check('колокольчик: все звонки внутри окна, разные часы, шаг 1–8', bad.length === 0, bad.slice(0, 3).join(' '));
  check('шаг колокольчика у тренажёра и рассылки одинаков', E.REM_STEP_MAX === R.BELL_STEP_MAX && Math.max.apply(null, E.REM_TIMES) === R.BELL_TIMES_MAX);
  bad = [];
  [-420, -180, 0, -330, 300, 600].forEach(off => E.REM_TIMES.forEach(n => {
    for (let i = 0; i < 30; i++) {
      const t = E.remindTags({ bell: { on: true, n, from: 6, to: 23 }, study: { on: false, hours: [19] } }, { lang: 'ru', offsetMin: off, goalUntil: 0, rnd });
      const hours = R.bellHours(t.b);
      for (let H = 0; H < 24; H++) {
        const inList = R.bellValues('ru', H).indexOf(t.b) !== -1;
        if (inList !== hours.includes(H)) bad.push(t.b + ' @' + H);
      }
      if (hours.length !== n || 'r' in t || 'g' in t) bad.push('метки ' + JSON.stringify(t));
    }
  }));
  check('колокольчик: рассылка звонит ровно в часы расписания из метки b (все пояса)', bad.length === 0, bad.slice(0, 5).join(', '));
  check('фильтр колокольчика укладывается в лимит OneSignal (200 условий, с тестером)', R.bellValues('ru', 5).length * 3 - 1 <= 200, String(R.bellValues('ru', 5).length));
  const st = E.remindTags({ bell: { on: false, n: 2, from: 9, to: 21 }, study: { on: true, hours: [8, 13, 19] } }, { lang: 'ru', offsetMin: -420, goalUntil: 1800000000 });
  check('занятие: метка r — язык и часы UTC по возрастанию, g — минимум выполнен до, без b', st.r === 'ru.1.6.12' && st.g === '1800000000' && !('b' in st), JSON.stringify(st));
  check('занятие: часы через полночь UTC — по возрастанию', E.remindTags({ bell: { on: false }, study: { on: true, hours: [6, 23] } }, { lang: 'ru', offsetMin: -420, goalUntil: 0 }).r === 'ru.16.23');
  bad = [];
  [-420, -180, 0, -330, 300, 600].forEach(off => {
    for (let i = 0; i < 40; i++) {
      const n = 1 + Math.floor(rnd() * 3), hs = E.cleanHours(Array.from({ length: n }, () => Math.floor(rnd() * 24)), [19]);
      const t = E.remindTags({ bell: { on: false }, study: { on: true, hours: hs } }, { lang: 'ru', offsetMin: off, goalUntil: 0 });
      const utc = R.studyHours(t.r);
      for (let H = 0; H < 24; H++) if ((R.studyValues('ru', H).indexOf(t.r) !== -1) !== utc.includes(H)) bad.push(t.r + ' @' + H);
      if (utc.length !== hs.length) bad.push(t.r + ' ≠ ' + hs.join());
    }
  });
  check('занятие: рассылка приходит ровно в часы из метки r (все пояса)', bad.length === 0, bad.slice(0, 5).join(', '));
  const st0 = E.remindTags({ bell: { on: false, n: 2, from: 9, to: 21 }, study: { on: true, hours: [19] } }, { lang: 'ru', offsetMin: -420, goalUntil: 0 });
  check('занятие: минимум не выполнен — g = 0', st0.g === '0');
  check('экран «Занятия» не падает на старых данных без ui.remind (защита в remPanels и remSync)', /if \(!R \|\| !R\.push\) return;/.test(fs.readFileSync(path.join(DIR, 'app.js'), 'utf8')) && /!p\.supported \|\| !U\.remind\) return;/.test(fs.readFileSync(path.join(DIR, 'app.js'), 'utf8')));
  check('выключено всё — меток нет', Object.keys(E.remindTags(E.cleanRem(null), { lang: 'ru', offsetMin: 0 })).length === 0);
  const now = new Date(2026, 11, 11, 15, 30).getTime(), mid = E.nextMidnight(now) * 1000, md = new Date(mid);
  check('ближайшая полночь — следующие местные 00:00', mid > now && mid - now <= 864e5 && md.getHours() === 0 && md.getMinutes() === 0 && md.getDate() === 12, md.toString());
}

// --- 1.10.3: ничего не теряется ---
{
  // Две копии тренажёра пишут один день: отметка «экран минимума показан» и время не откатываются
  const mem = { d: 500, s: 300, nw: 2, rv: 10, ns: 0, sc: 0, ex: 0, xs: 0, gs: false, done: [498] };
  E.mergeDay(mem, { d: 500, s: 920, nw: 1, rv: 30, ns: 1, sc: 2, ex: 5, xs: 0, gs: true, done: [499, 500] });
  check('день: другая копия набрала минимум — отметка показа и время подтягиваются', mem.gs === true && mem.s === 920 && mem.rv === 30 && mem.nw === 2 && mem.ex === 5, JSON.stringify(mem));
  check('день: дни целей объединяются по порядку', mem.done.join() === '498,499,500');
  const own2 = { d: 501, s: 10, nw: 0, rv: 0, ns: 0, sc: 0, ex: 0, xs: 0, gs: false, done: [] };
  E.mergeDay(own2, { d: 500, s: 999, gs: true, done: [500] });
  check('день: запись другого дня не трогает сегодняшний', own2.s === 10 && own2.gs === false && own2.done.length === 0);
  const m3 = { d: 500, s: 950, gs: true, done: [500] };
  E.mergeDay(m3, { d: 500, s: 100, gs: false, done: [] });
  check('день: старая запись не снимает отметку и не уменьшает время', m3.gs === true && m3.s === 950 && m3.done.join() === '500');
  E.mergeDay(m3, { d: 500, s: 'x', gs: 'да', done: ['a', 600] });
  check('день: мусор в записи не проходит', m3.s === 950 && m3.done.join() === '500');

  // Карточки, которых нет в каталоге (набор переименован), — прогресс хранится, а не стирается
  const valid = Object.create(null); valid['c/a/1'] = true;
  const raw = { 'c/a/1': { f: { s: 1, d: 5 } }, 'c/old/7': { f: { s: 3, d: 9 } }, 'c/x/2': 5 };
  const extra = E.unknownEntries(raw, valid);
  check('прогресс незнакомых карточек сохраняется (не объект — нет)', Object.keys(extra).join() === 'c/old/7', JSON.stringify(extra));
  const merged = E.withUnknown(extra, { 'c/a/1': { f: { s: 2, d: 7 } } });
  check('запись прогресса: незнакомые на месте, знакомые — новые', merged['c/old/7'].f.s === 3 && merged['c/a/1'].f.s === 2);

  // Ключи вида __proto__ / constructor в загруженном файле — не карточки
  const evil = JSON.parse('{"v":1,"c":{"__proto__":{"f":{"s":1,"d":5,"n":1,"o":1}},"constructor":{"f":{"s":1,"d":5,"n":1,"o":1}}}}');
  const plainValid = {};
  check('прогресс: __proto__ и constructor не принимаются за карточки', Object.keys(E.cleanSrs(evil, plainValid)).length === 0 && ({}).polluted === undefined);
  check('незнакомые записи: __proto__ не берётся', !Object.prototype.hasOwnProperty.call(E.unknownEntries(evil.c, plainValid), '__proto__'));

  // Резервная копия: только известные ключи и объекты, записи «Ваш случай» — проверенные
  const KEYS = ['srs', 'day', 'settings', 'own', 'usersets', 'scen', 'notes', 'bell'];
  const bk = E.cleanBackup(JSON.parse('{"srs":{"v":1,"c":{}},"day":[1,2],"evil":{"x":1},"settings":"строка","__proto__":{"x":1},'
    + '"notes":{"v":1,"items":[{"s":"c/a/1","t":"ок","at":1},{"s":"c/a/1","t":5,"at":1},{"s":"c/a/1","t":"' + 'я'.repeat(2001) + '","at":1},"x"]}}'), KEYS);
  check('копия: берутся только известные ключи-объекты', Object.keys(bk).sort().join() === 'notes,srs', Object.keys(bk).join());
  check('копия: записи «Ваш случай» — только верные и не длиннее 2000 символов', bk.notes.items.length === 1 && bk.notes.items[0].t === 'ок');
  check('копия: пустая или чужая — пусто', JSON.stringify(E.cleanBackup(null, KEYS)) === '{}' && JSON.stringify(E.cleanBackup([1], KEYS)) === '{}');
  check('копия: предел файла — 5 МБ (не 200 КБ, как у набора)', E.BACKUP_MAX === 5 * 1024 * 1024);
}

// --- 1.11: знак минимума на часах, рамки на обороте ---
{
  const src = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8'), css = fs.readFileSync(path.join(DIR, 'app.css'), 'utf8');
  check('часы: минимум набран — класс tr-timer-done и галочка, вспышка только при смене и без «уменьшить движение»',
    /classList\.toggle\('tr-timer-done', done\)/.test(src) && /done && c\.done === false && !RM/.test(src) && /function checkIcon/.test(src));
  check('часы: стили «выполнено» в обеих темах, вспышка выключена при prefers-reduced-motion',
    /\.tr-timer-done \{/.test(css) && /data-app-theme="light"\] \.tr-timer-done/.test(css) && /prefers-reduced-motion[\s\S]*tr-timer-pop[^}]*animation: none/.test(css));
  check('окно тренажёра не увеличивается щипком (1.13): touch-action у .app-trainer, gesturestart снимается при закрытии', /\.app-trainer \{[^}]*touch-action: pan-x pan-y;/.test(css) && /addEventListener\('gesturestart', onGesture, \{ passive: false \}\)/.test(src) && /removeEventListener\('gesturestart', onGesture\)/.test(src));
  check('оборот: подпись рамки — в разрыве верхней линии (1.12)', /\.tr-part-frame > \.tr-part-l \{[^}]*position: absolute; top: 0;[^}]*translate\(-50%, -50%\)[^}]*background: var\(--tr-el\)/.test(css));
  check('оборот: рамки у того, что вспоминали (сторона ответа передаётся в cardBody)', /cardBody\(c, w, it\.side\)/.test(src) && /tr-part-frame/.test(css));
}

// --- 1.14–1.15: рамка окон в тёмной теме, «Мои случаи» ---
{
  const src = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8'), css = fs.readFileSync(path.join(DIR, 'app.css'), 'utf8');
  check('окна подтверждения: рамка --tr-pop-bd — оранжевая в тёмной теме, обычная в светлой (1.14)',
    /--tr-pop-bd: var\(--tr-pri\)/.test(css) && /data-app-theme="light"\] \{[^}]*--tr-pop-bd: var\(--tr-bd\)/.test(css) && /\.tr-modal-box \{[^}]*border: 1px solid var\(--tr-pop-bd\)/.test(css));
  const items = [{ s: 'c/a', t: 'старый', at: 10 }, { s: 'c/b', t: 'новый', at: 30 }, { s: 'c/a', t: 5, at: 20 }, null, { s: 'c/a', t: '', at: 40 }, { s: 'c/c', t: 'средний', at: 20 }];
  const L = E.casesList(items);
  check('мои случаи: только верные записи, новые сверху', L.map(x => x.t).join() === 'новый,средний,старый');
  check('мои случаи: пусто и чужое — пустой список', E.casesList(null).length === 0 && E.casesList({}).length === 0);
  const twin = [{ s: 'c/a', t: 'x', at: 1 }, { s: 'c/a', t: 'x', at: 1 }, { s: 'c/b', t: 'y', at: 2 }];
  const D2 = E.dropCase(twin, { s: 'c/a', t: 'x', at: 1 });
  check('мои случаи: удаление убирает одну запись, остальные на месте', D2.length === 2 && D2[0].t === 'x' && D2[1].t === 'y');
  check('мои случаи: удаление несуществующей ничего не меняет', E.dropCase(twin, { s: 'z', t: 'x', at: 1 }).length === 3);
  check('мои случаи: плитка на «Сегодня» только при записях, экран и маршрут #app-trainer/cases',
    /var ct = casesTile\(\);\s*if \(ct\) b\.appendChild\(ct\);/.test(src) && /if \(!n\) return null;/.test(src) && /r === 'cases'\) showCases\(\)/.test(src));
  check('мои случаи: удаление — через окно подтверждения, затем плашка', /confirmBox\(\{ title: C\.del_q[\s\S]{0,300}db\.removeNote\(x\);[\s\S]{0,80}toast\(C\.deleted\)/.test(src));
  check('мои случаи: стили плашки сценария и текста', /\.tr-case-scn \{[^}]*border-left: 3px solid var\(--tr-ink\)/.test(css) && /\.tr-case-text \{/.test(css));
}

// --- 1.16: «Что мы замечаем» — карточка вопроса своего цвета, доли от всех отметок ---
{
  const src = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8'), css = fs.readFileSync(path.join(DIR, 'app.css'), 'utf8');
  const v = E.bellView({ mano: 9, cakkhu: 5, '?': 1, kaya: 3, sota: 2 });
  check('колокольчик: доли от всех отметок, по убыванию, «не ясно» в конце', v.tot === 20 && v.rows.map(r => r.k).join() === 'mano,cakkhu,kaya,sota,?' && v.rows[0].p === 45 && v.rows[4].p === 5);
  check('колокольчик: главный ответ один', v.top.length === 1 && v.top[0] === 'mano');
  const t = E.bellView({ sota: 1, kaya: 1 });
  check('колокольчик: поровну — оба ответа', t.top.length === 2 && t.rows.every(r => r.p === 50));
  const u = E.bellView({ '?': 3, dosa: 1 });
  check('колокольчик: «не ясно» не бывает главным, даже если его больше', u.top.join() === 'dosa' && u.rows[1].k === '?');
  check('колокольчик: пусто — без ответов', E.bellView({}).tot === 0 && E.bellView(null).top.length === 0);
  check('колокольчик: главный ответ — с 5 отметок за период', E.BELL_MIN === 5 && /sum\.total >= BELL_MIN/.test(src) && /sum\.total < BELL_MIN\) b\.appendChild/.test(src));
  check('колокольчик: цвета вопросов в обеих темах, блока «Замечено» больше нет',
    /--tr-q0: #6E98CC; --tr-q1: #D98E3E; --tr-q2: #86B892;/.test(css) && /data-app-theme="light"\] \{[^}]*--tr-q0: #3D72B8; --tr-q1: #C77A2E; --tr-q2: #2F6B3E;/.test(css)
    && !/tr-insight/.test(css + src) && /'tr-panel tr-bq tr-bq-' \+ \(qi % 3\)/.test(src));
}

// Раунд 5 (21.12.2026): справка о наборе на обороте, порядок «Занятий», ссылка в «Помощи», отмена отметки, счёт очереди
{
  const src = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8'), css = fs.readFileSync(path.join(DIR, 'app.css'), 'utf8');
  check('оборот: внизу под линией — название набора и «чьи слова»',
    /var foot = h\('div', 'tr-card-foot'\);\s*foot\.appendChild\(h\('div', 'tr-card-set', c\.setObj\.title\)\);/.test(src) && /\.tr-card-foot \{[^}]*margin-top: auto;[^}]*border-top: 1px solid/.test(css));
  const sp = src.slice(src.indexOf('function showSettings'), src.indexOf('function showSettings') + 3000);
  check('«Занятия»: цель → напоминания → варианты ответов → помощь',
    sp.indexOf('remPanels(b, remMessage)') > 0 && sp.indexOf('remPanels(b, remMessage)') < sp.indexOf('labelsPanel()') && sp.indexOf('labelsPanel()') < sp.indexOf('helpTile()'));
  check('напоминания: о занятии выше колокольчика', /b\.appendChild\(p2\);\s*b\.appendChild\(p1\);/.test(src));
  check('«Помощь»: название канала — текстом, ссылка только на кнопке', !/tx\.appendChild\(extLink/.test(src) && /tx\.appendChild\(document\.createTextNode\(Hp\.link/.test(src));
  check('очередь: повторы после «Не помню» считаются отдельно', /if \(sess\.items\[j\]\.practice\) k\+\+; else n\+\+;/.test(src) && /'tr-queue', queueText\(\)/.test(src));
  check('отмена: снимок до отметки, восстановление карточки, счётчиков дня (без слияния) и очереди',
    /JSON\.parse\(JSON\.stringify\(srs\[it\.key\]\)\)/.test(src) && /sess\.items\.length = snap\.len;/.test(src) && /db\.saveDay\(day, true\);\s*\/\/ без слияния/.test(src) && /UNDO_MS = 5000/.test(src));
  check('отмена: плашка ставится после смены экрана (setScreen убирает плашки)', /showItem\(\);\s*\/\/ Плашка после смены экрана[\s\S]{0,200}?undoToast\(/.test(src));
  check('отмена: кнопка в плашке нажимается', /\.tr-toast-undo \{ pointer-events: auto;/.test(css));
  check('занятие через полночь: очередь дня пересобирается, повторы остаются', /if \(sess\.day !== today\)[\s\S]{0,400}?sessionOrder\(queueNow\(\)\), rep\)/.test(src));
}

// 1.20 (22.12.2026): варианты ответа сценария в большом наборе — карточки групп ответа
{
  const mk = (n, g) => ({ cards: Array.from({ length: n }, (_, i) => ({ card: { id: 'c' + i, group: g ? g(i) : undefined } })) });
  const big = mk(35, i => i < 12 ? 'link' : i < 14 ? 'mind' : 'other');
  check('варианты: большой набор — только группа ответа', E.askPool(big, { answer: ['c12'], ok: [] }).length === 2 && E.askPool(big, { answer: ['c3'], ok: [] }).length === 12);
  check('варианты: ответы из двух групп — обе группы', E.askPool(big, { answer: ['c3'], ok: ['c13'] }).length === 14);
  check('варианты: маленький набор (≤ 12) — все карточки', E.askPool(mk(12, i => i < 2 ? 'a' : 'b'), { answer: ['c0'], ok: [] }).length === 12);
  check('варианты: в группе нет неверных — все карточки', E.askPool(mk(20, i => i === 0 ? 'solo' : 'rest'), { answer: ['c0'], ok: [] }).length === 20);
  check('варианты: у ответа нет группы — все карточки', E.askPool(mk(20), { answer: ['c0'], ok: [] }).length === 20);
  const src = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
  check('сценарий: кнопки из askPool, отметка по pool', /var pool = askPool\(entry, a\);\s*pool\.forEach/.test(src) && /pool\[j\]\.card\.id/.test(src));
}

// Тайская версия (22.12.2026): кавычки из данных, правила проверки для тайского
{
  const thd = JSON.parse(fs.readFileSync(path.join(DIR, 'data_thai.json'), 'utf8')), rud = JSON.parse(fs.readFileSync(path.join(DIR, 'data_ru.json'), 'utf8'));
  const ids = d => d.collections[0].sets.map(s => s.id + ':' + s.cards.map(c => c.id + '/' + (c.group || '')).join(',')).join(';');
  check('тайские данные: те же наборы, карточки и группы, что в русских', ids(thd) === ids(rud));
  const sk = d => d.collections[0].scenarios.map(x => x.id + ':' + x.ask.map(a => a.set + '=' + a.answer.join('+') + '|' + (a.ok || []).join('+')).join(',')).join(';');
  check('тайские данные: те же сценарии, вопросы и ответы', sk(thd) === sk(rud));
  check('тайские данные: те же углублённые наборы', thd.extra_sets.map(s => s.id + ':' + s.cards.length).join() === rud.extra_sets.map(s => s.id + ':' + s.cards.length).join());
  check('дата: в тайском — буддийский год', E.dmy(new Date(2026, 11, 22).getTime(), 'thai') === '22.12.2569' && E.dmy(new Date(2026, 11, 22).getTime(), 'ru') === '22.12.2026');
  check('тайские данные: итог занятия без точки, «บัตรใหม่ 7 ใบ»', thd.ui.period === '' && thd.ui.forms.new_acc[0] === 'ใบ');
  check('тайские данные: без кириллицы и без « »', !/[\u0400-\u04ff«»]/.test(JSON.stringify(thd)));
  check('тайские данные: кавычки “ ”, помощь — OpenChat в LINE', thd.ui.quote === '“”' && /^https:\/\/line\.me\//.test(thd.ui.help.url));
  const src = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
  const ru = JSON.parse(fs.readFileSync(path.join(DIR, 'data_ru.json'), 'utf8'));
  check('кавычки вокруг названий наборов — из ui.quote (по умолчанию « »)', /\(U\.quote \|\| '«»'\)\.charAt\(0\)/.test(src));
  const th = JSON.parse(JSON.stringify(ru));
  th.lang = 'thai'; th.ui.session.queue_rep = 'เหลืออีก {n} · และทวนซ้ำ {k}'; th.ui.session.queue_rep_only = 'เหลือทวนซ้ำ {k}'; th.ui.quote = '“”';
  check('тайские данные: {r} не нужен, кавычки “ ” приняты', checkData(th).length === 0, JSON.stringify(checkData(th)));
  const ru2 = JSON.parse(JSON.stringify(ru)); ru2.ui.session.queue_rep = 'в очереди ещё {n} · и {k}';
  check('русские данные: без {r} — ошибка', checkData(ru2).some(x => /queue_rep: нет \{r\}/.test(x)));
  th.ui.quote = '“'; check('ui.quote — ровно два знака', checkData(th).some(x => /^ui\.quote/.test(x)));
}

console.log(failed ? 'ПРОВАЛЕНО: ' + failed + ', пройдено: ' + passed : 'ВСЕ ТЕСТЫ ПРОЙДЕНЫ: ' + passed);
process.exitCode = failed ? 1 : 0;
