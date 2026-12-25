// Обложки по сезонам (общая возможность сайта, сайт 1.12.0).
// Файлы в publications/covers рядом с основной обложкой «имя.jpg»:
//   «имя-spring.jpg», «имя-summer.jpg», «имя-autumn.jpg» — весна, лето, осень;
//   тёмные версии — «имя-spring-dark.jpg» и т. д. (как «имя-dark.jpg» у основной).
// Основная обложка — зимняя и запасная: сезон без своего файла показывает её.
// Месяцы — по погоде средней полосы России: зима — декабрь–март, весна — апрель–май,
// лето — июнь–август, осень — сентябрь–ноябрь. Сборка ставит обложку сезона по Москве
// (её же берут og:image и разметка статьи), а js/season-cover.js в браузере меняет её
// по месяцу на устройстве читателя, если сезон там другой.
'use strict';
const fs = require('fs');
const path = require('path');

const SEASONS = ['winter', 'spring', 'summer', 'autumn'];
const EXTRA = ['spring', 'summer', 'autumn'];
const SEASON_NAME = { winter: 'зима', spring: 'весна', summer: 'лето', autumn: 'осень' };

// Месяц 1–12 → сезон. Те же месяцы — в js/season-cover.js (тест сверяет)
function seasonOfMonth(m) {
  return m === 12 || m <= 3 ? 'winter' : m <= 5 ? 'spring' : m <= 8 ? 'summer' : 'autumn';
}

// Сезон на дату по Москве (UTC+3, без перехода на летнее время).
// Дата: аргумент (Date или «ГГГГ-ММ-ДД»), иначе переменная PUB_DATE, иначе сейчас.
function seasonAt(date) {
  let d = date || process.env.PUB_DATE || new Date();
  if (typeof d === 'string') {
    const m = d.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) throw new Error('дата для сезона обложек: ожидается ГГГГ-ММ-ДД, получено «' + d + '»');
    return seasonOfMonth(Number(m[2]));
  }
  return seasonOfMonth(new Date(d.getTime() + 3 * 3600 * 1000).getUTCMonth() + 1);
}

// Имя файла сезона: «имя.jpg», зима, тёмная → «имя-dark.jpg»; весна, тёмная → «имя-spring-dark.jpg»
function fileFor(name, season, dark) {
  const tail = (season === 'winter' ? '' : '-' + season) + (dark ? '-dark' : '');
  return name.replace(/(\.[A-Za-z]+)$/, tail + '$1');
}

// Имя само сезонное или тёмное — у такого файла своих сезонов нет
const isVariant = name => /-(spring|summer|autumn|dark)(-dark)?\.[A-Za-z]+$/.test(name);

// Набор по наличию файлов (без проверки размеров — её делает сборка публикаций).
// { winter: {light, dark|null}, spring: {...}, ... } — только сезоны, у которых есть файл
// (и тёмный, если у основной обложки он есть).
function variants(coversDir, name, darkName) {
  const set = { winter: { light: name, dark: darkName || null } };
  if (!name || isVariant(name)) return set;
  EXTRA.forEach(s => {
    const light = fileFor(name, s, false), dark = fileFor(name, s, true);
    if (!fs.existsSync(path.join(coversDir, light))) return;
    if (darkName && !fs.existsSync(path.join(coversDir, dark))) return;
    set[s] = { light, dark: darkName ? dark : null };
  });
  return set;
}

const esc = v => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Текущая пара файлов набора на сезон (сезона нет — основная)
const current = (set, season) => set[season] || set.winter;

// <img> обложки: одна картинка или пара «светлая + тёмная». При нескольких сезонах у каждой
// картинки data-seasons — адреса по сезонам для js/season-cover.js. toPath — имя → адрес.
function imgs(set, season, attrs, toPath) {
  const cur = current(set, season);
  const keys = SEASONS.filter(s => set[s]);
  const ds = which => keys.length > 1
    ? ' data-seasons="' + esc(JSON.stringify(keys.reduce((o, s) => { o[s] = toPath(set[s][which]); return o; }, {}))) + '"' : '';
  if (!cur.dark) return '<img src="' + esc(toPath(cur.light)) + '"' + ds('light') + attrs + '>';
  return '<img class="pub-img-light" src="' + esc(toPath(cur.light)) + '"' + ds('light') + attrs + '>'
    + '<img class="pub-img-dark" src="' + esc(toPath(cur.dark)) + '"' + ds('dark') + attrs + '>';
}

// Скрипт смены обложки в браузере — на страницах, где есть сезонные обложки
const SCRIPT = '<script src="/js/season-cover.js"></script>';
const withScript = html => (html.indexOf(' data-seasons="') >= 0 ? html + SCRIPT : html);

module.exports = { SEASONS, EXTRA, SEASON_NAME, seasonOfMonth, seasonAt, fileFor, isVariant, variants, current, imgs, SCRIPT, withScript };
