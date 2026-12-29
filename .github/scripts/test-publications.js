'use strict';
// Автотесты build-publications.js: запуск `node .github/scripts/test-publications.js`.
// Каждый тест строит свежую временную папку с поддельными терминами, обложками и файлами публикаций;
// реальные файлы репозитория не меняются.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { build } = require('./build-publications.js');

const REPO = path.resolve(__dirname, '../..');
const REAL_TPL = path.join(REPO, '_src/publications/template');
let passed = 0, failed = 0;

// Коммит во временной папке с заданной датой (секунды, UTC) — для проверок дат по истории git
const { execFileSync } = require('child_process');
function gitAt(dir, sec, init) {
  const stamp = '@' + sec + ' +0000';
  const env = Object.assign({}, process.env, { GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp });
  const g = a => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false'].concat(a), { cwd: dir, env, stdio: 'pipe' });
  if (init) g(['init', '-q']);
  g(['add', '-A']); g(['commit', '-q', '-m', 'test ' + sec]);
}
const SEC = iso => Date.parse(iso) / 1000;            // '2026-01-01T00:00:00Z' → секунды
const ISO = iso => iso.replace('Z', '+00:00');        // как пишет git-dates.js
const lastmodOf = (sm, url) => { const u = sm.split('<url>').find(c => c.includes('<loc>' + url + '</loc>')); if (!u) return undefined; const m = u.match(/<lastmod>([^<]*)<\/lastmod>/); return m ? m[1] : null; };
const D1 = '2026-01-01T00:00:00Z', D2 = '2026-02-01T00:00:00Z', D3 = '2026-03-01T00:00:00Z', D4 = '2026-04-01T00:00:00Z', D5 = '2026-05-01T00:00:00Z';

function check(name, cond, extra) {
  if (cond) passed++; else { failed++; console.error('ПРОВАЛ: ' + name + (extra ? ' — ' + extra : '')); }
}

// Минимальные «картинки»: достаточно сигнатуры и размеров
function png(w, h, pad) {
  const b = Buffer.alloc(24 + (pad || 0));
  Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
function jpg(w, h) {
  const b = Buffer.alloc(40);
  Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00, 0xFF, 0xC0, 0x00, 0x11, 0x08]).copy(b, 0);
  b.writeUInt16BE(h, 13); b.writeUInt16BE(w, 15);
  return b;
}

// Поддельное превью: пишет в dst метку «thumb:<имя исходника>:<ширина>», считает вызовы
let thumbCalls = 0;
const readSafe = f => fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
const copySafe = (a, b) => { if (fs.existsSync(a)) fs.copyFileSync(a, b); };
function fakeThumb(src, dst, w) { thumbCalls++; fs.writeFileSync(dst, 'thumb:' + path.basename(src) + ':' + w); return true; }

// files = { json: {имя: объект|строка}, html: {имя: строка}, covers: {имя: Buffer}, gallery: {имя: Buffer}, thumbnailer }
function makeEnv(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pubs-'));
  const termsDir = path.join(root, 'site'), pubDir = path.join(termsDir, 'publications');
  const srcDir = path.join(termsDir, '_src/publications');
  ['json', '_src/publications/json', '_src/publications/html', 'publications/covers', 'publications/gallery', '_src/publications/template']
    .forEach(d => fs.mkdirSync(path.join(termsDir, d), { recursive: true }));
  for (let i = 1; i <= 3; i++) ['ru', 'thai'].forEach(l => fs.writeFileSync(path.join(termsDir, 'json', 't' + i + '_' + l + '.json'), '{}'));
  fs.writeFileSync(path.join(termsDir, 'json', 'onlyru_ru.json'), '{}');
  Object.keys(files.terms || {}).forEach(f => fs.writeFileSync(path.join(termsDir, 'json', f), JSON.stringify(files.terms[f])));
  ['ru', 'thai'].forEach(l => fs.copyFileSync(path.join(REAL_TPL, '_layout_' + l + '.html'), path.join(srcDir, 'template', '_layout_' + l + '.html')));
  const wr = (dir, set) => Object.keys(set || {}).forEach(f => fs.writeFileSync(path.join(dir === 'covers' ? pubDir : srcDir, dir, f),
    typeof set[f] === 'string' || Buffer.isBuffer(set[f]) ? set[f] : JSON.stringify(set[f])));
  wr('json', files.json); wr('html', files.html); wr('covers', files.covers);
  Object.keys(files.gallery || {}).forEach(f => fs.writeFileSync(path.join(pubDir, 'gallery', f), files.gallery[f]));
  Object.keys(files.apps || {}).forEach(n => {
    fs.mkdirSync(path.join(pubDir, 'apps', n), { recursive: true });
    Object.keys(files.apps[n]).forEach(f => { const v = files.apps[n][f]; fs.writeFileSync(path.join(pubDir, 'apps', n, f), typeof v === 'string' ? v : JSON.stringify(v)); });
  });
  if (files.stalePage) fs.writeFileSync(path.join(pubDir, 'stale.html'), 'old');
  if (files.before) files.before(pubDir);
  // thumbnailer: функция (src, dst, w) => делает превью; false — инструмента нет; по умолчанию — поддельный, пишет метку
  const thumbnailer = files.thumbnailer === undefined ? fakeThumb : files.thumbnailer;
  const res = build({ termsDir, pubDir, thumbnailer, date: files.date });
  res.pubDir = pubDir;
  res.has = f => fs.existsSync(path.join(pubDir, f));
  res.read = f => fs.existsSync(path.join(pubDir, f)) ? fs.readFileSync(path.join(pubDir, f), 'utf8') : ''; // нет файла → пустая строка: тест краснеет, а не падает
  res.sitemap = fs.readFileSync(path.join(termsDir, 'sitemap_publications.xml'), 'utf8');
  res.codes = res.errors.map(e => e.code).sort((a, b) => a - b);
  return res;
}

const BODY = '<p>' + 'Достаточно длинный абзац текста для статьи. '.repeat(10) + '</p>';
const BODY_TH = '<p>' + 'ข้อความทดสอบสำหรับบทความที่ยาวพอสมควร '.repeat(12) + '</p>';
const tile = (o) => Object.assign({ cover: 'c1.png', headline: 'Заголовок статьи', lead: 'Короткий лид статьи.', html: 'a-one.html' }, o);
const tileTh = (o) => Object.assign({ cover: 'c1.png', headline: 'หัวข้อบทความ', lead: 'คำโปรยสั้น ๆ ของบทความ', html: 'b-one.html' }, o);
const cov = () => ({ 'c1.png': png(1200, 630) });
const one = (html, extra) => makeEnv(Object.assign({ json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': html }, covers: cov() }, extra || {}));
const count = (s, sub) => s.split(sub).length - 1;

// 1. Валидная публикация ru
{
  const r = one(BODY);
  check('валидная: без ошибок и предупреждений', r.errors.length === 0 && r.warnings.length === 0, JSON.stringify(r.errors.concat(r.warnings)));
  check('валидная: страницы', r.has('index.html') && r.has('publications_thai.html') && r.has('a-one.html'));
  check('заглушка publications_ru.html ведёт на /publications/', r.has('publications_ru.html') && r.read('publications_ru.html').includes('<link rel="canonical" href="https://indapanno.github.io/publications/">') && r.read('publications_ru.html').includes('http-equiv="refresh"') && !r.read('publications_ru.html').includes('noindex') && !r.pages.includes('publications_ru.html') && !r.sitemap.includes('publications_ru'));
  const a = r.read('a-one.html');
  check('статья: единственный h1 из headline', count(a, '<h1') === 1 && a.includes('<h1 id="page-title">Заголовок статьи</h1>'));
  check('статья: canonical, og:image, description', a.includes('<link rel="canonical" href="https://indapanno.github.io/publications/a-one.html">')
    && a.includes('<meta property="og:image" content="https://indapanno.github.io/publications/covers/c1.png">')
    && a.includes('<meta name="description" content="Короткий лид статьи.">') && a.includes('<meta property="og:type" content="article">'));
  check('статья: без hreflang и noindex', !a.includes('hreflang') && !a.includes('noindex'));
  check('статья: пути к общим файлам', a.includes('href="/css/style.css"') && a.includes('href="/css/publications.css"') && a.includes('src="/js/lang.js"') && !a.includes('../'));
  check('статья: крошки', a.includes('<a href="/">Навигатор по терминам</a><span class="sep">/</span><a href="/publications/">Публикации</a><span class="sep">/</span><span class="current">Заголовок статьи</span>'));
  check('статья: нет ссылки «назад» внизу', !a.includes('К публикациям'));
  check('статья: без времени чтения', !a.includes('Время чтения') && !a.includes('pub-meta'));
  const l = r.read('index.html');
  check('список ru: плитка со ссылкой, обложкой и лидом', l.includes('href="/publications/a-one.html"') && l.includes('src="/publications/covers/c1.png"') && l.includes('Короткий лид статьи.'));
  check('список ru: призыв «Читать далее» в плитке', count(l, '<span class="pub-tile-more">Читать далее</span>') === 1);
  check('список ru: canonical и description, без noindex', l.includes('rel="canonical"') && l.includes('name="description"') && !l.includes('noindex'));
  check('список: нет блока вводного текста', !l.includes('header-intro'));
  const t = r.read('publications_thai.html');
  check('пустой язык: сообщение, noindex, без canonical', t.includes('ยังไม่มีบทความ') && t.includes('noindex') && !t.includes('canonical'));
  check('sitemap: статья и список ru, без пустого thai', r.sitemap.includes('/publications/a-one.html') && r.sitemap.includes('<loc>https://indapanno.github.io/publications/</loc>') && !r.sitemap.includes('publications_ru') && !r.sitemap.includes('publications_thai'));
  check('нет незаполненных меток', r.pages.every(f => !/\{\{[A-Z0-9]+\}\}/.test(r.read(f))));
}

// 2. Порядок и пагинация: 11 публикаций, новая первая
{
  const json = {}, html = {};
  for (let i = 1; i <= 11; i++) { json['publication_' + i + '_ru.json'] = tile({ headline: 'Статья номер ' + i, html: 'art-' + i + '.html' }); html['art-' + i + '.html'] = BODY; }
  const r = makeEnv({ json, html, covers: cov() });
  const p1 = r.read('index.html'), p2 = r.read('publications_ru_2.html');
  check('11 публикаций: две страницы списка', r.has('publications_ru_2.html') && !r.has('publications_ru_3.html'));
  check('10 плиток на первой, 1 на второй', count(p1, 'class="pub-tile"') === 10 && count(p2, 'class="pub-tile"') === 1);
  check('новая сверху', p1.indexOf('Статья номер 11') < p1.indexOf('Статья номер 10') && p1.indexOf('Статья номер 10') < p1.indexOf('Статья номер 2'));
  check('на второй странице самая старая', p2.includes('Статья номер 1<'));
  check('пагинация и prev/next', p1.includes('class="pagination"') && p1.includes('rel="next"') && !p1.includes('rel="prev"') && p2.includes('rel="prev"') && !p2.includes('rel="next"'));
  check('вторая страница: canonical на себя', p2.includes('/publications/publications_ru_2.html">') && p2.includes('— страница 2'));
  check('sitemap: обе страницы списка и 11 статей', r.sitemap.includes('publications_ru_2.html') && count(r.sitemap, '<loc>') === 13);
}

// 3. Ошибки JSON и файлов: плитка не создаётся
{
  const bad = (name, files, code, noPage) => {
    const r = makeEnv(files);
    check(name + ': код ' + code, r.codes.includes(code), JSON.stringify(r.codes));
    check(name + ': страница не создана', !r.has(noPage || 'a-one.html'));
    return r;
  };
  const base = (j, extra) => Object.assign({ json: { 'publication_1_ru.json': j }, html: { 'a-one.html': BODY }, covers: cov() }, extra || {});
  bad('1 имя JSON', { json: { 'pub_1.json': tile() }, html: { 'a-one.html': BODY }, covers: cov() }, 1);
  bad('2 невалидный JSON', base('{"cover": '), 2);
  bad('3 нет ключа', base({ cover: 'c1.png', headline: 'Заголовок', lead: 'Лид' }), 3);
  bad('3 лишний ключ', base(tile({ date: '2026' })), 3);
  bad('4 пустое значение', base(tile({ lead: '  ' })), 4);
  bad('5 путь в cover', base(tile({ cover: 'sub/c1.png' })), 5);
  bad('5 имя статьи с подчёркиванием', base(tile({ html: 'publications_ru.html' })), 5);
  bad('5 имя статьи с заглавными', base(tile({ html: 'Art.html' })), 5);
  bad('15 имя статьи index', { json: { 'publication_1_ru.json': tile({ html: 'index.html' }) }, html: { 'index.html': BODY }, covers: cov() }, 15, 'x-never.html');
  bad('6 нет обложки', base(tile({ cover: 'nope.png' })), 6);
  bad('7 нет статьи', base(tile({ html: 'missing.html' })), 7);
  bad('8 обложка не картинка', base(tile(), { covers: { 'c1.png': Buffer.from('это не картинка, просто текст в файле') } }), 8);
  bad('8 обложка gif', base(tile({ cover: 'c1.gif' }), { covers: { 'c1.gif': Buffer.from('GIF89a') } }), 8);
  bad('8 обложка больше 1 МБ', base(tile(), { covers: { 'c1.png': png(1200, 630, 1024 * 1024) } }), 8);
  bad('9 язык headline', base(tile({ headline: 'English headline' })), 9);
  bad('9 тайский файл с кириллицей', { json: { 'publication_1_thai.json': tile({ html: 'b-one.html' }) }, html: { 'b-one.html': BODY_TH }, covers: cov() }, 9, 'b-one.html');
  const dup = makeEnv({
    json: { 'publication_1_ru.json': tile(), 'publication_2_ru.json': tile({ headline: 'Другой заголовок' }) },
    html: { 'a-one.html': BODY }, covers: cov()
  });
  check('10 одна статья в двух JSON: код 10 и страницы нет', dup.codes.includes(10) && !dup.has('a-one.html'));
  bad('12 пустая статья', { json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': '   ' }, covers: cov() }, 12);
  // ошибка одной публикации не блокирует другие
  const mix = makeEnv({
    json: { 'publication_1_ru.json': tile(), 'publication_2_ru.json': tile({ cover: 'nope.png', html: 'a-two.html' }) },
    html: { 'a-one.html': BODY, 'a-two.html': BODY }, covers: cov()
  });
  check('ошибка одной не блокирует другие', mix.has('a-one.html') && !mix.has('a-two.html') && mix.published.ru.length === 1);
}

// 4. Проверка HTML-фрагмента
{
  const bad = (name, html) => {
    const r = one(html);
    check('статья: ' + name + ' → код 11, страницы нет', r.codes.includes(11) && !r.has('a-one.html'), JSON.stringify(r.errors));
  };
  bad('script', BODY + '<script>alert(1)</script>');
  bad('style', BODY + '<style>p{color:red}</style>');
  bad('iframe', BODY + '<iframe src="https://x"></iframe>');
  bad('h1', '<h1>Заголовок</h1>' + BODY);
  bad('html/body', '<html><body>' + BODY + '</body></html>');
  bad('style=""', '<p style="color:red">текст</p>' + BODY);
  bad('onclick', '<p onclick="x()">текст</p>' + BODY);
  bad('class на p', '<p class="big">текст</p>' + BODY);
  bad('id', '<h2 id="x">Заголовок</h2>' + BODY);
  bad('незакрытый тег', '<p>текст' + BODY);
  bad('неверная вложенность', '<p><strong>текст</p></strong>' + BODY);
  bad('лишний <', '<p>если a < b то</p>' + BODY);
  bad('a без href', '<p><a>текст</a></p>' + BODY);
  bad('javascript: в href', '<p><a href="javascript:alert(1)">текст</a></p>' + BODY);
  bad('http: в href', '<p><a href="http://example.com">текст</a></p>' + BODY);
  bad('href и data-term вместе', '<p><a href="https://x.y" data-term="t1">текст</a></p>' + BODY);
  bad('img без alt', '<figure><img src="c1.png"></figure>' + BODY);
  bad('img с внешним src', '<figure><img src="https://x.y/a.png" alt="а"></figure>' + BODY);
  bad('aside с чужим class', '<aside class="warning"><p>х</p></aside>' + BODY);
  bad('b вместо strong', '<p><b>текст</b></p>' + BODY);
  bad('служебный мусор [cite: 2]', '<p>Текст статьи[cite: 2].</p>' + BODY);
  bad('служебный мусор в конце файла', BODY + 'хвост【4:0†source】');
  bad('служебный мусор oaicite', '<p>Текст :oaicite{index=1}</p>' + BODY);
  const sq = one('<p>Обычные [квадратные скобки] и [1] в тексте.</p>' + BODY);
  check('обычные квадратные скобки проходят', sq.errors.length === 0);
  const ok = one('<p>строка<br>вторая, x<sup>2</sup>, H<sub>2</sub>O, <small>мелко</small>, <code>код</code></p>' + BODY + '<!-- комментарий -->');
  check('разрешённые br/sup/sub/small/code и комментарий проходят', ok.errors.length === 0 && ok.read('a-one.html').includes('<br>') && !ok.read('a-one.html').includes('комментарий'));
}

// 5. Компоненты: преобразования
{
  const html = '<h2>Один</h2>' + BODY + '<h3>Под</h3><h2>Два</h2><h2>Три</h2>'
    + '<aside class="callout callout--key"><p>к</p></aside><aside class="callout callout--practice"><p>п</p></aside><aside class="callout callout--important"><p>в</p></aside><aside class="callout"><p>о</p></aside>'
    + '<table><tr><td>1</td></tr></table>'
    + '<p><a data-term="t1">термин</a> <a href="https://example.com/x?a=1&b=2">внешняя</a> <a href="#s1">якорь</a></p>'
    + '<figure><img src="c1.png" alt="Рисунок &quot;один&quot;"><figcaption>Подпись</figcaption></figure>';
  const r = one(html);
  const a = r.read('a-one.html');
  check('компоненты: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('заголовки: якоря s1..s4 по порядку', a.includes('<h2 id="s1">Один</h2>') && a.includes('<h3 id="s2">Под</h3>') && a.includes('<h2 id="s3">Два</h2>') && a.includes('<h2 id="s4">Три</h2>'));
  check('оглавление при 3 h2', a.includes('class="pub-toc"') && a.includes('<a href="#s1">Один</a>') && a.includes('<a href="#s4">Три</a>') && !a.includes('href="#s2">Под'));
  check('выноски: заголовки ru', a.includes('callout-title">Ключевая мысль<') && a.includes('callout-title">Практика<') && a.includes('callout-title">Важно<'));
  check('обычная выноска без заголовка', a.includes('<aside class="callout"><p>о</p>'));
  check('таблица в контейнере прокрутки', a.includes('<div class="table-scroll"><table>') && a.includes('</table></div>'));
  check('data-term → адрес карточки, новая вкладка', a.includes('<a href="/terms/t1_ru.html" target="_blank" rel="noopener noreferrer">термин</a>'));
  check('внешняя ссылка: новая вкладка и rel', a.includes('href="https://example.com/x?a=1&b=2" target="_blank" rel="noopener noreferrer"'));
  check('якорная ссылка без target', a.includes('<a href="#s1">якорь</a>'));
  check('картинка: путь, размеры, lazy', a.includes('<img src="/publications/covers/c1.png" alt="Рисунок &quot;один&quot;" width="1200" height="630" loading="lazy" data-zoom="/publications/covers/c1.png">'));
  const two = one('<h2>Один</h2>' + BODY + '<h2>Два</h2>');
  check('оглавления нет при двух h2', !two.read('a-one.html').includes('pub-toc'));
}

// 6. Мягкие ошибки: статья публикуется
{
  const r = one('<p>Битая <a data-term="net-takogo">ссылка</a> и <a data-term="onlythai">без перевода</a> и ещё <em>текст</em>.</p>' + BODY
    + '<figure><img src="gone.png" alt="нет файла"><figcaption>Подпись</figcaption></figure>');
  const a = r.read('a-one.html');
  check('мягкие ошибки: статья опубликована', r.has('a-one.html') && r.published.ru.length === 1);
  check('мягкие ошибки: коды 13 (×2) и 14, все soft', r.codes.join() === '13,13,14' && r.errors.every(e => e.soft));
  check('битая ссылка → обычный текст', a.includes('Битая ссылка и без перевода и ещё') && !a.includes('data-term') && !a.includes('net-takogo'));
  check('рисунок пропущен, подпись осталась', !a.includes('gone.png') && a.includes('<figcaption>Подпись</figcaption>'));
  check('мягкие ошибки: плитка в списке и sitemap', r.read('index.html').includes('a-one.html') && r.sitemap.includes('a-one.html'));
}

// 6а. Тёмная версия рисунка: «имя-dark.png» рядом → две картинки, видна одна по теме сайта
{
  const FIG = '<figure><img src="s1.png" alt="Схема"><figcaption>Подпись</figcaption></figure>';
  const env = covers => makeEnv({ json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': BODY + FIG }, covers: Object.assign(cov(), covers) });
  const r = env({ 's1.png': png(1700, 1150), 's1-dark.png': png(1700, 1150) });
  const a = r.read('a-one.html');
  check('тёмная версия: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('тёмная версия: светлая картинка с классом', a.includes('<img class="pub-img-light" src="/publications/covers/s1.png" alt="Схема" width="1700" height="1150" loading="lazy" data-zoom="/publications/covers/s1.png">'));
  check('тёмная версия: тёмная картинка с классом', a.includes('<img class="pub-img-dark" src="/publications/covers/s1-dark.png" alt="Схема" width="1700" height="1150" loading="lazy" data-zoom="/publications/covers/s1-dark.png">'));
  check('тёмная версия: подпись одна', (a.match(/<figcaption>/g) || []).length === 1);
  const n = env({ 's1.png': png(1700, 1150) });
  check('без тёмной версии: одна картинка без класса', n.errors.length === 0 && n.read('a-one.html').includes('<img src="/publications/covers/s1.png" alt="Схема"') && !n.read('a-one.html').includes('pub-img-'));
  const sz = env({ 's1.png': png(1700, 1150), 's1-dark.png': png(1600, 1150) });
  check('тёмная версия другого размера: предупреждение 14, только светлая', sz.codes.join() === '14' && sz.errors.every(e => e.soft) && !sz.read('a-one.html').includes('s1-dark.png') && sz.read('a-one.html').includes('s1.png'));
  const bd = env({ 's1.png': png(1700, 1150), 's1-dark.png': Buffer.from('не картинка') });
  check('битая тёмная версия: предупреждение 14, только светлая', bd.codes.join() === '14' && !bd.read('a-one.html').includes('s1-dark.png') && bd.has('a-one.html'));
  const own = makeEnv({ json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': BODY + '<figure><img src="s1-dark.png" alt="Тёмная"></figure>' }, covers: Object.assign(cov(), { 's1-dark.png': png(1700, 1150), 's1-dark-dark.png': png(1700, 1150) }) });
  check('рисунок «-dark» напрямую: одна картинка, без пары', own.errors.length === 0 && !own.read('a-one.html').includes('s1-dark-dark') && !own.read('a-one.html').includes('pub-img-'));
}

// 6б. Увеличение рисунка: data-zoom, крупная версия «имя-2x.png», скрипт и стили окна просмотра
{
  const FIG = '<figure><img src="s1.png" alt="Схема"><figcaption>Подпись</figcaption></figure>';
  const env = covers => makeEnv({ json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': BODY + FIG }, covers: Object.assign(cov(), covers) });
  const r = env({ 's1.png': png(1700, 1150), 's1-2x.png': png(3400, 2300), 's1-dark.png': png(1700, 1150), 's1-dark-2x.png': png(3400, 2300) });
  const a = r.read('a-one.html');
  check('увеличение: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('увеличение: светлая — крупная версия в data-zoom', a.includes('src="/publications/covers/s1.png" alt="Схема" width="1700" height="1150" loading="lazy" data-zoom="/publications/covers/s1-2x.png"'));
  check('увеличение: тёмная — своя крупная версия', a.includes('src="/publications/covers/s1-dark.png" alt="Схема" width="1700" height="1150" loading="lazy" data-zoom="/publications/covers/s1-dark-2x.png"'));
  check('увеличение: подключены скрипт и стили', a.includes('<script src="/js/figure-zoom.js"></script>') && a.includes('<link rel="stylesheet" href="/css/figure-zoom.css">'));
  check('увеличение: обложка без data-zoom', !/pub-cover"><img[^>]*data-zoom/.test(a));
  const one = env({ 's1.png': png(1700, 1150) });
  check('без крупной версии: data-zoom — сам рисунок', one.errors.length === 0 && one.read('a-one.html').includes('loading="lazy" data-zoom="/publications/covers/s1.png"'));
  const bad = env({ 's1.png': png(1700, 1150), 's1-2x.png': png(3400, 1700) });
  check('крупная версия другой пропорции: предупреждение 14, data-zoom — сам рисунок', bad.codes.join() === '14' && bad.read('a-one.html').includes('data-zoom="/publications/covers/s1.png"'));
  const small = env({ 's1.png': png(1700, 1150), 's1-2x.png': png(1700, 1150) });
  check('крупная версия не крупнее: предупреждение 14', small.codes.join() === '14' && !small.read('a-one.html').includes('s1-2x'));
  const plain = makeEnv({ json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': BODY }, covers: cov() });
  check('статья без рисунков: окно просмотра не подключено', !plain.read('a-one.html').includes('figure-zoom'));
}

// 7. Предупреждения
{
  const r = makeEnv({
    json: { 'publication_1_ru.json': tile({ headline: 'Д'.repeat(130), lead: 'Л'.repeat(410) }) },
    html: { 'a-one.html': '<p>Коротко.</p>', 'orphan.html': BODY },
    covers: { 'c1.png': jpg(800, 800) }
  });
  const w = r.warnings.map(x => x.msg).join('|');
  check('предупреждения: длинный headline и lead', w.includes('«headline» длиннее') && w.includes('«lead» длиннее'));
  check('предупреждения: короткая статья, узкая обложка, статья без JSON', w.includes('короче 300') && w.includes('обложка уже 1200') && w.includes('статья без JSON'));
  check('предупреждения не блокируют публикацию', r.errors.length === 0 && r.has('a-one.html') && !r.has('orphan.html'));
  const ratio = makeEnv({ json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': BODY }, covers: { 'c1.png': png(1600, 1600) } });
  check('предупреждение: пропорция обложки', ratio.warnings.some(x => x.msg.includes('пропорция')) && ratio.errors.length === 0);
  const jp = makeEnv({ json: { 'publication_1_ru.json': tile({ cover: 'c1.jpg' }) }, html: { 'a-one.html': BODY }, covers: { 'c1.jpg': jpg(1200, 630) } });
  check('jpg 1200×630 принимается без предупреждений', jp.errors.length === 0 && jp.warnings.length === 0, JSON.stringify(jp.warnings));
}

// 8. Тайский язык
{
  const r = makeEnv({ json: { 'publication_1_thai.json': tileTh() }, html: { 'b-one.html': BODY_TH + '<aside class="callout callout--key"><p>ก</p></aside><p><a data-term="t2">คำ</a></p>' }, covers: cov() });
  const a = r.read('b-one.html');
  check('thai: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('thai: без времени чтения', !a.includes('เวลาอ่าน') && !a.includes('pub-meta'));
  check('thai: призыв «อ่านต่อ» в плитке', r.read('publications_thai.html').includes('<span class="pub-tile-more">อ่านต่อ</span>'));
  check('thai: выноска и ссылка на термин', a.includes('callout-title">ประเด็นสำคัญ<') && a.includes('href="/terms/t2_thai.html"'));
  check('thai: крошки', a.includes('<a href="/nav/nav_thai.html">นำทางคำศัพท์</a><span class="sep">/</span><a href="/publications/publications_thai.html">บทความ</a>'));
  check('thai: русский список пуст и закрыт', r.read('index.html').includes('noindex') && r.sitemap.includes('/publications/publications_thai.html') && !r.sitemap.includes('<loc>https://indapanno.github.io/publications/</loc>'));
  check('thai: og:locale', a.includes('content="th_TH"'));
}

// 9. Служебное поведение
{
  const r = one(BODY, { stalePage: true });
  check('publications/*.html пересобирается: устаревшая страница удалена', !r.has('stale.html'));
  check('covers/ не тронута при пересборке', fs.existsSync(path.join(r.pubDir, 'covers', 'c1.png')));
  const e = makeEnv({ json: {}, html: {}, covers: {} });
  check('пустой репозиторий публикаций: без ошибок, списки закрыты, sitemap без адресов',
    e.errors.length === 0 && e.read('index.html').includes('noindex') && !e.sitemap.includes('<loc>'));
}

// ===== Обогатители публикаций (widgets_TZ.md): поповер, чек-лист, вопросы и ответы, плитка =====
// Коды: 16 — неизвестный/неверно стоящий data-widget; 17 — чек-лист; 18 — вопросы и ответы; 19 — плитка (строгие);
// 20 — плитка на несуществующую публикацию (мягкая).
const W = {
  check: '<div data-widget="checklist"><ul><li>Действие 1</li><li>Действие <strong>2</strong></li></ul></div>',
  faq: '<div data-widget="faq">\n  <details><summary>Вопрос <em>один</em>?</summary><p>Ответ.</p></details>\n  <details><summary>Два?</summary><ul><li>а</li></ul><p>Ещё</p></details>\n</div>',
  tile: '<div data-widget="publication" data-publication="a-two.html"></div>'
};
// Две публикации ru: a-one (хозяин, html = host) и a-two (для плитки)
const pair = (host, extra) => makeEnv(Object.assign({
  json: { 'publication_1_ru.json': tile(), 'publication_2_ru.json': tile({ headline: 'Вторая статья', lead: 'Лид второй статьи.', html: 'a-two.html' }) },
  html: { 'a-one.html': host, 'a-two.html': BODY }, covers: cov()
}, extra || {}));
const noWidgetLeft = a => !a.includes('data-widget');

// 10. Чек-лист
{
  const r = one(BODY + W.check + '<h2>Раздел</h2>' + BODY + W.check);
  const a = r.read('a-one.html');
  check('чек-лист: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('чек-лист: обёртка заменена, нет data-widget', a.includes('<div class="pub-check" data-check="1">') && noWidgetLeft(a));
  check('чек-лист: нумерация 1 и 2', a.includes('data-check="1"') && a.includes('data-check="2"') && count(a, 'class="pub-check"') === 2);
  const chk = (a.match(/<div class="pub-check"[\s\S]*?<\/ul><\/div>/) || [''])[0];
  check('чек-лист: без заголовков разделов и «Выполнено» (простой список)', chk.length > 50 && !chk.includes('pub-check-title') && !chk.includes('pub-check-done') && !chk.includes('hidden') && !chk.includes('Не выполнено') && !chk.includes('Выполнено'));
  check('чек-лист: пункты label+checkbox (работает без JS)', a.includes('<li><label><input type="checkbox"><span>Действие 1</span></label></li>') && a.includes('<span>Действие <strong>2</strong></span>'));
  check('чек-лист: разметка — один <ul class="pub-check-list"> в обёртке', a.includes('<div class="pub-check" data-check="1"><ul class="pub-check-list"><li>') && count(a, '<ul class="pub-check-list">') === 2);
  const th = makeEnv({ json: { 'publication_1_thai.json': tileTh() }, html: { 'b-one.html': BODY_TH + W.check }, covers: cov() });
  const b = th.read('b-one.html');
  check('чек-лист thai: без подписей разделов', th.errors.length === 0 && !b.includes('ยังไม่ได้ทำ') && !b.includes('ทำแล้ว') && b.includes('<ul class="pub-check-list">'), JSON.stringify(th.errors));
  const h = one('<h2>Один</h2>' + BODY + W.check + '<h2>Два</h2>' + BODY + '<h2>Три</h2>' + BODY);
  check('чек-лист между разделами: якоря s1..s3 и оглавление целы', h.errors.length === 0 && h.read('a-one.html').includes('<h2 id="s3">Три</h2>') && h.read('a-one.html').includes('class="pub-toc"'), JSON.stringify(h.errors));
}

// 11. Вопросы и ответы
{
  const r = one(BODY + W.faq);
  const a = r.read('a-one.html');
  check('faq: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('faq: обёртка заменена', a.includes('<div class="pub-faq">') && noWidgetLeft(a) && count(a, 'class="pub-faq-item"') === 2);
  check('faq: вопрос и ответ в разметке', a.includes('<summary>Вопрос <em>один</em>?</summary><div class="pub-faq-answer"><p>Ответ.</p></div>'));
  check('faq: ответ со списком и абзацем', a.includes('<div class="pub-faq-answer"><ul><li>а</li></ul><p>Ещё</p></div>'));
  check('faq: details без open (свёрнуты)', !/<details[^>]*open/.test(a));
  const single = one(BODY + '<details><summary>Подробнее</summary><p>Скрытый текст.</p></details>');
  check('одиночный details вне faq работает как раньше', single.errors.length === 0 && single.read('a-one.html').includes('<details>') && !single.read('a-one.html').includes('pub-faq'), JSON.stringify(single.errors));
  const lk = makeEnv({ json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': BODY + '<div data-widget="faq"><details><summary>В?</summary><p>См. <a data-term="t1">термин</a> и <a href="https://example.com/">сайт</a>.</p></details></div>' }, covers: cov(), terms: { 't1_ru.json': { interpretation: 'Толкование.' } } });
  check('faq: ссылки в ответе (термин с поповером, https)', lk.errors.length === 0 && lk.read('a-one.html').includes('class="pub-term" data-interp="Толкование."') && lk.read('a-one.html').includes('href="https://example.com/" target="_blank"'), JSON.stringify(lk.errors));
}

// 12. Плитка публикации
{
  const r = pair(BODY + W.tile + '<p>между</p>' + W.tile);
  const a = r.read('a-one.html'), l = r.read('index.html');
  const listTile = (l.match(/<a class="pub-tile" href="\/publications\/a-two\.html">[\s\S]*?<\/a>/) || [''])[0];
  check('плитка: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('плитка: обёртка и нет data-widget', a.includes('<div class="pub-tile-embed">') && noWidgetLeft(a));
  check('плитка: ровно как в списке публикаций', listTile.length > 50 && a.includes('<div class="pub-tile-embed">' + listTile + '</div>'));
  check('плитка: данные из JSON (обложка, заголовок, лид, призыв)', a.includes('src="/publications/covers/c1.png"') && a.includes('>Вторая статья<') && a.includes('Лид второй статьи.') && a.includes('>Читать далее<'));
  check('плитка: настоящая ссылка без target', a.includes('<a class="pub-tile" href="/publications/a-two.html">') && !/<a class="pub-tile"[^>]*target/.test(a));
  check('плитка: одну можно вставить несколько раз', count(a, 'class="pub-tile-embed"') === 2);
  check('плитка: статья-цель не изменилась', r.has('a-two.html') && !r.read('a-two.html').includes('pub-tile-embed'));
  const th = makeEnv({
    json: { 'publication_1_thai.json': tileTh(), 'publication_2_thai.json': tileTh({ headline: 'บทความที่สอง', lead: 'คำโปรยที่สอง', html: 'b-two.html' }) },
    html: { 'b-one.html': BODY_TH + '<div data-widget="publication" data-publication="b-two.html"></div>', 'b-two.html': BODY_TH }, covers: cov()
  });
  check('плитка thai: данные и «อ่านต่อ»', th.errors.length === 0 && th.read('b-one.html').includes('<div class="pub-tile-embed"><a class="pub-tile" href="/publications/b-two.html">') && th.read('b-one.html').includes('>บทความที่สอง<') && th.read('b-one.html').includes('>อ่านต่อ<'), JSON.stringify(th.errors));
  const plain = pair(BODY), withW = pair(BODY + W.tile + W.faq + W.check);
  check('sitemap не меняется от обогатителей', plain.sitemap === withW.sitemap);
  check('без обогатителей разметка виджетов не появляется', !plain.read('a-one.html').includes('pub-check') && !plain.read('a-one.html').includes('pub-faq') && !plain.read('a-one.html').includes('pub-tile-embed'));
}

// 12в. Что нового (код 27): не больше трёх коротких новостей — блок не растёт с годами
{
  const N = (attrs, ...li) => '<div data-widget="news"' + attrs + '><ul>' + li.map(x => '<li>' + x + '</li>').join('') + '</ul></div>';
  const U = ' data-updated="2027-01-05"';
  const r = one(BODY + N(U, '2027-01-03 | Новая запись', '2026-12-29 | Видно, кто читал запись', '2026-12-29 | Третья &amp; последняя'));
  const a = r.read('a-one.html');
  check('что нового: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('что нового: секция с заголовком, обёртки нет', a.includes('<section class="pub-news" aria-label="Что нового"><p class="pub-news-title">Что нового</p>') && noWidgetLeft(a));
  check('что нового: дата обновления с годом', a.includes('Обновлено <time datetime="2027-01-05">5\u00a0января 2027</time></p>'));
  check('что нового: год только у прошлогодних', a.includes('<time datetime="2027-01-03">3\u00a0января</time><span class="pub-new-t">Новая запись</span>') && a.includes('<time datetime="2026-12-29">29\u00a0декабря 2026</time>'));
  check('что нового: три строки, спецсимволы целы, ничего не раскрывается', count(a, '<li class="pub-new">') === 3 && a.includes('Третья &amp; последняя') && !/pub-news[\s\S]*<details/.test(a.slice(a.indexOf('<section class="pub-news"'), a.indexOf('</section>', a.indexOf('<section class="pub-news"')))));
  const th = makeEnv({ json: { 'publication_1_thai.json': tileTh() }, html: { 'b-one.html': BODY_TH + N(U, '2027-01-03 | บทสวดใหม่') }, covers: cov() });
  check('что нового thai: месяц и буддийская эра', th.errors.length === 0 && th.read('b-one.html').includes('<p class="pub-news-title">มีอะไรใหม่</p><p class="pub-news-note">อัปเดตเมื่อ <time datetime="2027-01-05">5\u00a0มกราคม 2570</time>'), JSON.stringify(th.errors));
  const bad27 = (name, w) => { const x = one(BODY + w); check('27 ' + name, x.codes.includes(27) && !x.has('a-one.html'), JSON.stringify(x.codes)); };
  const L = '2026-12-29 | Новость';
  bad27('четвёртая новость', N(U, L, L, L, L));
  bad27('новость длиннее 80 знаков', N(U, '2026-12-29 | ' + 'о'.repeat(81)));
  bad27('пустой список', N(U));
  bad27('пустая обёртка', '<div data-widget="news"' + U + '></div>');
  bad27('нет data-updated', N('', L));
  bad27('неверная data-updated', N(' data-updated="2026-02-30"', L));
  bad27('новость позже обновления', N(' data-updated="2026-12-28"', L));
  bad27('без даты', N(U, 'Новость'));
  bad27('не по порядку', N(U, '2026-12-20 | Старое', '2026-12-21 | Новое'));
  bad27('теги в новости', N(U, '2026-12-29 | <strong>Б</strong>'));
  bad27('два блока', N(U, L) + N(U, L));
  bad27('нет такого приложения', N(U + ' data-app="net-takogo"', L));
}

// 12б. Благодарности (код 26)
{
  const TH = '<div data-widget="thanks"><p>Мы благодарим</p><ol>'
    + '<li><small>настоятель монастыря</small>Пхра Кру Пиясилакун<em>за мудрость</em></li>'
    + '<li>Феликс</li>'
    + '<li><small>госпожа</small>Триамон Висуттхисири<br>и её сестра <strong>Яй</strong><em>за поддержку</em></li></ol></div>';
  const r = one(BODY + TH);
  const a = r.read('a-one.html');
  check('благодарности: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('благодарности: строго — без иконки', !a.includes('pub-thanks-icon') && !a.includes('pub-thanks-head'));
  check('благодарности: секция с заголовком и вводной строкой, обёртки нет', a.includes('<section class="pub-thanks pub-thanks--num" aria-label="Благодарности">') && a.includes('<p class="pub-thanks-title">Благодарности</p>') && a.includes('<p class="pub-thanks-intro">Мы благодарим</p>') && noWidgetLeft(a));
  check('благодарности: ol — нумерованный список, три пункта', a.includes('<ol class="pub-thanks-list">') && count(a, '<span class="pub-thanks-name">') === 3);
  check('благодарности: обращение, имя, продолжение, за что', a.includes('<span class="pub-thanks-role">настоятель монастыря</span><span class="pub-thanks-name">Пхра Кру Пиясилакун</span><span class="pub-thanks-why">за мудрость</span>')
    && a.includes('<span class="pub-thanks-also">и её сестра <strong>Яй</strong></span>'));
  check('благодарности: только имя — без пустых частей', a.includes('<li><span class="pub-thanks-name">Феликс</span></li>'));
  const u = one(BODY + '<div data-widget="thanks"><ul><li>Имя</li></ul></div>');
  check('благодарности: ul — без номеров и без вводной строки', u.errors.length === 0 && u.read('a-one.html').includes('<section class="pub-thanks" aria-label') && !u.read('a-one.html').includes('pub-thanks-intro'));
  const bad26 = (name, w) => { const x = one(BODY + w); check('26 ' + name, x.codes.includes(26) && !x.has('a-one.html'), JSON.stringify(x.codes)); };
  bad26('пустая обёртка', '<div data-widget="thanks"></div>');
  bad26('без списка', '<div data-widget="thanks"><p>текст</p></div>');
  bad26('пункт без имени', '<div data-widget="thanks"><ol><li><small>госпожа</small><em>за что</em></li></ol></div>');
  bad26('small не в начале', '<div data-widget="thanks"><ol><li>Имя<small>госпожа</small></li></ol></div>');
  bad26('em до имени', '<div data-widget="thanks"><ol><li><em>за что</em>Имя</li></ol></div>');
  bad26('текст после em', '<div data-widget="thanks"><ol><li>Имя<em>за что</em> ещё</li></ol></div>');
  bad26('ссылка в пункте', '<div data-widget="thanks"><ol><li><a href="https://x.ru">Имя</a></li></ol></div>');
  bad26('два списка', '<div data-widget="thanks"><ol><li>А</li></ol><ol><li>Б</li></ol></div>');
  bad26('strong в имени', '<div data-widget="thanks"><ol><li><strong>Имя</strong></li></ol></div>');
  const th = makeEnv({ json: { 'publication_1_thai.json': tileTh() }, html: { 'b-one.html': BODY_TH + '<div data-widget="thanks"><ul><li>ชื่อ</li></ul></div>' }, covers: cov() });
  check('благодарности thai: заголовок по-тайски', th.errors.length === 0 && th.read('b-one.html').includes('<p class="pub-thanks-title">คำขอบคุณ</p>'), JSON.stringify(th.errors));
}

// 13. Строгие ошибки 16–19: статья не создаётся, остальные публикуются
{
  const bad = (name, widget, code) => {
    const r = pair(BODY + widget);
    check(name + ': код ' + code + ' (не 11)', r.codes.includes(code) && !r.codes.includes(11) && r.errors.every(e => !e.soft || e.code !== code), JSON.stringify(r.codes));
    check(name + ': статья не создана, остальные созданы', !r.has('a-one.html') && r.has('a-two.html') && r.published.ru.length === 1);
  };
  bad('16 неизвестный data-widget', '<div data-widget="banner"><p>х</p></div>', 16);
  bad('16 пустой data-widget', '<div data-widget=""></div>', 16);
  bad('16 лишний атрибут class', '<div data-widget="checklist" class="x"><ul><li>а</li></ul></div>', 16);
  bad('16 лишний атрибут id', '<div data-widget="faq" id="q"><details><summary>В?</summary><p>О</p></details></div>', 16);
  bad('16 внутри aside', '<aside class="callout callout--key">' + W.check + '</aside>', 16);
  bad('16 внутри details', '<details><summary>Подробнее</summary>' + W.check + '</details>', 16);
  bad('16 внутри другой обёртки', '<div data-widget="faq"><details><summary>В?</summary>' + W.check + '</details></div>', 16);
  bad('17 чек-лист без ul', '<div data-widget="checklist"><p>текст</p></div>', 17);
  bad('17 чек-лист пустой', '<div data-widget="checklist"></div>', 17);
  bad('17 чек-лист: ul без li', '<div data-widget="checklist"><ul></ul></div>', 17);
  bad('17 чек-лист: два ul', '<div data-widget="checklist"><ul><li>а</li></ul><ul><li>б</li></ul></div>', 17);
  bad('17 чек-лист: ol вместо ul', '<div data-widget="checklist"><ol><li>а</li></ol></div>', 17);
  bad('17 чек-лист: абзац в li', '<div data-widget="checklist"><ul><li><p>а</p></li></ul></div>', 17);
  bad('17 чек-лист: вложенный список', '<div data-widget="checklist"><ul><li>а<ul><li>б</li></ul></li></ul></div>', 17);
  bad('17 чек-лист: пустой li', '<div data-widget="checklist"><ul><li> </li></ul></div>', 17);
  bad('18 faq: пусто', '<div data-widget="faq"></div>', 18);
  bad('18 faq: абзац вместо details', '<div data-widget="faq"><p>текст</p></div>', 18);
  bad('18 faq: пустой summary', '<div data-widget="faq"><details><summary> </summary><p>О</p></details></div>', 18);
  bad('18 faq: пустой ответ', '<div data-widget="faq"><details><summary>В?</summary></details></div>', 18);
  bad('18 faq: ссылка в summary', '<div data-widget="faq"><details><summary><a href="https://example.com/">В?</a></summary><p>О</p></details></div>', 18);
  bad('18 faq: заголовок в ответе', '<div data-widget="faq"><details><summary>В?</summary><h2>Х</h2></details></div>', 18);
  bad('18 faq: таблица в ответе', '<div data-widget="faq"><details><summary>В?</summary><table><tr><td>1</td></tr></table></details></div>', 18);
  bad('18 faq: рисунок в ответе', '<div data-widget="faq"><details><summary>В?</summary><figure><img src="c1.png" alt="а"></figure></details></div>', 18);
  bad('18 faq: обёртка внутри ответа', '<div data-widget="faq"><details><summary>В?</summary>' + W.tile + '</details></div>', 16);
  bad('19 плитка без data-publication', '<div data-widget="publication"></div>', 19);
  bad('19 плитка: неверный формат имени', '<div data-widget="publication" data-publication="Bad Name.html"></div>', 19);
  bad('19 плитка: путь в имени', '<div data-widget="publication" data-publication="../a-two.html"></div>', 19);
  bad('19 плитка: непустое содержимое', '<div data-widget="publication" data-publication="a-two.html"><p>х</p></div>', 19);
  bad('19 плитка: лишний атрибут', '<div data-widget="publication" data-publication="a-two.html" class="x"></div>', 16);
  const plainDiv = pair(BODY + '<div><p>х</p></div>');
  check('обычный div по-прежнему запрещён (код 11)', plainDiv.codes.includes(11) && !plainDiv.has('a-one.html'));
  // плитка на публикацию другого языка → 19
  const cross = makeEnv({
    json: { 'publication_1_ru.json': tile(), 'publication_1_thai.json': tileTh() },
    html: { 'a-one.html': BODY + '<div data-widget="publication" data-publication="b-one.html"></div>', 'b-one.html': BODY_TH }, covers: cov()
  });
  check('19 плитка ru → публикация thai: код 19, статья ru не создана, thai создана', cross.codes.includes(19) && !cross.has('a-one.html') && cross.has('b-one.html'), JSON.stringify(cross.codes));
  const cross2 = makeEnv({
    json: { 'publication_1_ru.json': tile(), 'publication_1_thai.json': tileTh() },
    html: { 'a-one.html': BODY, 'b-one.html': BODY_TH + '<div data-widget="publication" data-publication="a-one.html"></div>' }, covers: cov()
  });
  check('19 плитка thai → публикация ru: код 19', cross2.codes.includes(19) && !cross2.has('b-one.html') && cross2.has('a-one.html'), JSON.stringify(cross2.codes));
}

// 14. Мягкая ошибка 20: плитки нет, статья публикуется
{
  const r = pair(BODY + '<div data-widget="publication" data-publication="nope.html"></div>' + W.tile);
  const a = r.read('a-one.html');
  check('20: статья опубликована, плитка существующей на месте', r.has('a-one.html') && r.published.ru.length === 2 && count(a, 'class="pub-tile-embed"') === 1);
  check('20: код 20, мягкая, других ошибок нет', r.codes.join() === '20' && r.errors.every(e => e.soft), JSON.stringify(r.errors));
  check('20: несуществующая плитка не выводится, обёртки нет', !a.includes('nope.html') && noWidgetLeft(a));
  const broken = makeEnv({
    json: { 'publication_1_ru.json': tile(), 'publication_2_ru.json': tile({ cover: 'nope.png', html: 'a-two.html' }) },
    html: { 'a-one.html': BODY + W.tile, 'a-two.html': BODY }, covers: cov()
  });
  check('20: цель не создана из-за ошибки → мягкая 20, статья есть', broken.has('a-one.html') && !broken.has('a-two.html') && broken.codes.includes(20) && broken.errors.filter(e => e.code === 20).every(e => e.soft), JSON.stringify(broken.codes));
}

// 15. Поповер: ссылки на термины
{
  const terms = { 't1_ru.json': { interpretation: 'Толкование "один" & <b>.' }, 't2_ru.json': { interpretation: '   ' }, 't3_ru.json': { id: 't3' } };
  const r = makeEnv({ json: { 'publication_1_ru.json': tile() }, covers: cov(), terms,
    html: { 'a-one.html': BODY + '<p><a data-term="t1">один</a> <a data-term="t2">два</a> <a data-term="t3">три</a> <a data-term="net-takogo">битая</a></p>' } });
  const a = r.read('a-one.html');
  check('поповер: ссылка настоящая, новая вкладка, rel, class, data-interp экранирован',
    a.includes('<a href="/terms/t1_ru.html" target="_blank" rel="noopener noreferrer" class="pub-term" data-interp="Толкование &quot;один&quot; &amp; &lt;b&gt;.">один</a>'), a.match(/<a href="\/terms\/t1[^>]*>/));
  check('поповер: пустой interpretation → без data-interp, ссылка новая вкладка',
    a.includes('<a href="/terms/t2_ru.html" target="_blank" rel="noopener noreferrer">два</a>'));
  check('поповер: нет ключа interpretation → без data-interp',
    a.includes('<a href="/terms/t3_ru.html" target="_blank" rel="noopener noreferrer">три</a>') && count(a, 'data-interp=') === 1);
  check('поповер: нет nofollow', !a.includes('nofollow'));
  check('поповер: битая ссылка → код 13, текст', r.codes.join() === '13' && a.includes('битая') && !a.includes('net-takogo'), JSON.stringify(r.codes));
  const th = makeEnv({ json: { 'publication_1_thai.json': tileTh() }, covers: cov(), terms: { 't2_ru.json': { interpretation: 'русское толкование' }, 't2_thai.json': { interpretation: 'คำอธิบายภาษาไทย' } },
    html: { 'b-one.html': BODY_TH + '<p><a data-term="t2">คำ</a></p>' } });
  const b = th.read('b-one.html');
  check('поповер thai: толкование из тайской карточки', th.errors.length === 0 && b.includes('href="/terms/t2_thai.html" target="_blank" rel="noopener noreferrer" class="pub-term" data-interp="คำอธิบายภาษาไทย"') && !b.includes('русское'), JSON.stringify(th.errors));
  const fl = makeEnv({ json: { 'publication_1_ru.json': tile() }, covers: cov(), terms: { 't1_ru.json': { interpretation: 'Строка\nвторая   строка' } },
    html: { 'a-one.html': BODY + '<p><a data-term="t1">один</a></p>' } });
  check('поповер: перевод строки не ломает атрибут', fl.errors.length === 0 && !/data-interp="[^"]*\n/.test(fl.read('a-one.html')), JSON.stringify(fl.errors));
}

// 16. Поповер: название термина (data-title из term_ru / term_thai карточки)
{
  const terms = {
    't1_ru.json': { term_ru: 'путхуджана', interpretation: 'Толк.' },
    't2_ru.json': { term_ru: 'a"b & <c>   d', interpretation: 'Толк2.' },
    't3_ru.json': { term_ru: 'танха' },
    't4_ru.json': { interpretation: 'Без названия.' },
    't5_ru.json': { term_ru: '   ', interpretation: 'Пробелы.' },
    't6_ru.json': { term_ru: 'четыре истины', term_thai: 'ไม่ใช่', interpretation: 'Составное.' }
  };
  const r = makeEnv({ json: { 'publication_1_ru.json': tile() }, covers: cov(), terms,
    html: { 'a-one.html': BODY + '<p><a data-term="t1">1</a> <a data-term="t2">2</a> <a data-term="t3">3</a> <a data-term="t4">4</a> <a data-term="t5">5</a> <a data-term="t6">6</a></p>' } });
  const a = r.read('a-one.html');
  const L = 'target="_blank" rel="noopener noreferrer"';
  check('название: ru с заглавной, перед толкованием', a.includes('<a href="/terms/t1_ru.html" ' + L + ' class="pub-term" data-title="Путхуджана" data-interp="Толк.">1</a>'), (a.match(/<a href="\/terms\/t1[^>]*>/) || [])[0]);
  check('название: экранирование и пробелы', a.includes('data-title="A&quot;b &amp; &lt;c&gt; d" data-interp="Толк2."'), (a.match(/<a href="\/terms\/t2[^>]*>/) || [])[0]);
  check('название без толкования: обычная ссылка, без data-title', a.includes('<a href="/terms/t3_ru.html" ' + L + '>3</a>'));
  check('толкование без названия: поповер без data-title', a.includes('<a href="/terms/t4_ru.html" ' + L + ' class="pub-term" data-interp="Без названия.">4</a>'));
  check('пустое название (пробелы): без data-title', a.includes('<a href="/terms/t5_ru.html" ' + L + ' class="pub-term" data-interp="Пробелы.">5</a>'));
  check('название: заглавная только первая буква, term_thai не берётся', a.includes('data-title="Четыре истины" data-interp="Составное."') && !a.includes('ไม่ใช่'));
  const th = makeEnv({ json: { 'publication_1_thai.json': tileTh() }, covers: cov(),
    terms: { 't2_ru.json': { term_ru: 'русское', interpretation: 'рус' }, 't2_thai.json': { term_thai: 'ตัณหา', interpretation: 'คำอธิบาย' } },
    html: { 'b-one.html': BODY_TH + '<p><a data-term="t2">คำ</a></p>' } });
  const b = th.read('b-one.html');
  check('название thai: из term_thai, без смены регистра', th.errors.length === 0 && b.includes('class="pub-term" data-title="ตัณหา" data-interp="คำอธิบาย"') && !b.includes('Русское'), JSON.stringify(th.errors));
}


// ===== Новые обогатители: доп. инфо (21), галерея (22, мягкая 23), разделитель =====

// 14. Доп. инфо
{
  const r = one(BODY + '<p>Слово <span data-info="Устойчивая форма организации общества.">институция</span> и <span data-info="Толк &quot;2&quot;." data-title="Институция">институции</span>.</p>');
  const a = r.read('a-one.html');
  check('инфо: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('инфо: разметка с заглавным словом из текста', a.includes('<span class="pub-info" data-title="Институция" data-interp="Устойчивая форма организации общества." title="Устойчивая форма организации общества.">институция</span>'), (a.match(/<span class="pub-info"[^>]*>[^<]*<\/span>/g) || []).join(' | '));
  check('инфо: начальная форма из data-title, экранирование', a.includes('<span class="pub-info" data-title="Институция" data-interp="Толк &quot;2&quot;." title="Толк &quot;2&quot;.">институции</span>'));
  check('инфо: data-info не остаётся в странице', !a.includes('data-info='));
  const th = makeEnv({ json: { 'publication_1_thai.json': tileTh() }, covers: cov(), html: { 'b-one.html': BODY_TH + '<p><span data-info="คำอธิบาย">สถาบัน</span></p>' } });
  check('инфо thai: слово как есть', th.errors.length === 0 && th.read('b-one.html').includes('<span class="pub-info" data-title="สถาบัน" data-interp="คำอธิบาย" title="คำอธิบาย">สถาบัน</span>'), JSON.stringify(th.errors));
  const w = one(BODY + '<div data-widget="checklist"><ul><li>Понять <span data-info="Толк.">институцию</span></li></ul></div><div data-widget="faq"><details><summary>В?</summary><p>Это <span data-info="Толк.">институция</span>.</p></details></div>');
  check('инфо: допускается в чек-листе и ответе faq', w.errors.length === 0 && count(w.read('a-one.html'), 'class="pub-info"') === 2, JSON.stringify(w.errors));
  const bad21 = (name, html) => {
    const x = one(BODY + html);
    check('21 ' + name, x.codes.includes(21) && !x.codes.includes(11) && !x.has('a-one.html'), JSON.stringify(x.codes));
  };
  bad21('пустое толкование', '<p><span data-info="  ">слово</span></p>');
  bad21('нет data-info', '<p><span>слово</span></p>');
  bad21('пустое слово', '<p><span data-info="Толк."> </span></p>');
  bad21('пустой data-title', '<p><span data-info="Толк." data-title=" ">слово</span></p>');
  bad21('лишний атрибут', '<p><span data-info="Толк." class="x">слово</span></p>');
  bad21('тег внутри', '<p><span data-info="Толк."><strong>слово</strong></span></p>');
  bad21('внутри ссылки на термин', '<p><a data-term="t1"><span data-info="Толк.">слово</span></a></p>');
  bad21('внутри внешней ссылки', '<p><a href="https://example.com/"><span data-info="Толк.">слово</span></a></p>');
}

// Обложка: тёмная версия «имя-dark.png» того же размера — пара картинок в статье и в плитке списка
{
  const BODYC = '<p>' + 'Текст статьи для проверки обложки. '.repeat(12) + '</p>';
  const d = one(BODYC, { covers: Object.assign(cov(), { 'c1-dark.png': png(1200, 630) }) });
  const a = d.read('a-one.html'), l = d.read('index.html');
  check('обложка: тёмная версия — без ошибок и предупреждений', d.errors.length === 0 && d.warnings.length === 0, JSON.stringify(d.errors.concat(d.warnings)));
  check('обложка: тёмная версия — пара в статье', a.includes('<figure class="pub-cover"><img class="pub-img-light" src="/publications/covers/c1.png" alt="Заголовок статьи" width="1200" height="630"><img class="pub-img-dark" src="/publications/covers/c1-dark.png" alt="Заголовок статьи" width="1200" height="630"></figure>'));
  check('обложка: тёмная версия — пара в плитке списка', l.includes('<span class="pub-tile-cover"><img class="pub-img-light" src="/publications/covers/c1.png" alt="" loading="lazy" width="1200" height="630"><img class="pub-img-dark" src="/publications/covers/c1-dark.png"'));
  check('обложка: og:image — светлая', a.includes('covers/c1.png"') && !/og:image" content="[^"]*-dark/.test(a));
  const n = one(BODYC);
  check('обложка без тёмной версии — разметка прежняя', n.read('a-one.html').includes('<figure class="pub-cover"><img src="/publications/covers/c1.png" alt="Заголовок статьи" width="1200" height="630"></figure>') && n.read('index.html').includes('<span class="pub-tile-cover"><img src="/publications/covers/c1.png" alt="" loading="lazy" width="1200" height="630"></span>'));
  const w = one(BODYC, { covers: Object.assign(cov(), { 'c1-dark.png': png(1000, 630) }) });
  check('обложка: тёмная версия другого размера — предупреждение, только светлая', w.errors.length === 0 && w.warnings.some(x => x.msg.includes('c1-dark.png')) && !w.read('a-one.html').includes('pub-img-dark'), JSON.stringify(w.warnings));
}

// 15. Галерея
const GPH = () => ({ 'p1.jpg': jpg(1200, 800), 'p2.jpg': jpg(1600, 1200), 'small.png': png(400, 300) });
const G2 = '<div data-widget="gallery">'
  + '<figure><img src="p1.jpg" data-place="Таиланд, Пхукет" data-date="2023"><figcaption>Уборка пляжа.</figcaption></figure>'
  + '<figure><img src="p2.jpg"></figure>'
  + '</div>';
const gal = (html, extra) => makeEnv(Object.assign({ json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': BODY + html }, covers: cov(), gallery: GPH() }, extra || {}));
{
  const r = gal(G2);
  const a = r.read('a-one.html');
  check('галерея: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('галерея: обёртка заменена разметкой как на «О монахе»', a.includes('<section class="gallery" aria-label="Фото"><ul class="gallery-grid">') && noWidgetLeft(a) && count(a, '<li><figure class="gallery-item">') === 2);
  check('галерея: фото с описанием, местом и датой', a.includes('<li><figure class="gallery-item"><a class="gallery-link" href="/publications/gallery/p1.jpg" data-meta="Таиланд, Пхукет, 2023"><img src="/publications/gallery/thumbs/p1.jpg" alt="Уборка пляжа." width="600" height="400" loading="lazy" decoding="async"></a><figcaption>Уборка пляжа.</figcaption></figure></li>'), (a.match(/<li><figure class="gallery-item">[\s\S]*?<\/li>/) || [''])[0]);
  check('галерея: фото без описания, места и даты', a.includes('<li><figure class="gallery-item"><a class="gallery-link" href="/publications/gallery/p2.jpg"><img src="/publications/gallery/thumbs/p2.jpg" alt="" width="600" height="450" loading="lazy" decoding="async"></a></figure></li>'));
  check('галерея: превью созданы', readSafe(path.join(r.pubDir, 'gallery/thumbs/p1.jpg')) === 'thumb:p1.jpg:600' && fs.existsSync(path.join(r.pubDir, 'gallery/thumbs/p2.jpg')));
  check('галерея: подключены скрипт и стили галереи', a.includes('src="/js/gallery.js"') && a.includes('<link rel="stylesheet" href="/css/gallery.css">'));
  const th = makeEnv({ json: { 'publication_1_thai.json': tileTh() }, covers: cov(), gallery: GPH(), html: { 'b-one.html': BODY_TH + '<div data-widget="gallery"><figure><img src="p1.jpg" data-place="ภูเก็ต" data-date="๒๕๖๖"><figcaption>ภาพ</figcaption></figure></div>' } });
  check('галерея thai: aria-label «ภาพ»', th.errors.length === 0 && th.read('b-one.html').includes('<section class="gallery" aria-label="ภาพ">') && th.read('b-one.html').includes('data-meta="ภูเก็ต, ๒๕๖๖"'), JSON.stringify(th.errors));
  const one1 = gal('<div data-widget="gallery"><figure><img src="p1.jpg" data-date="июль 2025"></figure></div>');
  check('галерея: одно фото, только дата', one1.errors.length === 0 && one1.read('a-one.html').includes('data-meta="июль 2025"'), JSON.stringify(one1.errors));
  const sm = gal('<div data-widget="gallery"><figure><img src="small.png"></figure></div>');
  check('галерея: узкое фото — превью в исходном размере', sm.errors.length === 0 && sm.read('a-one.html').includes('<img src="/publications/gallery/thumbs/small.png" alt="" width="400" height="300"'), JSON.stringify(sm.errors));
  const ex = gal(BODY + '<p>Картинки: <img src="c1.png" alt="рисунок"></p>');
  check('без галереи скрипт и стили галереи не подключаются', ex.errors.length === 0 && !ex.read('a-one.html').includes('/js/gallery.js') && !ex.read('a-one.html').includes('gallery.css'));
  check('галерея не меняет sitemap', gal(G2).sitemap === gal('').sitemap);
  // Галерея 2.0: форма плиток по фото — горизонтальные 3:2 (без класса), вертикальные 3:4, смешанные — квадрат
  check('галерея: все фото горизонтальные — класс формы не ставится', gal(G2).read('a-one.html').includes('<section class="gallery" aria-label'));
  const GV = '<div data-widget="gallery"><figure><img src="v1.jpg"></figure><figure><img src="v2.jpg"></figure></div>';
  const pv = gal(GV, { gallery: Object.assign(GPH(), { 'v1.jpg': jpg(900, 1600), 'v2.jpg': jpg(900, 1600) }) });
  check('галерея: все фото вертикальные — плитки 3:4 (gallery--portrait)', pv.errors.length === 0 && pv.read('a-one.html').includes('<section class="gallery gallery--portrait"'));
  const mx = gal('<div data-widget="gallery"><figure><img src="p1.jpg"></figure><figure><img src="v1.jpg"></figure></div>', { gallery: Object.assign(GPH(), { 'v1.jpg': jpg(900, 1600) }) });
  check('галерея: горизонтальные и вертикальные вместе — квадратные плитки (gallery--mixed)', mx.errors.length === 0 && mx.read('a-one.html').includes('<section class="gallery gallery--mixed"'));
  // Тёмная версия фото: «имя-dark.jpg» того же размера → два превью и data-dark для окна просмотра
  const dk = gal(G2, { gallery: Object.assign(GPH(), { 'p1-dark.jpg': jpg(1200, 800) }) });
  const da = dk.read('a-one.html');
  check('галерея: тёмная версия — без ошибок и предупреждений', dk.errors.length === 0, JSON.stringify(dk.errors));
  check('галерея: тёмная версия — два превью и data-dark', da.includes('<a class="gallery-link" href="/publications/gallery/p1.jpg" data-dark="/publications/gallery/p1-dark.jpg" data-meta="Таиланд, Пхукет, 2023"><img class="pub-img-light" src="/publications/gallery/thumbs/p1.jpg" alt="Уборка пляжа." width="600" height="400" loading="lazy" decoding="async"><img class="pub-img-dark" src="/publications/gallery/thumbs/p1-dark.jpg" alt="Уборка пляжа." width="600" height="400" loading="lazy" decoding="async"></a>'), (da.match(/<li><figure class="gallery-item">[\s\S]*?<\/li>/) || [''])[0]);
  check('галерея: превью тёмной версии создано', fs.existsSync(path.join(dk.pubDir, 'gallery/thumbs/p1-dark.jpg')));
  check('галерея: фото без тёмной версии — разметка прежняя', da.includes('<a class="gallery-link" href="/publications/gallery/p2.jpg"><img src="/publications/gallery/thumbs/p2.jpg" alt=""'));
  const dw = gal(G2, { gallery: Object.assign(GPH(), { 'p1-dark.jpg': jpg(1000, 800) }) });
  const dwa = dw.read('a-one.html');
  check('галерея: тёмная версия другого размера — мягкая ошибка 23, показано светлое фото', dw.codes.join() === '23' && dw.errors.every(e => e.soft) && !dwa.includes('data-dark=') && dwa.includes('<img src="/publications/gallery/thumbs/p1.jpg"'), JSON.stringify(dw.errors));
}
{
  // Превью: повторная сборка не пересоздаёт, изменённое фото — пересоздаёт, лишние превью удаляются
  const root = gal(G2);
  const before = thumbCalls;
  const again = gal(G2, { before: pub => {
    fs.mkdirSync(path.join(pub, 'gallery/thumbs'), { recursive: true });
    ['p1.jpg', 'p2.jpg', 'old.jpg'].forEach(f => copySafe(path.join(root.pubDir, 'gallery/thumbs', f === 'old.jpg' ? 'p1.jpg' : f), path.join(pub, 'gallery/thumbs', f)));
    copySafe(path.join(root.pubDir, 'gallery/thumbs/.sources.json'), path.join(pub, 'gallery/thumbs/.sources.json'));
  } });
  check('превью: при неизменных фото не пересоздаются', again.errors.length === 0 && thumbCalls === before, 'вызовов: ' + (thumbCalls - before));
  check('превью: лишнее превью удалено', !fs.existsSync(path.join(again.pubDir, 'gallery/thumbs/old.jpg')));
  const b2 = thumbCalls;
  const changed = gal(G2, { gallery: Object.assign(GPH(), { 'p1.jpg': jpg(1000, 500) }), before: pub => {
    fs.mkdirSync(path.join(pub, 'gallery/thumbs'), { recursive: true });
    ['p1.jpg', 'p2.jpg', '.sources.json'].forEach(f => copySafe(path.join(root.pubDir, 'gallery/thumbs', f), path.join(pub, 'gallery/thumbs', f)));
  } });
  check('превью: изменённое фото пересоздаётся (только оно)', thumbCalls - b2 === 1 && changed.read('a-one.html').includes('<img src="/publications/gallery/thumbs/p1.jpg" alt="Уборка пляжа." width="600" height="300"'), 'вызовов: ' + (thumbCalls - b2));
  const none = gal(G2, { thumbnailer: false });
  check('нет инструмента превью: показывается большое фото, без ошибки', none.errors.length === 0 && none.read('a-one.html').includes('<img src="/publications/gallery/p1.jpg" alt="Уборка пляжа." width="1200" height="800"'), JSON.stringify(none.errors));
}
{
  const bad22 = (name, html) => {
    const x = gal(html);
    check('22 ' + name, x.codes.includes(22) && !x.codes.includes(11) && !x.has('a-one.html'), JSON.stringify(x.codes));
  };
  bad22('пустая галерея', '<div data-widget="gallery"></div>');
  bad22('текст в обёртке', '<div data-widget="gallery">текст<figure><img src="p1.jpg"></figure></div>');
  bad22('абзац в обёртке', '<div data-widget="gallery"><p>а</p></div>');
  bad22('figure без img', '<div data-widget="gallery"><figure><figcaption>а</figcaption></figure></div>');
  bad22('два img в figure', '<div data-widget="gallery"><figure><img src="p1.jpg"><img src="p2.jpg"></figure></div>');
  bad22('путь в src', '<div data-widget="gallery"><figure><img src="../covers/c1.png"></figure></div>');
  bad22('ссылка в src', '<div data-widget="gallery"><figure><img src="https://example.com/a.jpg"></figure></div>');
  bad22('лишний атрибут img', '<div data-widget="gallery"><figure><img src="p1.jpg" class="x"></figure></div>');
  bad22('тег в figcaption', '<div data-widget="gallery"><figure><img src="p1.jpg"><figcaption><strong>а</strong></figcaption></figure></div>');
  bad22('пустая figcaption', '<div data-widget="gallery"><figure><img src="p1.jpg"><figcaption> </figcaption></figure></div>');
  const nested = gal('<div data-widget="faq"><details><summary>В?</summary>' + G2 + '</details></div>');
  check('галерея внутри другой обёртки: 16', nested.codes.includes(16) && !nested.has('a-one.html'), JSON.stringify(nested.codes));
  const fig = gal('<figure><img src="p1.jpg" alt="а" data-place="x"></figure>');
  check('data-place вне галереи не разрешён (11)', fig.codes.includes(11), JSON.stringify(fig.codes));
}
{
  const soft = gal('<div data-widget="gallery"><figure><img src="p1.jpg"></figure><figure><img src="nope.jpg"></figure></div>');
  check('23 нет файла: фото пропущено, статья опубликована', soft.codes.join() === '23' && soft.errors[0].soft && soft.has('a-one.html') && count(soft.read('a-one.html'), 'class="gallery-item"') === 1, JSON.stringify(soft.errors));
  const big = Buffer.concat([jpg(1200, 800), Buffer.alloc(1024 * 1024 + 10)]);
  const b = gal('<div data-widget="gallery"><figure><img src="big.jpg"></figure></div>', { gallery: Object.assign(GPH(), { 'big.jpg': big }) });
  check('23 больше 1 МБ: фото пропущено, пустая галерея не выводится', b.codes.join() === '23' && b.has('a-one.html') && !b.read('a-one.html').includes('class="gallery"'), JSON.stringify(b.codes));
  const txt = gal('<div data-widget="gallery"><figure><img src="t.jpg"></figure></div>', { gallery: Object.assign(GPH(), { 't.jpg': 'не картинка' }) });
  check('23 не картинка', txt.codes.join() === '23' && txt.has('a-one.html'), JSON.stringify(txt.codes));
  const cv = gal('<div data-widget="gallery"><figure><img src="c1.png"></figure></div>');
  check('23 фото из covers/ галерея не берёт', cv.codes.join() === '23', JSON.stringify(cv.codes));
}

// 16. Разделитель
{
  const r = one(BODY + '<hr>' + BODY);
  check('разделитель <hr> проходит как есть', r.errors.length === 0 && r.read('a-one.html').includes(BODY + '<hr>' + BODY), JSON.stringify(r.errors));
}

// ===== Обогатитель «Приложение» (TZ_app_paticcasamuppada.md): 24 — обёртка (ошибка), 25 — приложение/данные (мягкая) =====
const APP_JSON = (o) => Object.assign({ name: 'demo', version: '1.0', title: { ru: 'Тренажёр', thai: 'แบบฝึก' }, description: { ru: 'Описание тренажёра.', thai: 'คำอธิบาย' }, langs: ['ru', 'thai'] }, o);
const APP_DATA = (lang, o) => Object.assign({ app: 'demo', lang, version: '1.0', items: ['a', 'b'], note: 'x</script><b>' }, o);
const APP_FILES = (o) => Object.assign({ 'app.json': APP_JSON(), 'app.js': "window.PubApps.register('demo', { mount: function () { return { unmount: function () {} }; } });", 'app.css': '.app-demo { color: red; }', 'data_ru.json': APP_DATA('ru'), 'data_thai.json': APP_DATA('thai') }, o);
const APPW = '<div data-widget="app" data-app="demo"></div>';
const appEnv = (html, apps, extra) => makeEnv(Object.assign({ json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': BODY + html }, covers: cov(), apps: apps === undefined ? { demo: APP_FILES() } : apps }, extra || {}));

// 17. Приложение: карточка, данные, подключение файлов
{
  const r = appEnv(APPW);
  const a = r.read('a-one.html');
  check('приложение: без ошибок', r.errors.length === 0, JSON.stringify(r.errors));
  check('приложение: обёртка заменена карточкой', noWidgetLeft(a) && a.includes('<section class="app-card" data-app="demo" data-app-lang="ru" data-app-version="1.0">'));
  check('приложение: название и описание из app.json на языке статьи', a.includes('<p class="app-card-title">Тренажёр</p>') && a.includes('<p class="app-card-desc">Описание тренажёра.</p>'));
  check('приложение: кнопка «Запустить» скрыта до запуска скрипта, текст без JS виден', a.includes('<button type="button" class="app-card-btn" hidden>Запустить</button>') && a.includes('<p class="app-card-nojs">Для приложения нужен JavaScript</p>'));
  const m = a.match(/<script type="application\/json" data-app-data="demo">([\s\S]*?)<\/script>/);
  check('приложение: данные встроены в страницу', !!m);
  check('приложение: в данных «<» экранирован, данные читаются', m && !m[1].includes('<') && JSON.parse(m[1]).note === 'x</script><b>' && JSON.parse(m[1]).lang === 'ru');
  check('приложение: подключены launcher и файлы приложения с версией', a.includes('<script src="/js/app-launcher.js"></script><script src="/publications/apps/demo/app.js?v=1.0"></script>')
    && a.includes('<link rel="stylesheet" href="/css/app-launcher.css">') && a.includes('<link rel="stylesheet" href="/publications/apps/demo/app.css?v=1.0">'));
  check('приложение: launcher подключён после разметки статьи', a.indexOf('/js/app-launcher.js') > a.indexOf('class="app-card"'));
  check('приложение: своей страницы нет, sitemap без apps', !r.sitemap.includes('/apps/') && !r.has('apps.html'));
  const two = appEnv(APPW + BODY + APPW);
  const b = two.read('a-one.html');
  check('приложение дважды: две карточки, данные и файлы один раз', two.errors.length === 0 && count(b, 'class="app-card"') === 2 && count(b, 'data-app-data="demo"') === 1 && count(b, '/js/app-launcher.js') === 1 && count(b, 'apps/demo/app.js') === 1, JSON.stringify(two.errors));
  const th = makeEnv({ json: { 'publication_1_thai.json': tileTh() }, covers: cov(), apps: { demo: APP_FILES() }, html: { 'b-one.html': BODY_TH + APPW } });
  const t = th.read('b-one.html');
  check('приложение thai: подписи и данные на тайском', th.errors.length === 0 && t.includes('<p class="app-card-title">แบบฝึก</p>') && t.includes('data-app-lang="thai"') && t.includes('>เริ่ม</button>') && /"lang":"thai"/.test(t), JSON.stringify(th.errors));
  const nj = appEnv(APPW, { demo: APP_FILES({ 'app.json': APP_JSON({ nojs: { ru: 'Для тренажёра нужен JavaScript', thai: 'แบบฝึกนี้ต้องเปิด JavaScript' } }) }) });
  check('приложение: текст «без JS» из app.json', nj.read('a-one.html').includes('<p class="app-card-nojs">Для тренажёра нужен JavaScript</p>'));
  const ex = one(BODY);
  check('без приложения launcher и стили приложений не подключаются', !ex.read('a-one.html').includes('app-launcher') && !ex.read('a-one.html').includes('/apps/'));
}

// 18. Ошибка 24: обёртка приложения — статья не создаётся
{
  const bad24 = (name, html) => {
    const r = appEnv(html);
    check('24 ' + name, r.codes.includes(24) && !r.has('a-one.html'), JSON.stringify(r.codes));
  };
  bad24('нет data-app', '<div data-widget="app"></div>');
  bad24('пустой data-app', '<div data-widget="app" data-app=""></div>');
  bad24('имя с заглавными', '<div data-widget="app" data-app="Demo"></div>');
  bad24('имя с путём', '<div data-widget="app" data-app="../demo"></div>');
  bad24('обёртка не пустая', '<div data-widget="app" data-app="demo">текст</div>');
  const extra = appEnv('<div data-widget="app" data-app="demo" data-x="1"></div>');
  check('лишний атрибут у обёртки app: 16', extra.codes.includes(16) && !extra.has('a-one.html'), JSON.stringify(extra.codes));
  const dp = appEnv('<div data-widget="gallery" data-app="demo"><figure><img src="p1.jpg"></figure></div>');
  check('data-app у другой обёртки не разрешён (16)', dp.codes.includes(16), JSON.stringify(dp.codes));
  const nested = appEnv('<div data-widget="faq"><details><summary>В?</summary>' + APPW + '</details></div>');
  check('приложение внутри другой обёртки: 16', nested.codes.includes(16) && !nested.has('a-one.html'), JSON.stringify(nested.codes));
}

// 19. Мягкая ошибка 25: карточки нет, статья публикуется
{
  const soft25 = (name, apps, html) => {
    const r = appEnv(html || APPW, apps);
    const a = r.read('a-one.html');
    check('25 ' + name, r.codes.join() === '25' && r.errors[0].soft && r.has('a-one.html') && !a.includes('app-card') && !a.includes('app-launcher') && !a.includes('data-app-data'), JSON.stringify(r.errors));
  };
  soft25('нет приложения', {});
  soft25('нет app.js', { demo: (() => { const f = APP_FILES(); delete f['app.js']; return f; })() });
  soft25('нет app.css', { demo: (() => { const f = APP_FILES(); delete f['app.css']; return f; })() });
  soft25('нет данных на язык статьи', { demo: (() => { const f = APP_FILES(); delete f['data_ru.json']; return f; })() });
  soft25('битый app.json', { demo: APP_FILES({ 'app.json': '{ сломано' }) });
  soft25('чужое имя в app.json', { demo: APP_FILES({ 'app.json': APP_JSON({ name: 'other' }) }) });
  soft25('язык не в langs', { demo: APP_FILES({ 'app.json': APP_JSON({ langs: ['thai'] }) }) });
  soft25('нет названия на языке статьи', { demo: APP_FILES({ 'app.json': APP_JSON({ title: { thai: 'แบบฝึก' } }) }) });
  soft25('битые данные', { demo: APP_FILES({ 'data_ru.json': '{ сломано' }) });
  soft25('данные другого языка', { demo: APP_FILES({ 'data_ru.json': APP_DATA('thai') }) });
  soft25('версия данных не совпадает', { demo: APP_FILES({ 'data_ru.json': APP_DATA('ru', { version: '0.9' }) }) });
  soft25('check.js нашёл ошибки', { demo: APP_FILES({ 'check.js': "module.exports = function (d, o) { return d.items.length === 3 ? [] : ['нужно 3 пункта, а не ' + d.items.length]; };" }) });
  soft25('check.js упал', { demo: APP_FILES({ 'check.js': "module.exports = function () { throw new Error('бум'); };" }) });
  const ok = appEnv(APPW, { demo: APP_FILES({ 'check.js': "module.exports = function (d, o) { return o.all.thai && o.all.thai.items.length === d.items.length ? [] : ['разные пункты']; };" }) });
  check('check.js без ошибок: карточка есть, check.js видит оба языка', ok.errors.length === 0 && ok.read('a-one.html').includes('class="app-card"'), JSON.stringify(ok.errors));
  const msg = appEnv(APPW, {});
  check('25: сообщение называет приложение и папку', msg.errors[0] && /приложение «demo»/.test(msg.errors[0].msg) && /publications\/apps\/demo/.test(msg.errors[0].msg), msg.errors[0] && msg.errors[0].msg);
}

// 20. Разметка Article + BreadcrumbList и даты по истории git
{
  const SITE = 'https://indapanno.github.io';
  const cfg = require('./site-config.js');
  const graphOf = h => { const m = h.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/); try { const j = m ? JSON.parse(m[1]) : null; return j && j['@graph'] ? j['@graph'] : []; } catch (e) { return []; } };
  const typeOf = (h, t) => graphOf(h).find(x => x && x['@type'] === t);
  const crumbs = h => { const b = typeOf(h, 'BreadcrumbList'); return b ? b.itemListElement.map(i => i.position + ':' + i.name + ':' + i.item).join('|') : ''; };
  const metaOf = (h, p) => { const m = h.match(new RegExp('<meta property="' + p + '" content="([^"]*)">')); return m ? m[1] : null; };

  // Без истории git: разметка есть, дат нет
  const r0 = one(BODY);
  const a0 = r0.read('a-one.html'), art0 = typeOf(a0, 'Article');
  check('Article: поля статьи', !!art0 && art0['@id'] === SITE + '/publications/a-one.html#article' && art0.url === SITE + '/publications/a-one.html' && art0.mainEntityOfPage === art0.url
    && art0.headline === 'Заголовок статьи' && art0.description === 'Короткий лид статьи.' && art0.inLanguage === 'ru'
    && art0.image && art0.image.url === SITE + '/publications/covers/c1.png' && art0.image.width === 1200 && art0.image.height === 630, JSON.stringify(art0));
  check('Article: автор — Индапаньо со ссылкой на «О монахе», сайт', !!art0 && art0.author.name === 'Индапаньо' && art0.author.url === SITE + '/about/phra_ru.html'
    && art0.isPartOf && art0.isPartOf.url === SITE + '/');
  check('BreadcrumbList: навигатор → публикации → статья', crumbs(a0) === '1:Навигатор по терминам:' + SITE + '/|2:Публикации:' + SITE + '/publications/|3:Заголовок статьи:' + SITE + '/publications/a-one.html', crumbs(a0));
  check('без истории git: нет дат в разметке, article:*_time и lastmod', !!art0 && !('datePublished' in art0) && !('dateModified' in art0)
    && !a0.includes('article:published_time') && !a0.includes('article:modified_time') && !r0.sitemap.includes('<lastmod>'));
  check('Article: одна разметка на статью, в списке её нет', count(a0, 'application/ld+json') === 1 && !r0.read('index.html').includes('"Article"'));

  // «<» в тексте не закрывает тег разметки
  const rx = makeEnv({ json: { 'publication_1_ru.json': tile({ headline: 'Тег </script> в заголовке' }) }, html: { 'a-one.html': BODY }, covers: cov() });
  const ax = rx.read('a-one.html'), artx = typeOf(ax, 'Article');
  check('Article: «<» экранирован (\\u003c), JSON читается', !!artx && artx.headline === 'Тег </script> в заголовке' && ax.includes('\\u003c/script>'), JSON.stringify(rx.errors));

  // Тайская статья
  const rt = makeEnv({ json: { 'publication_1_thai.json': tileTh() }, html: { 'b-one.html': BODY_TH }, covers: cov() });
  const at = rt.read('b-one.html'), artt = typeOf(at, 'Article');
  check('Article thai: язык th, автор พระอินทปัญโญ, «О монахе» на тайском', !!artt && artt.inLanguage === 'th' && artt.author.name === 'พระอินทปัญโญ' && artt.author.url === SITE + '/about/phra_thai.html'
    && artt.isPartOf.url === cfg.absUrl(cfg.navHomePath('thai')), JSON.stringify(artt));
  const bt = typeOf(at, 'BreadcrumbList');
  check('BreadcrumbList thai: адреса тайского навигатора и списка', !!bt && bt.itemListElement[0].item === cfg.absUrl(cfg.navHomePath('thai')) && bt.itemListElement[1].item === cfg.publications.url('thai', 1)
    && bt.itemListElement[2].item === SITE + '/publications/b-one.html');

  // С историей git: D1 — всё; D2 — текст статьи 1; D3 — JSON статьи 2; D4 — термин (не исходник публикаций); D5 — обложка статьи 2
  const rg = makeEnv({
    json: { 'publication_1_ru.json': tile(), 'publication_2_ru.json': tile({ headline: 'Вторая статья', html: 'a-two.html', cover: 'c2.png' }) },
    html: { 'a-one.html': BODY, 'a-two.html': BODY }, covers: { 'c1.png': png(1200, 630), 'c2.png': png(1200, 630) },
    before: pubDir => {
      const site = path.dirname(pubDir), src = path.join(site, '_src/publications');
      gitAt(site, SEC(D1), true);
      fs.appendFileSync(path.join(src, 'html/a-one.html'), '\n'); gitAt(site, SEC(D2));
      fs.writeFileSync(path.join(src, 'json/publication_2_ru.json'), JSON.stringify(tile({ headline: 'Вторая статья', lead: 'Новый лид второй статьи.', html: 'a-two.html', cover: 'c2.png' }))); gitAt(site, SEC(D3));
      fs.writeFileSync(path.join(site, 'json/t1_ru.json'), '{"x":1}'); gitAt(site, SEC(D4));
      fs.writeFileSync(path.join(pubDir, 'covers/c2.png'), png(1200, 630, 8)); gitAt(site, SEC(D5));
    }
  });
  check('git: сборка без ошибок', rg.errors.length === 0, JSON.stringify(rg.errors));
  const g1 = rg.read('a-one.html'), g2 = rg.read('a-two.html'), ga1 = typeOf(g1, 'Article'), ga2 = typeOf(g2, 'Article');
  check('git: статья 1 — опубликована D1, изменена D2 (текст)', metaOf(g1, 'article:published_time') === ISO(D1) && metaOf(g1, 'article:modified_time') === ISO(D2)
    && !!ga1 && ga1.datePublished === ISO(D1) && ga1.dateModified === ISO(D2), metaOf(g1, 'article:published_time') + ' / ' + metaOf(g1, 'article:modified_time'));
  check('git: статья 2 — опубликована D1 (правка JSON D3 не меняет), изменена D5 (обложка), термин D4 не влияет', metaOf(g2, 'article:published_time') === ISO(D1) && metaOf(g2, 'article:modified_time') === ISO(D5)
    && !!ga2 && ga2.datePublished === ISO(D1) && ga2.dateModified === ISO(D5), metaOf(g2, 'article:modified_time'));
  check('git: lastmod статей и списка в sitemap_publications.xml', lastmodOf(rg.sitemap, 'https://indapanno.github.io/publications/a-one.html') === ISO(D2)
    && lastmodOf(rg.sitemap, SITE + '/publications/a-two.html') === ISO(D5) && lastmodOf(rg.sitemap, SITE + '/publications/') === ISO(D5), rg.sitemap);
  // Новая статья (JSON, текст, обложка), ещё не закоммиченная: страница есть, дат нет
  const rn = makeEnv({
    json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': BODY }, covers: cov(),
    before: pubDir => {
      const site = path.dirname(pubDir), src = path.join(site, '_src/publications');
      gitAt(site, SEC(D1), true);
      fs.writeFileSync(path.join(src, 'json/publication_2_ru.json'), JSON.stringify(tile({ headline: 'Новая', html: 'a-new.html', cover: 'c3.png' })));
      fs.writeFileSync(path.join(pubDir, 'covers/c3.png'), png(1200, 630));
      fs.writeFileSync(path.join(src, 'html/a-new.html'), BODY);
    }
  });
  const an = rn.read('a-new.html');
  check('git: незакоммиченная статья — страница есть, без дат и lastmod', an.length > 0 && !an.includes('article:published_time') && lastmodOf(rn.sitemap, SITE + '/publications/a-new.html') === null
    && lastmodOf(rn.sitemap, SITE + '/publications/a-one.html') === ISO(D1), rn.sitemap);
}

// Обложки по сезонам (season-covers.js, js/season-cover.js)
{
  const Season = require('./season-covers.js');
  const months = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(Season.seasonOfMonth).join();
  check('сезоны: зима — декабрь–март, весна — апрель–май, лето — июнь–август, осень — сентябрь–ноябрь',
    months === 'winter,winter,winter,spring,spring,summer,summer,summer,autumn,autumn,autumn,winter', months);
  check('сезоны: дата сборки по Москве (31 марта 21:30 UTC — уже 1 апреля, весна)',
    Season.seasonAt(new Date('2027-03-31T21:30:00Z')) === 'spring' && Season.seasonAt(new Date('2027-03-31T20:30:00Z')) === 'winter'
    && Season.seasonAt('2027-04-01') === 'spring' && Season.seasonAt('2027-11-30') === 'autumn' && Season.seasonAt('2027-12-01') === 'winter');
  let threw = false; try { Season.seasonAt('1 апреля'); } catch (e) { threw = true; }
  check('сезоны: неверная дата PUB_DATE — ошибка, а не тихая зима', threw);

  // Браузерный скрипт: те же месяцы, замена src по data-seasons, чужие адреса не ставит
  const vm = require('vm');
  const code = fs.readFileSync(path.join(REPO, 'js/season-cover.js'), 'utf8');
  const map = { winter: '/publications/covers/x.jpg', spring: '/publications/covers/x-spring.jpg', summer: '/publications/covers/x-summer.jpg', autumn: '/publications/covers/x-autumn.jpg' };
  const runAt = (month, m, start) => {
    const img = { a: { src: start || map.winter, 'data-seasons': JSON.stringify(m || map) }, getAttribute(k) { return this.a[k]; }, setAttribute(k, v) { this.a[k] = v; } };
    const RealDate = Date;
    const FakeDate = function () { return new RealDate(2027, month - 1, 15); };
    vm.runInNewContext(code, { Date: FakeDate, JSON, document: { querySelectorAll: () => [img] } });
    return img.a.src;
  };
  let same = true;
  for (let mo = 1; mo <= 12; mo++) if (runAt(mo) !== map[Season.seasonOfMonth(mo)]) same = false;
  check('скрипт: по месяцу устройства — тот же сезон, что у сборки', same);
  check('скрипт: нет файла сезона — основная обложка', runAt(5, { winter: map.winter, summer: map.summer }, map.summer) === map.winter);
  check('скрипт: чужой адрес не ставится', runAt(5, { winter: map.winter, spring: 'https://evil.example/x.jpg' }) === map.winter);
  check('скрипт: битый data-seasons — картинка не трогается', (() => {
    const img = { a: { src: map.winter, 'data-seasons': '{oops' }, getAttribute(k) { return this.a[k]; }, setAttribute(k, v) { this.a[k] = v; } };
    vm.runInNewContext(code, { Date, JSON, document: { querySelectorAll: () => [img] } });
    return img.a.src === map.winter;
  })());

  const P = '/publications/covers/';
  const four = { 'c1.png': png(1200, 630), 'c1-dark.png': png(1200, 630) };
  Season.EXTRA.forEach(s => { four['c1-' + s + '.png'] = png(1200, 630); four['c1-' + s + '-dark.png'] = png(1200, 630); });
  const at = (date, covers, o) => makeEnv({ json: { 'publication_1_ru.json': tile(), 'publication_2_ru.json': tile({ cover: 'c2.png', html: 'a-two.html', headline: 'Вторая' }) },
    html: { 'a-one.html': BODY, 'a-two.html': BODY }, covers: Object.assign({ 'c2.png': png(1200, 630) }, covers), date });
  const ogOf = h => (h.match(/property="og:image" content="([^"]*)"/) || [])[1] || '';
  const exp = { '2027-01-10': 'c1', '2027-04-10': 'c1-spring', '2027-07-10': 'c1-summer', '2027-10-10': 'c1-autumn' };
  Object.keys(exp).forEach(d => {
    const r = at(d, four), a = r.read('a-one.html'), list = r.read('index.html'), e = exp[d];
    check('сезон ' + d + ': обложка статьи, светлая и тёмная', a.includes('<img class="pub-img-light" src="' + P + e + '.png"') && a.includes('<img class="pub-img-dark" src="' + P + e + '-dark.png"'), a.slice(a.indexOf('pub-cover'), a.indexOf('pub-cover') + 400));
    check('сезон ' + d + ': og:image и разметка статьи', ogOf(a).endsWith(P + e + '.png') && a.includes('"ImageObject","url":"' + ogOf(a) + '"'), ogOf(a));
    check('сезон ' + d + ': плитка в списке', list.includes('<img class="pub-img-light" src="' + P + e + '.png"'));
    check('сезон ' + d + ': без ошибок и предупреждений о сезонах', r.errors.length === 0 && !r.warnings.some(w => /сезон/.test(w.msg)), JSON.stringify(r.errors.concat(r.warnings)));
  });
  const w = at('2027-01-10', four), wa = w.read('a-one.html');
  const ds = (wa.match(/class="pub-img-light" src="[^"]*" data-seasons="([^"]*)"/) || [])[1] || '';
  const dsObj = (() => { try { return JSON.parse(ds.replace(/&quot;/g, '"').replace(/&amp;/g, '&')); } catch (e) { return null; } })();
  check('data-seasons: адреса всех четырёх сезонов', dsObj && dsObj.winter === P + 'c1.png' && dsObj.spring === P + 'c1-spring.png' && dsObj.summer === P + 'c1-summer.png' && dsObj.autumn === P + 'c1-autumn.png', ds);
  check('data-seasons: у тёмной — тёмные', wa.includes('data-seasons="{&quot;winter&quot;:&quot;' + P + 'c1-dark.png&quot;'));
  check('скрипт сезонов: на странице статьи и списка — один раз', wa.split('/js/season-cover.js').length === 2 && w.read('index.html').split('/js/season-cover.js').length === 2);
  check('без сезонных обложек: ни data-seasons, ни скрипта', !w.read('a-two.html').includes('data-seasons') && !w.read('a-two.html').includes('season-cover.js'));
  check('без сезонных обложек: обложка как прежде', w.read('a-two.html').includes('<figure class="pub-cover"><img src="' + P + 'c2.png" alt="Вторая" width="1200" height="630"></figure>'));

  // Только часть сезонов: остальные — основная
  const part = { 'c1.png': png(1200, 630), 'c1-summer.png': png(1200, 630) };
  const ps = at('2027-04-10', part), pa = ps.read('a-one.html');
  check('часть сезонов: весной — основная, в data-seasons только зима и лето', pa.includes('<figure class="pub-cover"><img src="' + P + 'c1.png" data-seasons="{&quot;winter&quot;:&quot;' + P + 'c1.png&quot;,&quot;summer&quot;:&quot;' + P + 'c1-summer.png&quot;}"') && ps.errors.length === 0);
  check('часть сезонов: летом — летняя (без тёмной темы — одна картинка)', at('2027-07-10', part).read('a-one.html').includes('<figure class="pub-cover"><img src="' + P + 'c1-summer.png"'));

  // Неполные и битые сезонные файлы
  const warnsOf = r => r.warnings.filter(x => /сезон/.test(x.msg)).map(x => x.msg).join(' | ');
  const noDark = Object.assign({}, four); delete noDark['c1-autumn-dark.png'];
  const nd = at('2027-10-10', noDark);
  check('нет тёмной пары: предупреждение, осенью — основная', /осень.*нет тёмной версии/.test(warnsOf(nd)) && nd.read('a-one.html').includes('pub-img-light" src="' + P + 'c1.png"') && !nd.read('a-one.html').includes('c1-autumn'), warnsOf(nd));
  const big = Object.assign({}, four, { 'c1-spring.png': png(1300, 630) });
  const bg = at('2027-04-10', big);
  check('сезон другого размера: предупреждение, весной — основная', /весна.*1300×630 не совпадает/.test(warnsOf(bg)) && bg.read('a-one.html').includes('pub-img-light" src="' + P + 'c1.png"'), warnsOf(bg));
  const broken = Object.assign({}, four, { 'c1-summer-dark.png': Buffer.from('не картинка') });
  const bk = at('2027-07-10', broken);
  check('битая сезонная: предупреждение, летом — основная, публикация есть', /лето.*не является картинкой/.test(warnsOf(bk)) && bk.has('a-one.html') && bk.errors.length === 0 && !bk.read('a-one.html').includes('c1-summer'), warnsOf(bk));
  const lone = at('2027-04-10', { 'c1.png': png(1200, 630), 'c1-spring-dark.png': png(1200, 630) });
  check('тёмная сезонная без светлой: предупреждение, не показывается', /без светлой/.test(warnsOf(lone)) && !lone.read('a-one.html').includes('spring'), warnsOf(lone));
  const lightOnly = at('2027-04-10', { 'c1.png': png(1200, 630), 'c1-spring.png': png(1200, 630), 'c1-spring-dark.png': png(1200, 630) });
  check('у основной нет тёмной: сезонная тёмная — предупреждение, весной одна светлая', /во всех темах — светлая/.test(warnsOf(lightOnly)) && lightOnly.read('a-one.html').includes('<figure class="pub-cover"><img src="' + P + 'c1-spring.png"'), warnsOf(lightOnly));

  // Плитка этой публикации внутри другой статьи — тоже сезонная, со скриптом
  const ins = makeEnv({ json: { 'publication_1_ru.json': tile(), 'publication_2_ru.json': tile({ cover: 'c2.png', html: 'a-two.html', headline: 'Вторая' }) },
    html: { 'a-one.html': BODY, 'a-two.html': BODY + '<div data-widget="publication" data-publication="a-one.html"></div>' }, covers: Object.assign({ 'c2.png': png(1200, 630) }, four), date: '2027-07-10' });
  const ia = ins.read('a-two.html');
  check('плитка в другой статье: летняя обложка и скрипт', ins.errors.length === 0 && ia.includes('<a class="pub-tile" href="/publications/a-one.html"><span class="pub-tile-cover"><img class="pub-img-light" src="' + P + 'c1-summer.png"') && ia.includes('/js/season-cover.js'), JSON.stringify(ins.errors));

  // Даты статьи: изменение сезонной обложки — изменение статьи
  const rg = makeEnv({ json: { 'publication_1_ru.json': tile() }, html: { 'a-one.html': BODY }, covers: { 'c1.png': png(1200, 630) }, date: '2027-01-10',
    before: pubDir => {
      const site = path.dirname(pubDir);
      gitAt(site, SEC(D1), true);
      fs.writeFileSync(path.join(pubDir, 'covers/c1-spring.png'), png(1200, 630));
      gitAt(site, SEC(D2));
    } });
  check('git: новая сезонная обложка обновляет дату изменения статьи', lastmodOf(rg.sitemap, 'https://indapanno.github.io/publications/a-one.html') === ISO(D2), rg.sitemap);
}

console.log('Пройдено: ' + passed + ', провалено: ' + failed);
if (failed) process.exit(1);
