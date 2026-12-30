'use strict';
// Проверка данных плеера для заучивания (вызывают сборка публикаций и .github/scripts/test-player.js; ТЗ: claude/TZ_player.md).
// Возвращает список проблем; пустой список — данные в порядке.

const str = v => typeof v === 'string' && v.trim() !== '';
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Путь аудио — тот же шаблон, что у ctx.asset в js/app-launcher.js
// Звук встроенных записей — в репозиториях со звуком: «@audio/<запись>/1.mp3», «@audio-2/…» (js/app-launcher.js)
const ASSET_RE = /^(?:@audio(?:-[1-9][0-9]{0,2})?\/)?(?:[a-z0-9_-]+\/){0,4}[a-z0-9_-]+\.[a-z0-9]{1,5}$/;
const EXT_RE = /^records\/[a-z0-9_-]+\.json$/;
const MAX_PHRASES = 10000;

// Подписи интерфейса: путь → что должно быть в строке
const UI = {
  title: [], credit: ['{link}'], credit_name: [], credit_url: [],
  'aria.close': [], 'aria.back': [], 'aria.settings': [], 'aria.exit_cycle': [], 'aria.part': ['{n}'], 'aria.play': [], 'aria.pause': [],
  'aria.prev_part': [], 'aria.next_part': [], 'aria.hold_peek': [], 'aria.hold_listen': [], 'aria.less': [], 'aria.more': [],
  'unit.phrase': ['{n}'], 'unit.phrase_cap': ['{n}'], 'unit.pair': ['{a}', '{b}'], 'unit.pair_cap': ['{a}', '{b}'], 'unit.pair_acc': ['{a}', '{b}'],
  'unit.whole': [], 'unit.whole_cap': [], 'unit.whole_acc': [],
  'today.title': [], 'today.check_label': [], 'today.check_label_soon': [], 'today.check_btn': [], 'today.next': ['{unit}'],
  'today.continue': ['{unit}'], 'today.continue_sub': ['{n}'], 'today.done': [], 'today.all': [],
  'prayer.source': ['{name}'], 'prayer.learned': ['{n}', '{m}', '{w}'], 'prayer.check_due': ['{unit}'], 'prayer.start': [], 'prayer.listen': [], 'prayer.hard': [],
  'prayer.edit': [], 'prayer.in_cycle': [], 'prayer.learned_mark': [],
  'start.question': [], 'start.custom': [], 'start.summary': ['{n}', '{t}'], 'start.go': [],
  'cycle.left': ['{n}'], 'cycle.part': ['{n}'], 'cycle.paused': [], 'cycle.hard': [], 'cycle.together': [], 'cycle.length': [], 'cycle.together_label': [],
  'cycle.voice': [], 'cycle.you': [], 'cycle.media_part': ['{n}', '{what}'], 'cycle.done_title': [], 'cycle.done_text': ['{unit}'],
  'check.title': [], 'check.text': ['{what}'], 'check.text_one': ['{what}'], 'check.yes': [], 'check.no': [], 'check.learned': ['{unit}'], 'check.learned_m': ['{unit}'],
  'check.again': ['{unit}'], 'check.compare': [], 'check.next': ['{unit}'], 'check.now': [], 'check.later': [],
  'hard.title': [], 'hard.hint': [], 'hard.loop': [], 'hard.no_pause': [], 'hard.with_pause': [], 'hard.saved': [], 'hard.save': [], 'hard.sec': ['{n}'],
  'edit.thai': [], 'edit.translit': [], 'edit.done': [], 'edit.listen': [], 'edit.note': [], 'edit.restore': [],
  'time.hour_approx': [], 'time.approx_min': ['{n}'],
  'card.short': ['{n}', '{m}'], 'cycle.done_btn': [], 'check.what_range': ['{a}', '{b}'],
  'lib.title': [], 'lib.current': [], 'lib.own': [], 'lib.edit': ['{name}'], 'lib.own_none': [], 'lib.add': [], 'lib.import': [], 'lib.import_note': [], 'lib.pinned': [], 'lib.ver_none': [], 'lib.ver_part': ['{k}', '{m}'], 'lib.ver_all': [], 'lib.ver_bad': ['{n}'], 'lib.device_note': [], 'own.title_new': [], 'own.title_edit': [], 'own.name_th': [], 'own.phrases': [], 'own.add_files': [], 'own.files_note': [], 'own.save': [], 'own.export': [], 'own.exported': [], 'own.delete': [], 'own.delete_sure': [], 'own.up': [], 'own.remove': [], 'own.ph_th': [], 'own.ph_tr': [], 'own.aria_th': ['{n}'], 'own.aria_tr': ['{n}'], 'own.source_me': [], 'own.err_name': [], 'own.err_none': [], 'own.texts_note': [], 'own.ph_tl': [], 'own.aria_tl': ['{n}'], 'own.err_big': ['{name}'], 'own.err_audio': [], 'own.err_store': [], 'own.err_file': [], 'set.title': [], 'set.len': [], 'set.len_note': [], 'set.data': [], 'set.data_note': [], 'set.export': [], 'set.import': [], 'set.import_sure': [], 'set.import_ok': [], 'set.exported': [], 'set.err_file': [], 'set.home': [], 'set.help': [], 'set.help_about': [], 'set.help_text': ['{link}'], 'set.help_link': [], 'set.help_url': [],
  'today.map': [], 'hard.remove': [], 'hard.start_edge': [], 'hard.end_edge': [], 'edit.restored': [],
  'edit.translation': [], 'edit.optional': [], 'cycle.translation': [], 'unit.no_text': [], 'cycle.add_text': [], 'check.bare': ['{what}'], 'check.bare_one': ['{what}'], 'prayer.source_voice': ['{name}'], 'edit.own': [], 'full.how_bare': [], 'own.bare': [], 'own.bare_t': [], 'own.leave_t': [], 'own.leave_no': [], 'edit.kept': [], 'set.refused': [], 'set.back': [], 'own.bare_some': [], 'own.bare_save': [], 'own.foreign': [], 'own.foreign_note': [],
  'unit.section': ['{t}'], 'unit.section_cap': ['{t}'], 'today.current': [], 'today.map_btn': [],
  'prayer.folded': ['{a}', '{b}'],
  'prayer.sec_count': ['{l}', '{n}'], 'prayer.undo': [], 'prayer.know_upto': ['{a}', '{b}'],
  'prayer.known_range': ['{a}', '{b}'], 'prayer.status': [], 'prayer.new_t': ['{u}'],
  'cycle.edit': [], 'edit.from_cycle': [], 'lib.request_title': [], 'lib.request_text': [], 'lib.request_link': [],
  'cycle.peek_text': [], 'cycle.peek_voice': [], 'prayer.lg_ok': [], 'prayer.lg_now': [], 'prayer.lg_new': [], 'prayer.st_check': [],
  'prayer.know_aria': ['{u}'], 'prayer.known_t': ['{u}'], 'prayer.unknown_t': ['{u}'], 'prayer.now_t': ['{u}'], 'prayer.start_pair': [], 'prayer.start_note': [],
  'set.reset': [], 'set.reset_note': [], 'set.reset_btn': [], 'set.reset_q': [], 'set.reset_prog': [], 'set.reset_prog_note': [], 'set.reset_all': [], 'set.reset_all_note': [],
  'set.reset_warn': [], 'set.reset_cancel': [], 'set.reset_go': [],
  'own.about': [], 'own.about_ph': [], 'about.kicker': [], 'about.more': [], 'about.len': [], 'about.voice': [], 'about.tl': [], 'about.text': [], 'about.voice_text': [], 'about.text_tl': [], 'about.voice_text_tl': [], 'about.voice_tl': [], 'about.place': [], 'prayer.seam': [], 'full.open': [], 'full.title': [], 'full.look': [], 'load.err': [], 'verify.look': [], 'verify.last_ok': ['{n}'], 'verify.last_no': ['{n}'], 'checked.title': [], 'checked.lead': [], 'checked.empty': [], 'checked.ok': [], 'checked.no': [], 'checked.bad': ['{n}'], 'checked.to_no': [], 'checked.to_ok': [], 'checked.open_fix': [], 'checked.remove': [], 'checked.removed': ['{n}'], 'load.err_sound': [], 'load.saved': [], 'load.err_own': [], 'load.open_own': [], 'load.no_sound': [], 'load.no_file': [], 'today.ago0': [], 'today.ago1': [], 'today.ago_n': ['{n}', '{w}'], 'today.more': ['{n}', '{w}'], 'today.done_sub': [], 'today.rep_line': ['{n}', '{w}'], 'today.soon_short': [], 'load.retry': [], 'filter.aria': [], 'filter.all': [], 'filter.again': [], 'filter.check': [], 'filter.new': [], 'filter.learned': [], 'today.again': ['{unit}'], 'done.full_btn': [], 'cycle.extra_title': [], 'cycle.extra_text': [], 'cycle.extra_min': ['{n}'], 'info.title': [], 'set.again': [], 'set.err_save': [], 'info.step': ['{n}', '{m}'], 'info.now': [], 'cycle.skip_part': ['{n}'], 'cycle.skip_end': [], 'cycle.partial_title': [], 'cycle.partial_text': ['{unit}'], 'cycle.partial_again': [], 'aria.prev_part': [], 'aria.next_part': [],
  'fix.flag': [], 'fix.flag_off': [], 'fix.flag_on': [], 'fix.text_label': [], 'fix.text_none': [], 'fix.text_changed': ['{list}'], 'fix.fields.th': [], 'fix.fields.tr': [], 'fix.fields.tl': [], 'fix.audio_q': [], 'fix.note': [], 'fix.empty': [], 'fix.edit_note_on': [], 'fix.badge_t': [], 'fix.badge': [],
  'contrib.title': [], 'contrib.text': [], 'contrib.who': [], 'contrib.who_opt': [], 'contrib.who_why': [], 'contrib.save': [], 'contrib.saved': [], 'contrib.nothing': [], 'contrib.send': ['{link}'],
  'mark.toast': [], 'mark.undo': [], 'mark.done_text': [], 'mark.look': [], 'mark.later': [], 'mark.title': ['{n}', '{m}'], 'mark.listen': ['{n}'], 'mark.q': [], 'mark.trad_note': [], 'mark.hint': [],
  'verify.btn': [], 'verify.title': [], 'verify.count': ['{k}', '{m}'], 'verify.phrase': ['{n}'], 'verify.listen': [], 'verify.q': [], 'verify.ok': [], 'verify.no': [], 'verify.skip': [], 'verify.all_done': [], 'verify.rest_skipped': [], 'verify.thanks': [], 'verify.back': []
};

function get(obj, p) {
  return p.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

// Запись (в данных — prayers): та же схема у встроенной и у своей записи читателя.
// Обязательны название и звук; тексты предложений (тайский, транскрипция, перевод) — строка или null.
function checkPrayer(p, lang, where) {
  const out = [];
  const at = where || ('запись «' + (p && p.id) + '»');
  if (!p || typeof p !== 'object') return [at + ': не объект'];
  if (!str(p.id) || !ID_RE.test(p.id)) out.push(at + ': id — строчные латинские буквы, цифры и дефис');
  const pr = p.prayer || {};
  if (!str(pr.name_pali_phonetic_thai)) out.push(at + ': нет prayer.name_pali_phonetic_thai');
  if (pr.name_pali_phonetic_cyrillic != null && typeof pr.name_pali_phonetic_cyrillic !== 'string') out.push(at + ': prayer.name_pali_phonetic_cyrillic — строка или null');
  // Закреплена вверху «Всех записей» (только встроенные)
  if (p.pinned != null && typeof p.pinned !== 'boolean') out.push(at + ': pinned — true или нет поля');
  if (!p.author || !str(p.author.source_audio)) out.push(at + ': нет author.source_audio');
  // Откуда голос, текст и перевод (монастырь, провинция) — необязательно, на языке интерфейса
  ['audio', 'text', 'translation'].forEach(w => ['russian', 'thai'].forEach(l => {
    const f = 'place_' + w + '_' + l, v = p.author && p.author[f];
    if (v != null && (!str(v) || v.length > 200)) out.push(at + ': author.' + f + ' — строка до 200 знаков или null');
  }));
  if (pr.name_russian != null && typeof pr.name_russian !== 'string') out.push(at + ': prayer.name_russian — строка или null');
  // О записи: описание (строка) и сведения [{k, v}] — на языке интерфейса; у своей записи — одно поле about
  ['about', 'about_russian', 'about_thai'].forEach(k => {
    if (pr[k] != null && (typeof pr[k] !== 'string' || pr[k].length > 1500)) out.push(at + ': prayer.' + k + ' — строка до 1500 знаков или null');
  });
  ['facts_russian', 'facts_thai'].forEach(k => {
    if (pr[k] == null) return;
    if (!Array.isArray(pr[k]) || pr[k].length > 12) { out.push(at + ': prayer.' + k + ' — список до 12 строк'); return; }
    pr[k].forEach((f, i) => {
      if (!f || !str(f.k) || !str(f.v) || f.k.length > 60 || f.v.length > 300) out.push(at + ': prayer.' + k + '[' + i + '] — {k: до 60 знаков, v: до 300}');
    });
  });
  // Длинная встроенная запись (например, Патимоккха) — предложения в отдельном файле приложения:
  // в данных только phrases_file (records/<имя>.json) и phrases_count; сам файл проверяет checkPhrases (тесты и плеер)
  const ext = !Array.isArray(p.phrases) && p.phrases_file !== undefined;
  let n;
  if (ext) {
    if (!str(p.phrases_file) || !EXT_RE.test(p.phrases_file)) out.push(at + ': phrases_file — путь вида records/<запись>_<язык>.json');
    if (!Number.isInteger(p.phrases_count) || p.phrases_count < 1 || p.phrases_count > MAX_PHRASES) { out.push(at + ': phrases_count — от 1 до ' + MAX_PHRASES); return out; }
    n = p.phrases_count;
  } else {
    if (!Array.isArray(p.phrases) || p.phrases.length < 1 || p.phrases.length > MAX_PHRASES) {
      out.push(at + ': phrases — от 1 до ' + MAX_PHRASES + ' предложений');
      return out;
    }
    n = p.phrases.length;
    out.push(...checkPhrases(p.phrases, at));
  }
  checkSections(p, lang, n, at, out);
  return out;
}

// Предложения записи: id подряд с 1, путь звука, тексты — строка или null
function checkPhrases(list, at) {
  const out = [];
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_PHRASES) return [at + ': phrases — от 1 до ' + MAX_PHRASES + ' предложений'];
  const ids = new Set();
  list.forEach((f, i) => {
    const w = at + ', предложение ' + (i + 1);
    if (!f || typeof f !== 'object') { out.push(w + ': не объект'); return; }
    if (f.id !== i + 1) out.push(w + ': id должен быть ' + (i + 1));
    if (ids.has(f.id)) out.push(w + ': повтор id');
    ids.add(f.id);
    if (!str(f.audio) || !ASSET_RE.test(f.audio)) out.push(w + ': audio — путь вида @audio/<запись>/1.mp3');
    ['pali_thai', 'pali_phonetic_thai', 'pali_phonetic_cyrillic', 'translation_russian', 'translation_thai'].forEach(k => {
      if (f[k] !== undefined && f[k] !== null && typeof f[k] !== 'string') out.push(w + ': ' + k + ' — строка или null');
    });
    if (f.vary != null) checkVary(f, w, out);
  });
  return out;
}

// Меняющиеся слова: каждое есть в тексте предложения, и среди вариантов ровно один — «как в записи»
function checkVary(f, w, out) {
  const v = f.vary;
  ['note', 'line', 'title', 'lead'].forEach(k => { if (!str(v[k])) out.push(w + ': vary.' + k + ' — непустая строка'); });
  [['th', 'pali_phonetic_thai'], ['cy', 'pali_phonetic_cyrillic'], ['tl', 'translation_russian']].forEach(x => {
    if (!Array.isArray(v[x[0]]) || !v[x[0]].length) { out.push(w + ': vary.' + x[0] + ' — непустой список'); return; }
    v[x[0]].forEach(s => { if (!str(s) || String(f[x[1]] || '').indexOf(s) < 0) out.push(w + ': vary.' + x[0] + ' — слова «' + s + '» нет в ' + x[1]); });
  });
  if (!Array.isArray(v.tabs) || !v.tabs.length) { out.push(w + ': vary.tabs — непустой список'); return; }
  let rec = 0;
  v.tabs.forEach(t => {
    if (v.tabs.length > 1 && !str(t.name)) out.push(w + ': vary.tabs — у вкладки нет названия');
    if (!Array.isArray(t.rows) || !t.rows.length) { out.push(w + ': vary.tabs — нет строк'); return; }
    t.rows.forEach(r => {
      if (str(r.head)) return;
      if (!str(r.text) && !(str(r.th) && str(r.cy))) out.push(w + ': vary — в строке нужны th и cy или text');
      if (r.rec) { rec++; v.th.forEach(s => { if (String(r.th).split(' ').indexOf(s) < 0) out.push(w + ': vary — вариант «как в записи» не совпадает с текстом'); }); }
    });
  });
  if (rec !== 1) out.push(w + ': vary — «как в записи» должен быть один вариант');
}

function checkSections(p, lang, n, at, out) {
  // Разделы длинной записи: подряд от 1 до последнего предложения, у каждого — название на языке
  if (p.sections != null) {
    if (!Array.isArray(p.sections) || !p.sections.length) out.push(at + ': sections — непустой список или нет поля');
    else {
      let next = 1;
      p.sections.forEach((x, k) => {
        if (x && x.rules != null && !(Number.isInteger(x.rules) && x.rules > 0)) out.push(at + ': sections[' + k + '].rules — целое число больше нуля или нет поля');
        ['about_ru', 'about_thai'].forEach(f => { if (x && x[f] != null && !(typeof x[f] === 'string' && x[f].trim())) out.push(at + ': sections[' + k + '].' + f + ' — непустая строка или нет поля'); });
        const w = at + ', раздел ' + (k + 1);
        if (!x || typeof x !== 'object') { out.push(w + ': не объект'); return; }
        if (x.from !== next || !Number.isInteger(x.to) || x.to < x.from) out.push(w + ': from/to — подряд, без пропусков');
        if (!str(lang === 'ru' ? x.title_ru : x.title_thai)) out.push(w + ': нет названия на языке');
        next = (Number.isInteger(x.to) ? x.to : next) + 1;
      });
      if (next !== n + 1) out.push(at + ': sections должны покрывать все предложения');
    }
  }
}

function check(data, opts) {
  const lang = (opts && opts.lang) || data.lang;
  const out = [];
  if (!data || typeof data !== 'object') return ['данные — не объект'];
  if (!data.ui || typeof data.ui !== 'object') out.push('нет ui');
  else {
    Object.keys(UI).forEach(p => {
      const v = get(data.ui, p);
      if (!str(v)) { out.push('ui.' + p + ': нет строки'); return; }
      UI[p].forEach(ph => { if (!v.includes(ph)) out.push('ui.' + p + ': нет ' + ph); });
    });
    const mw = get(data.ui, 'cycle.media_what');
    if (!Array.isArray(mw) || mw.length !== 4 || !mw.every(str)) out.push('ui.cycle.media_what: 4 строки — по одной на часть');
    const ps = get(data.ui, 'cycle.part_short');
    if (!Array.isArray(ps) || ps.length !== 4 || !ps.every(str)) out.push('ui.cycle.part_short: 4 строки — по одной на часть');
    const hs = get(data.ui, 'set.home_steps');
    if (!Array.isArray(hs) || !hs.length || !hs.every(str)) out.push('ui.set.home_steps: список строк');
    ['unit.phr_forms', 'today.day_forms', 'today.place_forms', 'unit.sec_forms', 'contrib.f_fix', 'contrib.f_ver', 'contrib.f_mark', 'mark.forms', 'fix.audio'].forEach(k => {
      const v = get(data.ui, k);
      if (!Array.isArray(v) || v.length !== 3 || !v.every(str)) out.push('ui.' + k + ': 3 формы слова');
    });
    [['full.how', 3], ['contrib.who_list', 6], ['contrib.years', 4], ['contrib.years_list', 4], ['unit.phr_of', 2]].forEach(x => {
      const v = get(data.ui, x[0]);
      if (!Array.isArray(v) || v.length !== x[1] || !v.every(str)) out.push('ui.' + x[0] + ': ' + x[1] + ' строк');
    });
    const mo = get(data.ui, 'mark.opts');
    if (!Array.isArray(mo) || mo.length !== 4 || !mo.every(x => Array.isArray(x) && x.length === 2 && x.every(str))) out.push('ui.mark.opts: 4 пары [ответ, пояснение]');
    const tm = get(data.ui, 'time.min');
    if (!Array.isArray(tm) || tm.length !== 3 || !tm.every(str)) out.push('ui.time.min: 3 формы слова «минута»');
  }
  if (!Array.isArray(data.prayers) || !data.prayers.length) out.push('нет prayers');
  else {
    const ids = new Set();
    data.prayers.forEach(p => {
      out.push(...checkPrayer(p, lang));
      if (p && ids.has(p.id)) out.push('повтор id записи «' + p.id + '»');
      if (p) ids.add(p.id);
    });
  }
  return out;
}

module.exports = check;
module.exports.checkPrayer = checkPrayer;
module.exports.ASSET_RE = ASSET_RE;
module.exports.checkPhrases = checkPhrases;
module.exports.MAX_PHRASES = MAX_PHRASES;
