#!/usr/bin/env node
// Тесты плеера молитв (ТЗ: claude/TZ_player.md): мотор из app.js (порядок шагов, подписи) и данные (check.js, аудиофайлы).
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
  document: {}, Date, Math, JSON, Object, Array, String, Number, isFinite, setTimeout, clearTimeout, setInterval, clearInterval
});
check('app.js регистрирует player с mount', def && typeof def.mount === 'function');
const E = def && def.engine;
check('app.js отдаёт мотор для тестов', !!E);
if (!E) { console.log('ПРОВАЛЕНО: ' + failed); process.exit(1); }

// --- Порядок шагов: попарная связка, вся молитва в конце ---
const ids = n => E.units(n).map(u => u.id).join(' ');
check('порядок шагов для 7 предложений', ids(7) === 'p1 p2 j1-2 p3 j2-3 p4 j3-4 p5 j4-5 p6 j5-6 p7 j6-7 w1-7', ids(7));
check('шагов для 7 предложений — 14', E.units(7).length === 14);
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
data.prayers.forEach(p => p.phrases.forEach(f => {
  const file = path.join(DIR, f.audio);
  check('аудио есть: ' + f.audio, fs.existsSync(file));
  if (fs.existsSync(file)) check('аудио не больше 1 МБ: ' + f.audio, fs.statSync(file).size <= 1024 * 1024);
}));

// --- check.js ловит ошибки ---
const bad = JSON.parse(JSON.stringify(data));
bad.prayers[0].phrases[0].audio = '../x.mp3';
delete bad.prayers[0].phrases[1].pali_phonetic_cyrillic;
delete bad.ui.today.title;
const bp = checkData(bad, { lang: 'ru' });
check('check.js: плохой путь аудио', bp.some(x => x.includes('audio')));
check('check.js: нет транскрипции', bp.some(x => x.includes('pali_phonetic_cyrillic')));
check('check.js: нет строки интерфейса', bp.some(x => x.includes('ui.today.title')));

// --- Подписи ---
const ui = data.ui;
const u7 = E.units(7);
check('подпись предложения', E.unitLabel(ui, u7[0], 'cap') === 'Предложение 1');
check('подпись связки в винительном', E.unitLabel(ui, u7[2], 'acc') === 'связку 1–2');
check('подпись всей молитвы', E.unitLabel(ui, u7[13], 'cap') === 'Вся молитва');
check('формы числительных', E.plural(1, ui.time.min) === 'минута' && E.plural(3, ui.time.min) === 'минуты' && E.plural(15, ui.time.min) === 'минут' && E.plural(21, ui.time.min) === 'минута');

console.log(failed ? 'ПРОВАЛЕНО: ' + failed + ' из ' + (passed + failed) : 'ВСЕ ТЕСТЫ ПРОЙДЕНЫ: ' + passed);
process.exit(failed ? 1 : 0);
