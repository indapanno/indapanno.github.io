// Плеер молитв: заучивание молитв на пали по методу Индапаньо (часовой цикл из 4 частей, попарная связка,
// проверка после сна). ТЗ: claude/TZ_player.md. Правила приложений сайта: без fetch и прямого хранилища —
// только ctx.storage, ctx.files и ctx.asset; разметка — через createElement.
// Версия 0.1: каркас — данные, мотор порядка шагов и пустой экран. Экраны и звук — следующие части.
(function () {
  'use strict';

  // ---------- Мотор (чистые функции; их проверяет .github/scripts/test-player.js) ----------

  // Порядок шагов молитвы из n предложений (связка попарно, вся молитва — в конце):
  // 1, 2, 1–2, 3, 2–3, …, n, (n−1)–n, 1–n. Для одного предложения — только оно.
  function units(n) {
    var out = [];
    for (var i = 1; i <= n; i++) {
      out.push({ id: 'p' + i, kind: 'phrase', from: i, to: i });
      if (i > 1) out.push({ id: 'j' + (i - 1) + '-' + i, kind: 'pair', from: i - 1, to: i });
    }
    if (n > 2) out.push({ id: 'w1-' + n, kind: 'whole', from: 1, to: n });
    return out;
  }

  // Подстановка {ключ} в строку интерфейса
  function fmt(s, vars) {
    return String(s).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] !== undefined ? String(vars[k]) : m; });
  }

  // Название шага: form — '' (как в середине фразы), 'cap' (с заглавной), 'acc' (винительный: «вспомните связку 1–2»)
  function unitLabel(ui, u, form) {
    var U = ui.unit;
    if (u.kind === 'phrase') return fmt(form === 'cap' ? U.phrase_cap : U.phrase, { n: u.from });
    if (u.kind === 'pair') return fmt(form === 'cap' ? U.pair_cap : form === 'acc' ? U.pair_acc : U.pair, { a: u.from, b: u.to });
    return form === 'cap' ? U.whole_cap : form === 'acc' ? U.whole_acc : U.whole;
  }

  // Русские формы числительных: 1 минута, 2 минуты, 5 минут
  function plural(n, forms) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  }

  var ENGINE = { units: units, unitLabel: unitLabel, fmt: fmt, plural: plural };

  // ---------- Интерфейс (каркас) ----------

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function credit(ui, version) {
    var f = el('div', 'pl-foot');
    var parts = String(ui.credit).split('{link}');
    f.appendChild(document.createTextNode(parts[0] || ''));
    var a = el('a', '', ui.credit_name);
    a.href = ui.credit_url;
    f.appendChild(a);
    f.appendChild(document.createTextNode((parts[1] || '') + ' · v' + version));
    return f;
  }

  window.PubApps.register('player', {
    engine: ENGINE,
    mount: function (root, ctx) {
      var ui = ctx.data.ui;
      var wrap = el('div', 'pl');
      var top = el('div', 'pl-top');
      var close = el('button', 'pl-ico', '×');
      close.type = 'button';
      close.setAttribute('aria-label', ui.aria.close);
      close.addEventListener('click', function () { ctx.close(); });
      top.appendChild(close);
      wrap.appendChild(top);
      var body = el('div', 'pl-body');
      body.appendChild(el('h2', 'pl-h', ui.today.title));
      var p = ctx.data.prayers[0];
      body.appendChild(el('p', 'pl-th', p.prayer.name_pali_phonetic_thai));
      body.appendChild(el('p', 'pl-tr', p.prayer.name_pali_phonetic_cyrillic || ''));
      wrap.appendChild(body);
      wrap.appendChild(credit(ui, ctx.version));
      root.appendChild(wrap);
      return { unmount: function () { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); } };
    }
  });
})();
