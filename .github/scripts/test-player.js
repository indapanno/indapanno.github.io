#!/usr/bin/env node
// Тесты плеера для заучивания (ТЗ: claude/TZ_player.md): мотор из app.js (порядок шагов, подписи) и данные (check.js, аудиофайлы).
// Запуск: node .github/scripts/test-player.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'publications', 'apps', 'player');
let passed = 0, failed = 0;
function check(name, ok, info) {
  if (ok) { passed++; return; }
  failed++;
  console.log('ПРОВАЛ: ' + name + (info ? ' — ' + info : ''));
}

// app.js в песочнице: берём то, что он регистрирует
let def = null;
vm.runInNewContext(fs.readFileSync(path.join(DIR, 'app.js'), 'utf8'), {
  window: { PubApps: { register: (n, d) => { if (n === 'player') def = d; } } },
  document: {}, Date, Math, JSON, Object, Array, String, Number, isFinite, setTimeout, clearTimeout, setInterval, clearInterval, Float32Array, ArrayBuffer, DataView
});
check('app.js регистрирует player с mount', def && typeof def.mount === 'function');
const E = def && def.engine;
check('app.js отдаёт мотор для тестов', !!E);
if (!E) { console.log('ПРОВАЛЕНО: ' + failed); process.exit(1); }

// --- Порядок шагов: попарная связка, вся молитва в конце ---
const ids = n => E.units(n).map(u => u.id).join(' ');
check('порядок шагов для 7 предложений (без шага «вся запись»)', ids(7) === 'p1 p2 j1-2 p3 j2-3 p4 j3-4 p5 j4-5 p6 j5-6 p7 j6-7', ids(7));
check('шагов для 7 предложений — 13', E.units(7).length === 13);
check('одно предложение — один шаг', ids(1) === 'p1', ids(1));
check('два предложения — без «всей молитвы» (она совпала бы со связкой 1–2)', ids(2) === 'p1 p2 j1-2', ids(2));
check('id шагов уникальны', new Set(E.units(20).map(u => u.id)).size === E.units(20).length);

// --- Данные ---
const data = JSON.parse(fs.readFileSync(path.join(DIR, 'data_ru.json'), 'utf8'));
const app = JSON.parse(fs.readFileSync(path.join(DIR, 'app.json'), 'utf8'));
const checkData = require(path.join(DIR, 'check.js'));
const problems = checkData(data, { lang: 'ru' });
check('data_ru.json без ошибок check.js', problems.length === 0, problems.slice(0, 5).join('; '));
check('версия app.json и data_ru.json совпадает', app.version === data.version, app.version + ' / ' + data.version);
check('шрифт приложения — Sarabun', /^Sarabun(:|$)/.test(app.fonts || ''));
// Длинные записи: предложения — в records/*.json (плеер загружает при запуске); проверяем файл и подставляем
data.prayers.filter(p => !Array.isArray(p.phrases)).forEach(p => {
  const file = path.join(DIR, p.phrases_file || '');
  check('файл предложений есть: ' + p.phrases_file, !!p.phrases_file && fs.existsSync(file));
  if (!p.phrases_file || !fs.existsSync(file)) return;
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  check('файл предложений «' + p.id + '»: app, kind, record, lang', r.app === 'player' && r.kind === 'record' && r.record === p.id && r.lang === 'ru');
  const pr = checkData.checkPhrases(r.phrases, p.phrases_file);
  check('файл предложений «' + p.id + '» без ошибок check.js', pr.length === 0, pr.slice(0, 5).join('; '));
  check('phrases_count «' + p.id + '» совпадает с файлом', Array.isArray(r.phrases) && r.phrases.length === p.phrases_count, (r.phrases || []).length + ' / ' + p.phrases_count);
  check('звук «' + p.id + '» — в своей папке ' + p.id + '/', r.phrases.every((f, i) => f.audio.replace(/^@audio(-\d+)?\//, '') === p.id + '/' + (i + 1) + '.mp3'));
  check('у каждого предложения «' + p.id + '» — пали, транскрипция и перевод', r.phrases.every(f => f.pali_phonetic_thai && f.pali_phonetic_cyrillic && f.translation_russian));
  const wd = t => String(t || '').trim().split(/\s+/).length;
  const odd = r.phrases.filter(f => wd(f.pali_thai || f.pali_phonetic_thai) !== wd(f.pali_phonetic_cyrillic)).map(f => f.id);
  check('«' + p.id + '»: в пали и в транскрипции одинаково слов', odd.length === 0, 'предложения ' + odd.slice(0, 10).join(', '));
  const full = Object.assign({}, p, { phrases: r.phrases }); delete full.phrases_file; delete full.phrases_count;
  const fp = checkData.checkPrayer(full, 'ru');
  check('«' + p.id + '» вместе с файлом без ошибок check.js', fp.length === 0, fp.slice(0, 5).join('; '));
  p.phrases = r.phrases;
});
{ const st = { id: 'x', prayer: { name_pali_phonetic_thai: 'x' }, author: { source_audio: 'x' }, phrases_file: 'records/x.json', phrases_count: 3 };
  check('check.js: запись с файлом предложений — без ошибок', checkData.checkPrayer(st, 'ru').length === 0);
  check('check.js: путь файла предложений только records/*.json', checkData.checkPrayer(Object.assign({}, st, { phrases_file: '../x.json' }), 'ru').some(x => x.includes('phrases_file')));
  check('check.js: phrases_count до ' + checkData.MAX_PHRASES, checkData.checkPrayer(Object.assign({}, st, { phrases_count: checkData.MAX_PHRASES + 1 }), 'ru').some(x => x.includes('phrases_count')));
  check('check.js: разделы сверяются с phrases_count', checkData.checkPrayer(Object.assign({}, st, { sections: [{ from: 1, to: 2, title_ru: 'a' }] }), 'ru').some(x => x.includes('sections')));
  check('лимит — 10 000 предложений', checkData.MAX_PHRASES === 10000); }
const S10 = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
check('экран «Отметки»: вход с «Сегодня» и из «Ошибок в записях»', S10.indexOf('screenMarks(screenToday)') > 0 && S10.indexOf("screenSettings('contrib')") > 0 && ['title', 'lead', 'fresh', 'found', 'empty', 'sent', 'unsent', 'was'].every(k => typeof data.ui.marks[k] === 'string') && data.ui.marks.kinds.length === 4);
{ // меняющиеся слова Патимоккхи
  const pt = data.prayers.find(x => x.id === 'patimokkha'), vs = pt.phrases.filter(f => f.vary);
  check('vary: предложения 13, 15, 16, 20, 27, 42, 43', vs.map(f => f.id).join() === '13,15,16,20,27,42,43');
  const bad = JSON.parse(JSON.stringify(pt)); delete bad.phrases_file; delete bad.phrases_count;
  bad.phrases[14].vary.th = ['นตฺถิ']; bad.phrases[15].vary.tabs[0].rows.forEach(r => { delete r.rec; });
  const e = checkData.checkPrayer(bad, 'ru');
  check('check.js: vary — слова нет в тексте', e.some(x => x.includes('предложение 15') && x.includes('vary.th')));
  check('check.js: vary — нет варианта «как в записи»', e.some(x => x.includes('предложение 16') && x.includes('один вариант')));
  // Прошло + наступила + осталось = всего упосатх в сезоне
  const N = { 'เอโก': 1, 'เทฺว': 2, 'ตโย': 3, 'จตฺตาโร': 4, 'ปญฺจ': 5, 'ฉ': 6, 'สตฺต': 7, 'อฏฺฐ': 8 };
  const num = r => (r && r.th ? N[r.th.split(' ')[0]] : 0), row = (i, t, k) => pt.phrases[i - 1].vary.tabs[t].rows.find(r => r.k === k + '-я');
  let ok = true;
  for (let k = 1; k <= 7; k++) { if (num(row(15, 0, k)) !== k - 1 || num(row(16, 0, k)) !== 8 - k) ok = false; if (num(row(15, 1, k)) !== k - 1) ok = false; if (k < 7 && num(row(16, 1, k)) !== 7 - k) ok = false; }
  check('vary: прошло + наступила + осталось = упосатх в сезоне (8 и 7)', ok && num(row(15, 0, 8)) === 7 && num(row(16, 0, 8)) === 8 && num(row(16, 1, 7)) === 7);
  // Добавочный месяц: зима и лето — 10, дожди — 9 и паварана
  N['นว'] = 9; N['ทส'] = 10;
  const part = (i, rains) => { const r = pt.phrases[i - 1].vary.tabs[2].rows, at = r.findIndex(x => x.head === 'Дожди'); return rains ? r.slice(at) : r.slice(0, at); };
  const g = (i, rains, k) => num(part(i, rains).find(r => r.k === k + '-я'));
  let ex = true;
  [[false, 10], [true, 9]].forEach(x => { for (let k = 1; k <= x[1]; k++) { if (g(15, x[0], k) !== k - 1) ex = false; if (g(16, x[0], k) !== (k < x[1] ? x[1] - k : x[1])) ex = false; } });
  check('vary: добавочный месяц — 10 упосатх, в дожди 9 и паварана', ex);
}
check('плеер загружает records/*.json, только когда нужен текст, и проверяет число предложений', S10.split('ctx.asset(p.phrases_file)').length === 2 && S10.indexOf('function loadText(p)') > 0 && S10.indexOf('loadRecords') < 0 && S10.indexOf('o.phrases.length !== p.phrases_count') > 0);
check('экраны с текстом ждут его: занятие, проверка, запись, весь текст, отметки, сверенное', S10.split('if (textWait(').length === 8);
check('«Весь текст» строится частями', S10.indexOf('var PART = 12') > 0);
check('до загрузки файла число предложений — phrases_count (карточка в статье)', S10.indexOf('function nPhr(p)') > 0 && S10.indexOf('units(nPhr(p), sectionsOf(p, lang))') > 0);
// мотор держит 3000 предложений с разделами
{ const secs = []; for (let a = 1; a <= 3000; a += 100) secs.push({ from: a, to: a + 99, title_ru: 's' + a });
  const t0 = Date.now(); const u = E.units(3000, secs.map(x => ({ from: x.from, to: x.to, title: x.title_ru }))); const dt = Date.now() - t0;
  check('3000 предложений с 30 разделами: шагов 5999 (с 29 стыками), быстрее 200 мс', u.length === 3000 + 2999 && dt < 200, u.length + ' за ' + dt + ' мс'); }
// Звук — в отдельных репозиториях (audio, audio-2 …). Есть ли там каждый файл, проверяет check-audio.js
data.prayers.forEach(p => check('звук «' + p.id + '» — по порядку, в репозитории со звуком', p.phrases.every((f, i) => new RegExp('^@audio(-[1-9][0-9]{0,2})?/' + p.id + '/' + (i + 1) + '\\.mp3$').test(f.audio))));
{
  const { problems } = require('./check-audio.js');
  const recs = [{ id: 'x', phrases: [{ audio: '@audio/x/1.mp3' }, { audio: '@audio-2/x/2.mp3' }] }];
  const ok = { audio: { files: { 'x/1.mp3': 40000 } }, 'audio-2': { files: { 'x/2.mp3': 40000 } } };
  check('check-audio: одна запись из двух репозиториев — без ошибок', problems(recs, ok).length === 0, problems(recs, ok).join('; '));
  check('check-audio: файла нет в репозитории — ошибка', problems(recs, { audio: { files: {} }, 'audio-2': ok['audio-2'] }).some(x => x.includes('x/1.mp3')));
  check('check-audio: репозиторий недоступен — ошибка', problems(recs, { audio: ok.audio, 'audio-2': null }).some(x => x.includes('audio-2')));
  check('check-audio: файл больше 1 МБ — ошибка', problems(recs, { audio: { files: { 'x/1.mp3': 2e6 } }, 'audio-2': ok['audio-2'] }).some(x => x.includes('1 МБ')));
}

// --- check.js ловит ошибки ---
const bad = JSON.parse(JSON.stringify(data));
bad.prayers[0].phrases[0].audio = '../x.mp3';
bad.prayers[0].phrases[1].pali_phonetic_cyrillic = 5;
delete bad.ui.today.title;
const bp = checkData(bad, { lang: 'ru' });
check('check.js: плохой путь аудио', bp.some(x => x.includes('audio')));
check('check.js: транскрипция не строка', bp.some(x => x.includes('pali_phonetic_cyrillic')));
// Обязателен только звук: запись без текстов и перевода проходит проверку
const audioOnly = JSON.parse(JSON.stringify(data.prayers[0]));
audioOnly.prayer.name_pali_phonetic_cyrillic = null;
audioOnly.phrases.forEach(f => { f.pali_phonetic_thai = null; f.pali_phonetic_cyrillic = null; f.translation_russian = null; });
const ao = checkData.checkPrayer(audioOnly, 'ru');
check('check.js: запись только со звуком — без ошибок', ao.length === 0, ao.join('; '));
const noName = JSON.parse(JSON.stringify(data.prayers[0])); noName.prayer.name_pali_phonetic_thai = '';
check('check.js: без названия — ошибка', checkData.checkPrayer(noName, 'ru').some(x => x.includes('name_pali_phonetic_thai')));
const noAudio = JSON.parse(JSON.stringify(data.prayers[0])); delete noAudio.phrases[0].audio;
check('check.js: без звука — ошибка', checkData.checkPrayer(noAudio, 'ru').some(x => x.includes('audio')));
check('в интерфейсе нет слова «молитва»', !/[Мм]олитв/.test(JSON.stringify(data.ui)));
check('check.js: нет строки интерфейса', bp.some(x => x.includes('ui.today.title')));

// --- Подписи ---
const ui = data.ui;
const u7 = E.units(7);
check('подпись предложения', E.unitLabel(ui, u7[0], 'cap') === 'Предложение 1');
check('подпись связки в винительном', E.unitLabel(ui, u7[2], 'acc') === 'предложения 1 и 2 подряд');
check('нет шага «вся запись»', !u7.some(u => u.kind === 'whole'));
check('формы числительных', E.plural(1, ui.time.min) === 'минута' && E.plural(3, ui.time.min) === 'минуты' && E.plural(15, ui.time.min) === 'минут' && E.plural(21, ui.time.min) === 'минута');


// --- Прогресс: свободный темп, проверка после цикла ---
{
  const list = E.units(7);
  let prog = E.cleanProgress(null, list);
  let pl = E.plan(list, prog, 100);
  check('новая молитва: следующий шаг — предложение 1, проверок нет', pl.next && pl.next.id === 'p1' && !pl.checks.length && pl.learned === 0 && pl.total === 13);
  prog = E.startCycle(prog, 'p1');
  check('цикл начат: шаг в состоянии cycle', E.stateOf(prog, 'p1') === 'cycle' && E.plan(list, prog, 100).cycle.id === 'p1');
  prog = E.finishCycle(prog, 'p1', 100);
  pl = E.plan(list, prog, 100);
  check('цикл пройден: шаг ждёт проверки, следующий доступен сразу (без замка)', pl.checks.length === 1 && pl.checks[0].unit.id === 'p1' && pl.next.id === 'p2');
  check('проверка в тот же день — «без сна», на следующий — «после сна»', pl.checks[0].slept === false && E.plan(list, prog, 101).checks[0].slept === true);
  prog = E.answerCheck(prog, 'p1', false, 101);
  check('не вспомнил — «доучить»: предлагаем первым', E.stateOf(prog, 'p1') === 'again' && E.plan(list, prog, 101).next.id === 'p1' && prog.u.p1.h.length === 1);
  prog = E.finishCycle(prog, 'p1', 101);
  prog = E.answerCheck(prog, 'p1', true, 102);
  check('вспомнил — шаг выучен, история хранится', E.stateOf(prog, 'p1') === 'learned' && prog.u.p1.c === 2 && prog.u.p1.h.length === 2);
  check('выучено 1 из 13', E.plan(list, prog, 102).learned === 1 && E.plan(list, prog, 102).total === 13);
  const dirty = E.cleanProgress({ u: { p1: { s: 'learned', c: 2, d: 3, h: [[1, 1], ['x', 1], [2, 5]] }, zz: { s: 'cycle' }, p2: { s: 'bad' } } }, list);
  check('прогресс переживает мусор: чужие шаги и плохие записи отброшены', Object.keys(dirty.u).join() === 'p1' && dirty.u.p1.h.length === 1);
}

// --- Цикл: 4 части, длина 1–15 мин, смена длины внутри цикла ---
{
  const cy = E.newCycle('yakkhe-bhante', 'p3', 15);
  check('новый цикл: 4 части по 15 мин', cy.lens.join() === '15,15,15,15' && cy.part === 0 && E.cycleLeft(cy) === 60 * 60000);
  check('длина ограничена 1–15', E.newCycle('a', 'p1', 0).lens[0] === 1 && E.newCycle('a', 'p1', 99).lens[0] === 15);
  check('часть идёт', E.advance(cy, 5 * 60000) === false && E.partLeft(cy) === 10 * 60000);
  check('часть кончилась', E.advance(cy, 11 * 60000) === true && E.partLeft(cy) === 0);
  check('следующая часть', E.nextPart(cy) && cy.part === 1 && cy.el === 0);
  E.setLen(cy, 5);
  check('длина внутри цикла — текущая и следующие части', cy.lens.join() === '15,5,5,5');
  cy.part = 3;
  check('после части 4 частей нет', E.nextPart(cy) === false);
  check('режимы частей: голос, голос+пауза с текстом, без текста, тишина',
    E.PARTS.map(p => p.sound + (p.text ? '+' : '-')).join() === 'voice+,pause+,pause-,silence-');
  const back = E.cleanCycle(JSON.parse(JSON.stringify({ pid: 'a', uid: 'p1', lens: [3, 3, 3, 3], part: 2, el: 999999999 })));
  check('сохранённый цикл: время части не больше её длины', back && back.el === 3 * 60000);
  check('испорченный цикл отбрасывается', E.cleanCycle({ pid: 'a', uid: 'p1', lens: [1], part: 0 }) === null && E.cleanCycle({ pid: 'a', uid: 'p1', lens: [1, 1, 1, 1], part: 7 }) === null);
}

// --- Звук: склейка, пауза той же длины, колокольчик, WAV ---
{
  const r = 1000;
  const a = new Float32Array(500).fill(0.5), b = new Float32Array(300).fill(-0.5);
  const v = E.voicePcm([a, b], r);
  check('связка: два предложения и тишина между ними', v.length === 500 + 350 + 300);
  const wp = E.withPause(v, r);
  check('пауза той же длины, что голос', wp.length === v.length * 2 && wp[v.length + 10] === 0);
  check('колокольчик: 3 удара длиннее одного', E.bellPcm(3, 8000).length > E.bellPcm(1, 8000).length);
  const wav = new DataView(E.wavBytes(new Float32Array([0, 1, -1]), 8000));
  check('WAV: заголовок RIFF/WAVE, 16 бит, моно', wav.getUint32(0) === 0x52494646 && wav.getUint32(8) === 0x57415645 && wav.getUint16(22, true) === 1 && wav.getUint16(34, true) === 16 && wav.byteLength === 50);
  const env = E.envelope(v, r);
  check('волна: громкость нормирована 0–1', env.length > 0 && Math.max.apply(null, env) === 1);
  check('день по местному времени', E.dayOf(Date.now()) === E.dayOf(Date.now() + 1));
}

// ---- 0.7: разделы, «уже знаю», русское название ----
const secs = [{ from: 1, to: 3, title: 'А' }, { from: 4, to: 7, title: 'Б' }];
const us = E.units(7, secs);
check('разделы: связка на стыке разделов 3–4 есть, относится к разделу 1', us.some(u => u.id === 'j3-4' && u.sec === 0 && u.seam) && us.some(u => u.id === 'j4-5' && u.sec === 1 && !u.seam));
check('разделы: нет шага «раздел целиком» и «вся запись»', !us.some(u => u.kind === 'section' || u.kind === 'whole'));
check('разделы: порядок — предложение, затем связка с предыдущим', us.map(u => u.id).join(' ') === 'p1 p2 j1-2 p3 j2-3 p4 j3-4 p5 j4-5 p6 j5-6 p7 j6-7');
check('UI 0.9.3: стык, весь текст, совет', data.ui.prayer.seam && data.ui.full.open && data.ui.done.full_btn);
const pr = JSON.parse(JSON.stringify(data.prayers[0]));
pr.sections = [{ from: 1, to: 3, title_ru: 'А' }, { from: 4, to: 7, title_ru: 'Б' }];
check('sectionsOf: верные разделы', E.sectionsOf(pr, 'ru').length === 2);
check('check.js: верные разделы — без ошибок', checkData.checkPrayer(pr, 'ru').length === 0, checkData.checkPrayer(pr, 'ru').join('; '));
const prBad = JSON.parse(JSON.stringify(pr)); prBad.sections[1].from = 5;
check('sectionsOf: дыра — разделов нет', E.sectionsOf(prBad, 'ru') === null);
check('sectionsOf: один раздел — сразу список предложений', E.sectionsOf(Object.assign({}, pr, { sections: [{ from: 1, to: 7, title_ru: 'А' }] }), 'ru') === null);
{
  const all = JSON.stringify(data.ui, (k, v) => (/url/.test(k) ? undefined : v)).replace(/"[a-z_0-9]+":/g, '').replace(/\{[a-z]+\}/g, '').replace(/\d\.mp3/g, '');
  check('подписи: кнопки «К месту, где остановились» нет', !data.ui.prayer.resume_at && !/где остановились/.test(all));
  check('подписи: без английских слов', !/[A-Za-z]{2,}/.test(all), (all.match(/[A-Za-z]{2,}/) || [])[0]);
  check('подписи: от «мы», без «вы» и «нажмите»', !/(^|[^А-Яа-яё])([Вв]ы|[Вв]ас|[Вв]ам|[Вв]аш[а-яё]*)(?![А-Яа-яё])/.test(all) && !/(йте|ите|ьте)(сь)?(?![А-Яа-яё])/.test(all));
  check('проверка: «Помню» и «Не помню»', data.ui.check.yes === 'Помню' && data.ui.check.no === 'Не помню');
}
check('check.js: дыра в разделах — ошибка', checkData.checkPrayer(prBad, 'ru').some(x => x.includes('подряд')));
const l7 = E.units(7);
let pk = { u: {} };
E.markKnown(pk, l7, 1, 3, 100);
check('«уже знаю 1–3»: предложения и связки внутри', ['p1', 'p2', 'p3', 'j1-2', 'j2-3'].every(id => E.stateOf(pk, id) === 'learned') && E.stateOf(pk, 'j3-4') === 'new');
check('«уже знаю»: следующий шаг — предложение 4', E.plan(l7, pk, 100).next.id === 'p4');
E.markAgain(pk, 'p2');
check('«доучить» 2: только само предложение, связки остаются', E.stateOf(pk, 'p2') === 'again' && ['p1', 'j1-2', 'j2-3'].every(id => E.stateOf(pk, id) === 'learned'));
check('«доучить» идёт раньше нового', E.plan(l7, pk, 100).next.id === 'p2' && E.plan(l7, pk, 100).rep.length === 1);
E.startCycle(pk, 'p2');
check('начатое «доучить» не теряется', E.stateOf(pk, 'p2') === 'cycle' && E.kindOf(pk, 'p2') === 'again' && E.plan(l7, pk, 100).rep.length === 1);
const pkc = E.cleanProgress(JSON.parse(JSON.stringify(pk)), l7);
check('«доучить» переживает сохранение', E.kindOf(pkc, 'p2') === 'again');
E.finishCycle(pk, 'p2', 100); E.answerCheck(pk, 'p2', true, 101);
check('доучили — снова «знаю»', E.kindOf(pk, 'p2') === 'learned' && !E.plan(l7, pk, 101).rep.length);
E.markAgain(pk, 'p6'); E.unmarkAgain(pk, 'p6'); E.markAgain(pk, 'p1'); E.unmarkAgain(pk, 'p1');
check('сняли «доучить» — прежнее состояние', E.stateOf(pk, 'p6') === 'new' && E.stateOf(pk, 'p1') === 'learned');
pk = { u: {} };
E.markKnown(pk, l7, 1, 7, 100);
E.markAgain(pk, 'p4');
check('карта: «не знаю» 4 возвращает только p4', E.stateOf(pk, 'p4') === 'again' && ['j3-4', 'j4-5'].every(id => E.stateOf(pk, id) === 'learned') && E.stateOf(pk, 'p3') === 'learned');
check('после «не знаю» 4 следующий шаг — предложение 4', E.plan(l7, pk, 100).next.id === 'p4');
pk = { u: {} }; E.markKnown(pk, l7, 1, 7, 100);
E.markAgain(pk, 'j3-4');
check('карта: «не знаю» связке 3–4 — предложения остаются', E.stateOf(pk, 'j3-4') === 'again' && E.stateOf(pk, 'p3') === 'learned' && E.stateOf(pk, 'p4') === 'learned');
check('после «не знаю» связке — следующий шаг она', E.plan(l7, pk, 100).next.id === 'j3-4');
E.markKnown(pk, l7, 3, 4, 100);
check('карта: «знаю» связке 3–4', E.stateOf(pk, 'j3-4') === 'learned');
check('UI 0.8: легенда и сброс', ['lg_ok', 'lg_now', 'lg_new'].every(k => data.ui.prayer[k]) && data.ui.set.reset_go && data.ui.cycle.peek_text);
check('закреплена только «Патимоккха»; стартовая у новичка — «Я-кхе панте»', data.prayers.filter(p => p.pinned).map(p => p.id).join() === 'patimokkha' && data.prayers[0].id === 'yakkhe-bhante');
{ const A = require('fs').readFileSync(require('path').join(__dirname, '../../publications/apps/player/app.js'), 'utf8');
  check('присланная запись и копия: отказ хранения — не «файл повреждён»', (A.match(/e && e\.store \? ui\.own\.err_store/g) || []).length === 2 && A.indexOf('x.store = true') > 0); }
{ const A = require('fs').readFileSync(require('path').join(__dirname, '../../publications/apps/player/app.js'), 'utf8');
  check('строка о сверке — только после первого ответа и только у встроенных', A.indexOf('var verOn = builtIn().some(function (p) { return verSum(p).k > 0; });') > 0 && A.indexOf('if (verOn && !isOwn(p)) t.appendChild(verLine(p));') > 0); }
{ const A = require('fs').readFileSync(require('path').join(__dirname, '../../publications/apps/player/app.js'), 'utf8');
  check('назад — откуда пришли; «Учу сейчас» меняется с занятием, а не с открытием записи', A.indexOf("function wayBack() { if (inPath('lib') >= 0) screenLibrary(); else screenToday(); }") > 0 && A.indexOf('        go: go,') > 0 && A.indexOf('if (!auto) keep(K.cur, p.id);') > 0 && A.indexOf('function () { keep(K.cur, p.id); screenPrayer(p); }') < 0); }
{ const A = require('fs').readFileSync(require('path').join(__dirname, '../../publications/apps/player/app.js'), 'utf8');
  const names = (A.match(/function (screen[A-Z][A-Za-z]*)\(/g) || []).map(function (x) { return x.slice(9, -1); });
  const bare = names.filter(function (n) { const i = A.indexOf('function ' + n + '('); return !/\bstep\('/.test(A.slice(i, i + 1400)); });
  check('1.28: экран не гаснет только в частях 1–2 идущего занятия', A.indexOf('awake(!paused && !finished && !gone && cy.part <= 1, soft)') > 0 && (A.match(/awake\(/g) || []).length === 2);
  check('1.27: каждый экран назвал себя шагом (step) — «Назад» и «Вперёд» его помнят: ' + bare.join(', '), names.length > 15 && !bare.length);
  check('1.27: каждый лист — шаг истории (openSheet), кроме двух окон несохранённой своей записи', (A.match(/app\.appendChild\(wrap\);/g) || []).length === 5 && (A.match(/openSheet\(wrap, /g) || []).length === 7);
  check('1.27: несохранённое не теряем при свайпе', (A.match(/ hold = function \(\)/g) || []).length === 2); }
check('просьба о записи — без обещания: решает сообщество', /проголосует/.test(data.ui.lib.request_text) && /Если большинство за/.test(data.ui.lib.request_text));
check('русское название встроенной записи', data.prayers[0].prayer.name_russian === 'Я-кхе панте');

// 0.9
check('конец цикла: три аккорда, около 5 с', Math.abs(E.endPcm(8000).length / 8000 - 5.0) < 0.05 && Math.max.apply(null, Array.from(E.endPcm(8000))) <= 1);
check('конец цикла звучит иначе, чем колокольчик части', E.endPcm(8000).length !== E.bellPcm(1, 8000).length);
check('О записи: описание и сведения встроенной записи', typeof data.prayers[0].prayer.about_russian === 'string' && data.prayers[0].prayer.facts_russian.length >= 1);
{ const fr = data.prayers[0].prayer.facts_russian, ab = data.prayers[0].prayer.about_russian.toLowerCase();
  check('сведения записи не повторяют её описание', fr.every(f => ab.indexOf(f.v.toLowerCase()) < 0 && ['кто читает', 'когда'].indexOf(f.k.toLowerCase()) < 0 || f.k === 'Язык')); }
check('UI 0.9: О записи', ['kicker', 'more', 'len', 'voice', 'tl'].every(k => data.ui.about[k]) && data.ui.own.about);
const prF = JSON.parse(JSON.stringify(data.prayers[0])); prF.prayer.facts_russian = [{ k: 'Кто', v: '' }];
check('check.js: пустое значение в сведениях — ошибка', checkData.checkPrayer(prF, 'ru').some(x => x.includes('facts_russian')));
const prA = JSON.parse(JSON.stringify(data.prayers[0])); prA.prayer.about = 5;
check('check.js: описание не строка — ошибка', checkData.checkPrayer(prA, 'ru').some(x => x.includes('prayer.about')));
// 0.9.3: всё выучено — запись выучена (без шага «вся запись»)
{ const l = E.units(7); const pg = { u: {} }; E.markKnown(pg, l, 1, 7, 100); const pl2 = E.plan(l, pg, 100);
  check('все предложения и связки выучены — запись выучена', pl2.done && pl2.learned === 13 && !pl2.next);
  const old = E.cleanProgress({ u: { 'w1-7': { s: 'cycle', c: 0, d: 1, h: [] }, p1: { s: 'learned', c: 1, d: 1, h: [] } } }, l);
  check('старый шаг «вся запись» из прогресса отбрасывается', !old.u['w1-7'] && old.u.p1); }
// Снимки в публикации: одно изображение — «Рисунок», в галерее — чётное число
{ const H = fs.readFileSync(path.join(DIR, '../../../_src/publications/html/vyuchit-naizust-starinnyj-metod.html'), 'utf8');
  const g = (H.match(/<div data-widget="gallery">[\s\S]*?<\/div>/g) || []).map(x => x.split('<figure>').length - 1);
  check('в галереях чётное число снимков: ' + g.join(', '), g.length > 0 && g.every(n => n % 2 === 0)); }
// 1.13: «Сегодня» — на плитке полный путь, всё, что ждёт, видно; звук не загрузился — есть выход
// 1.16: статус шага — в любую сторону; меняется только статус
{ const S16 = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
  let okAll = true; const mk = { new: null, learned: { s: 'learned', c: 1, d: 5, h: [1] }, check: { s: 'check', c: 1, d: 5, h: [] }, cycle: { s: 'cycle', c: 0, d: 5, h: [] }, again: { s: 'again', b: 'learned', c: 1, d: 5, h: [] } };
  ['p1', 'j1-2'].forEach(id => Object.keys(mk).forEach(k => { const pr = { u: { p9: { s: 'learned', c: 1, d: 5, h: [] } } }; if (mk[k]) pr.u[id] = JSON.parse(JSON.stringify(mk[k])); E.markNew(pr, id); if (id in pr.u || E.kindOf(pr, id) !== 'new' || pr.u.p9.s !== 'learned') okAll = false; }));
  check('из любого статуса — в начало, соседние не меняются', okAll);
  const F16 = S16.slice(S16.indexOf('function setStatus('), S16.indexOf('\n      }\n', S16.indexOf('function setStatus(')));
  check('статус трогает только прогресс и занятие', F16.indexOf('K.edit') < 0 && F16.indexOf('K.fix') < 0 && F16.indexOf('K.mark') < 0 && F16.indexOf('K.frag') < 0 && F16.indexOf('K.ver') < 0);
  check('«Отменить» возвращает и занятие', F16.indexOf('saveProg(p, prev); if (gone) keep(K.cyc, cyc0);') > 0);
  check('выбор статуса — на листах предложения и связки', S16.split('statusBox(p, list, u, close, ').length === 4); }
// 1.15: звук идёт, только если его включил открытый экран; «вместе с диктором» — без паузы
{ const S15 = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8'), T15 = S15.slice(S15.indexOf('function screenTogether('), S15.indexOf('\n      }\n', S15.indexOf('function screenTogether(')));
  check('«вместе с диктором»: голос по кругу без паузы', T15.split('play(snd.voice, true)').length === 4 && T15.indexOf('snd.pause') < 0);
  check('звук, который никто не включал, глушится', /if \(!soundOn\) \{ try \{ audio\.pause\(\)/.test(S15) && /function stopAudio\(\) \{\s*soundOn = false;/.test(S15));
  check('уходя с экрана, гасим звук и кнопки экрана блокировки', /screenCleanup = null; \}\s*stopAudio\(\); mediaSession\('', '', 0, null\);/.test(S15));
  check('кнопки экрана блокировки после выхода не включают голос', S15.indexOf('if (!snd || gone) return;') > 0 && T15.indexOf('if (gone) return; paused = false;') > 0);
  check('перевод в частях 3 и 4 — вместе со словами, если включён', S15.split("unitTexts(p, u, 'pl-texts--peek', settings().tl)").length === 3);
  check('audio.play зовём только через play()', S15.split('audio.play(').length === 2);
  check('сигнал конца доигрывает: сначала экран, потом звук', T15.indexOf('back(); play(endUrl(), false, null);') > 0 && S15.indexOf('snd.end') < 0); }
// 1.14: сверенное видно и отменяется; звук не загрузился — приложение не снимаем; классы не повторяются; счёт — в предложениях
{ const S14 = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8'), C14 = fs.readFileSync(path.join(DIR, 'app.css'), 'utf8');
  check('«Сверено»: экран есть, вход из «Ошибок в записях» и из сверки', /function screenChecked\(back, only, openKey\)/.test(S14) && S14.split('screenChecked(').length >= 4);
  check('ответ сверки меняется только через setVer', S14.split('keep(K.ver').length === 2);
  check('звук не загрузился — второй обработчик, до reportError дело не доходит', S14.split(/\}, function \(\) \{ if \(!(?:gone|hardGone)\) soundFail\(p, /).length === 4);
  check('звук пришёл после ухода с экрана — ничего не делаем (занятие, «вместе с диктором», трудное место, «Прослушать»)', S14.split('if (gone) return;').length >= 3 && S14.indexOf('if (hardGone) return;') > 0 && S14.split('if (at !== screenNo || dead) return;').length === 3);
  check('«Прослушать» без звука — сообщение, а не reportError', S14.split('noSound(').length >= 3 && !/noSound\([^)]*\);?\s*ctx\.reportError/.test(S14));
  const base = {}; C14.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').replace(/^\.app-player (\.pl-[a-z0-9-]+) \{/gm, (m, c) => { base[c] = (base[c] || 0) + 1; return m; });
// Эти повторы — уточнения того же элемента, проверены 28.12.2026. Новый повтор — новое имя: `.pl-radio` с двумя смыслами ломал окно сброса
  const KNOWN = '.pl-q .pl-next-t .pl-today-prayer .pl-meta-th .pl-cycle .pl-stage .pl-stage--p4 .pl-listen .pl-sheet-row .pl-sheet-row--quiet .pl-map .pl-row .pl-map-foot .pl-map-due .pl-scrim .pl-grab .pl-hint .pl-msg .pl-tog-label .pl-legend .pl-tl .pl-row-tl .pl-sheet-tl .pl-secrow--future .pl-toast .pl-btn--know .pl-body--full .pl-full-it .pl-check-when .pl-info-now .pl-filter .pl-frow .pl-filter--v .pl-filter-l'.split(' ');
  const fresh = Object.keys(base).filter(c => base[c] > 1 && KNOWN.indexOf(c) < 0);
  check('имена классов: новых повторов нет ' + fresh.join(' '), fresh.length === 0);
  check('окно «С чистого листа» — свои классы', S14.indexOf("'pl-choice") > 0 && C14.indexOf('.pl-choice') > 0);
  check('счёт выученного — в предложениях, одной строкой', data.ui.prayer.learned === 'Выучено {n} из {m} {w}' && S14.split('learnedLine(').length >= 6 && !/pl\.learned/.test(S14) && !JSON.stringify(data.ui).includes('Пройдено'));
}
{ const S13 = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8'), T = S13.slice(S13.indexOf('function screenToday()'), S13.indexOf('// --- 4. Старт цикла ---'));
  check('плитка дела и плитка проверки начинаются с названия записи и раздела', T.split('path(').length >= 4 && T.indexOf('titleOf(q)') > 0 && T.indexOf('secTitle(q, u)') > 0);
  check('проверка: сколько дней назад и сколько ещё мест', T.indexOf('agoText(c.d)') > 0 && T.indexOf('ui.today.more') > 0 && data.ui.today.day_forms.length === 3 && data.ui.today.place_forms.length === 3);
  check('занятие из другой записи видно на «Сегодня»', T.indexOf('cy.pid !== p.id') > 0);
  check('звук не загрузился: занятие и «вместе с диктором» не зависают', S13.split('soundFail(p, ').length >= 4 && data.ui.load.err_sound && data.ui.load.err_own); }
// 1.12: данные читателя переживают обновление — имена ключей не меняются никогда, пишем только через keep/drop0
{ const S12 = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
  check('имена ключей хранилища — те же, что с версии 0.6', S12.indexOf("var K = { prog: 'prog:' + L, cyc: 'cyc:' + L, set: 'set:' + L, edit: 'edit:' + L, frag: 'frag:' + L, own: 'own:' + L, cur: 'cur:' + L, fix: 'fix:' + L, ver: 'ver:' + L, mark: 'mark:' + L, who: 'who:' + L, yrs: 'yrs:' + L };") > 0);
  check('запись и удаление данных — только через keep/drop0', S12.split('ctx.storage.remove(').length === 2 && S12.split('ctx.storage.set(').length === 3);
  check('крестик в правке сохраняет, а не выбрасывает', S12.indexOf("icoButton('close', ui.aria.close, leave), done)") > 0); }
// 1.0: ошибки в записях — исправление, отметки во время занятия, сверка, файл для сообщества
{ const S8 = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
  const C8 = fs.readFileSync(path.join(DIR, 'app.css'), 'utf8');
  check('хранилище: fix, ver, mark, who', /fix: 'fix:'/.test(S8.replace(/\s+/g, ' ')) || (S8.indexOf("fix:") > 0 && S8.indexOf("mark:") > 0 && S8.indexOf("who:") > 0));
  check('копия плеера включает ошибки, сверку, отметки и «кто вы»', S8.indexOf("var BACKUP_KEYS = ['prog', 'set', 'edit', 'frag', 'cur', 'fix', 'ver', 'mark', 'who', 'yrs'];") > 0);
  check('роль: шесть, годы — для четырёх, при смене роли сбрасываются', data.ui.contrib.who_list.length === 6 && data.ui.contrib.years.length === 4 && data.ui.contrib.years_list.length === 4 && S8.indexOf('drop0(K.yrs); yp.paint();') > 0);
  check('голос в части 4 — по кругу, пока держим', S8.indexOf('play(snd.voice, true); },') > 0);
  check('блок «Ошибка в записи» не показывается для своих записей', S8.indexOf('var fx = isOwn(p) ? null : fixBlock(') > 0);
  check('исправление хранит исходный текст и версию записи', /base: \{ th:/.test(S8) && S8.indexOf('ver: String(ctx.data.version') > 0);
  check('отметка — долгое нажатие на слово, только в частях 1–2 и не на паузе', S8.indexOf("cy.part <= 1 && !paused && e.target.closest && e.target.closest('.pl-th .pl-nb, .pl-tr .pl-nb, .pl-tl .pl-nb')") > 0 && S8.indexOf('toggleMark(w); }, 550)') > 0);
  check('отметок не больше 60', S8.indexOf('keep(K.mark, all.slice(-60))') > 0);
  check('блок отметок — на экране «пройдено» и «не до конца»', (S8.match(/var mb = marksBlock\(p,/g) || []).length === 2);
  check('разбор отметки: 4 ответа, «традиция» не правит текст', /function screenTriage\(list, idx, back\)/.test(S8) && S8.indexOf('prev.tradition = true') > 0 && (S8.match(/ opt\([0-3], /g) || []).length === 4);
  check('сверка записи: кнопка на карте только у встроенных записей', S8.indexOf("var vb = isOwn(p) ? null : button('pl-link pl-link--strong pl-link--ver'") > 0 && /function screenVerify\(p, from, to, back, skipped, last\)/.test(S8));
  check('«Не так» в сверке открывает исправление с включённым флагом', S8.indexOf("setVer(p, i, 'no'); steps[at].fn = self(i); screenEdit(p, i, function () { screenVerify(p, from, to, back, skipped, i); }, null, { fixOn: true })") > 0);
  check('файл для сообщества: только исправления и сверка, без прогресса', /function fixFile\(\)/.test(S8) && S8.slice(S8.indexOf('function fixFile()'), S8.indexOf('var BACKUP_KEYS')).indexOf('progOf') < 0 && S8.indexOf("kind: 'fixes'") > 0);
  check('подсказка про отметки — один раз после занятия, в «Помощи» её нет', S8.indexOf('saveSettings({ markHint: 1 })') > 0 && S8.indexOf('c3.appendChild(h(\'p\', \'pl-note0\', ui.mark.hint))') < 0);
  check('CSS 1.0: отметка волной, всплывашка, ответы слева', /\.pl-nb\.pl-mark::after \{[^}]*var\(--pl-err\)/.test(C8) && /\.pl-stage--turn \.pl-nb\.pl-mark::after \{ background: var\(--pl-dim\)/.test(C8) && C8.indexOf('.app-player .pl-toast {') > 0 && /\.pl-opt-row \{[^}]*text-align: left/.test(C8));
  check('длинное слово переносится внутри, без прокрутки вбок (кроме экрана занятия)', C8.indexOf('.app-player .pl-nb { display: inline-block; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }') > 0 && C8.indexOf('.app-player .pl-stage .pl-nb { display: inline; white-space: nowrap; }') > 0);
  check('UI 1.0', data.ui.mark.opts.length === 4 && data.ui.verify.count.indexOf('{k}') >= 0 && data.ui.contrib.send.indexOf('{link}') >= 0 && data.ui.fix.audio.length === 3);
  check('UI 1.0: без громких обещаний — «если подтвердят»', /подтвердят/.test(data.ui.fix.flag_on) && /Подтверждённые/.test(data.ui.contrib.text)); }
// 0.9.7: ⏮/⏭ и правило засчитывания цикла
{ const c1 = E.newCycle('a', 'p1', 1);
  check('новый цикл: ни одна часть не пройдена', c1.done.join() === 'false,false,false,false' && !E.cycleFull(c1));
  for (let i = 0; i < 4; i++) { E.advance(c1, 61000); if (i < 3) E.nextPart(c1); }
  check('все 4 части прошли своё время — цикл засчитан', E.cycleFull(c1));
  const c2 = E.newCycle('a', 'p1', 1);
  E.advance(c2, 30000); check('⏭ посреди части 1 → часть 2 с начала', E.jumpPart(c2, 1) === false && c2.part === 1 && c2.el === 0);
  for (let i = 1; i < 4; i++) { E.advance(c2, 61000); if (i < 3) E.nextPart(c2); }
  check('часть 1 пропущена — цикл не засчитан', !E.cycleFull(c2) && c2.done[0] === false && c2.done[3] === true);
  const c3 = E.newCycle('a', 'p1', 1);
  E.jumpPart(c3, 1); E.jumpPart(c3, -1);
  check('⏭ и обратно ⏮ — часть 1 с начала', c3.part === 0 && c3.el === 0);
  for (let i = 0; i < 4; i++) { E.advance(c3, 61000); if (i < 3) E.nextPart(c3); }
  check('после ⏮ часть пройдена честно — цикл засчитан', E.cycleFull(c3));
  const c4 = E.newCycle('a', 'p1', 1); c4.part = 3;
  check('⏭ на части 4 — конец цикла', E.jumpPart(c4, 1) === true);
  check('⏮ на части 1 — остаётся часть 1', E.jumpPart(E.newCycle('a', 'p1', 1), -1) === false);
  const old = E.cleanCycle({ pid: 'a', uid: 'p1', lens: [1, 1, 1, 1], part: 2, el: 1000 });
  check('цикл из 0.9.6 без поля done: части до текущей считаются пройденными', old.done.join() === 'true,true,false,false');
  const keep = E.cleanCycle(JSON.parse(JSON.stringify(c2)));
  check('done сохраняется в хранилище и восстанавливается', keep.done.join() === c2.done.join());
  check('испорченное done — как в старом цикле: пройдены части до текущей', E.cleanCycle({ pid: 'a', uid: 'p1', lens: [1, 1, 1, 1], part: 1, el: 0, done: 'x' }).done.join() === 'true,false,false,false');
  const S7 = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
  check('finish: засчитывает только полный цикл, иначе экран «не полностью»', S7.indexOf('if (full) { saveProg(p, finishCycle(') > 0 && S7.indexOf('screenPartial(p, u, cy.lens[0])') > 0);
  check('обложки частей рисуются заранее', S7.indexOf('[1, 2, 3, 4].forEach(function (n) { artwork(n); });') > 0);
  check('UI 0.9.7', data.ui.cycle.part_short.length === 4 && data.ui.cycle.skip_part.indexOf('{n}') >= 0 && data.ui.cycle.partial_text.indexOf('{unit}') >= 0 && data.ui.aria.next_part); }
// 0.9.6
{ const C6 = fs.readFileSync(path.join(DIR, 'app.css'), 'utf8');
  check('меню паузы: у всех строк одинаковый отступ слева', C6.indexOf('.app-player .pl-sheet-row { padding-left: 6px; padding-right: 6px; }') > 0); }
// 0.9.5
{ const S5 = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
  check('пауза: пункт «О записи» первым в меню и открывает карточку aboutSheet с шагом', S5.indexOf("pl-sheet-row pl-sheet-row--info") > 0 && S5.indexOf('sheet.appendChild(infoRow);') < S5.indexOf("sheet.appendChild(button('pl-sheet-row', unitHasText") && S5.indexOf('aboutSheet(p, u);') > 0 && S5.indexOf('screenInfo') < 0);
  check('«О записи» из занятия: первая строка «Сейчас», шаг и раздел', S5.indexOf("factRow(facts, ui.info.now") > 0 && S5.indexOf("pl-about-fact--now") > 0);
  check('строки «О записи»', data.ui.info && data.ui.info.step.indexOf('{n}') >= 0 && data.ui.info.now && data.ui.info.title); }
// 0.9.4
{ const S4 = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
  check('часть 4: «голос» слева, «текст» справа', S4.indexOf('[[lb, ui.cycle.peek_voice]].concat(noText ? [] : [[eb, ui.cycle.peek_text]])') > 0);
  check('без текста: «Добавить текст», проверка и сверка на слух; перевод — по предложению', S4.indexOf('if (unitHasTl(p, u))') > 0 && S4.indexOf('ui.check.bare_one') > 0 && S4.indexOf('ui.full.how_bare') > 0);
  check('своя запись без текста: предупреждаем один раз, сохранить можно', S4.indexOf('bareNow.length > had && !force') > 0);
  check('волна: число полосок — по ширине', S4.indexOf('Math.round(wf.clientWidth / 6)') > 0);
  check('добор с диктором: длительность передаётся в screenTogether', /function screenTogether\(p, u, back, mins\)/.test(S4) && S4.indexOf('(mins || 5) * 60000') > 0);
  check('UI 0.9.4: проверка компактно и добор', data.ui.today.ago1 && data.ui.today.soon_short && data.ui.cycle.extra_title && data.ui.cycle.extra_min.indexOf('{n}') >= 0);
  const C4 = fs.readFileSync(path.join(DIR, 'app.css'), 'utf8');
  check('шрифт не растёт после поворота (text-size-adjust)', C4.indexOf('-webkit-text-size-adjust: 100%') > 0);
  check('«Весь текст» без прокрутки вбок', C4.indexOf('.pl-body--full { overflow-x: hidden; }') > 0 && C4.indexOf('.pl-full .pl-nb { white-space: normal') > 0); }
// 0.9.2
const hz = E.hush(1, 8000);
check('неслышный шум вместо тишины: ±1 младший бит 16 бит (не ноль после кодирования, ≈ −90 дБ)', Array.from(hz).every(x => Math.abs(Math.abs(x) * 32768 - 1.5) < 1e-9) && hz.some(x => x > 0) && hz.some(x => x < 0));
check('длина колокольчика по часам совпадает со звуком', [1, 2, 3, 4].every(n => Math.abs(E.bellSec(n) - E.bellPcm(n, 8000).length / 8000) < 0.01));
const SRC2 = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
const tk = SRC2.slice(SRC2.indexOf('function tick()'), SRC2.indexOf('function stopTimers()'));
check('часть продолжается, даже если звон оборвали: tick сам заканчивает ожидание колокольчика', tk.indexOf('bellDone()') > 0);
const pz = SRC2.slice(SRC2.indexOf('function pause(fromMedia)'), SRC2.indexOf('function resume()'));
check('пауза во время колокольчика не замораживает часть', pz.indexOf('transitioning = false') > 0);
check('возврат в плеер: досчитать время и показать меню паузы', SRC2.indexOf("addEventListener('visibilitychange', onVisible)") > 0 && /paused && !overlay\) showOverlay/.test(SRC2));
// 0.9.1: сигнал конца цикла не глушится уходом с экрана цикла
const SRC = fs.readFileSync(path.join(DIR, 'app.js'), 'utf8');
const fin = SRC.slice(SRC.indexOf('function finish()'), SRC.indexOf('function tick()'));
check('конец цикла: сначала экран «Цикл пройден», потом звук', fin.indexOf('screenDone(') > 0 && fin.indexOf('play(endUrl()') > fin.indexOf('screenDone('));
// 1.18: кто читал, чей текст и перевод, откуда
const cr = (...l) => E.creditRows(l.map(x => ({ role: x[0], by: x[1], place: x[2] }))).map(r => (r.roles ? r.roles.join('_') : 'place') + ':' + r.by + (r.place ? '@' + r.place : '')).join('|');
check('О записи: место одно на всех — отдельной строкой', cr(['voice', 'А', 'М'], ['text', 'Б', 'М'], ['tl', 'Б', 'М']) === 'voice:А|text_tl:Б|place:М');
check('О записи: места разные — под именами', cr(['voice', 'А', 'М'], ['text', 'Б', 'Н'], ['tl', 'В', 'К']) === 'voice:А@М|text:Б@Н|tl:В@К');
check('О записи: место знаем у одного — под его именем', cr(['voice', 'А', 'М'], ['text', 'Б'], ['tl', 'Б', null]) === 'voice:А@М|text_tl:Б');
check('О записи: всё сделал один человек — одна строка', cr(['voice', 'А', 'М'], ['text', 'А', 'М'], ['tl', 'А', 'М']) === 'voice_text_tl:А@М');
check('О записи: мест не знаем, текста или перевода нет — лишних строк нет', cr(['voice', 'А'], ['text', ''], ['tl', undefined]) === 'voice:А');
check('О записи: тёзки из разных мест — разные строки', cr(['voice', 'А', 'М'], ['text', 'А', 'Н']) === 'voice:А@М|text:А@Н');
check('О записи: у каждого сочетания ролей есть подпись', ['voice', 'text', 'tl', 'voice_text', 'voice_tl', 'text_tl', 'voice_text_tl', 'place'].every(k => data.ui.about[k]));
check('О записи: Я-кхе панте — монах Пан, Ратанатая — монах Бат, место есть', data.prayers[0].author.source_audio === 'монах Пан' && data.prayers[1].author.source_audio === 'монах Бат' && [0, 1].every(i => /Тхавон Нимит/.test(data.prayers[i].author.place_audio_russian)));

// 1.19: сохранение файлов — общий js/save-file.js
check('файлы: плеер не скачивает сам, только через SiteFile; «сохранено» — после успеха', SRC.indexOf('createObjectURL(new Blob([text]') < 0 && SRC.split('saveFile(').length === 5 && /SiteFile\.save\(name, t\)/.test(SRC) && data.ui.set.again && data.ui.set.err_save);

// 1.20: уведомления — вверху, одно на экране
{ const css = fs.readFileSync(path.join(DIR, 'app.css'), 'utf8'), ts = (css.match(/\.app-player \.pl-toast \{[^}]*\}/g) || []).filter(x => x.includes('position'));
  check('уведомления: одно правило, вверху, не внизу', ts.length === 1 && /top: calc\(max\(8px, env\(safe-area-inset-top\)\) \+ 8px\)/.test(ts[0]) && !/bottom:/.test(ts[0]));
  check('уведомления: всё через note(), новое заменяет старое, смахивается вверх', SRC.split("h('div', 'pl-toast')").length === 2 && /function note\([^)]*\) \{\s*dropToast\(\);/.test(SRC) && SRC.indexOf('translateY(-160%)') > 0); }

console.log(failed ? 'ПРОВАЛЕНО: ' + failed + ' из ' + (passed + failed) : 'ВСЕ ТЕСТЫ ПРОЙДЕНЫ: ' + passed);
process.exit(failed ? 1 : 0);
