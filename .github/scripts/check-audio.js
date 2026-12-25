// Звук встроенных записей лежит в отдельных репозиториях audio, audio-2 … (сайт 1.13.0).
// Проверяет, что каждый файл из данных плеера там есть: у каждого репозитория — список index.json
// (делает make-index.js в самом репозитории со звуком). Запуск:
//   node .github/scripts/check-audio.js                 — по живому сайту (так в сборке)
//   node .github/scripts/check-audio.js --local <папка>  — по папкам на диске: <папка>/audio, <папка>/audio-2 …
'use strict';
const fs = require('fs');
const path = require('path');
const SITE = 'https://indapanno.github.io';
const DIR = path.join(__dirname, '..', '..', 'publications', 'apps', 'player');
const RE = /^@(audio(?:-[1-9][0-9]{0,2})?)\/(.+)$/;
const MAX = 1024 * 1024;

function records() {
  const out = [];
  fs.readdirSync(DIR).filter(f => /^data_[a-z]+\.json$/.test(f)).forEach(f => {
    JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')).prayers.forEach(p => out.push({
      id: p.id, phrases: p.phrases || JSON.parse(fs.readFileSync(path.join(DIR, p.phrases_file), 'utf8')).phrases
    }));
  });
  return out;
}
const reposOf = recs => Array.from(new Set([].concat(...recs.map(r => r.phrases.map(p => (String(p.audio).match(RE) || [])[1])).filter(Boolean)))).filter(Boolean);

// recs — записи, indexes — { 'audio': { files: { 'запись/1.mp3': размер } } | null }
function problems(recs, indexes) {
  const out = [], down = new Set();
  recs.forEach(r => r.phrases.forEach(p => {
    const m = String(p.audio).match(RE);
    if (!m) return;
    const ix = indexes[m[1]];
    if (!ix || !ix.files) { if (!down.has(m[1])) out.push('репозиторий «' + m[1] + '»: список index.json не получен'); down.add(m[1]); return; }
    const size = ix.files[m[2]];
    if (!size) out.push('нет файла ' + m[1] + '/' + m[2]);
    else if (size > MAX) out.push('файл больше 1 МБ: ' + m[1] + '/' + m[2]);
  }));
  return out;
}

async function load(repo, local) {
  if (local) { try { return JSON.parse(fs.readFileSync(path.join(local, repo, 'index.json'), 'utf8')); } catch (e) { return null; } }
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(SITE + '/' + repo + '/index.json?t=' + Date.now());
      if (r.ok) return await r.json();
    } catch (e) { /* повтор */ }
    await new Promise(res => setTimeout(res, 3000 * (i + 1)));
  }
  return null;
}

module.exports = { problems, reposOf, records };
if (require.main === module) (async () => {
  const k = process.argv.indexOf('--local'), local = k > 0 ? process.argv[k + 1] : null;
  const recs = records(), idx = {};
  for (const r of reposOf(recs)) idx[r] = await load(r, local);
  const bad = problems(recs, idx);
  bad.slice(0, 20).forEach(x => console.log('ПРОВАЛ: ' + x));
  const n = recs.reduce((a, r) => a + r.phrases.length, 0);
  console.log(bad.length ? 'ЗВУК: ошибок ' + bad.length : 'ЗВУК НА МЕСТЕ: файлов ' + n + ', репозитории: ' + Object.keys(idx).join(', '));
  process.exit(bad.length ? 1 : 0);
})();
