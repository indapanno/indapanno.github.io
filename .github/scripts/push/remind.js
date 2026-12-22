'use strict';
// Напоминания тренажёра различения (ТЗ: claude/TZ_trainer.md, «Напоминания»). Запуск — раз в час.
// Тренажёр сам пишет метки подписчика (часы — в UTC, см. publications/apps/trainer/app.js):
//   r — часы напоминания о занятии «язык.часы по возрастанию» (до трёх), например ru.1.6.12; прежний вид — один час «12»
//       при метке lang (тренажёр до 1.17; перепишет метку при запуске); g — до какого момента (секунды Unix) дневной
//       минимум уже выполнен, 0 — не выполнен;
//   b — расписание колокольчика «язык.первый час.шаг.сколько раз», например ru.3.4.3 → в 3, 7 и 11 ч UTC.
// За час H уходят два уведомления на язык:
//   занятие — r из всех наборов часов, где есть H (studyValues), и g < сейчас (минимум сегодня не выполнен); наборов до 277,
//     поэтому несколько запросов по ≤ 200 условий (studyChunks); ведёт на #app-trainer/study;
//   колокольчик — b из списка расписаний, в которых есть час H (bellValues); в случайную минуту часа; ведёт на #app-trainer/bell.
// Тексты — ui.remind.push в publications/apps/trainer/data_<язык>.json. Повторный запуск в тот же час ничего
// не дублирует: ключ идемпотентности OneSignal одинаков для часа, вида и языка.
// Режимы: all — всем; test — только с меткой tester (ключ свой на каждый запуск); none — ничего.
//
// Запуск: PUSH_MODE=all|test|none [REMIND_HOUR=0..23] node .github/scripts/push/remind.js
// Ключ: ONESIGNAL_REST_API_KEY (секрет GitHub).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('../site-config.js');
const { uuidFrom, defaultProvider, REPO_ROOT } = require('./send.js');

// Публикация с тренажёром на каждом языке (уведомление открывает её и сразу нужный экран)
const PAGES = { ru: 'trenazher-razlicheniya', thai: 'rian-aphitham-wanla-15-nathi' };
const BELL_STEP_MAX = 8;   // шаг между колокольчиками, часов (тренажёр берёт не больше)
const BELL_TIMES_MAX = 3;  // колокольчиков в день
const STUDY_TIMES_MAX = 3; // напоминаний о занятии в день (тренажёр берёт не больше)
const FILTERS_MAX = 200;   // условий в одном запросе OneSignal

const pad = n => (n < 10 ? '0' : '') + n;

// Все значения метки b, при которых колокольчик звонит в час H (UTC) — для фильтра OneSignal
function bellValues(lang, H) {
  const out = [];
  const add = v => { if (out.indexOf(v) === -1) out.push(v); };
  add(lang + '.' + H + '.0.1');
  for (let n = 2; n <= BELL_TIMES_MAX; n++) {
    for (let k = 1; k <= BELL_STEP_MAX; k++) {
      for (let i = 0; i < n; i++) add(lang + '.' + ((H - i * k + 24 * n) % 24) + '.' + k + '.' + n);
    }
  }
  return out;
}

// Часы (UTC), в которые звонит расписание b — обратная проверка к bellValues
function bellHours(value) {
  const m = /^[a-z]+\.(\d{1,2})\.(\d)\.(\d)$/.exec(value || '');
  if (!m) return [];
  const s = +m[1], k = +m[2], n = +m[3];
  const out = [];
  for (let i = 0; i < n; i++) out.push((s + i * k) % 24);
  return out;
}

// Все значения метки r (новый вид), при которых напоминание о занятии уходит в час H: наборы 1–3 разных часов, где есть H
function studyValues(lang, H) {
  const out = [lang + '.' + H];
  for (let a = 0; a < 24; a++) {
    if (a === H) continue;
    out.push(lang + '.' + [a, H].sort((x, y) => x - y).join('.'));
    for (let b = a + 1; b < 24; b++) if (b !== H) out.push(lang + '.' + [a, b, H].sort((x, y) => x - y).join('.'));
  }
  return out;
}
// Часы (UTC) из метки r — обратная проверка к studyValues
function studyHours(value) {
  const m = /^[a-z]+((?:\.\d{1,2}){1,3})$/.exec(value || '');
  return m ? m[1].slice(1).split('.').map(Number) : [];
}
// Ветки фильтра занятия, разложенные по запросам: в каждом ≤ FILTERS_MAX условий (с OR между ветками)
function studyChunks(values, extra) {
  const per = 2 + extra.length;                       // g, r и, в тесте, tester
  const n = Math.max(1, Math.floor((FILTERS_MAX + 1) / (per + 1)));
  const chunks = [];
  for (let i = 0; i < values.length; i += n) chunks.push(values.slice(i, i + n));
  return chunks;
}

// Языки, для которых есть данные тренажёра с текстами напоминаний и публикация
function langsOf(root) {
  const dir = path.join(root, 'publications/apps/trainer');
  const out = {};
  Object.keys(PAGES).forEach(lang => {
    const f = path.join(dir, 'data_' + lang + '.json');
    if (!fs.existsSync(f)) return;
    let d = null;
    try { d = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return; }
    const t = d && d.ui && d.ui.remind && d.ui.remind.push;
    if (t && t.bell_title && t.bell_body && t.study_title && t.study_body) out[lang] = t;
  });
  return out;
}

function gmt(ms) {
  const d = new Date(ms);
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ':00 GMT+0000';
}

// План на час: [{ kind, lang, title, body, url, tag, filters, idempotencyKey, sendAfter? }]
function planReminders(texts, opts) {
  const now = opts.now;
  const H = typeof opts.hour === 'number' ? opts.hour : new Date(now).getUTCHours();
  const test = !!opts.test;
  const nonce = test ? String(opts.nonce || crypto.randomUUID()) : '';
  const rnd = opts.random || Math.random;
  const minute = new Date(now).getUTCMinutes();
  // Колокольчик — в случайную минуту до конца часа (если запуск опоздал — сразу)
  const room = Math.max(0, 55 - minute);
  const delayMin = Math.floor(rnd() * (room + 1));
  const date = new Date(now).toISOString().slice(0, 10);
  const plan = [];
  Object.keys(texts).forEach(lang => {
    const t = texts[lang];
    const page = cfg.articleUrl(PAGES[lang] + '.html');
    const tester = test ? [{ field: 'tag', key: 'tester', relation: '=', value: '1' }] : [];
    const key = kind => uuidFrom(['remind', date, H, kind, lang, test ? 'test:' + nonce : 'all'].join('|'));
    const notDone = { field: 'tag', key: 'g', relation: '<', value: String(Math.floor(now / 1000)) };
    const study = (part, filters) => plan.push({
      kind: 'study', part, lang, title: t.study_title, body: t.study_body, url: page + '#app-trainer/study',
      tag: 'trainer-study-' + lang, test, filters, idempotencyKey: key(part ? 'study-' + part : 'study')
    });
    // Прежний вид метки (один час + lang) — пока не все обновили тренажёр
    study(0, [{ field: 'tag', key: 'lang', relation: '=', value: lang }, { field: 'tag', key: 'r', relation: '=', value: String(H) }, notDone].concat(tester));
    studyChunks(studyValues(lang, H), tester).forEach((vals, i) => {
      const filters = [];
      vals.forEach((v, j) => {
        if (j) filters.push({ operator: 'OR' });
        filters.push(notDone, { field: 'tag', key: 'r', relation: '=', value: v });
        tester.forEach(x => filters.push(x));
      });
      study(i + 1, filters);
    });
    const filters = [];
    bellValues(lang, H).forEach((v, i) => {
      if (i) filters.push({ operator: 'OR' });
      filters.push({ field: 'tag', key: 'b', relation: '=', value: v });
      tester.forEach(x => filters.push(x));
    });
    const bell = {
      kind: 'bell', lang, title: t.bell_title, body: t.bell_body, url: page + '#app-trainer/bell',
      tag: 'trainer-bell-' + lang, test, filters, idempotencyKey: key('bell')
    };
    if (delayMin > 0) bell.sendAfter = gmt(now + delayMin * 60000);
    plan.push(bell);
  });
  return plan;
}

async function run(opts) {
  const root = opts.root || REPO_ROOT;
  const mode = opts.mode || 'none';
  if (!['all', 'test', 'none'].includes(mode)) return { ok: false, sent: 0, errors: ['неизвестный режим «' + mode + '»'] };
  if (mode === 'none') return { ok: true, skipped: 'mode-none', sent: 0, errors: [] };
  if (opts.hour !== undefined && !(Number.isInteger(opts.hour) && opts.hour >= 0 && opts.hour <= 23)) return { ok: false, sent: 0, errors: ['неверный час «' + opts.hour + '»'] };
  const texts = langsOf(root);
  if (!Object.keys(texts).length) return { ok: false, sent: 0, errors: ['нет текстов напоминаний (ui.remind.push в данных тренажёра)'] };
  const provider = opts.provider || defaultProvider(root);
  const plan = planReminders(texts, { now: opts.now || Date.now(), hour: opts.hour, test: mode === 'test', nonce: opts.nonce, random: opts.random });
  const errors = [], results = [];
  for (const msg of plan) {
    try { results.push(Object.assign({ kind: msg.kind, lang: msg.lang }, await provider.send(msg))); }
    catch (e) { errors.push(msg.kind + ' ' + msg.lang + ': ' + e.message); }
  }
  return { ok: !errors.length, sent: results.length, results, errors, plan };
}

module.exports = { bellValues, bellHours, studyValues, studyHours, studyChunks, planReminders, run, langsOf, PAGES, BELL_STEP_MAX, BELL_TIMES_MAX, STUDY_TIMES_MAX, FILTERS_MAX };

if (require.main === module) {
  const mode = process.env.PUSH_MODE || 'none';
  const hour = process.env.REMIND_HOUR !== undefined && process.env.REMIND_HOUR !== '' ? Number(process.env.REMIND_HOUR) : undefined;
  run({ root: process.env.PUSH_ROOT || REPO_ROOT, mode, hour }).then(r => {
    if (r.skipped === 'mode-none') console.log('Режим none: ничего не отправляется.');
    (r.plan || []).forEach(p => console.log('[' + (p.test ? 'тест' : 'всем') + '] ' + p.kind + ' ' + p.lang + ': «' + p.title + '» — ' + p.body + ' → ' + p.url + (p.sendAfter ? ' (в ' + p.sendAfter + ')' : '')));
    if (r.results) console.log('Отправлено: ' + r.sent + (r.results.length ? ' (получателей: ' + r.results.map(x => x.kind + ' ' + (x.recipients === null ? '?' : x.recipients)).join(', ') + ')' : ''));
    r.errors.forEach(e => {
      console.error('ОШИБКА: ' + e);
      if (process.env.GITHUB_ACTIONS) console.log('::error title=Напоминания тренажёра::' + e);
    });
    process.exitCode = r.ok ? 0 : 1;
  }, e => { console.error('ОШИБКА: ' + e.message); process.exitCode = 1; });
}
