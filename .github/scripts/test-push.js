'use strict';
// Автотесты рассылки пушей (ТЗ push_TZ.md, разделы 5, 8, 9): `node .github/scripts/test-push.js`.
// Сеть подменена: OneSignal не вызывается. Каждый тест работает во временной папке.
//
// Модули:
//   push/text.js      — message(digest, lang, cats) → { title, body, url } | null
//   push/send.js      — planSends(digest, lang, { test }) → [{ categories, title, body, url, tag, test, filters, idempotencyKey }]
//                       run({ root, lang, date, mode: 'test'|'all', resend, provider }) → { ok, skipped, sent, errors }
//                       providerName(root) — поставщик из js/push-config.js
//   push/onesignal.js — buildRequest(msg, { appId, apiKey }) → { url, method, headers, body }
//                       send(msg, { appId, apiKey, fetch }) → Promise<{ id, recipients }>
//   push/remind.js    — напоминания тренажёра: planReminders(texts, { now, hour, test }), bellValues(lang, H), run(...)
//   js/push-onesignal.js, js/push.js — страница (в песочнице vm, SDK OneSignal подменён): метка c, переход со старых
//                       меток c_*, подписка для приложений window.SitePush (keep / release)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const DIR = path.join(__dirname, 'push');
const SITE = 'https://indapanno.github.io';
const load = name => { try { return require(path.join(DIR, name)); } catch (e) { return { __error: e.message }; } };
const textMod = load('text.js'), sendMod = load('send.js'), osMod = load('onesignal.js');

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) passed++; else { failed++; console.error('ПРОВАЛ: ' + name + (extra ? ' — ' + extra : '')); }
}
const tryv = f => { try { return f(); } catch (e) { return { __error: e.message }; } };
const show = v => JSON.stringify(v);
const ALL = { terms: true, bundles: true, publications: true };
const ONLY = k => ({ terms: k === 'terms', bundles: k === 'bundles', publications: k === 'publications' });

check('модули загружаются: push/text.js, push/send.js, push/onesignal.js',
  typeof textMod.message === 'function' && typeof sendMod.planSends === 'function' && typeof sendMod.run === 'function'
  && typeof osMod.buildRequest === 'function' && typeof osMod.send === 'function',
  [textMod.__error, sendMod.__error, osMod.__error].filter(Boolean).join(' | '));
const message = (d, l, c) => { const r = tryv(() => textMod.message(d, l, c)); return r && r.__error ? undefined : r; }; // нет модуля → undefined: проверки краснеют, а не падают

// --- Данные сводок ---
const pub = (n, h, lead) => ({ n, headline: h, lead: lead || 'Лид статьи ' + n, cover: '/publications/covers/c.png', url: '/publications/p' + n + '.html' });
const bun = (n, name, count) => ({ n, name, description: 'Описание связки ' + name, count: count || 3, url: '/bundle/bundle_' + n + '_ru.html' });
const RU_TERMS = ['Дуккха', 'Самудая', 'Ниродха', 'Магга', 'Сила', 'Самадхи', 'Панья', 'Дана', 'Сангха', 'Камма', 'Бхава', 'Джати'];
const term = (i, lang) => ({ id: 't' + i, name: lang === 'thai' ? ['ทุกข์', 'สมุทัย', 'นิโรธ', 'มรรค'][i % 4] : RU_TERMS[i], iast: 'x', snippet: lang === 'thai' ? 'ความไม่น่าพอใจ' : 'Неудовлетворённость, присущая всему обусловленному.', url: '/terms/t' + i + '_' + (lang || 'ru') + '.html' });
const terms = (n, lang) => Array.from({ length: n }, (_, i) => term(i, lang));
const digest = (o, lang) => Object.assign({ date: '2026-10-30', lang: lang || 'ru', sent: false, publications: [], bundles: [], terms: [] }, o);
const DIGEST_URL = SITE + '/new/2026-10-30_ru.html';

// 1. Тексты по таблице ТЗ (ru)
{
  let m = message(digest({ publications: [pub(1, 'Четыре благородные истины')], terms: terms(12) }), 'ru', ALL);
  check('1 публикация + 12 терминов: заголовок', m && m.title === 'Новая публикация: «Четыре благородные истины»', show(m));
  check('1 публикация + 12 терминов: текст «И ещё 12 терминов», ссылка на сводку', m && m.body === 'И ещё 12 терминов' && m.url === DIGEST_URL, show(m));
  m = message(digest({ publications: [pub(1, 'Название 1'), pub(2, 'Название 2')] }), 'ru', ALL);
  check('2 публикации', m && m.title === '2 новые публикации' && m.body === '«Название 1», «Название 2»' && m.url === DIGEST_URL, show(m));
  m = message(digest({ bundles: [bun(2, 'Пять преград')], terms: terms(3) }), 'ru', ALL);
  check('1 связка + 3 термина', m && m.title === 'Новые связанные материалы: «Пять преград»' && m.body === 'И ещё 3 термина', show(m));
  m = message(digest({ terms: terms(12) }), 'ru', ALL);
  check('12 терминов', m && m.title === '12 новых терминов' && m.body === 'Дуккха, самудая, ниродха и ещё 9', show(m));
  m = message(digest({ terms: terms(1) }), 'ru', ALL);
  check('1 термин: заголовок, текст — толкование, ссылка на термин', m && m.title === 'Новый термин: Дуккха' && m.body === 'Неудовлетворённость, присущая всему обусловленному.' && m.url === SITE + '/terms/t0_ru.html', show(m));
  m = message(digest({ publications: [pub(1, 'Статья')], bundles: [bun(1, 'Связка')], terms: terms(12) }), 'ru', ALL);
  check('публикация + связка + термины: «И ещё 1 связка и 12 терминов»', m && m.title === 'Новая публикация: «Статья»' && m.body === 'И ещё 1 связка и 12 терминов', show(m));
  m = message(digest({ publications: [pub(1, 'Статья', 'Короткий лид статьи.')] }), 'ru', ALL);
  check('одна публикация: текст — лид, ссылка на статью', m && m.body === 'Короткий лид статьи.' && m.url === SITE + '/publications/p1.html', show(m));
  m = message(digest({ bundles: [bun(1, 'А'), bun(2, 'Б')] }), 'ru', ALL);
  check('2 связки', m && m.title === '2 новые связки' && m.body === '«А», «Б»', show(m));
  check('склонения: 2 / 5 / 21 термин', [2, 5, 21].map(n => (message(digest({ terms: terms(Math.min(n, 12)).concat(Array.from({ length: Math.max(0, n - 12) }, (_, i) => term(i % 12))) }), 'ru', ALL) || {}).title).join('|')
    === '2 новых термина|5 новых терминов|21 новый термин');
  check('склонения: 5 публикаций, 21 публикация', [5, 21].map(n => (message(digest({ publications: Array.from({ length: n }, (_, i) => pub(i + 1, 'С' + i)) }), 'ru', ALL) || {}).title).join('|')
    === '5 новых публикаций|21 новая публикация');
}

// 2. Только свои категории
{
  const d = digest({ publications: [pub(1, 'Статья')], terms: terms(12) });
  let m = message(d, 'ru', ONLY('terms'));
  check('подписан только на термины: про публикацию ни слова', m && m.title === '12 новых терминов' && !/Статья|публикац/.test(m.title + m.body), show(m));
  m = message(d, 'ru', ONLY('publications'));
  check('подписан только на публикации: одна статья → лид и ссылка на статью', m && m.title === 'Новая публикация: «Статья»' && m.body === 'Лид статьи 1' && m.url === SITE + '/publications/p1.html', show(m));
  m = message(d, 'ru', ONLY('bundles'));
  check('в сводке нет его категорий → пуша нет', m === null, show(m));
  m = message(digest({ terms: terms(12) }), 'ru', { terms: false, bundles: true, publications: true });
  check('терминов не хочет, а в сводке только термины → пуша нет', m === null, show(m));
}

// 3. Длина: заголовок до 60, текст до 120, обрезка по слову с «…»
{
  const long = 'Очень длинный заголовок публикации, который никак не помещается в уведомление целиком';
  const m = message(digest({ publications: [pub(1, long, 'Слово '.repeat(60).trim())] }), 'ru', ALL);
  check('заголовок ≤ 60, обрезано название по слову, «…», кавычка закрыта', m && m.title.length <= 60 && m.title.endsWith('…»') && !/\s…$/.test(m.title) && long.startsWith(m.title.slice('Новая публикация: «'.length, -1).replace(/[…»]+$/, '').trim()), m && m.title);
  check('текст ≤ 120, обрезан по слову, «…»', m && m.body.length <= 120 && m.body.endsWith('…') && /Слово…$/.test(m.body), m && m.body);
  const many = message(digest({ publications: Array.from({ length: 9 }, (_, i) => pub(i + 1, 'Довольно длинное название статьи номер ' + (i + 1))) }), 'ru', ALL);
  check('много названий: текст ≤ 120', many && many.body.length <= 120, many && many.body);
}

// 4. Тайский
{
  let m = message(digest({ terms: terms(12, 'thai') }, 'thai'), 'thai', ALL);
  check('thai: 12 терминов — тайские цифры', m && m.title === 'คำศัพท์ใหม่ ๑๒ คำ' && m.body === 'ทุกข์, สมุทัย, นิโรธ และอีก ๙ คำ' && m.url === SITE + '/new/2026-10-30_thai.html', show(m));
  m = message(digest({ terms: terms(1, 'thai') }, 'thai'), 'thai', ALL);
  check('thai: 1 термин', m && m.title === 'คำศัพท์ใหม่: ทุกข์' && m.body === 'ความไม่น่าพอใจ', show(m));
  m = message(digest({ publications: [pub(7, 'จากปุถุชนสู่โสดาบัน')], terms: terms(12, 'thai') }, 'thai'), 'thai', ALL);
  check('thai: публикация + термины', m && m.title === 'บทความใหม่: “จากปุถุชนสู่โสดาบัน”' && m.body === 'และอีก คำศัพท์ ๑๒ คำ', show(m));
  m = message(digest({ publications: [pub(1, 'ก'), pub(2, 'ข')] }, 'thai'), 'thai', ALL);
  check('thai: 2 публикации', m && m.title === 'บทความใหม่ ๒ เรื่อง' && m.body === '“ก”, “ข”', show(m));
  m = message(digest({ bundles: [bun(1, 'อริยสัจ ๔')] }, 'thai'), 'thai', ALL);
  check('thai: 1 связка', m && m.title === 'ชุดเนื้อหาใหม่: “อริยสัจ ๔”', show(m));
}

// 5. План рассылки: 7 групп по точному совпадению тегов
const tagOf = (filters, key) => { const f = (filters || []).find(x => x.field === 'tag' && x.key === key); return f ? f.relation + (f.value === undefined ? '' : f.value) : null; };
// Ветки фильтра OneSignal: условия внутри ветки — «И», между ветками — { operator: 'OR' }
const branches = filters => { const out = [[]]; (filters || []).forEach(f => { if (f.operator === 'OR') out.push([]); else out[out.length - 1].push(f); }); return out; };
{
  const d = digest({ publications: [pub(1, 'Статья')], terms: terms(12) });
  const plan = tryv(() => sendMod.planSends(d, 'ru', { test: false }));
  check('план: группы без своих пунктов пропущены (6 из 7)', Array.isArray(plan) && plan.length === 6, show(plan && plan.length));
  if (Array.isArray(plan)) {
    const combos = plan.map(p => ['terms', 'bundles', 'publications'].map(k => (p.categories[k] ? 1 : 0)).join(''));
    check('план: комбинации категорий не повторяются', new Set(combos).size === plan.length, combos.join(','));
    const maskOf = c => (c.terms ? 1 : 0) + (c.bundles ? 2 : 0) + (c.publications ? 4 : 0);
    check('план: ветка 1 — язык и метка c (сумма галочек)', plan.every(p => { const [b1] = branches(p.filters); return b1 && tagOf(b1, 'lang') === '=ru' && tagOf(b1, 'c') === '=' + maskOf(p.categories); }), show(plan.map(p => p.filters)));
    check('план: ветка 2 (переход) — метки c нет, старые c_* по галочкам', plan.every(p => { const br = branches(p.filters); const b2 = br[1];
      return br.length === 2 && b2 && tagOf(b2, 'lang') === '=ru' && tagOf(b2, 'c') === 'not_exists'
        && ['terms', 'bundles', 'publications'].every(k => tagOf(b2, 'c_' + k) === '=' + (p.categories[k] ? '1' : '0')); }), show(plan[0] && plan[0].filters));
    check('план: без фильтра tester в обычном режиме', plan.every(p => tagOf(p.filters, 'tester') === null && p.test === false));
    check('план: топик своей сводки news-ru-<дата>', plan.every(p => p.tag === 'news-ru-' + plan[0].tag.slice(8)) && /^news-ru-\d{4}-\d{2}-\d{2}$/.test(plan[0].tag), plan[0].tag);
    check('план: тексты групп из message()', plan.every(p => { const m = textMod.message(d, 'ru', p.categories); return m && m.title === p.title && m.body === p.body && m.url === p.url; }));
    const keys = plan.map(p => p.idempotencyKey);
    check('план: ключи идемпотентности — UUID, разные у групп', keys.every(k => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(k)) && new Set(keys).size === keys.length, keys.join(','));
    const again = sendMod.planSends(d, 'ru', { test: false }).map(p => p.idempotencyKey);
    check('план: ключи одинаковы при повторе (OneSignal не отправит дважды)', again.join() === keys.join());
    const testPlan = sendMod.planSends(d, 'ru', { test: true });
    check('тестовый режим: свой топик для каждого теста (не длиннее 32)', testPlan.every(p => p.tag.length <= 32 && p.tag !== plan[0].tag && /-t[a-z0-9]+$/i.test(p.tag)), testPlan[0].tag);
    check('тестовый режим: фильтр tester=1 в каждой ветке, свои ключи', testPlan.every(p => branches(p.filters).every(b => tagOf(b, 'tester') === '=1') && p.test === true) && testPlan.every(p => keys.indexOf(p.idempotencyKey) < 0));
    const t2 = sendMod.planSends(d, 'ru', { test: true }).map(p => p.idempotencyKey);
    check('тестовый режим: каждый запуск — новые ключи (иначе OneSignal молча отбросит повторный тест)', t2.every(k => testPlan.map(p => p.idempotencyKey).indexOf(k) < 0));
    const fixed = n => sendMod.planSends(d, 'ru', { test: true, nonce: n }).map(p => p.idempotencyKey).join();
    check('тестовый режим: один и тот же запуск (nonce) — одни и те же ключи', fixed('run-1') === fixed('run-1') && fixed('run-1') !== fixed('run-2'));
  }
  const thaiPlan = tryv(() => sendMod.planSends(digest({ terms: terms(2, 'thai') }, 'thai'), 'thai', { test: false }));
  check('план thai: 4 группы с терминами, метка news-thai, lang=thai', Array.isArray(thaiPlan) && thaiPlan.length === 4 && thaiPlan.every(p => /^news-thai-\d{4}-\d{2}-\d{2}$/.test(p.tag) && tagOf(p.filters, 'lang') === '=thai'), show(thaiPlan && thaiPlan.length));
}

// 6. Запрос к OneSignal
{
  const msg = { lang: 'ru', categories: ALL, title: 'Заголовок', body: 'Текст', url: DIGEST_URL, tag: 'news-ru', test: false,
    filters: [{ field: 'tag', key: 'lang', relation: '=', value: 'ru' }], idempotencyKey: '0b5c3a4e-1f2d-5a6b-8c7d-9e0f1a2b3c4d' };
  const r = tryv(() => osMod.buildRequest(msg, { appId: 'APP', apiKey: 'KEY' }));
  const b = r && r.body;
  check('OneSignal: адрес, метод, ключ в заголовке', r && r.url === 'https://api.onesignal.com/notifications' && r.method === 'POST' && r.headers && r.headers.Authorization === 'Key KEY', show(r && { url: r.url, h: r.headers }));
  check('OneSignal: app_id, только push, фильтры, без сегментов', b && b.app_id === 'APP' && b.target_channel === 'push' && b.filters === msg.filters && !b.included_segments);
  check('OneSignal: заголовок, текст, ссылка', b && b.headings && b.headings.en === 'Заголовок' && b.contents && b.contents.en === 'Текст' && b.url === DIGEST_URL);
  check('OneSignal: метка замены, иконки, ключ идемпотентности', b && b.web_push_topic === 'news-ru' && b.chrome_web_icon === SITE + '/img/icon-192.png'
    && b.chrome_web_badge === SITE + '/img/badge-72.png' && b.firefox_icon === SITE + '/img/icon-192.png' && b.idempotency_key === msg.idempotencyKey, show(b));
  const fake = (ok, status, json) => () => Promise.resolve({ ok, status, json: () => Promise.resolve(json), text: () => Promise.resolve(JSON.stringify(json)) });
  const results = [];
  const p1 = Promise.resolve().then(() => osMod.send(msg, { appId: 'A', apiKey: 'K', fetch: fake(true, 200, { id: 'n1' }) })).then(x => results.push(['ok', x]), e => results.push(['err', e.message]));
  const p2 = Promise.resolve().then(() => osMod.send(msg, { appId: 'A', apiKey: 'K', fetch: fake(false, 400, { errors: ['bad'] }) })).then(x => results.push(['ok400', x]), e => results.push(['err400', e.message]));
  const p3 = Promise.resolve().then(() => osMod.send(msg, { appId: 'A', apiKey: 'K', fetch: fake(true, 200, { id: '', errors: ['All included players are not subscribed'] }) })).then(x => results.push(['none', x]), e => results.push(['errnone', e.message]));
  const p4 = Promise.resolve().then(() => osMod.send(msg, { appId: 'A', apiKey: 'K', fetch: fake(true, 200, { id: '', errors: ['Something else'] }) })).then(x => results.push(['ok200err', x]), e => results.push(['err200', e.message]));
  module.exports.pending = Promise.all([p1, p2, p3, p4]).then(() => {
    const has = k => results.some(x => x[0] === k);
    check('OneSignal: успех → id', results.some(x => x[0] === 'ok' && x[1] && x[1].id === 'n1'), show(results));
    check('OneSignal: HTTP-ошибка → исключение', has('err400'), show(results));
    check('OneSignal: «нет подписчиков в группе» — не ошибка, 0 получателей', results.some(x => x[0] === 'none' && x[1] && x[1].recipients === 0), show(results));
    check('OneSignal: прочие ошибки в ответе → исключение', has('err200'), show(results));
    check('OneSignal: без sendAfter нет send_after', !('send_after' in b));
    const later = osMod.buildRequest(Object.assign({}, msg, { sendAfter: '2026-12-11 12:37:00 GMT+0000' }), { appId: 'A', apiKey: 'K' }).body;
    check('OneSignal: sendAfter → send_after', later.send_after === '2026-12-11 12:37:00 GMT+0000');
  });
}

// 7. run(): отметка «отправлено», повтор, тест, ошибки
function makeRoot(d) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'push-'));
  fs.mkdirSync(path.join(root, '_src/news/digests'), { recursive: true });
  fs.mkdirSync(path.join(root, 'js'), { recursive: true });
  fs.writeFileSync(path.join(root, 'js/push-config.js'), "window.PUSH_CONFIG = {\n  provider: 'onesignal',\n  appId: 'APP'\n};\n");
  if (d) fs.writeFileSync(path.join(root, '_src/news/digests/2026-10-30_ru.json'), JSON.stringify(d, null, 2));
  return root;
}
const readDigest = root => JSON.parse(fs.readFileSync(path.join(root, '_src/news/digests/2026-10-30_ru.json'), 'utf8'));
function fakeProvider(failOn) {
  const calls = [];
  return { calls, send: msg => { calls.push(msg); return failOn && failOn(msg, calls.length) ? Promise.reject(new Error('сбой')) : Promise.resolve({ id: 'n' + calls.length, recipients: 1 }); } };
}
const runP = o => Promise.resolve().then(() => sendMod.run(o)).catch(e => ({ ok: false, crashed: e.message }));
const D = () => digest({ publications: [pub(1, 'Статья')], terms: terms(12) });

const runs = (async () => {
  check('providerName: из js/push-config.js', tryv(() => sendMod.providerName(makeRoot(null))) === 'onesignal');
  let root = makeRoot(null), pr = fakeProvider();
  let r = await runP({ root, lang: 'ru', date: '2026-10-30', mode: 'all', provider: pr });
  check('нет сводки за день → пропуск без ошибки, ничего не отправлено', r.ok === true && r.skipped === 'no-digest' && pr.calls.length === 0, show(r));

  root = makeRoot(D()); pr = fakeProvider();
  r = await runP({ root, lang: 'ru', date: '2026-10-30', mode: 'all', provider: pr });
  check('рассылка: 6 отправок, ok', r.ok === true && r.sent === 6 && pr.calls.length === 6, show(r));
  check('рассылка: в сводке отметка sent: true', readDigest(root).sent === true);
  check('рассылка: остальные данные сводки не тронуты', readDigest(root).terms.length === 12 && readDigest(root).publications[0].headline === 'Статья');
  pr = fakeProvider();
  r = await runP({ root, lang: 'ru', date: '2026-10-30', mode: 'all', provider: pr });
  check('повторный запуск без «повторить» → ничего не шлёт', r.ok === true && r.skipped === 'already-sent' && pr.calls.length === 0, show(r));
  pr = fakeProvider();
  r = await runP({ root, lang: 'ru', date: '2026-10-30', mode: 'all', resend: true, provider: pr });
  check('«повторить» → шлёт снова (с теми же ключами идемпотентности)', r.ok === true && pr.calls.length === 6 && pr.calls.every(c => c.test === false), show(r));

  root = makeRoot(D()); pr = fakeProvider();
  r = await runP({ root, lang: 'ru', date: '2026-10-30', mode: 'test', provider: pr });
  check('тест: только тестерам, отметку sent не ставит', r.ok === true && pr.calls.length === 6 && pr.calls.every(c => c.test === true && tagOf(c.filters, 'tester') === '=1') && readDigest(root).sent === false, show(r));
  const sentD = Object.assign(D(), { sent: true });
  root = makeRoot(sentD); pr = fakeProvider();
  r = await runP({ root, lang: 'ru', date: '2026-10-30', mode: 'test', provider: pr });
  check('тест разрешён и после реальной отправки', r.ok === true && pr.calls.length === 6);
  const firstKeys = pr.calls.map(c => c.idempotencyKey).join(); pr = fakeProvider();
  r = await runP({ root, lang: 'ru', date: '2026-10-30', mode: 'test', provider: pr });
  check('повторный тест той же сводки уходит с новыми ключами', r.ok === true && pr.calls.length === 6 && pr.calls.map(c => c.idempotencyKey).join() !== firstKeys);

  root = makeRoot(D()); pr = fakeProvider((m, n) => n === 3);
  r = await runP({ root, lang: 'ru', date: '2026-10-30', mode: 'all', provider: pr });
  check('сбой одной отправки → ok: false, причина в errors, остальные группы отправлены', r.ok === false && Array.isArray(r.errors) && r.errors.length === 1 && pr.calls.length === 6, show(r));
  check('сбой → отметка sent не ставится (повтор дошлёт, ключи не дадут дублей)', readDigest(root).sent === false);

  root = makeRoot('{ сломано'); pr = fakeProvider();
  fs.writeFileSync(path.join(root, '_src/news/digests/2026-10-30_ru.json'), '{ сломано');
  r = await runP({ root, lang: 'ru', date: '2026-10-30', mode: 'all', provider: pr });
  check('повреждённая сводка → ошибка, без отправок', r.ok === false && pr.calls.length === 0, show(r));
  r = await runP({ root: makeRoot(D()), lang: 'en', date: '2026-10-30', mode: 'all', provider: fakeProvider() });
  check('неверный язык → ошибка', r.ok === false, show(r));

  // CLI: без ключа реальная отправка падает; режим none ничего не делает
  const cli = path.join(DIR, 'send.js');
  if (fs.existsSync(cli)) {
    const env = Object.assign({}, process.env, { PUSH_ROOT: makeRoot(D()), NEWS_LANG: 'ru', NEWS_DATE: '2026-10-30' });
    delete env.ONESIGNAL_REST_API_KEY;
    const a = spawnSync(process.execPath, [cli], { env: Object.assign({}, env, { PUSH_MODE: 'all' }), encoding: 'utf8' });
    check('CLI: нет ключа → код ошибки и понятное сообщение', a.status === 1 && /ONESIGNAL_REST_API_KEY/.test(a.stderr + a.stdout), a.status + ' ' + a.stderr);
    const n = spawnSync(process.execPath, [cli], { env: Object.assign({}, env, { PUSH_MODE: 'none' }), encoding: 'utf8' });
    check('CLI: режим none → ничего не шлёт, код 0', n.status === 0, n.status + ' ' + n.stderr);
  } else check('CLI: push/send.js существует', false);

  // Тест без даты — последняя сводка языка
  {
    const root = makeRoot(D());
    fs.writeFileSync(path.join(root, '_src/news/digests/2026-10-28_ru.json'), '{}');
    fs.writeFileSync(path.join(root, '_src/news/digests/2026-11-02_thai.json'), '{}');
    check('latestDigestDate: последняя сводка языка', tryv(() => sendMod.latestDigestDate(root, 'ru')) === '2026-10-30' && tryv(() => sendMod.latestDigestDate(root, 'thai')) === '2026-11-02');
    check('latestDigestDate: сводок нет → null', tryv(() => sendMod.latestDigestDate(makeRoot(null), 'ru')) === null);
  }

  // Workflow: расписание и секрет
  const wf = fs.readFileSync(path.resolve(__dirname, '../workflows/news.yml'), 'utf8');
  check('news.yml: расписание ru 16:00 UTC и thai 12:00 UTC', /cron:\s*'0 16 \* \* \*'/.test(wf) && /cron:\s*'0 12 \* \* \*'/.test(wf));
  check('news.yml: ключ из секрета ONESIGNAL_REST_API_KEY, ручной режим отправки и «повторить»', /secrets\.ONESIGNAL_REST_API_KEY/.test(wf) && /send:/.test(wf) && /resend:/.test(wf));
  check('news.yml: перед отправкой ждём, пока страница сводки откроется на сайте', /curl[^\n]*new\//.test(wf));
  check('news.yml: тест без даты берёт последнюю сводку', /latestDigestDate/.test(wf));
  check('news.yml: тест без сводки — красный запуск', /MODE_" = test[\s\S]{0,200}exit 1/.test(wf));
})();

// 9. Напоминания тренажёра (push/remind.js)
const remMod = load('remind.js');
const reminders = (async () => {
  check('модуль push/remind.js загружается', typeof remMod.planReminders === 'function' && typeof remMod.run === 'function', remMod.__error);
  if (typeof remMod.planReminders !== 'function') return;
  const REPO = path.resolve(__dirname, '../..');
  const texts = remMod.langsOf(REPO);
  check('напоминания: тексты ru из данных тренажёра (ui.remind.push)', texts.ru && texts.ru.bell_title === 'Что сейчас?' && texts.ru.study_title, show(texts));
  Object.keys(remMod.PAGES).forEach(lang => {
    const src = path.join(REPO, '_src/publications/html', remMod.PAGES[lang] + '.html');
    check('напоминания: публикация с тренажёром ' + lang + ' существует', fs.existsSync(src) && /data-widget="app"\s+data-app="trainer"/.test(fs.readFileSync(src, 'utf8')));
  });
  const now = Date.UTC(2026, 11, 11, 12, 5);
  const plan = remMod.planReminders(texts, { now, test: false, random: () => 0.5 });
  const study = plan.find(p => p.kind === 'study' && p.lang === 'ru'), bell = plan.find(p => p.kind === 'bell' && p.lang === 'ru');
  const studies = plan.filter(p => p.kind === 'study' && p.lang === 'ru');
  check('напоминания: на час — занятие (прежние метки + части по ≤ 200 условий) и колокольчик для ru', plan.length === Object.keys(texts).length * (studies.length + 1) && studies.length === 1 + remMod.studyChunks(remMod.studyValues('ru', 12), []).length && study && bell, show(plan.map(p => p.kind + (p.part || ''))));
  check('занятие, прежний вид метки: язык, r = час UTC, g < сейчас, без задержки', study && tagOf(study.filters, 'lang') === '=ru' && tagOf(study.filters, 'r') === '=12'
    && tagOf(study.filters, 'g') === '<' + Math.floor(now / 1000) && !study.sendAfter, show(study));
  check('занятие: ведёт на #app-trainer/study публикации, свой топик', study && study.url === SITE + '/publications/trenazher-razlicheniya.html#app-trainer/study' && study.tag === 'trainer-study-ru', study && study.url);
  const parts = studies.filter(p => p.part > 0), seenR = [];
  let okParts = parts.length > 0;
  parts.forEach(p => {
    if (p.filters.length > 200 || p.sendAfter || p.url !== study.url || p.tag !== study.tag) okParts = false;
    branches(p.filters).forEach(b => {
      const r = tagOf(b, 'r');
      if (b.length !== 2 || tagOf(b, 'g') !== '<' + Math.floor(now / 1000) || !r || !remMod.studyHours(r.slice(1)).includes(12)) okParts = false;
      seenR.push(r.slice(1));
    });
  });
  check('занятие, новый вид: в каждой части ≤ 200 условий, ветка «g < сейчас и r = набор часов с 12»', okParts, show(parts.map(p => p.filters.length)));
  check('занятие, новый вид: все наборы часов с 12 (одиночный, пары, тройки) ровно по разу', seenR.length === 277 && new Set(seenR).size === 277 && seenR.includes('ru.12') && seenR.includes('ru.1.6.12') && seenR.includes('ru.12.23'), String(seenR.length));
  check('занятие: метка r разбирается обратно', remMod.studyHours('ru.1.6.12').join() === '1,6,12' && remMod.studyHours('ru.7').join() === '7' && remMod.studyHours('12').length === 0 && remMod.studyHours('ru.1.2.3.4').length === 0);
  check('занятие: ключи частей разные', new Set(studies.map(p => p.idempotencyKey)).size === studies.length);
  const bb = bell ? branches(bell.filters) : [];
  check('колокольчик: ветка на каждое расписание с часом 12', bb.length === remMod.bellValues('ru', 12).length && bb.every(b => b.length === 1 && b[0].key === 'b' && remMod.bellHours(b[0].value).includes(12)), show(bb.length));
  check('колокольчик: случайная минута внутри часа (send_after), ссылка на #app-trainer/bell', bell && bell.sendAfter === '2026-12-11 12:30:00 GMT+0000' && bell.url.endsWith('#app-trainer/bell') && bell.tag === 'trainer-bell-ru', bell && bell.sendAfter);
  const late = remMod.planReminders(texts, { now: Date.UTC(2026, 11, 11, 12, 58), random: () => 0.9 }).find(p => p.kind === 'bell');
  check('колокольчик: запуск опоздал к концу часа — сразу, без задержки', late && !late.sendAfter);
  check('напоминания: ключи одинаковы в пределах часа, разные у часов и видов', remMod.planReminders(texts, { now: now + 20 * 60000, random: () => 0.1 }).map(p => p.idempotencyKey).join() === plan.map(p => p.idempotencyKey).join()
    && remMod.planReminders(texts, { now: now + 3600000 }).every(p => plan.every(q => q.idempotencyKey !== p.idempotencyKey)) && study.idempotencyKey !== bell.idempotencyKey);
  const tp = remMod.planReminders(texts, { now, test: true });
  check('напоминания: тест — tester=1 в каждой ветке, свои ключи', tp.every(p => branches(p.filters).every(b => tagOf(b, 'tester') === '=1')) && tp.every(p => plan.every(q => q.idempotencyKey !== p.idempotencyKey)));
  check('напоминания: фильтры с тестером ≤ 200 условий (колокольчик и все части занятия)', tp.every(p => p.filters.length <= 200), show(tp.map(p => p.filters.length)));
  check('напоминания: час задан вручную', tagOf(remMod.planReminders(texts, { now, hour: 3 })[0].filters, 'r') === '=3');
  const pr = { calls: [], send(m) { this.calls.push(m); return Promise.resolve({ id: 'x', recipients: 1 }); } };
  let r = await remMod.run({ root: REPO, mode: 'all', now, provider: pr });
  const total = plan.length;
  check('run: всем — все части отправлены', r.ok && r.sent === total && pr.calls.length === total, show(r.errors));
  r = await remMod.run({ root: REPO, mode: 'none', provider: pr });
  check('run: режим none — ничего', r.ok && r.skipped === 'mode-none' && pr.calls.length === total);
  r = await remMod.run({ root: REPO, mode: 'all', hour: 25, provider: pr });
  check('run: неверный час — ошибка', !r.ok && pr.calls.length === total);
  const failP = { send: () => Promise.reject(new Error('сбой')) };
  r = await remMod.run({ root: REPO, mode: 'all', now, provider: failP });
  check('run: сбой отправки — ошибка с видом', !r.ok && r.errors.length === total && /study ru: сбой/.test(r.errors[0]), show(r.errors));
  const cli = path.join(DIR, 'remind.js');
  const env = Object.assign({}, process.env); delete env.ONESIGNAL_REST_API_KEY;
  const a = spawnSync(process.execPath, [cli], { env: Object.assign({}, env, { PUSH_MODE: 'all' }), encoding: 'utf8' });
  check('remind CLI: нет ключа → код ошибки', a.status === 1 && /ONESIGNAL_REST_API_KEY/.test(a.stderr + a.stdout), a.status + ' ' + a.stderr);
  const wfp = path.resolve(__dirname, '../workflows/remind.yml');
  const wf = fs.existsSync(wfp) ? fs.readFileSync(wfp, 'utf8') : '';
  check('remind.yml: раз в час, ручной запуск с режимом и часом, секрет', /cron:\s*'\d{1,2} \* \* \* \*'/.test(wf) && /workflow_dispatch/.test(wf) && /mode:/.test(wf) && /hour:/.test(wf) && /secrets\.ONESIGNAL_REST_API_KEY/.test(wf) && /push\/remind\.js/.test(wf));
})();

// 10. Страница: js/push-onesignal.js и js/push.js в песочнице (SDK и браузер подменены)
const vm = require('vm');
const pageTests = (async () => {
  const REPO = path.resolve(__dirname, '../..');
  const tick = () => new Promise(r => setTimeout(r, 0));
  // Поддельный OneSignal: метки, подписка, разрешение
  function fakeOS(o) {
    const st = { tags: Object.assign({}, o.tags || {}), opted: !!o.opted, perm: o.perm !== false, calls: [], listeners: [] };
    st.OS = {
      init: () => Promise.resolve(),
      Notifications: { requestPermission: () => { st.calls.push('perm'); return Promise.resolve(); }, get permission() { return st.perm; } },
      User: {
        PushSubscription: { get optedIn() { return st.opted; }, addEventListener: (n, f) => { st.listeners.push(f); }, removeEventListener: (n, f) => { st.listeners = st.listeners.filter(x => x !== f); }, optIn: () => { st.calls.push('optIn'); st.opted = true; return Promise.resolve(); }, optOut: () => { st.calls.push('optOut'); st.opted = false; return Promise.resolve(); } },
        getTags: () => Promise.resolve(Object.assign({}, st.tags)),
        addTags: t => { st.calls.push('add:' + Object.keys(t).sort().join(',')); Object.assign(st.tags, t); return Promise.resolve(); },
        removeTags: k => { st.calls.push('remove:' + k.join(',')); k.forEach(x => delete st.tags[x]); return Promise.resolve(); }
      }
    };
    return st;
  }
  function provider(o) {
    const st = fakeOS(o);
    const win = { PUSH_CONFIG: { appId: 'A', provider: 'onesignal' }, OneSignalDeferred: [] };
    const doc = { createElement: () => ({}), head: { appendChild: () => { win.OneSignalDeferred.forEach(f => f(st.OS)); } } };
    const store = {};
    vm.runInNewContext(fs.readFileSync(path.join(REPO, 'js/push-onesignal.js'), 'utf8'), { window: win, document: doc, setTimeout: () => 0, Promise, String,
      Notification: { permission: o.browserPerm || 'default' },
      localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } } });
    st.P = win.PushProvider;
    return st;
  }
  let st = provider({ opted: true, tags: { lang: 'ru', c_terms: '1', c_bundles: '0', c_publications: '1', tester: '1' } });
  const s1 = await st.P.status();
  check('страница: старые метки c_* заменяются одной c (термины+публикации = 5)', s1.subscribed && st.tags.c === '5' && !('c_terms' in st.tags) && !('c_bundles' in st.tags) && !('c_publications' in st.tags) && st.tags.tester === '1', show(st.tags));
  st = provider({ opted: true, tags: { lang: 'ru', c: '7' } });
  await st.P.status();
  check('страница: у кого уже метка c — ничего не меняется', st.calls.length === 0, show(st.calls));
  st = provider({ opted: false });
  await st.P.subscribe('ru', { terms: true, bundles: true, publications: false });
  check('страница: подписка пишет lang и c = 3 (без c_*)', st.opted && st.tags.lang === 'ru' && st.tags.c === '3' && Object.keys(st.tags).length === 2, show(st.tags));
  await st.P.setCategories('ru', { terms: false, bundles: false, publications: false });
  check('страница: сводки выключены — c = 0', st.tags.c === '0');
  await st.P.addTags({ b: 'ru.2.4.3' }); await st.P.removeTags(['b']);
  check('страница: addTags / removeTags для приложений', !('b' in st.tags) && st.calls.includes('add:b') && st.calls.includes('remove:b'));
  st = provider({ opted: false, perm: false });
  let denied = null; await st.P.subscribe('ru', ALL).catch(e => { denied = e.message; });
  check('страница: разрешение не дали — ошибка denied, без подписки', denied === 'denied' && !st.opted);
  // Разрешение дано, а SDK сразу после загрузки говорит «не подписан» (iPhone): ждём событие подписки, не спешим с ответом
  st = provider({ opted: false, browserPerm: 'granted', tags: { lang: 'ru', c: '7' } });
  let early = null; const sp = st.P.status().then(r => { early = r; });
  await tick(); await tick();
  check('страница: разрешение есть, «не подписан» — ответ ждёт события подписки', early === null && st.listeners.length === 1);
  st.opted = true; st.listeners.forEach(f => f({ current: { optedIn: true } })); await sp;
  check('страница: событие подписки — «подписан», слушатель снят', early && early.subscribed === true && st.listeners.length === 0, show(early));
  st = provider({ opted: false, browserPerm: 'default' });
  check('страница: разрешения нет — «не подписан» сразу, без ожидания', (await st.P.status()).subscribed === false && st.listeners.length === 0);
  st = provider({ opted: false, browserPerm: 'granted' });
  await st.P.resume('ru', { terms: true, bundles: false, publications: true });
  check('страница: resume — подписка без вопроса о разрешении, метки lang и c на месте', st.opted && !st.calls.includes('perm') && st.calls.includes('optIn') && st.tags.lang === 'ru' && st.tags.c === '5', show(st.calls));
  st = provider({ opted: false, browserPerm: 'denied' });
  let rd = null; await st.P.resume('ru', ALL).catch(e => { rd = e.message; });
  check('страница: resume без разрешения — ошибка, без подписки', rd === 'denied' && !st.opted);

  // js/push.js: подписка для приложений (window.SitePush), шапки нет — колокольчик не рисуется
  // Элемент-заглушка: push.js рисует колокольчик и карточку, проверяем только подписку
  function el() {
    return { setAttribute() {}, getAttribute() { return null; }, appendChild() {}, addEventListener() {}, querySelector() { return null; }, focus() {},
      classList: { toggle() {}, add() {}, remove() {} }, hidden: false, innerHTML: '', title: '' };
  }
  function page(o) {
    const st = fakeOS(o);
    const ls = Object.assign({}, o.ls || {});
    const prov = {
      status: () => Promise.resolve({ subscribed: st.opted }),
      subscribe: (lang, c) => { st.calls.push('subscribe:' + [c.terms, c.bundles, c.publications].map(Number).join('')); st.opted = true; return Promise.resolve(); },
      unsubscribe: () => { st.calls.push('unsubscribe'); st.opted = false; return Promise.resolve(); },
      setCategories: (lang, c) => { st.calls.push('cats:' + [c.terms, c.bundles, c.publications].map(Number).join('')); return Promise.resolve(); },
      addTags: t => { st.calls.push('add:' + Object.keys(t).sort().join(',')); Object.assign(st.tags, t); return Promise.resolve(); },
      removeTags: k => { st.calls.push('remove:' + k.join(',')); k.forEach(x => delete st.tags[x]); return Promise.resolve(); },
      resume: (lang, c) => { st.calls.push('resume:' + [c.terms, c.bundles, c.publications].map(Number).join('')); st.opted = true; return Promise.resolve(); }
    };
    const win = { PUSH_CONFIG: { provider: 'onesignal' }, PushProvider: prov, PushManager: function () {}, Notification: { permission: o.perm || 'default' },
      matchMedia: () => ({ matches: false }) };
    const ctx = { window: win, navigator: { userAgent: 'Mozilla/5.0 (X11; Linux)', serviceWorker: {}, platform: 'Linux', maxTouchPoints: 0 },
      Notification: win.Notification, PushManager: win.PushManager, location: { search: '' }, Promise, JSON, Array, String, setTimeout,
      document: { documentElement: { getAttribute: () => 'ru' }, querySelector: q => (q === '.site-header' ? el() : null), createElement: el, addEventListener: () => {}, contains: () => false },
      localStorage: { getItem: k => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } } };
    vm.runInNewContext(fs.readFileSync(path.join(REPO, 'js/push.js'), 'utf8'), ctx);
    return { st, ls, SP: win.SitePush, state: () => JSON.parse(ls['push-state'] || 'null') };
  }
  let pg = page({ opted: false });
  check('push.js: window.SitePush для приложений', pg.SP && pg.SP.supported === true && typeof pg.SP.keep === 'function' && typeof pg.SP.release === 'function');
  await pg.SP.keep('trainer', { r: '12', g: '0' });
  check('SitePush.keep без подписки: подписывает со сводками выключенными (c = 0), пишет метки, помнит «trainer»', pg.st.calls.join() === 'subscribe:000,add:g,r' && pg.state().keep.join() === 'trainer' && pg.state().subscribed === false, pg.st.calls.join());
  await pg.SP.release('trainer', ['b', 'r', 'g']);
  check('SitePush.release: метки убраны; сводок нет — браузер отписан', pg.st.calls.slice(2).join() === 'remove:b,r,g,unsubscribe' && pg.state().keep.length === 0 && !pg.st.opted, pg.st.calls.join());
  pg = page({ opted: true, ls: { 'push-state': JSON.stringify({ subscribed: true, cats: { terms: true, bundles: false, publications: true } }) } });
  await tick();
  await pg.SP.keep('trainer', { b: 'ru.2.4.3' });
  check('SitePush.keep при подписке на сводки: разрешение не спрашивает, только метки', pg.st.calls.filter(c => /^subscribe/.test(c)).length === 0 && pg.st.calls.includes('add:b'), pg.st.calls.join());
  await pg.SP.release('trainer', ['b']);
  check('SitePush.release при подписке на сводки: подписка остаётся', !pg.st.calls.includes('unsubscribe') && pg.st.opted, pg.st.calls.join());
  pg = page({ opted: false, ls: { 'push-state': JSON.stringify({ subscribed: false, cats: { terms: true, bundles: true, publications: true }, keep: ['trainer'] }) } });
  await tick(); await tick();
  check('push.js: подписку отозвали в браузере — «trainer» забывается', pg.state().keep.length === 0, show(pg.state()));
  pg = page({ opted: false, perm: 'granted', ls: { 'push-state': JSON.stringify({ subscribed: false, cats: { terms: true, bundles: true, publications: true }, keep: ['trainer'] }) } });
  await tick(); await tick();
  check('push.js: разрешение есть, а подписка потерялась (iPhone) — подписка восстанавливается, «trainer» помнится', pg.state().keep.join() === 'trainer' && pg.st.calls.includes('resume:000') && pg.st.opted, pg.st.calls.join() + ' ' + show(pg.state()));
  pg = page({ opted: false, perm: 'granted', ls: { 'push-state': JSON.stringify({ subscribed: true, cats: { terms: true, bundles: false, publications: true } }) } });
  await tick(); await tick();
  check('push.js: подписка на сводки потерялась при разрешении — восстанавливается с теми же галочками', pg.state().subscribed === true && pg.st.calls.includes('resume:101'), pg.st.calls.join());
  check('SitePush.granted(): разрешение видно приложению', pg.SP.granted() === true);
  pg = page({ opted: false, perm: 'denied' });
  check('SitePush.denied(): запрет в браузере виден приложению', pg.SP.denied() === true);
  const src = fs.readFileSync(path.join(REPO, 'js/push.js'), 'utf8');
  check('push.js: «Отключить» при напоминаниях — только сводки (c = 0), а не отписка', /keepOn \? p\.setCategories\(LANG, NONE\) : p\.unsubscribe\(\)/.test(src) && src.includes('disabledKeep'));
})();

Promise.all([runs, module.exports.pending, reminders, pageTests]).catch(e => { failed++; console.error('ПРОВАЛ: тесты упали — ' + e.message); }).then(() => {
  console.log(failed ? 'ПРОВАЛЕНО: ' + failed + ', пройдено: ' + passed : 'ВСЕ ТЕСТЫ ПРОЙДЕНЫ: ' + passed);
  process.exitCode = failed ? 1 : 0;
});
