// Сохранить файл с данными читателя: window.SiteFile.save(имя, текст) → Promise:
//   'share'    — читатель выбрал, куда деть файл, в окне «Поделиться»;
//   'download' — браузер скачал файл;
//   ''         — окно закрыли, файл не сохранён;
//   'again'    — айфон не открыл окно (касание было слишком давно): нужно второе касание.
// Зачем: сайт с экрана «Домой» на айфоне не скачивает файл, а открывает его ВМЕСТО сайта — читатель улетает из страницы.
// Окно «Поделиться» выезжает поверх страницы. На компьютере и на Андроиде — обычное скачивание.
(function () {
  function isApple() {
    var n = window.navigator || {};
    return /iPhone|iPad|iPod/.test(n.userAgent || '') || (n.platform === 'MacIntel' && n.maxTouchPoints > 1); // айпад представляется Маком
  }
  function shareData(name, text) {
    var n = window.navigator || {};
    if (!isApple() || typeof n.share !== 'function' || typeof n.canShare !== 'function' || typeof window.File !== 'function') return null;
    try {
      var data = { files: [new window.File([text], name, { type: 'application/json' })] };
      return n.canShare(data) ? data : null;
    } catch (e) { return null; }
  }
  function download(name, text) {
    var url = window.URL.createObjectURL(new window.Blob([text], { type: 'application/json' }));
    var a = document.createElement('a');
    a.href = url; a.download = name; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(function () { window.URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 1500);
    return 'download';
  }
  function save(name, text) {
    return new Promise(function (res) {
      var data = shareData(name, text);
      if (!data) { res(download(name, text)); return; }
      window.navigator.share(data).then(function () { return 'share'; }, function (e) {
        var k = e && e.name;
        if (k === 'AbortError' || k === 'InvalidStateError') return ''; // закрыли окно или оно уже открыто
        if (k === 'NotAllowedError') return 'again';
        return download(name, text);
      }).then(res);
    });
  }
  window.SiteFile = { save: save };
})();
