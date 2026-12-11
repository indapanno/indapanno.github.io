#!/usr/bin/env node
// Новая версия сайта: node .github/scripts/set-version.js 1.2.0
// Пишет SITE_VERSION в site-config.js и строку версии в подвал всех страниц и шаблонов (русские и тайские).
'use strict';
const fs = require('fs');
const path = require('path');
const V = require('./site-version.js');

const ver = process.argv[2];
if (!V.VERSION_RE.test(ver || '')) { console.error('Нужна версия вида 1.2.0'); process.exit(1); }
const cfgFile = path.join(__dirname, 'site-config.js');
const cfg = fs.readFileSync(cfgFile, 'utf8');
const next = cfg.replace(/const SITE_VERSION = '[^']*';/, "const SITE_VERSION = '" + ver + "';");
if (next === cfg && !cfg.includes("const SITE_VERSION = '" + ver + "';")) { console.error('В site-config.js нет SITE_VERSION'); process.exit(1); }
fs.writeFileSync(cfgFile, next);
let files = 0;
for (const f of V.htmlFiles(V.ROOT)) {
  const s = fs.readFileSync(f, 'utf8');
  const t = s.replace(V.RU_RE, V.ruLine(ver)).replace(V.TH_RE, V.thLine(ver));
  if (t !== s) { fs.writeFileSync(f, t); files++; }
}
console.log('Версия сайта ' + ver + ': site-config.js и ' + files + ' страниц и шаблонов');
