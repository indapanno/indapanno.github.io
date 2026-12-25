// Обложки по сезонам: сборка ставит обложку сезона по Москве, а здесь она меняется
// по месяцу на устройстве читателя, если сезон у него другой. Адреса — в data-seasons
// у <img> (делает .github/scripts/season-covers.js). Месяцы — по погоде средней полосы
// России: зима — декабрь–март, весна — апрель–май, лето — июнь–август, осень — сентябрь–ноябрь.
(function () {
  var m = new Date().getMonth() + 1;
  var season = m === 12 || m <= 3 ? 'winter' : m <= 5 ? 'spring' : m <= 8 ? 'summer' : 'autumn';
  var list = document.querySelectorAll('img[data-seasons]');
  for (var i = 0; i < list.length; i++) {
    var img = list[i], map;
    try { map = JSON.parse(img.getAttribute('data-seasons')); } catch (e) { continue; }
    var src = map && (map[season] || map.winter);
    if (typeof src === 'string' && /^\/publications\/covers\/[A-Za-z0-9._-]+$/.test(src) && img.getAttribute('src') !== src) img.setAttribute('src', src);
  }
})();
