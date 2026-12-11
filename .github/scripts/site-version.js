// Общие правила версии сайта для set-version.js и test-version.js.
'use strict';
const fs = require('fs');
const path = require('path');
const { toThaiNumerals } = require('../../js/thai-numerals.js');

const ROOT = path.join(__dirname, '..', '..');
const RU = 'Версия веб-приложения: ';
const TH = 'เวอร์ชันเว็บแอปพลิเคชัน: ';
const VERSION_RE = /^\d+\.\d+\.\d+$/;
// Подвал: русская строка с арабскими цифрами, тайская — с тайскими
const RU_RE = /Версия веб-приложения: [0-9.]+?\.(?=\s|<|$)/g;
const TH_RE = /เวอร์ชันเว็บแอปพลิเคชัน: [0-9๐-๙.]+?\.(?=\s|<|$)/g;
const SKIP = new Set(['.git', 'node_modules', '_preview', 'docs']);

// Все .html сайта и шаблонов (без служебных папок)
function htmlFiles(dir, out) {
  out = out || [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) htmlFiles(p, out);
    else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}
const ruLine = v => RU + v + '.';
const thLine = v => TH + toThaiNumerals(v) + '.';

module.exports = { ROOT, RU_RE, TH_RE, VERSION_RE, htmlFiles, ruLine, thLine };
