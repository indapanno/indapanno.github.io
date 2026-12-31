'use strict';
// Клиентская часть «обогатителей публикаций»: `node .github/scripts/test-widgets.js`.
// Лёгкая проверка без браузера и зависимостей: файл скрипта, подключение в шаблонах,
// стили для классов, которые создаёт скрипт, запуск в CI. Поведение (поповер, чек-лист)
// проверяется отдельно в Chromium перед выкаткой (widgets_TZ.md, шаг 4). Окна просмотра фото и рисунков:
// гашение запоздалого click после закрытия касанием и :hover только для мыши — в конце файла.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = process.env.SITE_ROOT || path.resolve(__dirname, '../..');
const read = f => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { return null; } };

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) passed++; else { failed++; console.error('ПРОВАЛ: ' + name + (extra ? ' — ' + extra : '')); }
}

const JS = 'js/publication-widgets.js';
const js = read(JS);

// 1. Файл скрипта
check('скрипт js/publication-widgets.js существует', js !== null);
if (js !== null) {
  const syn = spawnSync(process.execPath, ['--check', path.join(ROOT, JS)], { encoding: 'utf8' });
  check('синтаксис скрипта корректен (node --check)', syn.status === 0, (syn.stderr || '').split('\n')[0]);
  check('скрипт не обращается к сети и не исполняет строки', !/\bfetch\s*\(|XMLHttpRequest|sendBeacon|\beval\s*\(|new Function|document\.write|importScripts/.test(js));
  check('скрипт не вставляет разметку из данных (нет innerHTML/insertAdjacentHTML)', !/innerHTML|insertAdjacentHTML|outerHTML/.test(js));
  check('скрипт без внешних адресов', !/https?:\/\//.test(js));
}
const s = js || '';

// 2. Поповер: классы, подписи, доступность
['pub-popover', 'pub-popover-title', 'pub-popover-text', 'pub-popover-more', 'pub-popover-close'].forEach(c =>
  check('поповер: скрипт использует класс ' + c, s.includes(c)));
check('поповер: источник текста — data-interp, заголовок — data-title', s.includes('data-interp') && s.includes('data-title'));
check('поповер: позиция по точке клика (clientX/clientY и строки ссылки)', /clientX/.test(s) && /clientY/.test(s) && /getClientRects/.test(s));
check('поповер: role="dialog" и aria-expanded', s.includes('dialog') && s.includes('aria-expanded'));
check('поповер: подписи «Закрыть» и «ปิด» для двух языков', s.includes('Закрыть') && s.includes('ปิด') && /documentElement\.lang|\.lang\b/.test(s));
check('поповер: «Подробнее» открывается в новой вкладке (target и rel)', s.includes('_blank') && s.includes('noopener noreferrer'));
check('поповер: подписи «Подробнее» и «รายละเอียด» для двух языков', s.includes('Подробнее') && s.includes('รายละเอียด'));
check('поповер: закрытие по Esc', /Escape|['"]Esc['"]/.test(s));
check('поповер: ссылка со стандартным модификатором не перехватывается', /ctrlKey/.test(s) && /metaKey/.test(s) && /shiftKey/.test(s) && /altKey/.test(s) && /button/.test(s));
check('поповер: уход фокуса закрывает (focusin/focusout или keydown Tab)', /focusin|focusout|['"]Tab['"]/.test(s));

// 2а. Доп. инфо: тот же поповер без ссылки «Подробнее»
check('доп. инфо: скрипт обрабатывает .pub-info с data-interp', /\.pub-info\[data-interp\]/.test(s));
check('доп. инфо: слово доступно с клавиатуры (role="button", tabIndex, Enter/пробел)', /role['"],\s*['"]button/.test(s) && /tabIndex|tabindex/.test(s) && /Enter/.test(s) && /[' ]['"]\s*\|\||e\.key === ' '/.test(s));
check('доп. инфо: системная подсказка title убирается скриптом', /removeAttribute\(['"]title['"]\)/.test(s));
check('доп. инфо: «Подробнее» только у ссылки на термин (есть href)', /getAttribute\(['"]href['"]\)/.test(s) && /if\s*\(\s*href\s*\)|href\s*\?/.test(s));

// 3. Чек-лист: хранение отметок
check('чек-лист: ключ хранения terms-pub-check:', s.includes('terms-pub-check:'));
check('чек-лист: отпечаток FNV-1a (смещение и простое число)', s.includes('2166136261') && s.includes('16777619'));
check('чек-лист: ошибки localStorage перехватываются (try/catch)', /try\s*\{[\s\S]*localStorage[\s\S]*\}\s*catch/.test(s));
check('чек-лист: работает с data-check и разметкой сборки', s.includes('data-check') && s.includes('pub-check'));
check('чек-лист: скрипт не знает о разделах «Не выполнено/Выполнено»', !/pub-check-done|pub-check-title|pub-check-todo/.test(s));

// 4. Стили для того, что создаёт скрипт
const css = read('css/publications.css') || '';
['.pub-popover-title', '.pub-popover-text', '.pub-popover-more', '.pub-popover-close', '.pub-check-list', '.pub-faq-item', '.pub-info'].forEach(sel =>
  check('стили: в css/publications.css есть ' + sel, css.includes(sel)));

check('стили: отметка зачёркивает текст (input:checked + span)', /\.pub-check-list\s+input\[type="checkbox"\]:checked\s*\+\s*span\s*\{[^}]*line-through/.test(css));
check('стили: нет заголовков разделов и списка «Выполнено»', !/pub-check-title|pub-check-done|pub-check-todo/.test(css));
check('стили: в тёмной теме рамка поповера цветом ссылок', /html:not\(\[data-theme="light"\]\)\s+\.pub-popover\s*\{[^}]*border-color:\s*var\(--link-color\)/.test(css));
check('стили: в тёмной теме «×» цветом ссылок и без рамки', /html:not\(\[data-theme="light"\]\)\s+\.pub-popover-close\s*\{[^}]*color:\s*var\(--link-color\)/.test(css) && !/html:not\(\[data-theme="light"\]\)\s+\.pub-popover-close\s*\{[^}]*border/.test(css));

// 5. Подключение в шаблонах обеих языков (ровно один раз)
['ru', 'thai'].forEach(l => {
  const lay = read('_src/publications/template/_layout_' + l + '.html') || '';
  const n = (lay.match(/<script src="\/js\/publication-widgets\.js"[^>]*><\/script>/g) || []).length;
  check('шаблон _layout_' + l + '.html: скрипт подключён один раз', n === 1, 'найдено: ' + n);
  check('шаблон _layout_' + l + '.html: подключение с defer', /<script src="\/js\/publication-widgets\.js" defer><\/script>/.test(lay));
});

// 6. Запуск в CI
const wf = read('.github/workflows/build-publications.yml') || '';
check('workflow: шаг запускает test-widgets.js', /run:\s*node \.github\/scripts\/test-widgets\.js/.test(wf));
check('workflow: пути запуска включают js/publication-widgets.js и test-widgets.js', wf.includes("'js/publication-widgets.js'") && wf.includes("'.github/scripts/test-widgets.js'"));

// 7. Обогатитель «Приложение»: общий запуск js/app-launcher.js и css/app-launcher.css
const LJS = 'js/app-launcher.js';
const ljs = read(LJS);
check('запуск приложений: js/app-launcher.js существует', ljs !== null);
if (ljs !== null) {
  const syn = spawnSync(process.execPath, ['--check', path.join(ROOT, LJS)], { encoding: 'utf8' });
  check('app-launcher.js: синтаксис корректен (node --check)', syn.status === 0, (syn.stderr || '').split('\n')[0]);
  // Сеть — только в блоке ASSET-BEGIN … ASSET-END (ctx.asset: свой сайт, папка /publications/apps/<имя>/)
  const assetBlock = (ljs.match(/\/\/ ASSET-BEGIN([\s\S]*?)\/\/ ASSET-END/) || [])[1] || '';
  const ljsRest = ljs.replace(/\/\/ ASSET-BEGIN[\s\S]*?\/\/ ASSET-END/, '');
  check('app-launcher.js: без сети и исполнения строк (кроме ctx.asset)', !/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|\beval\s*\(|new Function|document\.write|\bimport\s*\(/.test(ljsRest));
  check('app-launcher.js: ctx.asset — один fetch, только /publications/apps/<имя>/ и /audio…/, путь по шаблону без «..»',
    (assetBlock.match(/\bfetch\s*\(/g) || []).length === 1 && assetBlock.includes("'/publications/apps/' + name + '/' + path") &&
    assetBlock.includes('ASSET_RE.test(path)') && !/XMLHttpRequest|WebSocket|https?:\/\//.test(assetBlock) && assetBlock.includes("credentials: 'same-origin'"));
  {
    const m = assetBlock.match(/var ASSET_RE = (\/.*\/);/);
    let re = null;
    try { re = m ? new RegExp(m[1].slice(1, -1)) : null; } catch (e) { re = null; }
    const good = ['1.mp3', 'audio/yakkhe-bhante/1.mp3', 'a_b-c/d.json'];
    const bad = ['../x.mp3', '/abs.mp3', 'a/../b.mp3', 'https://x.y/a.mp3', 'a//b.mp3', 'A.mp3', 'a.mp3?x', 'noext'];
    check('app-launcher.js: шаблон пути ctx.asset пропускает свои файлы и не пропускает чужие',
      !!re && good.every(x => re.test(x)) && bad.every(x => !re.test(x)), re ? bad.filter(x => re.test(x)).concat(good.filter(x => !re.test(x))).join(', ') : 'нет ASSET_RE');
  }
  { // адреса ctx.asset: своя папка и репозитории со звуком audio, audio-2 … audio-999
    let url = null;
    try { url = new Function(assetBlock.replace(/function loadAsset[\s\S]*$/, '') + '; return assetUrl;')(); } catch (e) { url = null; }
    const U = p => (url ? url('player', '1.21.0', p) : undefined);
    check('ctx.asset: файл приложения — своя папка и версия', U('records/a_ru.json') === '/publications/apps/player/records/a_ru.json?v=1.21.0', String(U('records/a_ru.json')));
    check('ctx.asset: @audio и @audio-N — репозитории со звуком на том же домене', U('@audio/x/1.mp3') === '/audio/x/1.mp3' && U('@audio-2/x/1.mp3') === '/audio-2/x/1.mp3' && U('@audio-15/x-y/10.mp3') === '/audio-15/x-y/10.mp3');
    const no = ['@terms/x.mp3', '@audio-0/x.mp3', '@audiox/x.mp3', '@audio/../x.mp3', '@audio//evil.example/x.mp3', '@audio/', '@/x.mp3', '@@audio/x.mp3', '@audio/https://a.b/x.mp3', '@audio/x.mp3?y', '../x.mp3', '//evil.example/x.mp3', null, 5];
    check('ctx.asset: другие репозитории, «..» и чужие адреса — отказ', !!url && no.every(p => U(p) === null), no.filter(p => U(p) !== null).join(', '));
  }
  check('app-launcher.js: разметку строит через createElement (нет innerHTML)', !/innerHTML|insertAdjacentHTML|outerHTML/.test(ljs));
}
const l = ljs || '';
check('app-launcher.js: реестр window.PubApps.register', /window\.PubApps\s*=/.test(l) && /register\s*:/.test(l));
check('app-launcher.js: тема сайта для стилей приложения (data-app-theme)', l.includes('data-app-theme'));
check('app-launcher.js: окно — <dialog> через showModal, вставляется в body', /createElement|el\(\s*'dialog'/.test(l) && l.includes("'dialog'") && l.includes('showModal') && l.includes('document.body.appendChild'));
check('app-launcher.js: одна запись истории — один экран приложения (ctx.depth, go), «Вперёд» возвращает в закрытое окно', l.includes("typeof inst.go === 'function'") && l.includes('ctx.depth = function') && l.includes('function reopen(') && l.includes('travel(-steps)'));
check('app-launcher.js: запись в истории — раньше, чем окно (снимок Safari)', l.indexOf('    sync();\n    showDialog(current, back);') > 0);
check('app-launcher.js: кнопка запуска не прячется под открытым окном — не мигает при возврате', !/var on = [^;]*!current/.test(l));
check('app-launcher.js: «Назад» закрывает окно (pushState и popstate)', l.includes('pushState') && l.includes('popstate'));
check('app-launcher.js: хранилище с приставкой terms-app: и try/catch', l.includes("'terms-app:'") && /try\s*\{[\s\S]*localStorage[\s\S]*\}\s*catch/.test(l));
check('app-launcher.js: контекст приложения (lang, data, storage, close, track, reportError, reducedMotion, rereadArticle)',
  ['lang:', 'data:', 'storage:', 'ctx.close', 'ctx.track', 'ctx.reportError', 'reducedMotion:', 'ctx.rereadArticle'].every(k => l.includes(k)));
check('app-launcher.js: ctx.files — IndexedDB terms-app-files, ключи <имя>:<ключ>, get/set/remove/list/persist',
  l.includes('files: makeFiles(name)') && l.includes("indexedDB.open('terms-app-files', 1)") && l.includes("var prefix = name + ':'") &&
  ['get:', 'set:', 'remove:', 'list:', 'persist:'].every(k => l.slice(l.indexOf('function makeFiles')).includes(k)) && l.includes('FILE_KEY_RE.test(k)'));
check('app-launcher.js: ctx.asset передаётся приложению', l.includes('asset: function (path) { return loadAsset(name,'));
{
  const bp = read('.github/scripts/build-publications.js') || '';
  check('сборка: шрифт приложения (app.json «fonts») — по шаблону и только к статьям с приложением',
    bp.includes('APP_FONTS_RE.test(app.fonts)') && bp.includes('wstate.fonts.add(a.app.fonts)') && bp.includes("fonts.googleapis.com/css2?family=' + escAttr(f)"));
}
check('app-launcher.js: события GoatCounter app/<имя>/<событие>, запуск — launch', l.includes("'app/' + name + '/' + event") && l.includes("track(name, 'launch')"));
check('app-launcher.js: монтирование в try/catch, экран ошибки своими силами', /try\s*\{\s*current\.instance\s*=\s*def\.mount/.test(l) && l.includes('showError'));
check('app-launcher.js: тексты ошибки и частного режима на двух языках', l.includes('Не удалось открыть тренажёр') && l.includes('เปิดแบบฝึกไม่สำเร็จ') && l.includes('Прогресс не сохранится') && l.includes('max.ru/channel_buddhism') && l.includes('line.me/ti/g2/'));
check('app-launcher.js: прямая ссылка #app-<имя>[/<экран>] открывает приложение (hashchange), метка убирается из адреса',
  l.includes('hashchange') && l.includes('#app-') && l.includes('replaceState') && l.includes('ctx0.route') && l.includes('instance.route'));
check('app-launcher.js: подписка на уведомления для приложений — ctx.push() (window.SitePush)', /push:\s*function\s*\(\)\s*\{\s*return window\.SitePush \|\| null;/.test(l));
check('app-launcher.js: подписи кнопки «Запустить» / «Продолжить» на двух языках', l.includes('Запустить') && l.includes('Продолжить') && l.includes('เริ่ม') && l.includes('ทำต่อ'));
const lcss = read('css/app-launcher.css') || '';
check('app-launcher.js: плавающая кнопка — значок cardIcon, status.short, короткое название data-app-short',
  l.includes('fabInit') && l.includes('def.cardIcon(ctx)') && l.includes('st.short') && l.includes("'data-app-short'"));
check('app-launcher.js: плавающая кнопка прячется у карточки и при открытом приложении, после первого экрана',
  /cardSeen/.test(l) && /!current/.test(l) && /innerHeight/.test(l));
check('app-launcher.js: ✕ скрывает кнопку на публикации (terms-app-fab:<адрес>), 5 с «Вернуть» на двух языках',
  l.includes("'terms-app-fab:' + window.location.pathname") && l.includes('5000') && l.includes('Вернуть') && l.includes('แสดงอีกครั้ง'));
check('app-launcher.css: окно на весь экран без vh (position: fixed; inset: 0)', /\.app-dialog\s*\{[^}]*position:\s*fixed[^}]*inset:\s*0/.test(lcss) && !/\.app-dialog\s*\{[^}]*\bvh\b/.test(lcss));
check('app-launcher.css: плавающая кнопка — fixed справа внизу с safe-area, скрыта до app-fab--on',
  /\.app-fab\s*\{[^}]*position:\s*fixed[^}]*safe-area-inset-bottom[^}]*visibility:\s*hidden/.test(lcss) && /\.app-fab--on\s*\{[^}]*visibility:\s*visible/.test(lcss));
check('app-launcher.css: блокировка прокрутки статьи (html.app-open)', /html\.app-open/.test(lcss));
check('app-launcher.css: safe-area учтена', lcss.includes('env(safe-area-inset'));
['.app-card', '.app-card-btn', '.app-card-nojs', '.app-launcher-error', '.app-launcher-strip'].forEach(sel => check('app-launcher.css: есть ' + sel, lcss.includes(sel)));
check('app-launcher.css: касания не меньше 44 px', /min-height:\s*44px/.test(lcss));
check('workflow: пути запуска включают приложения и их запуск', ['publications/apps/**', 'js/app-launcher.js', 'css/app-launcher.css'].every(p => wf.includes("'" + p + "'")));

// 8. Правила для каждого приложения в publications/apps/<имя>/ (TZ_app_paticcasamuppada.md, 3.5)
const APPS_DIR = path.join(ROOT, 'publications/apps');
const appsList = fs.existsSync(APPS_DIR) ? fs.readdirSync(APPS_DIR, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) : [];

// Селекторы CSS верхнего уровня (и внутри @media / @supports); @keyframes — имя анимации
function cssSelectors(text) {
  const src = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [], stack = [];
  let buf = '';
  for (const ch of src) {
    if (ch === '{') {
      const head = buf.trim(); buf = '';
      const parent = stack[stack.length - 1];
      if (parent === 'keyframes') { stack.push('frame'); continue; }
      if (head.startsWith('@')) {
        if (/^@(-webkit-)?keyframes\s/.test(head)) { out.push({ kind: 'keyframes', text: head.replace(/^@(-webkit-)?keyframes\s+/, '') }); stack.push('keyframes'); }
        else if (/^@(media|supports|container|layer)\b/.test(head)) stack.push('group');
        else { out.push({ kind: 'at', text: head }); stack.push('other'); }
      } else { out.push({ kind: 'rule', text: head }); stack.push('rule'); }
    } else if (ch === '}') { stack.pop(); buf = ''; }
    else if (ch === ';' && (!stack.length || stack[stack.length - 1] === 'group')) buf = '';
    else buf += ch;
  }
  return out;
}

function appRuleProblems(name, js, css) {
  const p = [];
  const pre = '.app-' + name;
  js = js.split('http://www.w3.org/2000/svg').join(''); // пространство имён SVG — не сетевой адрес
  cssSelectors(css).forEach(r => {
    if (r.kind === 'rule') r.text.split(',').map(x => x.trim()).forEach(sel => {
      if (!(sel === pre || sel.startsWith(pre + ' ') || sel.startsWith(pre + '.') || sel.startsWith(pre + ':') || sel.startsWith(pre + '>') || sel.startsWith(pre + '[') || sel.startsWith(pre + '::') || sel.startsWith(pre + ' >'))) p.push('правило CSS без приставки ' + pre + ': «' + sel + '»');
    });
    else if (r.kind === 'keyframes' && !r.text.startsWith('app-' + name)) p.push('@keyframes без приставки app-' + name + ': «' + r.text + '»');
    else if (r.kind === 'at') p.push('в app.css не разрешено «' + r.text.split(/\s/)[0] + '»');
  });
  const banned = [[/\bfetch\s*\(/, 'fetch'], [/XMLHttpRequest/, 'XMLHttpRequest'], [/WebSocket/, 'WebSocket'], [/\bimport\s*\(/, 'import()'], [/\bimport\s+[\w{*]/, 'import'],
    [/https?:\/\//, 'внешний адрес'], [/\beval\s*\(/, 'eval'], [/new\s+Function/, 'new Function'], [/innerHTML|outerHTML|insertAdjacentHTML/, 'innerHTML'],
    [/document\.write/, 'document.write'], [/localStorage|sessionStorage|indexedDB|document\.cookie/, 'хранение не через ctx.storage'], [/sendBeacon/, 'sendBeacon']];
  banned.forEach(([re, what]) => { if (re.test(js)) p.push('в app.js запрещено: ' + what); });
  if (!new RegExp("PubApps\\.register\\(\\s*['\"]" + name + "['\"]").test(js)) p.push("app.js не регистрирует приложение: window.PubApps.register('" + name + "', …)");
  return p;
}

// Проверка самой проверки на заведомо плохом и хорошем приложении
{
  const good = appRuleProblems('demo', "window.PubApps.register('demo', { mount: function (root, ctx) { var b = document.createElement('button'); b.textContent = ctx.data.x; root.appendChild(b); ctx.storage.set('p', 1); return { unmount: function () {} }; } });",
    '.app-demo { color: red; } .app-demo .card, .app-demo:focus { margin: 0; } @media (max-width: 400px) { .app-demo .card { margin: 1px; } } @keyframes app-demo-spin { from { opacity: 0; } to { opacity: 1; } }');
  check('правила приложений: хорошее приложение проходит', good.length === 0, good.join('; '));
  const badCss = appRuleProblems('demo', "window.PubApps.register('demo', {});", '.app-demo { color: red; } body { margin: 0; } @media (max-width: 1px) { .card { x: 1; } } @keyframes spin { from { opacity: 0; } } .app-demox { color: red; }');
  check('правила приложений: правило без приставки ловится (в т.ч. в @media, @keyframes, похожее имя)', badCss.filter(x => /приставки/.test(x)).length === 4, badCss.join('; '));
  ['fetch("/a")', 'new XMLHttpRequest()', 'new WebSocket("x")', 'import("x")', '"https://example.com"', 'eval("1")', 'el.innerHTML = d', 'localStorage.getItem("a")'].forEach(code => {
    const b = appRuleProblems('demo', "window.PubApps.register('demo', {}); " + code, '.app-demo {}');
    check('правила приложений: запрещено ' + code, b.some(x => /запрещено/.test(x)), b.join('; '));
  });
}

appsList.forEach(name => {
  const dir = 'publications/apps/' + name + '/';
  check('приложение ' + name + ': имя — строчные латинские буквы, цифры, дефис', /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name));
  const files = fs.readdirSync(path.join(APPS_DIR, name));
  check('приложение ' + name + ': нет .md (GitHub Pages сделал бы их страницами)', !files.some(f => /\.md$/i.test(f)));
  const ajs = read(dir + 'app.js'), acss = read(dir + 'app.css');
  check('приложение ' + name + ': есть app.json, app.js, app.css', read(dir + 'app.json') !== null && ajs !== null && acss !== null);
  if (ajs !== null) {
    const syn = spawnSync(process.execPath, ['--check', path.join(APPS_DIR, name, 'app.js')], { encoding: 'utf8' });
    check('приложение ' + name + ': синтаксис app.js (node --check)', syn.status === 0, (syn.stderr || '').split('\n')[0]);
  }
  const probs = appRuleProblems(name, ajs || '', acss || '');
  check('приложение ' + name + ': правила 3.5 (CSS с приставкой, без сети, хранение через ctx.storage)', probs.length === 0, probs.join('; '));
});

// Окна просмотра фото («Галерея», «О монахе») и рисунков («Рисунок»)
// Поведение (закрытие касанием на iPhone) проверяется в WebKit и Chromium перед выкаткой; здесь — то, что его держит.
// rulesWithMedia: правила CSS вместе с условиями @media, внутри которых они стоят
function rulesWithMedia(css) {
  const out = [], stack = [];
  let buf = '';
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const ch of css) {
    if (ch === '{') { stack.push(buf.trim()); buf = ''; }
    else if (ch === '}') {
      const head = stack.pop();
      if (head !== undefined && !head.startsWith('@')) out.push({ sel: head, media: stack.filter(x => x.startsWith('@media')).join(' ') });
      buf = '';
    } else buf += ch;
  }
  return out;
}
{
  const bad = rulesWithMedia('.a:hover { x: 1; } @media (hover: hover) and (pointer: fine) { .b:hover { x: 1; } }').filter(r => /:hover/.test(r.sel) && !/hover:\s*hover/.test(r.media)).map(r => r.sel);
  check('проверка :hover сама работает: правило вне @media (hover: hover) ловится, внутри — нет', bad.join() === '.a:hover', bad.join());
}
[['js/gallery.js', 'css/gallery.css', ['.lb-btn', '.lb-pct']], ['js/figure-zoom.js', 'css/figure-zoom.css', ['.fz-btn', '.fz-pct']]].forEach(([jf, cf, btns]) => {
  const gj = read(jf) || '', gc = read(cf) || '';
  check(jf + ': синтаксис (node --check)', spawnSync(process.execPath, ['--check', path.join(ROOT, jf)], { encoding: 'utf8' }).status === 0);
  // Закрыли окно касанием — iPhone следом шлёт click в ту же точку, уже по странице: окно открывалось снова (16.12.2026)
  check(jf + ': закрытие запоминает время (ghostUntil), click по странице в это время гасится до всех (перехват, preventDefault)',
    /ghostUntil\s*=\s*Date\.now\(\)\s*\+\s*GHOST_MS/.test(gj) && /document\.addEventListener\(\s*'click'[\s\S]{0,240}?preventDefault\(\)[\s\S]{0,40}?stopPropagation\(\)[\s\S]{0,40}?\},\s*true\)/.test(gj)
    && /if \(dlg\.open \|\| Date\.now\(\) > ghostUntil\) return;/.test(gj));
  const gm = /GHOST_MS\s*=\s*(\d+)/.exec(gj);
  check(jf + ': окно гашения 300–1000 мс (дольше — мешает открыть фото снова)', gm && +gm[1] >= 300 && +gm[1] <= 1000, gm && gm[1]);
  // На телефоне касание «залипает» в :hover — кнопки окна оставались рыжими (16.12.2026)
  const loose = rulesWithMedia(gc).filter(r => btns.some(b => r.sel.includes(b + ':hover')) && !/hover:\s*hover/.test(r.media)).map(r => r.sel);
  check(cf + ': подсветка кнопок окна при наведении — только внутри @media (hover: hover)', loose.length === 0 && rulesWithMedia(gc).some(r => btns.some(b => r.sel.includes(b + ':hover'))), loose.join(' | '));
});

// Системная тема сменилась сама, пока окно открыто (21.12.2026): окно приложения и картинки в окнах просмотра
// перекрашиваются вместе с сайтом — иначе плашки тренажёра оставались тёмными с тёмным текстом
{
  const lj = read('js/app-launcher.js') || '', lc = read('css/app-launcher.css') || '', tj = read('js/theme.js') || '';
  check('app-launcher.js: следит за data-theme на <html> и переписывает data-app-theme открытого окна',
    /new MutationObserver\(syncAppTheme\)\.observe\(document\.documentElement,\s*\{\s*attributes:\s*true,\s*attributeFilter:\s*\['data-theme'\]/.test(lj)
    && /function syncAppTheme\(\)[\s\S]{0,300}?setAttribute\('data-app-theme', t\)/.test(lj));
  check('theme.js: при возврате на страницу (pageshow, visibilitychange) системная тема сверяется заново',
    /addEventListener\('pageshow', recheck\)/.test(tj) && /visibilitychange[\s\S]{0,120}?recheck\(\)/.test(tj));
  ['js/gallery.js', 'js/figure-zoom.js'].forEach(f => check(f + ': при смене темы в открытом окне картинка подменяется на месте',
    /new MutationObserver\([\s\S]{0,400}?\.observe\(document\.documentElement,\s*\{\s*attributes:\s*true,\s*attributeFilter:\s*\['data-theme'\]/.test(read(f) || '')));
  // Щипок в окне любого приложения не увеличивает экран (раньше — только в тренажёре различения)
  check('app-launcher: окно приложения не увеличивается щипком (touch-action у .app-dialog + gesturestart/gesturechange)',
    rulesWithMedia(lc).some(r => r.sel === '.app-dialog') && /\.app-dialog\s*\{[^}]*touch-action:\s*pan-x pan-y/.test(lc)
    && /dlg\.addEventListener\('gesturestart', noGesture, \{ passive: false \}\)/.test(lj) && /dlg\.addEventListener\('gesturechange', noGesture, \{ passive: false \}\)/.test(lj)
    && /function noGesture\(e\) \{ if \(e\.cancelable\) e\.preventDefault\(\); \}/.test(lj));
  ['js/app-launcher.js', 'js/theme.js'].forEach(f => check(f + ': синтаксис (node --check)', spawnSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' }).status === 0));
}

// --- js/save-file.js: на айфоне — «Поделиться» поверх страницы, иначе скачивание ---
(async () => {
  const code = fs.readFileSync(path.join(ROOT, 'js', 'save-file.js'), 'utf8');
  const run = async nav => {
    const log = [];
    const w = { navigator: nav(log), File: function (p, n, o) { this.name = n; this.type = o.type; this.text = p[0]; }, Blob: function () {}, URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} } };
    const doc = { createElement: () => ({ style: {}, click() { log.push('download:' + this.download); } }), body: { appendChild() {} } };
    new Function('window', 'document', 'setTimeout', code)(w, doc, () => {});
    const r = await w.SiteFile.save('a.json', '{}');
    return r + '|' + log.join(',');
  };
  const IP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X)', MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)';
  const nav = (ua, extra, fail) => log => Object.assign({ userAgent: ua, canShare: () => true, share: d => { log.push('share:' + d.files[0].name); return fail ? Promise.reject({ name: fail }) : Promise.resolve(); } }, extra);
  const eq = async (name, n, want) => { const got = await run(n); check('save-file.js: ' + name, got === want, got); };
  await eq('айфон — «Поделиться», без скачивания', nav(IP), 'share|share:a.json');
  await eq('айфон, окно закрыли — не сохранено', nav(IP, {}, 'AbortError'), '|share:a.json');
  await eq('айфон забыл о касании — нужно второе', nav(IP, {}, 'NotAllowedError'), 'again|share:a.json');
  await eq('айфон, другая ошибка — скачивание', nav(IP, {}, 'DataError'), 'download|share:a.json,download:a.json');
  await eq('айфон не умеет отдавать файлы — скачивание', nav(IP, { canShare: () => false }), 'download|download:a.json');
  await eq('старый айфон без «Поделиться» — скачивание', nav(IP, { share: undefined, canShare: undefined }), 'download|download:a.json');
  await eq('айпад представляется Маком — «Поделиться»', nav(MAC, { platform: 'MacIntel', maxTouchPoints: 5 }), 'share|share:a.json');
  await eq('Мак — скачивание, как раньше', nav(MAC, { platform: 'MacIntel', maxTouchPoints: 0 }), 'download|download:a.json');
  await eq('Андроид — скачивание, как раньше', nav('Mozilla/5.0 (Linux; Android 15)', { platform: 'Linux', maxTouchPoints: 5 }), 'download|download:a.json');
  const src = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const users = ['js/progress.js', 'publications/apps/player/app.js', 'publications/apps/trainer/app.js', 'publications/apps/paticcasamuppada/app.js'];
  check('save-file.js: все выгрузки сайта идут через него', users.every(f => src(f).includes('window.SiteFile.save(') && !/\.download\s*=/.test(src(f))));
  check('save-file.js: подключён раньше тех, кто им пользуется', ['ru', 'thai'].every(l => { const h = src('my/progress_' + l + '.html'); return h.includes('/js/save-file.js') && h.indexOf('/js/save-file.js') < h.indexOf('/js/progress.js'); }) && src('.github/scripts/build-publications.js').includes('/js/save-file.js"></script><script src="/js/app-launcher.js"></script>'));

  console.log(failed ? 'ПРОВАЛЕНО: ' + failed + ', пройдено: ' + passed : 'ВСЕ ТЕСТЫ ПРОЙДЕНЫ: ' + passed);
  process.exitCode = failed ? 1 : 0;
})();
