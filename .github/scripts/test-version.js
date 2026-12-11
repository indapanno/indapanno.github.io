#!/usr/bin/env node
// Версия сайта в подвале всех страниц и шаблонов совпадает с SITE_VERSION из site-config.js.
// Запуск: node .github/scripts/test-version.js
'use strict';
const fs = require('fs');
const path = require('path');
const V = require('./site-version.js');
const { SITE_VERSION } = require('./site-config.js');

let failed = 0, pages = 0;
const fail = m => { failed++; if (failed <= 20) console.log('ПРОВАЛ: ' + m); };
if (!V.VERSION_RE.test(SITE_VERSION || '')) fail('SITE_VERSION в site-config.js — вида 1.2.0');
const ru = V.ruLine(SITE_VERSION), th = V.thLine(SITE_VERSION);
for (const f of V.htmlFiles(V.ROOT)) {
  const s = fs.readFileSync(f, 'utf8');
  const rel = path.relative(V.ROOT, f);
  const found = (s.match(V.RU_RE) || []).concat(s.match(V.TH_RE) || []);
  if (!found.length) continue;
  pages++;
  found.forEach(x => { if (x !== ru && x !== th) fail(rel + ': «' + x + '», а нужна версия ' + SITE_VERSION + ' (node .github/scripts/set-version.js ' + SITE_VERSION + ')'); });
}
if (pages < 20) fail('страниц с версией в подвале подозрительно мало: ' + pages);
console.log(failed ? 'ПРОВАЛЕНО: ' + failed : 'ВЕРСИЯ ' + SITE_VERSION + ' НА ВСЕХ СТРАНИЦАХ: ' + pages);
process.exit(failed ? 1 : 0);
