'use strict';
// Проверка данных тренажёра различения (вызывает сборка публикаций и .github/scripts/test-trainer.js; ТЗ: claude/TZ_trainer.md).
// Возвращает список проблем; пустой список — данные в порядке.

const str = v => typeof v === 'string' && v.trim() !== '';
const strs = (v, min, max) => Array.isArray(v) && v.length >= min && v.length <= max && v.every(str);
const ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Подписи интерфейса: путь → что должно быть в строке
const UI = {
  title: [], tagline: [], credit: ['{link}'], credit_name: [], credit_url: [],
  'aria.close': [], 'aria.back': [], 'aria.end_session': [], 'aria.timer': ['{n}', '{m}', '{g}'], 'aria.timer_done': ['{n}', '{m}', '{g}'],
  'today.title': [], 'today.minutes': ['{n}', '{g}'], 'today.left': ['{n}', '{m}'], 'today.goal_done': [], 'today.streak': ['{n}', '{d}'],
  'today.review': [], 'today.new': [], 'today.start': [], 'today.empty': [], 'today.collections': [], 'today.reviewed': [], 'today.all_started': [], 'today.switched': ['{name}'], 'today.change': [],
  'today.more_title': [], 'today.more': [], 'today.more_new': ['{n}', '{w}', '{set}'], 'today.more_scn': ['{n}', '{s}'], 'today.more_note': [], 'today.other_set': [],
  'today.ahead_title': [], 'today.ahead': [], 'today.ahead_sub': ['{n}', '{c}'], 'today.ahead_note': [], 'today.new_sets': [], 'today.new_sets_line': [], 'today.my_line': [],
  'today.coll_line': ['{s}', '{n}', '{t}'],
  'session.queue': ['{n}'], 'session.queue_rep': ['{n}', '{k}', '{r}'], 'session.queue_rep_only': ['{k}', '{r}'], 'session.forward': [], 'session.reverse': [], 'session.side': ['{i}'], 'session.show_answer': [], 'session.show_name': [],
  'session.hint_forward': [], 'session.hint_reverse': [], 'session.ph_meaning': [], 'session.ph_cloud': [], 'session.ph_name': [], 'session.ph_sub': [],
  'session.not_yet': [], 'session.remembered': [], 'session.next_tomorrow': [], 'session.next_in': ['{n}', '{d}'], 'session.again_later': ['{name}'], 'session.marked_ok': [], 'session.marked_no': [], 'session.marked_again': [], 'session.undo': [], 'session.undone': [],
  'session.src_monk': [], 'session.src_own': [], 'session.example': [], 'session.done_title': [], 'session.done_back': [], 'session.again_end': [],
  'session.sum_rv': ['{n}', '{c}'], 'session.sum_nw': ['{n}', '{w}'], 'session.sum_sc': ['{n}', '{s}'], 'session.done_goal': [], 'session.done_left': ['{n}', '{m}'],
  'goal.title': [], 'goal.minutes': [], 'goal.summary': ['{n}', '{c}'], 'goal.tomorrow': ['{n}', '{c}'], 'goal.streak': ['{n}', '{d}'], 'goal.phrase': [],
  'goal.finish': [], 'goal.continue': [],
  'coll.active': [], 'coll.set_line': ['{n}', '{t}'], 'coll.pick': [], 'coll.picked': ['{name}'],
  'set_stats.learned': [], 'set_stats.learning': [], 'set_stats.fresh': [],
  'card.line': ['{n}', '{g}'], 'card.learned': ['{n}', '{t}'],
  'aria.settings': [], 'aria.set_map': [], 'coll.pick_note': [], 'coll.active_note': [],
  'setp.mode_title': [], 'setp.mode_order': [], 'setp.mode_order_note': [], 'setp.mode_mixed': [], 'setp.mode_mixed_note': [], 'setp.map': [],
  'setp.hint_levels': ['{list}'],
  'map.hint': [], 'map.state.learned': [], 'map.state.learning': [], 'map.state.new': [], 'map.card.learned': [], 'map.card.learning': [], 'map.card.new': [],
  'map.other': [], 'map.note': [],
  'view.next': ['{date}'], 'view.repeat': [], 'view.edit': [], 'view.restore': [], 'view.restore_file': [],
  'own.title': [], 'own.note': [], 'own.meaning_label': [], 'own.cloud_label': [], 'own.word_aria': ['{n}'], 'own.add_word': [], 'own.remove_word': [],
  'own.save': [], 'own.cancel': [], 'own.err_meaning': [], 'own.err_cloud': [], 'own.saved': [], 'own.restored': [],
  'labels.title': [], 'labels.note': [], 'labels.scn': [], 'labels.bell': [], 'labels.pali': [], 'labels.ru': [], 'labels.saved': ['{what}', '{how}'], 'labels.hint_pali': [], 'labels.hint_ru': [],
  'settings.title': [], 'settings.goal_title': [], 'settings.goal_note': [], 'settings.goal_opt': ['{n}'], 'settings.saved': ['{n}'],
  'my.coll': [], 'my.title': [], 'my.none': [], 'my.upload_title': [], 'my.upload_note': [], 'my.choose': [], 'my.sample': [], 'my.sample_file': [],
  'my.loaded': ['{name}', '{n}', '{c}'], 'my.replaced': ['{name}'], 'my.copied': ['{name}'], 'my.replace_title': ['{name}'], 'my.replace_text': [], 'my.replace_ok': [],
  'my.err_json': [], 'my.err_big': [], 'my.err_set': ['{list}'], 'my.err_full': [],
  'my.delete': [], 'my.delete_title': ['{name}'], 'my.delete_text': [], 'my.delete_ok': [], 'my.deleted': [],
  'my.own_title': [], 'my.own_count': ['{n}', '{c}'], 'my.own_none': [], 'my.own_export': [], 'my.own_import': [], 'my.own_file': [], 'my.own_exported': [],
  'my.own_import_title': [], 'my.own_import_text': ['{n}', '{c}'], 'my.own_import_ok': [], 'my.own_imported': ['{n}', '{c}'], 'my.own_err': [], 'my.own_err_empty': [],
  'my.backup_title': [], 'my.backup_note': [], 'my.backup_save': [], 'my.backup_load': [], 'my.backup_file': ['{date}'], 'my.backup_saved': [],
  'my.backup_title_q': [], 'my.backup_text': ['{date}'], 'my.backup_ok': [], 'my.backup_loaded': [], 'my.backup_err': [], 'my.cancel': [],
  'my.issues.card': ['{n}'], 'my.issues.scn': ['{n}'], 'today.scen': [],
  'scn.label_life': [], 'scn.label_practice': [], 'scn.step': ['{i}', '{n}'], 'scn.one': [], 'scn.many': [], 'scn.check': [], 'scn.result': ['{ok}', '{n}'],
  'scn.tomorrow_cards': [], 'scn.back_tomorrow': [], 'scn.back_in': ['{n}', '{d}'], 'scn.case_label': [], 'scn.optional': [], 'scn.case_ph': [], 'scn.case_note': [],
  'scn.next': [], 'scn.coll_line': ['{n}', '{t}'], 'scn.locked': [],
  'bell.tile': [], 'bell.tile_line': ['{n}'], 'bell.tile_act': [], 'bell.history_link': [], 'bell.locked': ['{list}'], 'bell.title': [], 'bell.note': [],
  'bell.unsure': [], 'bell.skip': [], 'bell.save': [], 'bell.saved': [], 'bell.history': [], 'bell.week': [], 'bell.month': [], 'bell.empty': [],
  'bell.few': ['{n}', '{m}', '{min}'], 'bell.of': ['{n}', '{t}'], 'bell.when': ['{part}'], 'bell.tie': [], 'bell.tie_and': [], 'bell.store_note': [],
  'bell.parts.morning': [], 'bell.parts.day': [], 'bell.parts.evening': [], 'bell.parts.night': [],
  'remind.bell_title': [], 'remind.bell_note': [], 'remind.times': [], 'remind.window': [], 'remind.from': [], 'remind.to': [],
  'remind.study_title': [], 'remind.study_note': [], 'remind.time_n': ['{n}'], 'remind.add_time': [], 'remind.del_time': ['{h}'], 'remind.max_times': [], 'remind.at': [], 'remind.hour': ['{h}'], 'remind.on': [], 'remind.off': [],
  'remind.ask': [], 'remind.busy': [], 'remind.error': [], 'remind.bell_on': [], 'remind.bell_off': [], 'remind.study_on': [], 'remind.study_off': [],
  'remind.saved': [], 'remind.lost': [], 'remind.restore': [], 'remind.restored': [], 'storage_full': [], 'remind.foot': [], 'remind.ios': [], 'remind.unsupported': [], 'remind.denied': [],
  'remind.push.bell_title': [], 'remind.push.bell_body': [], 'remind.push.study_title': [], 'remind.push.study_body': [],
  'my.official': [], 'my.extra_title': [], 'my.extra_note': [], 'my.extra_add': [], 'my.extra_added': [], 'my.extra_update': [],
  'my.extra_line': ['{level}', '{n}', '{c}'], 'my.extra_loaded': ['{name}', '{n}', '{c}'], 'my.recognized': ['{name}', '{n}', '{c}'],
  'my.reset_title': [], 'my.reset_note': [], 'my.reset': [], 'my.reset_title_q': [], 'my.reset_text': [], 'my.reset_ok': [],
  'tester.title': [], 'tester.tag': [], 'tester.note': [], 'tester.day': [], 'tester.day_sub': [], 'tester.day_done': [], 'tester.pass': [], 'tester.pass_sub': [],
  'tester.pass_title': [], 'tester.pass_note': [], 'tester.passed': [], 'tester.cards': ['{n}', '{c}'], 'tester.pass_done': ['{name}'],
  'tester.start_all': [], 'tester.start_all_sub': [], 'tester.start_all_q': [], 'tester.start_all_text': [], 'tester.start_all_ok': [], 'tester.start_all_done': [],
  'help.tile': [], 'help.tile_line': [], 'help.title': [], 'help.who': [], 'help.text': ['{link}'], 'help.link': [], 'help.url': ['https://'],
  'cases.tile': [], 'cases.tile_line': [], 'cases.title': [], 'cases.intro': [], 'cases.today': ['{t}'], 'cases.yesterday': ['{t}'],
  'cases.del': [], 'cases.del_q': [], 'cases.del_text': ['{x}'], 'cases.del_ok': [], 'cases.deleted': [],
  'cases.empty_title': [], 'cases.empty_text': [], 'cases.go': [], 'cases.store': [],
  'help.open': [], 'help.monk': [], 'help.tips_title': [], 'help.pub': [],
  'tester.goal': [], 'tester.goal_sub': [], 'tester.goal_done': [], 'tester.reset': [], 'tester.off': [], 'tester.off_done': []
};
// Коды проблем своего набора (validateSet в app.js) — у каждого должен быть текст в ui.my.issues
const ISSUES = ['object', 'id', 'title', 'level', 'order', 'empty', 'sources', 'groups', 'cards', 'card_id', 'dup', 'name', 'meaning', 'long', 'cloud', 'fields', 'group', 'count', 'scenario', 'other'];
const FORMS = ['minutes', 'days', 'sets', 'cards', 'scenarios', 'new', 'new_acc', 'repeats'];

// Отпечаток набора: cyrb53 от JSON с ключами по алфавиту (тот же, что в app.js)
function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
function setHash(st) {
  const s = canonical(st);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const ch = s.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

function at(obj, path) { return path.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj); }

// Проверка одного набора: и готового, и загруженного читателем (те же правила)
function checkSet(st, where) {
  const p = [];
  if (!st || typeof st !== 'object' || Array.isArray(st)) return [where + ': набор должен быть объектом'];
  if (!str(st.id) || !ID_RE.test(st.id)) p.push(where + ': id — строчные латинские буквы, цифры и дефис');
  if (!str(st.title)) p.push(where + ': нет title');
  if ('level' in st && ![1, 2, 3, 4].includes(st.level)) p.push(where + ': level — от 1 до 4');
  if ('order' in st && !(Number.isInteger(st.order) && st.order > 0)) p.push(where + ': order — целое больше нуля');
  ['intro', 'practice', 'version'].forEach(k => { if (k in st && !str(st[k])) p.push(where + ': «' + k + '» пусто'); });
  if ('sources' in st && !strs(st.sources, 1, 10)) p.push(where + ': sources — список строк');
  const groups = new Set();
  if ('groups' in st) {
    if (!Array.isArray(st.groups) || !st.groups.length) p.push(where + ': groups — непустой список');
    else st.groups.forEach((g, i) => {
      if (!g || !str(g.id) || !str(g.title)) p.push(where + ': группа ' + (i + 1) + ' — нужны id и title');
      else if (groups.has(g.id)) p.push(where + ': повтор группы «' + g.id + '»');
      else groups.add(g.id);
    });
  }
  if (!Array.isArray(st.cards) || st.cards.length < 1 || st.cards.length > 60) { p.push(where + ': cards — от 1 до 60 карточек'); return p; }
  const ids = new Set();
  st.cards.forEach((c, i) => {
    const w = where + ', карточка ' + (i + 1);
    if (!c || typeof c !== 'object') { p.push(w + ': должна быть объектом'); return; }
    if (!str(c.id) || !ID_RE.test(c.id)) p.push(w + ': id — строчные латинские буквы, цифры и дефис');
    else if (ids.has(c.id)) p.push(w + ': повтор id «' + c.id + '»');
    else ids.add(c.id);
    ['name', 'meaning'].forEach(k => { if (!str(c[k])) p.push(w + ': «' + k + '» пусто или нет'); });
    if (str(c.meaning) && c.meaning.length > 60) p.push(w + ': смысл длиннее 60 знаков');
    if (!strs(c.cloud, 1, 8)) p.push(w + ': облако — от 1 до 8 непустых строк');
    ['sub', 'example'].forEach(k => { if (k in c && !str(c[k])) p.push(w + ': «' + k + '» пусто'); });
    if ('fields' in c && !(Array.isArray(c.fields) && c.fields.length && c.fields.every(f => f && str(f.label) && str(f.text)))) p.push(w + ': fields — список { label, text }');
    if ('group' in c && !groups.has(c.group)) p.push(w + ': группы «' + c.group + '» нет в groups');
    if ('count' in c && !(Number.isInteger(c.count) && c.count > 0)) p.push(w + ': count — целое больше нуля');
  });
  if ('scenarios' in st) {
    if (!Array.isArray(st.scenarios)) p.push(where + ': scenarios — список');
    else {
      const sids = new Set();
      st.scenarios.forEach((x, i) => {
        checkScenario(x, where + ', сценарий ' + (i + 1), setId => (!setId || setId === st.id ? ids : null)).forEach(m => p.push(m));
        if (x && str(x.id)) { if (sids.has(x.id)) p.push(where + ', сценарий ' + (i + 1) + ': повтор id'); sids.add(x.id); }
      });
    }
  }
  return p;
}

// Сценарий; cardsOf(setId) — множество id карточек набора или null. Возвращает список проблем
function checkScenario(x, where, cardsOf) {
  const p = [];
  if (!x || typeof x !== 'object') return [where + ': должен быть объектом'];
  if (!str(x.id) || !ID_RE.test(x.id)) p.push(where + ': id — строчные латинские буквы, цифры и дефис');
  if (!['life', 'practice'].includes(x.context)) p.push(where + ': context — life или practice');
  ['text', 'explain'].forEach(k => { if (!str(x[k])) p.push(where + ': «' + k + '» пусто или нет'); });
  if ('prompt' in x && !str(x.prompt)) p.push(where + ': prompt пусто');
  if (!Array.isArray(x.ask) || !x.ask.length || x.ask.length > 6) { p.push(where + ': ask — от 1 до 6 вопросов'); return p; }
  x.ask.forEach((a, i) => {
    const w = where + ', вопрос ' + (i + 1);
    if (!a || !str(a.q)) { p.push(w + ': нет q'); return; }
    const ids = cardsOf(a.set);
    if (!ids) { p.push(w + ': нет набора «' + a.set + '»'); return; }
    if (!Array.isArray(a.answer) || !a.answer.length) { p.push(w + ': answer — непустой список'); return; }
    if ('ok' in a && !(Array.isArray(a.ok) && a.ok.length)) p.push(w + ': ok — непустой список');
    const all = a.answer.concat(Array.isArray(a.ok) ? a.ok : []);
    const seen = new Set();
    all.forEach(id => { if (!ids.has(id)) p.push(w + ': нет карточки «' + id + '»'); if (seen.has(id)) p.push(w + ': повтор «' + id + '»'); seen.add(id); });
    if ((a.answer.length > 1 || a.ok) && a.multi !== true) p.push(w + ': несколько ответов — нужен multi: true');
    if ('multi' in a && a.multi !== true) p.push(w + ': multi — только true');
    if ('why' in a && !str(a.why)) p.push(w + ': why пусто');
  });
  return p;
}

function check(data) {
  const p = [];
  const ui = data.ui || {};
  Object.keys(UI).forEach(k => {
    const v = at(ui, k);
    if (!str(v)) p.push('ui.' + k + ' пусто или нет');
    // {r} — форма слова «повтор» после числа; в тайском форм нет, подстановка не нужна
    else UI[k].forEach(ph => { if (ph === '{r}' && data.lang !== 'ru') return; if (!v.includes(ph)) p.push('ui.' + k + ': нет ' + ph); });
  });
  if ('period' in ui && !(typeof ui.period === 'string' && ui.period.length <= 1)) p.push('ui.period: пусто или один знак');
  if ('quote' in ui && !(typeof ui.quote === 'string' && Array.from(ui.quote).length === 2)) p.push('ui.quote: два знака — открывающая и закрывающая кавычки');
  FORMS.forEach(k => { if (!ui.forms || !strs(ui.forms[k], 3, 3)) p.push('ui.forms.' + k + ': нужно 3 формы слова'); });
  if (!ui.coll || !strs(ui.coll.levels, 4, 4)) p.push('ui.coll.levels: нужно 4 названия уровней');
  if (!ui.help || !strs(ui.help.tips, 1, 8)) p.push('ui.help.tips: нужен список советов (1–8)');
  if (!ui.bell || !strs(ui.bell.marks, 3, 3)) p.push('ui.bell.marks: нужно 3 формы слова');
  ISSUES.forEach(k => { if (!ui.my || !ui.my.issues || !str(ui.my.issues[k])) p.push('ui.my.issues.' + k + ' пусто или нет'); });
  if (!data.sample_set) p.push('sample_set: нет образца своего набора');
  else checkSet(data.sample_set, 'sample_set').forEach(x => p.push(x));

  if (!Array.isArray(data.collections) || !data.collections.length) { p.push('collections: нужна хотя бы одна коллекция'); return p; }
  // Наборы Индапаньо для добавления одним касанием: как свои наборы, с kind, без order; отпечаток каждого — в official_hashes
  const builtIn = new Set();
  data.collections.forEach(col => (col && Array.isArray(col.sets) ? col.sets : []).forEach(st => { if (st && str(st.id)) builtIn.add(st.id); }));
  if ('extra_sets' in data) {
    const hashes = new Set(Array.isArray(data.official_hashes) ? data.official_hashes : []);
    if (!Array.isArray(data.official_hashes) || !data.official_hashes.every(h => typeof h === 'string' && /^[0-9a-f]{14}$/.test(h))) p.push('official_hashes: список отпечатков (14 шестнадцатеричных знаков)');
    if (!Array.isArray(data.extra_sets) || !data.extra_sets.length) p.push('extra_sets: непустой список');
    else {
      const ex = new Set();
      data.extra_sets.forEach((st, i) => {
        const w = 'extra_sets, набор ' + (i + 1) + (st && str(st.id) ? ' «' + st.id + '»' : '');
        checkSet(st, w).forEach(x => p.push(x));
        if (!st || typeof st !== 'object') return;
        if (st.kind !== 'trainer-set') p.push(w + ': kind — «trainer-set»');
        if ('order' in st) p.push(w + ': order не нужен (тренажёр удаляет его при загрузке)');
        if (builtIn.has(st.id)) p.push(w + ': id совпадает с готовым набором');
        if (ex.has(st.id)) p.push(w + ': повтор id'); ex.add(st.id);
        if (!hashes.has(setHash(st))) p.push(w + ': отпечатка ' + setHash(st) + ' нет в official_hashes');
      });
    }
  }
  const colIds = new Set();
  data.collections.forEach((col, ci) => {
    const w = 'коллекция ' + (ci + 1);
    if (!col || !str(col.id) || !ID_RE.test(col.id)) { p.push(w + ': id — строчные латинские буквы, цифры и дефис'); return; }
    if (colIds.has(col.id)) p.push(w + ': повтор id «' + col.id + '»');
    colIds.add(col.id);
    if (!str(col.title)) p.push(w + ': нет title');
    if (!Array.isArray(col.sets) || !col.sets.length) { p.push(w + ': sets — непустой список'); return; }
    const setIds = new Set(), orders = new Set();
    col.sets.forEach((st, si) => {
      const sw = col.id + ', набор ' + (si + 1) + (st && str(st.id) ? ' «' + st.id + '»' : '');
      checkSet(st, sw).forEach(x => p.push(x));
      if (st && str(st.id)) { if (setIds.has(st.id)) p.push(sw + ': повтор id набора'); setIds.add(st.id); }
      if (st && Number.isInteger(st.order)) { if (orders.has(st.order)) p.push(sw + ': повтор order ' + st.order); orders.add(st.order); }
    });
    if ('bell' in col) {
      if (!Array.isArray(col.bell) || !col.bell.length) p.push(col.id + ': bell — непустой список');
      else col.bell.forEach((bq, i) => {
        if (!bq || !str(bq.q) || !setIds.has(bq.set)) p.push(col.id + ', колокольчик ' + (i + 1) + ': нужны q и set существующего набора');
      });
    }
    if ('scenarios' in col) {
      if (!Array.isArray(col.scenarios)) p.push(col.id + ': scenarios — список');
      else {
        const cardSets = {};
        col.sets.forEach(st => { if (st && str(st.id) && Array.isArray(st.cards)) cardSets[st.id] = new Set(st.cards.map(x => x && x.id)); });
        const sids = new Set();
        col.scenarios.forEach((x, i) => {
          const w = col.id + ', сценарий ' + (i + 1) + (x && str(x.id) ? ' «' + x.id + '»' : '');
          checkScenario(x, w, setId => cardSets[setId] || null).forEach(m => p.push(m));
          if (x && str(x.id)) { if (sids.has(x.id)) p.push(w + ': повтор id'); sids.add(x.id); }
        });
      }
    }
    if ('map' in col) {
      const m = col.map;
      if (!m || !str(m.title) || !Array.isArray(m.rows) || !m.rows.length) p.push(col.id + ': map — нужны title и непустой rows');
      else m.rows.forEach((r, ri) => {
        const rw = col.id + ', карта, ряд ' + (ri + 1);
        if (!r || !str(r.title) || !Array.isArray(r.nodes) || !r.nodes.length) { p.push(rw + ': нужны title и непустой nodes'); return; }
        if ('chain' in r && r.chain !== true) p.push(rw + ': chain — только true');
        r.nodes.forEach((n, ni) => {
          if (!n || !str(n.title) || !Array.isArray(n.sets) || !n.sets.length) p.push(rw + ', узел ' + (ni + 1) + ': нужны title и непустой sets');
          else n.sets.forEach(id => { if (!setIds.has(id)) p.push(rw + ', узел «' + n.title + '»: нет набора «' + id + '»'); });
        });
      });
    }
  });
  return p;
}

module.exports = check;
module.exports.checkSet = checkSet;
module.exports.checkScenario = checkScenario;
module.exports.setHash = setHash;
