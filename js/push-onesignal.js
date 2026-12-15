// Модуль поставщика OneSignal для страницы (ТЗ push_TZ.md, раздел 8).
// Общий интерфейс (его ждёт js/push.js):
//   status() → { subscribed: bool }
//   resume(lang, categories) — разрешение уже есть, а подписки нет: подписать снова без вопроса и вернуть метки
//   subscribe(lang, categories) — спросить разрешение, подписать, записать теги
//   unsubscribe()
//   setCategories(lang, categories) — обновить теги
//   addTags(tags) / removeTags(keys) — свои метки приложений (напоминания тренажёра)
// categories = { terms: bool, bundles: bool, publications: bool }.
// Метки поставщика (на бесплатном плане OneSignal — не больше 6 у подписчика):
//   lang (ru|thai); c — «Что нового»: число 1–7, сумма галочек (термины 1, связки 2, публикации 4), 0 — сводки выключены;
//   tester ('1' — только у тестеров); b, r, g — напоминания тренажёра (см. publications/apps/trainer/app.js).
// Раньше галочки хранились тремя метками c_terms / c_bundles / c_publications: при первой загрузке SDK
// у подписанного они заменяются одной меткой c (переход на новую схему).
// SDK OneSignal грузится только при первом вызове (клик по колокольчику или «подписан» в этом браузере).
(function () {
  'use strict';
  var SDK_URL = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
  var OLD = ['c_terms', 'c_bundles', 'c_publications'];
  var ready = null;

  function mask(c) { return (c.terms ? 1 : 0) + (c.bundles ? 2 : 0) + (c.publications ? 4 : 0); }

  // Старые три метки → одна c (только у подписанного; ошибка не мешает работе)
  function migrate(OneSignal) {
    try {
      if (!OneSignal.User.PushSubscription.optedIn) return Promise.resolve();
      return Promise.resolve(OneSignal.User.getTags()).then(function (t) {
        if (!t || !('c_terms' in t || 'c_bundles' in t || 'c_publications' in t)) return;
        var c = String(mask({ terms: t.c_terms === '1', bundles: t.c_bundles === '1', publications: t.c_publications === '1' }));
        return Promise.resolve(OneSignal.User.removeTags(OLD)).then(function () { return OneSignal.User.addTags({ c: c }); });
      }).catch(function () { /* повторим при следующей загрузке */ });
    } catch (e) { return Promise.resolve(); }
  }

  function load() {
    if (ready) return ready;
    ready = new Promise(function (resolve, reject) {
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      window.OneSignalDeferred.push(function (OneSignal) {
        OneSignal.init({
          appId: window.PUSH_CONFIG.appId,
          serviceWorkerPath: 'OneSignalSDKWorker.js',
          serviceWorkerParam: { scope: '/' },
          autoResubscribe: true,
          notifyButton: { enable: false },
          welcomeNotification: { disable: true }
        }).then(function () { return migrate(OneSignal); }).then(function () { resolve(OneSignal); }, reject);
      });
      var s = document.createElement('script');
      s.src = SDK_URL;
      s.defer = true;
      s.onerror = function () { ready = null; reject(new Error('sdk')); };
      document.head.appendChild(s);
      setTimeout(function () { reject(new Error('timeout')); }, 20000);
    });
    return ready;
  }

  function granted() { try { return Notification.permission === 'granted'; } catch (e) { return false; } }

  function tags(lang, c) {
    var t = { lang: lang, c: String(mask(c)) };
    try { if (localStorage.getItem('push-tester') === '1') t.tester = '1'; } catch (e) { /* без хранилища — не тестер */ }
    return t;
  }

  window.PushProvider = {
    // Сразу после загрузки SDK (особенно на iPhone и после обновления файлов сайта) optedIn бывает ложным,
    // хотя разрешение дано и подписка есть: тогда ждём событие изменения подписки до 4 с и смотрим снова
    status: function () {
      return load().then(function (OneSignal) {
        var ps = OneSignal.User.PushSubscription;
        if (ps.optedIn || !granted()) return { subscribed: !!ps.optedIn };
        return new Promise(function (resolve) {
          var done = false;
          function finish() {
            if (done) return;
            done = true;
            try { ps.removeEventListener('change', onChange); } catch (e) { /* ничего */ }
            resolve({ subscribed: !!ps.optedIn });
          }
          function onChange(ev) { if (ev && ev.current && ev.current.optedIn) finish(); }
          try { ps.addEventListener('change', onChange); } catch (e) { /* без событий — по таймеру */ }
          setTimeout(finish, 4000);
        });
      });
    },
    resume: function (lang, categories) {
      return load().then(function (OneSignal) {
        if (!granted()) throw new Error('denied');
        var ps = OneSignal.User.PushSubscription;
        return Promise.resolve(ps.optedIn ? null : ps.optIn()).then(function () {
          return OneSignal.User.addTags(tags(lang, categories));
        });
      });
    },
    subscribe: function (lang, categories) {
      return load().then(function (OneSignal) {
        return OneSignal.Notifications.requestPermission().then(function () {
          if (!OneSignal.Notifications.permission) throw new Error('denied');
          return OneSignal.User.PushSubscription.optIn();
        }).then(function () {
          return OneSignal.User.addTags(tags(lang, categories));
        });
      });
    },
    unsubscribe: function () {
      return load().then(function (OneSignal) { return OneSignal.User.PushSubscription.optOut(); });
    },
    setCategories: function (lang, categories) {
      return load().then(function (OneSignal) { return OneSignal.User.addTags(tags(lang, categories)); });
    },
    addTags: function (t) {
      return load().then(function (OneSignal) { return OneSignal.User.addTags(t); });
    },
    removeTags: function (keys) {
      return load().then(function (OneSignal) { return OneSignal.User.removeTags(keys); });
    }
  };
})();
