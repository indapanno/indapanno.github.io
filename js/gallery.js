// Галерея фото (обогатитель «Галерея» в публикациях и страница «О монахе»). Версия 2.0 (макет согласован 15.12.2026).
// Превью — обычные ссылки на полное фото (без JavaScript фото просто открывается), со скриптом — окно просмотра.
// Окно: листание (стрелки ‹ ›, ← →, свайп, горизонтальный жест тачпада), счётчик «N / M», подпись, тёмные версии фото —
// и увеличение, как у обогатителя «Рисунок»: щипок, двойное касание или щелчок, колесо с Ctrl, перетаскивание,
// − / % / + и «Вписать», мини-карта на компьютере. Листаем только в обычном масштабе: при увеличении свайп, стрелки
// клавиатуры и жест тачпада двигают кадр. Следующее фото открывается вписанным.
// Телефон — без верхней плашки: подсказка (при увеличении — «Вписать») и ✕ поверх фото, счётчик внизу между стрелками.
// В галерее больше 6 фото сначала видны 6, остальные — по кнопке «Показать все (N)».
// Окно — нативный <dialog>: фокус внутри, Esc закрывает; «Назад» браузера закрывает окно (а не уводит со страницы).
(function () {
  'use strict';

  var VISIBLE = 6;                      // сколько фото видно до «Показать все»
  var MAX = 4;                          // наибольшее увеличение относительно «вписано»
  var STEPS = [1, 1.5, 2, 3, 4];        // шаги кнопок − / + и клавиш

  var STR = {
    ru: { close: 'Закрыть', prev: 'Предыдущее фото', next: 'Следующее фото', dialog: 'Просмотр фото', more: 'Показать все фото',
      zin: 'Увеличить', zout: 'Уменьшить', fit: 'Вписать', fitted: 'Вписано',
      tipsFit: [{ i: 'mouse', k: ['2× щелчок'], t: 'увеличить' }, { k: ['Ctrl', 'колесо'], t: 'плавно', opt: 1 }, { k: ['←', '→'], t: 'листать', sep: '' }, { k: ['Esc'], t: 'закрыть' }],
      tipsZoomed: [{ i: 'hand', k: ['перетащить'], t: 'сдвинуть' }, { i: 'mouse', k: ['2× щелчок'], t: 'вписать' }, { k: ['Esc'], t: 'закрыть' }],
      tipTouch: 'Два пальца или двойное касание — увеличить' },
    thai: { close: 'ปิด', prev: 'ภาพก่อนหน้า', next: 'ภาพถัดไป', dialog: 'ดูภาพ', more: 'ดูภาพทั้งหมด',
      zin: 'ขยาย', zout: 'ย่อ', fit: 'พอดีจอ', fitted: 'พอดีจอ',
      tipsFit: [{ i: 'mouse', k: ['ดับเบิลคลิก'], t: 'ขยาย' }, { k: ['Ctrl', 'ล้อเมาส์'], t: 'ขยายทีละน้อย', opt: 1 }, { k: ['←', '→'], t: 'เลื่อนภาพ', sep: '' }, { k: ['Esc'], t: 'ปิด' }],
      tipsZoomed: [{ i: 'hand', k: ['ลาก'], t: 'เลื่อนดู' }, { i: 'mouse', k: ['ดับเบิลคลิก'], t: 'พอดีจอ' }, { k: ['Esc'], t: 'ปิด' }],
      tipTouch: 'ถ่างสองนิ้วหรือแตะสองครั้งเพื่อขยาย' }
  };

  function langOf() { return window.TermsLang && window.TermsLang.get ? window.TermsLang.get() : 'ru'; }
  function num(n, lang) { return lang === 'thai' && typeof toThaiNumerals === 'function' ? toThaiNumerals(n) : String(n); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function svgIcon(d, w) {
    return '<svg viewBox="0 0 24 24" width="' + (w || 18) + '" height="' + (w || 18) + '" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="' + d + '"/></svg>';
  }
  var ICON_FIT = svgIcon('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5');
  var ICON_PINCH = svgIcon('M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5');
  var TIP_ICON = {
    mouse: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true" focusable="false"><rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 7v3"/></svg>',
    hand: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8 11V6.5a1.5 1.5 0 0 1 3 0V11V5a1.5 1.5 0 0 1 3 0v6V6.5a1.5 1.5 0 0 1 3 0V14c0 3.5-2.4 6-5.8 6-2.4 0-3.9-1.1-5.3-3.2L4 13.4a1.5 1.5 0 0 1 2.4-1.8L8 13.5z"/></svg>'
  };

  document.addEventListener('DOMContentLoaded', function () {
    var galleries = Array.prototype.slice.call(document.querySelectorAll('.gallery'));
    if (!galleries.length) return;
    var lang = langOf();
    var s = STR[lang] || STR.ru;
    var RM = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Чем пользуется человек: клавиатурой или касанием/мышью (рамку фокуса показываем только для клавиатуры)
    var viaKeyboard = false;
    document.addEventListener('keydown', function (e) { if (e.key === 'Tab' || e.key === 'Enter' || e.key === ' ') viaKeyboard = true; }, true);
    document.addEventListener('pointerdown', function () { viaKeyboard = false; }, true);

    // Свернуть длинные галереи: первые VISIBLE фото + кнопка
    galleries.forEach(function (g) {
      var all = g.querySelectorAll('.gallery-grid > li');
      if (all.length <= VISIBLE) return;
      g.classList.add('is-collapsed');
      var more = document.createElement('button');
      more.type = 'button';
      more.className = 'gallery-more';
      more.textContent = s.more + ' (' + num(all.length, lang) + ')';
      more.addEventListener('click', function () {
        g.classList.remove('is-collapsed');
        more.remove();
        var next = all[VISIBLE].querySelector('.gallery-link');
        if (next && viaKeyboard) next.focus({ preventScroll: true });
      });
      g.appendChild(more);
    });

    if (typeof HTMLDialogElement !== 'function') return; // очень старый браузер: ссылки просто открывают фото

    // --- Окно просмотра ---
    var dlg = document.createElement('dialog');
    dlg.className = 'lightbox';
    dlg.setAttribute('autofocus', '');
    dlg.tabIndex = -1;
    dlg.setAttribute('aria-label', s.dialog);
    dlg.innerHTML =
      '<div class="lb-top"><div class="lb-left">' +
      '<span class="lb-counter lb-counter-top" aria-live="polite"></span>' +
      '<div class="lb-zoom"><button type="button" class="lb-btn lb-out">−</button>' +
      '<button type="button" class="lb-pct"></button>' +
      '<button type="button" class="lb-btn lb-in">+</button></div>' +
      '<button type="button" class="lb-pct lb-fit">' + ICON_FIT + '<span></span></button>' +
      '<p class="lb-tiptouch">' + ICON_PINCH + '<span></span></p></div>' +
      '<div class="lb-tips" aria-hidden="true"></div>' +
      '<button type="button" class="lb-btn lb-close">✕</button></div>' +
      '<div class="lb-main"><div class="lb-stage"><img class="lb-img" alt="" draggable="false">' +
      '<div class="lb-mini" aria-hidden="true"><span><img alt="" draggable="false"><i></i></span></div>' +
      '<div class="lb-flash" aria-hidden="true"></div></div>' +
      '<button type="button" class="lb-btn lb-side lb-prev">‹</button>' +
      '<button type="button" class="lb-btn lb-side lb-next">›</button></div>' +
      '<div class="lb-bottom"><div class="lb-cap"><p class="lb-text"></p><p class="lb-meta"></p></div>' +
      '<div class="lb-nav"><button type="button" class="lb-btn lb-prev">‹</button>' +
      '<span class="lb-counter lb-counter-nav"></span>' +
      '<button type="button" class="lb-btn lb-next">›</button></div></div>';
    document.body.appendChild(dlg);

    function q(sel) { return dlg.querySelector(sel); }
    function qa(sel) { return Array.prototype.slice.call(dlg.querySelectorAll(sel)); }
    var stage = q('.lb-stage'), img = q('.lb-img'), main = q('.lb-main'), bottom = q('.lb-bottom');
    var mini = q('.lb-mini'), miniImg = mini.querySelector('img'), miniView = mini.querySelector('i'), flash = q('.lb-flash');
    var text = q('.lb-text'), meta = q('.lb-meta'), tipsBox = q('.lb-tips');
    var counters = qa('.lb-counter'), prevs = qa('.lb-prev'), nexts = qa('.lb-next');
    var bOut = q('.lb-out'), bIn = q('.lb-in'), bPct = q('.lb-zoom .lb-pct'), bFit = q('.lb-fit'), bClose = q('.lb-close');
    bOut.setAttribute('aria-label', s.zout); bIn.setAttribute('aria-label', s.zin);
    bPct.setAttribute('aria-label', s.fit); bClose.setAttribute('aria-label', s.close);
    prevs.forEach(function (b) { b.setAttribute('aria-label', s.prev); });
    nexts.forEach(function (b) { b.setAttribute('aria-label', s.next); });
    bFit.querySelector('span').textContent = s.fit;
    q('.lb-tiptouch span').textContent = s.tipTouch;

    function buildTips(list, cls) {
      var box = document.createElement('div');
      box.className = cls;
      list.forEach(function (tip) {
        var el = document.createElement('span');
        el.className = 'lb-tip' + (tip.opt ? ' lb-tip-opt' : '');
        if (tip.i) el.insertAdjacentHTML('beforeend', TIP_ICON[tip.i]);
        tip.k.forEach(function (k, j) {
          if (j && tip.sep !== '') el.appendChild(document.createTextNode('+'));
          var kb = document.createElement('kbd'); kb.textContent = k; el.appendChild(kb);
        });
        var t = document.createElement('span'); t.className = 'lb-tip-t'; t.textContent = tip.t; el.appendChild(t);
        box.appendChild(el);
      });
      tipsBox.appendChild(box);
    }
    buildTips(s.tipsFit, 'lb-tips-fit');
    buildTips(s.tipsZoomed, 'lb-tips-zoomed');

    var items = [], index = 0, opener = null, openedByKeyboard = false, pushed = false, flashTimer = null;
    var W = 0, H = 0, fitW = 0, fitH = 0, bx = 0, by = 0, ratio = 1;   // сцена, вписанное фото и его центр
    var sc = 1, tx = 0, ty = 0;                                          // увеличение и сдвиг от центра вписанного фото

    function isTouch() { return window.matchMedia && window.matchMedia('(pointer: coarse)').matches; }
    function zoomed() { return sc > 1.01; }

    // Фото с тёмной версией (data-dark): в тёмной теме сайта — тёмное фото и тёмное превью
    function isDark() { return document.documentElement.getAttribute('data-theme') !== 'light'; }
    function hrefOf(a) { var d = a.getAttribute('data-dark'); return d && isDark() ? d : a.href; }
    function thumbOf(a) {
      var t = a.getAttribute('data-dark') ? a.querySelector(isDark() ? '.pub-img-dark' : '.pub-img-light') : null;
      return t || a.querySelector('img');
    }
    function preload(i) { if (i >= 0 && i < items.length) { var p = new Image(); p.src = hrefOf(items[i]); } }

    // --- Размеры: сцена — всё место под верхней панелью (на телефоне — весь экран); фото вписано в неё,
    //     снизу место под подпись (и стрелки на телефоне). При увеличении подпись прячется — фото во всю сцену ---
    function layout() {
      W = stage.clientWidth; H = stage.clientHeight;
      var touch = dlg.classList.contains('lb-touch');
      var padX = touch ? 8 : 88, padTop = 8, padBot = bottom.offsetHeight + 8;   // на компьютере по бокам — стрелки
      var aw = Math.max(40, W - padX * 2), ah = Math.max(40, H - padTop - padBot);
      // Целые пиксели: при дробных размерах Safari (и Chrome на iPhone) неточно перерисовывает место фото
      // при увеличении щипком — под фото остаются полоски-следы его нижнего края
      fitW = Math.round(Math.min(aw, ah * ratio)); fitH = Math.round(fitW / ratio);
      bx = Math.round(W / 2); by = Math.round(padTop + ah / 2);
      img.style.width = fitW + 'px'; img.style.height = fitH + 'px';
      img.style.left = Math.round(bx - fitW / 2) + 'px'; img.style.top = Math.round(by - fitH / 2) + 'px';
      clampPan(); render(false);
    }
    // Фото не уходит за края: меньше сцены — остаётся внутри, больше — край не отрывается от края сцены
    function clampAxis(c, d, S) { return d <= S ? clamp(c, d / 2, S - d / 2) : clamp(c, S - d / 2, d / 2); }
    function clampPan() {
      var cx = clampAxis(bx + tx, fitW * sc, W), cy = clampAxis(by + ty, fitH * sc, H);
      tx = cx - bx; ty = cy - by;
    }
    function pctText() { return num(Math.round(sc * 100), lang) + '%'; }
    function render(anim) {
      img.style.transition = anim && !RM ? 'transform 0.22s ease' : 'none';
      img.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + sc + ')';
      var z = zoomed();
      dlg.classList.toggle('lb-zoomed', z);
      bPct.textContent = '';
      if (z) { bPct.innerHTML = ICON_FIT; bPct.appendChild(document.createTextNode(pctText())); }
      else bPct.textContent = s.fitted;
      bPct.disabled = !z; bOut.disabled = !z; bIn.disabled = sc >= MAX - 0.01;
      updateNav();
      if (z) {
        var dw = fitW * sc, dh = fitH * sc, left = bx + tx - dw / 2, top = by + ty - dh / 2;
        var x0 = clamp(-left / dw, 0, 1), x1 = clamp((W - left) / dw, 0, 1), y0 = clamp(-top / dh, 0, 1), y1 = clamp((H - top) / dh, 0, 1);
        miniView.style.left = x0 * 100 + '%'; miniView.style.top = y0 * 100 + '%';
        miniView.style.width = (x1 - x0) * 100 + '%'; miniView.style.height = (y1 - y0) * 100 + '%';
      }
    }
    // Точка (px, py) сцены остаётся на месте при смене увеличения
    function zoomTo(s2, px, py, anim) {
      s2 = clamp(s2, 1, MAX);
      var k = s2 / sc, cx = bx + tx, cy = by + ty;
      cx = px - (px - cx) * k; cy = py - (py - cy) * k; sc = s2;
      tx = cx - bx; ty = cy - by;
      if (sc <= 1.001) { sc = 1; tx = 0; ty = 0; }
      clampPan(); render(anim);
    }
    function fit() { zoomTo(1, bx, by, true); }
    function step(dir) {
      var nx = dir > 0 ? STEPS.filter(function (v) { return v > sc + 0.01; })[0] : STEPS.filter(function (v) { return v < sc - 0.01; }).pop();
      zoomTo(nx === undefined ? (dir > 0 ? MAX : 1) : nx, bx + tx, by + ty, true);
    }
    function showFlash() {
      if (!dlg.classList.contains('lb-touch') || !zoomed()) return;
      flash.textContent = pctText(); flash.classList.add('on');
      clearTimeout(flashTimer); flashTimer = setTimeout(function () { flash.classList.remove('on'); }, 1000);
    }
    function rel(e) { var r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

    function updateNav() {
      var z = zoomed();
      prevs.forEach(function (b) { b.hidden = index === 0; b.disabled = z; });
      nexts.forEach(function (b) { b.hidden = index === items.length - 1; b.disabled = z; });
    }

    // --- Показ фото: сначала уже загруженное превью (окно не пустое), полное фото подменяет его после загрузки ---
    function show(i) {
      if (i < 0 || i >= items.length) return;
      index = i;
      sc = 1; tx = 0; ty = 0;
      var a = items[i], thumb = thumbOf(a), href = hrefOf(a);
      var w = thumb ? +thumb.getAttribute('width') || thumb.naturalWidth : 0, h = thumb ? +thumb.getAttribute('height') || thumb.naturalHeight : 0;
      ratio = w && h ? w / h : 3 / 2;
      var full = new Image();
      full.src = href;
      if (full.complete && full.naturalWidth) {
        stage.classList.remove('is-loading');
        img.src = href;
        ratio = full.naturalWidth / full.naturalHeight;
      } else {
        stage.classList.add('is-loading');
        img.src = thumb ? (thumb.currentSrc || thumb.src) : href;
        full.onload = full.onerror = function () {
          if (items[index] !== a) return; // уже пролистали дальше
          if (full.naturalWidth && Math.abs(full.naturalWidth / full.naturalHeight - ratio) > 0.01) { ratio = full.naturalWidth / full.naturalHeight; layout(); }
          img.src = href;
          stage.classList.remove('is-loading');
        };
      }
      miniImg.src = thumb ? (thumb.currentSrc || thumb.src) : href;
      img.alt = thumb ? thumb.alt : '';
      text.textContent = thumb ? thumb.alt : '';
      meta.textContent = a.getAttribute('data-meta') || '';
      meta.hidden = !meta.textContent;
      var c = num(i + 1, lang) + ' / ' + num(items.length, lang);
      counters.forEach(function (el) { el.textContent = c; });
      if (dlg.open) layout(); else updateNav();
      preload(i + 1);
      preload(i - 1);
    }
    function go(d) { if (!zoomed()) show(index + d); }
    // Тема сайта сменилась при открытом окне: светлое/тёмное фото подменяется на месте, увеличение не сбрасывается
    if (window.MutationObserver) {
      new MutationObserver(function () {
        var a = items[index];
        if (!dlg.open || !a || !a.getAttribute('data-dark')) return;
        var t = thumbOf(a);
        img.src = hrefOf(a);
        miniImg.src = t ? (t.currentSrc || t.src) : img.src;
      }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }

    function open(gallery, link) {
      items = Array.prototype.slice.call(gallery.querySelectorAll('.gallery-link'));
      opener = link;
      openedByKeyboard = viaKeyboard;
      dlg.classList.toggle('lb-touch', isTouch());
      show(items.indexOf(link));
      document.documentElement.classList.add('lightbox-open');
      dlg.showModal();
      try { dlg.focus({ preventScroll: true }); } catch (e) { /* ничего */ }
      layout();
      // Запись в истории: «Назад» закроет окно
      try { history.pushState({ lightbox: true }, ''); pushed = true; } catch (e) { pushed = false; }
      // Своя запись — без восстановления прокрутки: переход на неё («Вперёд», свайп от края в Safari) не двигает страницу
      try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (e) { /* ничего */ }
    }
    // Закрыли окно касанием (✕ по отпусканию пальца, тап мимо фото) — iPhone следом присылает click в ту же точку, но уже
    // по странице под окном, обычно по превью галереи, и окно открывалось снова. Такой click в течение GHOST_MS гасим.
    var GHOST_MS = 700, ghostUntil = 0;
    document.addEventListener('click', function (e) {
      if (dlg.open || Date.now() > ghostUntil) return;
      ghostUntil = 0;
      e.preventDefault(); e.stopPropagation();
    }, true);
    function close() { if (dlg.open) { ghostUntil = Date.now() + GHOST_MS; dlg.close(); } }

    window.addEventListener('popstate', function (e) {
      if (dlg.open) { pushed = false; dlg.close(); return; }
      // «Вперёд» на запись уже закрытого окна (свайп от края экрана): сразу назад, страница остаётся на месте
      if (e.state && e.state.lightbox) history.back();
    });
    dlg.addEventListener('close', function () {
      document.documentElement.classList.remove('lightbox-open');
      img.removeAttribute('src');
      stage.classList.remove('is-loading');
      dlg.style.opacity = '';
      if (pushed) { pushed = false; history.back(); }
      if (opener && openedByKeyboard) opener.focus({ preventScroll: true });
      else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    });

    galleries.forEach(function (g) {
      g.addEventListener('click', function (e) {
        var link = e.target.closest('.gallery-link');
        if (!link || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        open(g, link);
      });
    });

    // Кнопки окна на касание срабатывают сразу по отпусканию пальца: после быстрого свайпа браузер на телефоне
    // может «съесть» следующий click (касание, останавливающее прокрутку). Click после такого касания не повторяет действие.
    var tapAt = 0;
    function onPress(b, fn) {
      var down = null;
      b.addEventListener('pointerdown', function (e) { down = e.pointerType === 'mouse' ? null : { x: e.clientX, y: e.clientY }; });
      b.addEventListener('pointerup', function (e) {
        var d = down; down = null;
        if (!d || b.disabled || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) return;
        tapAt = Date.now(); fn();
      });
      b.addEventListener('click', function () { if (Date.now() - tapAt > 600) fn(); });
    }
    prevs.forEach(function (b) { onPress(b, function () { go(-1); }); });
    nexts.forEach(function (b) { onPress(b, function () { go(1); }); });
    onPress(bClose, close);
    onPress(bOut, function () { step(-1); });
    onPress(bIn, function () { step(1); });
    onPress(bPct, fit);
    onPress(bFit, fit);
    window.addEventListener('resize', function () { if (dlg.open) { dlg.classList.toggle('lb-touch', isTouch()); layout(); } });
    // Тема сменилась при открытом окне — показываем версию фото для новой темы
    if (window.MutationObserver) {
      new MutationObserver(function () { if (dlg.open) setTimeout(function () { show(index); }, 0); })
        .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }

    dlg.addEventListener('keydown', function (e) {
      if (e.target.closest && e.target.closest('button') && (e.key === 'Enter' || e.key === ' ')) return;
      var k = e.key, p = 80;
      if (k === '+' || k === '=') { e.preventDefault(); step(1); }
      else if (k === '-' || k === '_') { e.preventDefault(); step(-1); }
      else if (k === '0') { e.preventDefault(); fit(); }
      else if (zoomed() && (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown')) {
        e.preventDefault();
        if (k === 'ArrowLeft') tx += p; else if (k === 'ArrowRight') tx -= p; else if (k === 'ArrowUp') ty += p; else ty -= p;
        clampPan(); render(true);
      } else if (k === 'ArrowLeft') { e.preventDefault(); go(-1); }
      else if (k === 'ArrowRight') { e.preventDefault(); go(1); }
    });

    // Колесо: с Ctrl (и щипок тачпада на Mac) — масштаб в точке курсора; при увеличении — сдвиг.
    // В обычном масштабе горизонтальный жест тачпада листает: один жест — одно фото. После жеста macOS ещё ~1 с
    // шлёт «инерцию» — затухающие deltaX; её пропускаем. Новый жест узнаём по паузе или по росту deltaX.
    var wSum = 0, wLocked = false, wLockedAt = 0, wLastAbs = 0, wLastTime = 0;
    dlg.addEventListener('wheel', function (e) {
      var mult = e.deltaMode === 1 ? 16 : 1, dx = e.deltaX * mult, dy = e.deltaY * mult;
      if (e.ctrlKey || e.metaKey) {
        if (!stage.contains(e.target)) return;
        e.preventDefault(); var r = rel(e); zoomTo(sc * Math.exp(-dy * 0.01), r.x, r.y, false); return;
      }
      if (zoomed()) { e.preventDefault(); tx -= dx; ty -= dy; clampPan(); render(false); return; }
      if (Math.abs(dx) <= Math.abs(dy)) return;
      e.preventDefault();
      var now = e.timeStamp || Date.now(), abs = Math.abs(dx), gap = now - wLastTime > 150;
      if (wLocked) {
        var fresh = gap || (now - wLockedAt > 200 && abs > wLastAbs * 1.3 + 2);
        wLastAbs = abs; wLastTime = now;
        if (!fresh) return;
        wLocked = false; wSum = 0;
      } else if (gap) wSum = 0;
      wLastAbs = abs; wLastTime = now;
      wSum += dx;
      if (Math.abs(wSum) > 50) { go(wSum > 0 ? 1 : -1); wLocked = true; wLockedAt = now; wSum = 0; }
    }, { passive: false });

    function insideImg(e) {
      var ir = img.getBoundingClientRect();
      return e.clientX >= ir.left && e.clientX <= ir.right && e.clientY >= ir.top && e.clientY <= ir.bottom;
    }
    // Мышь: двойной щелчок по фото — 200 % в этой точке; при увеличении — вписать. Двойной щелчок не выделяет текст
    stage.addEventListener('mousedown', function (e) { if (e.detail > 1) e.preventDefault(); });
    stage.addEventListener('dblclick', function (e) {
      try { var sel = window.getSelection(); if (sel && sel.removeAllRanges) sel.removeAllRanges(); } catch (er) { /* ничего */ }
      if (dlg.classList.contains('lb-touch')) return;
      if (zoomed()) { fit(); return; }
      if (insideImg(e)) { var r = rel(e); zoomTo(2, r.x, r.y, true); }
    });

    // Касания и мышь: перетаскивание, щипок, двойное касание; в обычном масштабе — свайп вбок листает, вниз закрывает
    var pts = {}, drag = null, pinch = null, lastTap = null, moved = false;
    function count() { return Object.keys(pts).length; }
    function startDrag(e) { drag = { x: e.clientX, y: e.clientY, tx: tx, ty: ty, type: e.pointerType, mode: '' }; moved = false; }
    stage.addEventListener('pointerdown', function (e) {
      if (e.button > 0) return;
      if (e.isPrimary) { pts = {}; pinch = null; drag = null; }
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { stage.setPointerCapture(e.pointerId); } catch (er) { /* ничего */ }
      if (count() === 1) startDrag(e);
      else if (count() === 2) {
        var ids = Object.keys(pts), a = pts[ids[0]], b = pts[ids[1]], r = stage.getBoundingClientRect();
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: sc, cx: bx + tx, cy: by + ty,
          mx: (a.x + b.x) / 2 - r.left, my: (a.y + b.y) / 2 - r.top };
        drag = null; moved = true; dlg.style.opacity = ''; render(false);
      }
      if (zoomed()) stage.classList.add('lb-grabbing');
    });
    stage.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId]) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      if (pinch && count() >= 2) {
        var ids = Object.keys(pts), a = pts[ids[0]], b = pts[ids[1]], r = stage.getBoundingClientRect();
        var s2 = clamp(pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, 1, MAX);
        var mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top, k = s2 / pinch.s;
        sc = s2;
        tx = mx - (pinch.mx - pinch.cx) * k - bx; ty = my - (pinch.my - pinch.cy) * k - by;
        clampPan(); render(false); showFlash();
        return;
      }
      if (!drag) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true;
      if (zoomed()) { tx = drag.tx + dx; ty = drag.ty + dy; clampPan(); render(false); return; }
      if (drag.type === 'mouse') return;
      if (!drag.mode) drag.mode = Math.abs(dx) > Math.abs(dy) ? 'x' : dy > 0 ? 'down' : 'none';
      img.style.transition = 'none';
      if (drag.mode === 'x') {
        // Край галереи — фото тянется слабее: дальше листать некуда
        var edge = (dx > 0 && index === 0) || (dx < 0 && index === items.length - 1);
        img.style.transform = 'translate(' + (edge ? dx / 3 : dx) + 'px,0)';
      } else if (drag.mode === 'down') {
        img.style.transform = 'translate(0,' + Math.max(0, dy) + 'px)';
        dlg.style.opacity = String(clamp(1 - Math.max(0, dy) / 400, 0.35, 1));
      }
    });
    function endPointer(e) {
      if (!pts[e.pointerId]) return;
      delete pts[e.pointerId];
      stage.classList.remove('lb-grabbing');
      if (pinch) {
        if (count() < 2) {
          pinch = null;
          if (sc < 1.03) fit();
          if (count() === 1) { var id = Object.keys(pts)[0]; drag = { x: pts[id].x, y: pts[id].y, tx: tx, ty: ty, type: 'touch', mode: '' }; }
        }
        return;
      }
      var d = drag; drag = null;
      if (!d) return;
      if (d.mode === 'x' || d.mode === 'down' || d.mode === 'none') {
        var dx = e.clientX - d.x, dy = e.clientY - d.y;
        dlg.style.opacity = '';
        if (d.mode === 'down' && dy > 90) { close(); return; }
        if (d.mode === 'x' && Math.abs(dx) > 40) {
          var to = index + (dx < 0 ? 1 : -1);
          if (to >= 0 && to < items.length) { show(to); return; }
        }
        render(true); return;
      }
      if (moved) return;
      if (d.type !== 'mouse') {
        // Касание без движения: двойное — увеличить в точке или вписать
        var now = Date.now();
        if (lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
          lastTap = null;
          var r = rel(e);
          if (zoomed()) fit(); else { zoomTo(2.5, r.x, r.y, true); showFlash(); }
        } else lastTap = { t: now, x: e.clientX, y: e.clientY };
        return;
      }
      // Мышь: щелчок мимо фото в обычном масштабе — закрыть
      if (!zoomed() && !insideImg(e)) close();
    }
    stage.addEventListener('pointerup', endPointer);
    stage.addEventListener('pointercancel', function (e) { if (drag && drag.mode) { dlg.style.opacity = ''; render(true); } drag = null; endPointer(e); });

    // Щелчок по пустому месту окна вокруг фото (не по кнопкам) — закрыть
    main.addEventListener('click', function (e) { if (e.target === main) close(); });
  });
})();
