'use strict';
// Даты исходников по истории git: <lastmod> в картах сайта и даты статей (разметка Article).
// Берётся дата коммита (%ct), в котором файл менялся: первая — публикация, последняя — изменение.
// Нужна полная история: в workflows checkout с fetch-depth: 0. Нет git, файла нет в истории
// или он ещё не закоммичен — даты нет, и lastmod / даты в разметке просто не пишутся
// (так работают тесты во временных папках: их вывод не меняется).
const { execFileSync } = require('child_process');
const path = require('path');

const iso = sec => new Date(sec * 1000).toISOString().replace(/\.\d{3}Z$/, '+00:00');

// dir — любая папка внутри репозитория; dirs — абсолютные пути папок/файлов, по которым смотреть историю.
// Возвращает { get(absFile) -> { first, last } | null (секунды), latest(files) -> ISO | null, first(file) -> ISO | null, last(file) -> ISO | null }
function gitDates(dir, dirs) {
  const map = new Map();
  try {
    const opt = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 };
    const top = execFileSync('git', ['-C', dir, 'rev-parse', '--show-toplevel'], opt).trim();
    const specs = dirs.map(d => path.relative(top, d)).filter(r => r && !r.startsWith('..') && !path.isAbsolute(r));
    if (specs.length) {
      const out = execFileSync('git', ['-C', top, 'log', '--format=%x01%ct', '--name-only', '--no-renames', '--', ...specs], opt);
      let t = null;
      out.split('\n').forEach(line => {
        if (line.startsWith('\x01')) { t = Number(line.slice(1)); return; }
        const f = line.trim();
        if (!f || !t) return;
        const abs = path.join(top, f);
        const cur = map.get(abs);
        if (!cur) map.set(abs, { first: t, last: t }); // git log идёт от новых к старым
        else cur.first = t;
      });
    }
  } catch (e) { /* нет git или истории — без дат */ }
  const get = f => map.get(path.resolve(f)) || null;
  return {
    get,
    first: f => { const d = get(f); return d ? iso(d.first) : null; },
    last: f => { const d = get(f); return d ? iso(d.last) : null; },
    latest: files => {
      let m = 0;
      files.forEach(f => { const d = get(f); if (d && d.last > m) m = d.last; });
      return m ? iso(m) : null;
    }
  };
}

module.exports = { gitDates, iso };
