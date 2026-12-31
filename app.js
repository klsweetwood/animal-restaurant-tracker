import { appliesTo, checkGame, choicesFor, completion, findCheck, isComplete, levelName, levelsOf, needMet, nextLevel, optionValue, parseRef, progress, readiness, requirements, sortsFor, valueOf, visibleItems, whatNext } from './engine.js';
import { loadImages, pageUrl } from './images.js';
import { checkProgress, hasSaved, isMine, loadSettings, loadState, makeBackup, mergeProgress, movePage, readBackup, saveBackup, saveSettings, saveState, setTick, sortGames, sortPages } from './progress.js';

const root = document.getElementById('app');
const MATCH_LABELS = { all: 'Match ALL selected', any: 'Match ANY selected', only: 'Can make with ONLY selected' };
const APP_NAME = 'Game tracker';
const infos = new Map();
const loaded = new Map();
let gameIds = [];
let settings = loadSettings();

// h('div', { class: 'x', onclick: fn }, 'text', node)
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key in node && !['class', 'list'].includes(key)) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter(c => c != null && c !== false));
  return node;
}

async function getJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} could not be loaded.`);
  return res.json();
}

// A game can bring its own stylesheet. Every rule in it is limited to [data-theme="<id>"],
// which is set on the whole page while the game is open, and on its card in the dashboard.
// Without the file the game still works, in the app's own look.
function loadThemeFile({ id, theme }) {
  if (!theme?.css) return null;
  return new Promise(done => {
    document.head.append(h('link', { rel: 'stylesheet', href: `games/${id}/${theme.css}`, onload: done, onerror: done }));
  });
}

// Only the game's description, which is enough to list it.
async function loadInfo(id) {
  if (!infos.has(id)) {
    const game = await getJson(`games/${id}/game.json`);
    if (game.format !== 1) throw new Error(`${game.name || id} uses a data format this version does not know.`);
    await loadThemeFile(game);
    infos.set(id, game);
  }
  return infos.get(id);
}

async function loadGame(id) {
  if (!loaded.has(id)) {
    const game = await loadInfo(id);
    const files = await Promise.all(game.lists.map(l => getJson(`games/${id}/${l.items}`)));
    const items = Object.fromEntries(game.lists.map((l, i) => [l.id, files[i]]));
    const problems = checkGame(game, items);
    if (problems.length) throw new Error(`The data for ${game.name} has a mistake. ${problems[0]}`);
    loaded.set(id, { game, items });
  }
  return loaded.get(id);
}

const link = (...parts) => `#/${parts.join('/')}`;

function describeNeed(need, game, items) {
  if (need.item) return `${describeNeed(need.item, game, items)}: ${levelName(findCheck(game, parseRef(need.item).list, parseRef(need.item).check), need.atLeast)}`;
  if (typeof need !== 'string') return `${game.player.find(p => p.id === need.player).label}: ${need.atLeast.toLocaleString('en')}`;
  const ref = parseRef(need);
  const list = game.lists.find(l => l.id === ref.list);
  const item = items[ref.list].find(i => i.id === ref.item);
  const check = list.checks.find(c => c.id === ref.check);
  if (check?.onlyWith) return item[check.onlyWith];
  return check ? `${item.name} (${check.label})` : item.name;
}

const needText = (need, game, items) => (typeof need === 'object' && need.player
  ? `${need.atLeast.toLocaleString('en')} ${game.player.find(p => p.id === need.player).unit || need.player}`
  : describeNeed(need, game, items));

// "20,000 rating, 30,000 cod": everything the next step takes, in words.
function takesText(step, game, items) {
  const { needs, needsText, cost } = requirements(step.item, step.check, step.list, step.value);
  return [...needs.map(n => needText(n, game, items)), needsText, cost].filter(Boolean).join(', ');
}

function wikiLink(item, game) {
  return item.page
    ? h('a', { class: 'title', href: pageUrl(game, item.page), target: '_blank', rel: 'noopener noreferrer' }, item.name)
    : h('span', { class: 'title' }, item.name);
}

function buildCard(item, { game, list, items, state, images, pictures, onTick }) {
  const picture = (files, page, cls) => {
    const img = h('img', { class: cls, alt: '', referrerPolicy: 'no-referrer' });
    images.push({ img, files, page });
    return img;
  };
  const option = (field, value) => (field.options || []).find(o => optionValue(o) === value);
  const main = list.checks[0];
  const controls = [];
  const makeBox = check => {
    const box = h('input', { type: 'checkbox', 'aria-label': `${item.name}: ${check.label}`, onchange: () => onTick(check, item, box.checked) });
    controls.push({ check, refresh: value => { box.checked = Boolean(value); } });
    return box;
  };
  // A level picker, a button that goes up one, and what the next level takes if the entry says.
  const makeLevels = check => {
    const levels = levelsOf(check);
    const picker = select(`${item.name}: ${check.label}`, [['', check.noneLabel || 'Not unlocked'], ...levels.map(l => [l, levelName(check, l)])], () => onTick(check, item, picker.value));
    const up = h('button', { type: 'button', onclick: () => onTick(check, item, nextLevel(check, picker.value)) });
    const hint = h('span', { class: 'next' });
    controls.push({ check, refresh(value) {
      picker.value = value || '';
      const next = nextLevel(check, value);
      up.hidden = next === null;
      up.textContent = next === null ? '' : `▲ ${levelName(check, next)}`;
      up.setAttribute('aria-label', next === null ? '' : `Set ${item.name} to ${levelName(check, next)}`);
      const takes = next !== null && takesText({ list, item: { [check.nextField]: item[check.nextField] }, check, value }, game, items);
      hint.textContent = takes ? `Next: ${takes}` : '';
    } });
    return h('div', { class: 'levels' }, h('b', {}, `${check.label}:`), picker, up, hint);
  };

  const badges = [];
  const details = [];
  for (const field of list.fields) {
    const raw = [].concat(item[field.id] ?? []);
    if (!raw.length || field.show === 'none') continue;
    if (field.show === 'badge') {
      for (const v of raw) {
        const text = (field.prefix || '') + (typeof v === 'number' ? v.toLocaleString('en') : v);
        badges.push(h('span', { class: `badge tone-${option(field, v)?.tone || field.tone || 'plain'}`, title: field.label }, text));
      }
    } else if (field.type === 'choice') {
      details.push(h('div', { class: 'detail' }, h('b', {}, `${field.label}:`), raw.map(v => (v === field.wildcard
        ? h('span', { class: 'slot any' }, 'Any')
        : h('span', { class: 'slot' }, option(field, v)?.image && picture([option(field, v).image], null, 'mini'), v)))));
    } else {
      details.push(h('div', { class: 'detail' }, h('b', {}, `${field.label}:`), h('span', {}, String(item[field.id]))));
    }
  }

  const needs = (item.needs || []).map(need => ({ need, node: h('span', { class: 'need' }, describeNeed(need, game, items)) }));
  if (needs.length || item.needsText) {
    details.push(h('div', { class: 'detail' }, h('b', {}, 'Needs:'), needs.map(n => n.node), item.needsText && h('span', { class: 'need unknown' }, item.needsText)));
  }
  for (const check of list.checks.slice(1)) {
    if (!appliesTo(check, item)) continue;
    details.push(check.levels ? makeLevels(check) : h('label', { class: 'extra-check' }, makeBox(check), check.label));
  }

  const pill = list.ready && h('span', { class: 'pill', hidden: true });
  const node = h('article', { class: 'card' },
    !main.levels && h('label', { class: 'check' }, makeBox(main)),
    pictures && h('div', { class: 'icon' }, picture(item.images || [], item.page?.includes('#') ? null : item.page, 'main')),
    h('div', { class: 'body' },
      h('div', { class: 'title-row' },
        wikiLink(item, game),
        pill),
      badges.length > 0 && h('div', { class: 'badges' }, badges),
      main.levels && makeLevels(main),
      details));
  node.dataset.id = item.id;

  function refresh() {
    const value = check => valueOf(state.ticks, list.id, item.id, check.id);
    for (const control of controls) control.refresh(value(control.check));
    node.classList.toggle('completed', isComplete(main, value(main)));
    for (const { need, node: n } of needs) {
      const met = needMet(need, game, state);
      n.classList.toggle('met', met === true);
      n.classList.toggle('unmet', met === false);
      n.classList.toggle('unknown', met === null);
    }
    if (pill) {
      const status = readiness(item, list, game, state);
      pill.hidden = !['ready', 'check'].includes(status);
      pill.className = `pill ${status}`;
      pill.textContent = status === 'ready' ? list.ready.label : 'Check requirements';
    }
  }
  return { item, node, refresh };
}

// Everything an entry's card says, for searching without building the card.
function cardText(item, { game, list, items }) {
  const parts = [item.name];
  for (const field of list.fields) {
    const raw = [].concat(item[field.id] ?? []);
    if (!raw.length || field.show === 'none') continue;
    const words = raw.map(v => (v === field.wildcard ? 'Any' : typeof v === 'number' ? v.toLocaleString('en') : v));
    parts.push(field.show === 'badge' ? words.map(w => (field.prefix || '') + w).join(' ') : `${field.label}: ${words.join(' ')}`);
  }
  const needs = (item.needs || []).map(need => describeNeed(need, game, items));
  if (needs.length || item.needsText) parts.push('Needs:', ...needs, item.needsText || '');
  return parts.join(' ').toLowerCase();
}

function select(label, choices, onchange) {
  return h('select', { 'aria-label': label, onchange }, choices.map(([value, text]) => h('option', { value }, text)));
}

// Boxes for the numbers a player enters, such as a star rating.
function playerNumbers(game, state, needs, onchange) {
  const used = new Set(needs.filter(n => typeof n === 'object').map(n => n.player));
  return (game.player || []).filter(p => used.has(p.id)).map(p => h('label', { class: 'player' }, p.label, h('input', {
    type: 'number', min: '0', inputMode: 'numeric', placeholder: 'Not set', value: state.player[p.id] ?? '',
    oninput(e) {
      if (e.target.value === '') delete state.player[p.id];
      else state.player[p.id] = Number(e.target.value);
      onchange();
    },
  })));
}

// Every need in a list: the entries' own, and those of each level.
const allNeeds = (list, items) => items.flatMap(item => [item, ...list.checks.flatMap(c => Object.values(item[c.nextField] || {}))].flatMap(s => s.needs || []));

// Every page of a game, in the player's order.
const pagesOf = game => sortPages([{ id: 'next', name: 'What next' }, ...game.lists], settings.pages[game.id]);

const SAVE_FAILED = 'This browser is not letting the tracker save. Your changes will be lost when you close the page.';
const SHOW_FIRST = 25;
const SHOW_MORE = 100;

// Long lists are shown a part at a time. show is given the new number to show.
const moreButton = (shown, total, show) => shown < total && h('button', { type: 'button', class: 'more', onclick: () => show(shown + SHOW_MORE) },
  total - shown > SHOW_MORE ? `Show ${SHOW_MORE} more of ${total.toLocaleString('en')}` : `Show all ${total.toLocaleString('en')}`);

// Leaves the page alone when nothing changed, which keeps keyboard focus and is quicker.
function setNodes(parent, nodes) {
  if (nodes.length !== parent.childNodes.length || nodes.some((n, i) => n !== parent.childNodes[i])) parent.replaceChildren(...nodes);
}

const stepName = s => (s.check === s.list.checks[0] ? s.item.name : `${s.item.name} (${s.check.label})`);

function showNext({ game, items }) {
  const state = loadState(game.id);
  const open = new Map();
  const query = { list: '', sure: '' };
  const notice = h('div', { class: 'notice', role: 'status', hidden: true });
  const results = h('div');
  const save = () => { if (!saveState(game.id, state)) { notice.textContent = SAVE_FAILED; notice.hidden = false; } };

  function mark(step, value) {
    setTick(state, step.list.id, step.check.id, step.item.id, value);
    const undo = h('button', { type: 'button', onclick() {
      setTick(state, step.list.id, step.check.id, step.item.id, step.value);
      notice.hidden = true;
      save();
      update();
    } }, 'Undo');
    notice.replaceChildren(`${step.item.name}: ${step.check.levels ? levelName(step.check, value) : step.check.label}. `, undo);
    notice.hidden = false;
    save();
    update();
  }

  function row(step) {
    const next = step.check.levels ? nextLevel(step.check, step.value) : null;
    const action = next === null ? step.check.label : levelName(step.check, next);
    const takes = takesText(step, game, items);
    const toCheck = step.status === 'check' && step.check === step.list.checks[0] && !step.value
      ? step.list.fields.filter(f => step.list.unconfirmed?.includes(f.id) && step.item[f.id]?.length).map(f => `${f.label}: ${[].concat(step.item[f.id]).join(', ')}`)
      : [];
    const direct = new Set(step.waiting);
    const names = [...step.waiting, ...step.unlocks.filter(s => !direct.has(s))].map(stepName);
    return h('article', { class: 'step' },
      h('div', { class: 'body' },
        h('div', { class: 'title-row' }, wikiLink(step.item, game), step.status === 'check' && h('span', { class: 'pill check' }, 'Check requirements')),
        h('div', {}, h('a', { href: link(game.id, step.list.id) }, step.list.name), step.list.groups && ` · ${step.list.groups.map(id => step.item[id]).join(' · ')}`, takes && ` · Takes: ${takes}`),
        toCheck.length > 0 && h('div', {}, h('b', {}, 'Check: '), toCheck.join(' · ')),
        names.length > 0 && h('div', { class: 'unlocks' }, h('b', {}, `Holding up ${names.length}: `), names.slice(0, 4).join(', '), names.length > 4 && ` and ${names.length - 4} more`)),
      h('button', { type: 'button', 'aria-label': `Mark ${stepName(step)} as ${action}`, onclick: () => mark(step, next ?? true) }, `✓ ${action}`));
  }

  function section(id, title, note, steps) {
    const shown = steps.slice(0, open.get(id) || SHOW_FIRST);
    return steps.length > 0 && h('section', {},
      h('h2', {}, `${title} (${steps.length})`), h('p', {}, note), shown.map(row),
      moreButton(shown.length, steps.length, count => { open.set(id, count); update(); }));
  }

  function update() {
    const steps = whatNext(game, items, state).filter(s => (!query.list || s.list.id === query.list) && (!query.sure || s.status === 'ready'));
    const blockers = steps.filter(s => s.unlocks.length);
    const rest = steps.filter(s => !s.unlocks.length);
    const sections = [
      section('blockers', 'Do these first', 'Other things are waiting for these. The ones holding up the most come first.', blockers),
      section('new', 'Also obtainable', 'Nothing is waiting for these.', rest.filter(s => !s.value && !s.list.groups)),
      section('upgrades', 'Upgrades', 'Things you have that can go up a level. Nothing is waiting for these.', rest.filter(s => s.value)),
      // A long list would bury the others, so it comes last on its own.
      ...game.lists.filter(l => l.groups).map(l => section(l.id, l.name, 'Nothing is waiting for these.', rest.filter(s => !s.value && s.list === l))),
    ].filter(Boolean);
    results.replaceChildren(...(sections.length ? sections : [h('p', { class: 'none' }, 'Nothing to do here right now.')]));
  }

  document.title = `What next - ${game.name}`;
  root.replaceChildren(
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, 'What next'), h('p', {}, 'What you can get now, with whatever is holding up the most first'))),
    h('section', { class: 'controls', 'aria-label': 'Filters' },
      h('div', { class: 'row' },
        playerNumbers(game, state, game.lists.flatMap(l => allNeeds(l, items[l.id])), () => { save(); update(); }),
        select('List', [['', 'All lists'], ...game.lists.map(l => [l.id, l.name])], e => { query.list = e.target.value; update(); }),
        select('Certainty', [['', 'Include ones to check'], ['ready', 'Only sure ones']], e => { query.sure = e.target.value; update(); }))),
    notice, results,
    backupSection(() => showNext({ game, items }), { id: game.id, state }));
  update();
  return text => { notice.textContent = text; notice.hidden = false; };
}

function showList({ game, items }, list) {
  const state = loadState(game.id);
  const all = items[list.id];
  const images = [];
  const pictures = all.some(i => i.images || i.page);
  const query = { search: '', sort: 'list', ready: '', fields: {}, modes: {}, checks: {} };
  const notice = h('div', { class: 'notice', role: 'status', hidden: true });
  const say = (text, ...more) => { notice.replaceChildren(text, ...more); notice.hidden = !text; };
  const save = () => { if (!saveState(game.id, state)) say(SAVE_FAILED); };

  // Cards and search text are made the first time they are wanted, since a list can be very long.
  const cards = new Map();
  const cardFor = item => {
    if (!cards.has(item.id)) {
      const card = buildCard(item, {
        game, list, items, state, images, pictures,
        onTick(check, it, value) { setTick(state, list.id, check.id, it.id, value); save(); update(); },
      });
      card.refresh();
      cards.set(item.id, card);
    }
    return cards.get(item.id).node;
  };
  const texts = new Map();
  const searchText = item => {
    if (!texts.has(item.id)) texts.set(item.id, cardText(item, { game, list, items }));
    return texts.get(item.id);
  };

  // Controls, all built from the game's fields.
  const search = h('input', { type: 'search', placeholder: `Search ${list.name.toLowerCase()}...`, 'aria-label': `Search ${list.name}`, oninput() { query.search = search.value; update(); } });
  const filters = list.checks.map((check, i) => select(check.label, check.levels ? [
    ['', `${check.label}: All`],
    ['none', check.noneLabel || 'Not unlocked'],
    ['todo', `Below ${levelName(check, levelsOf(check).at(-1))}`],
    ...levelsOf(check).map(l => [`level:${l}`, levelName(check, l)]),
  ] : [
    ['', `${check.label}: All`],
    ...(i && check.onlyWith ? [['has', `${check.label}: Any with one`]] : []),
    ['todo', `${check.label}: No`],
    ['done', `${check.label}: Yes`],
  ], e => { query.checks[check.id] = e.target.value; update(); }));
  if (list.ready) {
    filters.push(select('Ready', [['', 'Ready: All'], ['ready', list.ready.label], ['check', 'Check requirements'], ['blocked', 'Not yet']], e => { query.ready = e.target.value; update(); }));
  }
  const chipBoxes = [];
  for (const field of list.fields.filter(f => f.filter)) {
    const choices = choicesFor(field, all);
    if (field.match) {
      const chips = choices.map(value => {
        const image = (field.options || []).find(o => optionValue(o) === value)?.image;
        const img = image && h('img', { class: 'mini', alt: '', referrerPolicy: 'no-referrer' });
        if (img) images.push({ img, files: [image] });
        const box = h('input', { type: 'checkbox', value, onchange() { query.fields[field.id] = chips.map(c => c.firstChild).filter(b => b.checked).map(b => b.value); update(); } });
        return h('label', { class: 'chip' }, box, img, value);
      });
      query.modes[field.id] = field.match[0];
      chipBoxes.push(h('fieldset', { class: 'chips' },
        h('legend', {}, `Filter by ${field.label.toLowerCase()}`),
        select(`${field.label} match`, field.match.map(m => [m, MATCH_LABELS[m]]), e => { query.modes[field.id] = e.target.value; update(); }),
        chips));
    } else {
      // Values are held by position so that a real value can never clash with "all" or "none".
      const options = [undefined, ...(field.emptyLabel ? [null] : []), ...choices];
      filters.push(select(field.label, options.map((v, i) => [String(i), v === undefined ? `${field.label}: All` : `${v === null ? field.emptyLabel : v}`]), e => { query.fields[field.id] = options[Number(e.target.value)]; update(); }));
    }
  }
  filters.push(select('Sort', sortsFor(list).map(s => [s.id, `Sort: ${s.label}`]), e => { query.sort = e.target.value; update(); }));

  const numbers = playerNumbers(game, state, allNeeds(list, all), () => { save(); update(); });

  const count = h('span', { role: 'status' });
  const badges = h('div', { class: 'progress' });
  const listEl = h('div', { class: 'cards' });
  const none = h('p', { class: 'none', hidden: true }, 'Nothing matches your search and filters.');
  const main = list.checks[0];
  const isDone = item => isComplete(main, valueOf(state.ticks, list.id, item.id, main.id));

  // Ticks everything in a group at once, with a way back.
  function tickAll(name, wanted) {
    const added = wanted.filter(i => !isDone(i));
    const set = value => { for (const i of added) setTick(state, list.id, main.id, i.id, value); };
    set(true);
    say(`${name}: ${added.length} marked ${main.label.toLowerCase()}. `, h('button', { type: 'button', onclick() { set(false); say(''); save(); update(); } }, 'Undo'));
    save();
    update();
  }

  // Cards for these entries, a part at a time when there are many.
  function pager() {
    const el = h('div', { class: 'cards' });
    const more = h('div');
    const start = list.groups ? SHOW_MORE : Infinity;
    let limit = start;
    let asked = '';
    const show = shown => {
      // A new search or filter starts from the top again.
      if (asked !== (asked = JSON.stringify(query))) limit = start;
      setNodes(el, shown.slice(0, limit).map(cardFor));
      more.replaceChildren(...[moreButton(Math.min(limit, shown.length), shown.length, n => { limit = n; show(shown); loadPictures(); })].filter(Boolean));
    };
    return { nodes: [el, more], show };
  }

  // One heading that opens. What is inside is made when it is first opened.
  function makeGroup(name, path, own, [field, ...deeper]) {
    const label = path.join(', ');
    const tally = h('span', { class: 'tally' });
    const track = bar(0);
    const body = h('div', { class: 'group-body' });
    const el = h('details', { class: 'group', ontoggle: () => { fill(); loadPictures(); } }, h('summary', {}, h('span', { class: 'group-name' }, name), tally, track), body);
    let inside = null;
    let shown = [];
    let filtered = false;
    function fill() {
      if (!el.open) return;
      if (field) {
        inside ??= groupsBy(own, field).map(([value, members]) => makeGroup(value, [...path, value], members, deeper));
        const visible = new Set(shown);
        for (const g of inside) g.update(visible, filtered);
        setNodes(body, inside.map(g => g.el));
      } else {
        inside ??= { ...pager(), all: !main.levels && h('button', { type: 'button', class: 'tick-all', onclick: () => tickAll(label, shown) }) };
        if (inside.all) {
          const left = shown.filter(i => !isDone(i)).length;
          inside.all.hidden = !left;
          inside.all.textContent = `✓ Mark ${left === own.length ? 'all' : filtered ? 'these' : 'the other'} ${left} as ${main.label.toLowerCase()}`;
        }
        setNodes(body, [inside.all, ...inside.nodes].filter(Boolean));
        inside.show(shown);
      }
    }
    return { el, update(visible, isFiltered) {
      filtered = isFiltered;
      shown = own.filter(i => visible.has(i));
      const done = own.filter(isDone).length;
      tally.textContent = `${done.toLocaleString('en')} / ${own.length.toLocaleString('en')}${filtered ? ` · ${shown.length.toLocaleString('en')} shown` : ''}`;
      track.firstChild.style.width = `${(done / own.length) * 100}%`;
      el.hidden = !shown.length;
      fill();
    } };
  }
  // [[value, entries]], in the order the values first appear.
  function groupsBy(entries, id) {
    const found = new Map();
    for (const i of entries) found.set(i[id], [...(found.get(i[id]) || []), i]);
    return [...found];
  }

  const flat = pager();
  const tree = list.groups && groupsBy(all, list.groups[0]).map(([value, members]) => makeGroup(value, [value], members, list.groups.slice(1)));

  function update() {
    for (const card of cards.values()) card.refresh();
    const shown = visibleItems({ game, list, items: all, state, query, searchText });
    // Headings stay while browsing and filtering. A search or a sort gives one plain list.
    if (tree && !query.search.trim() && query.sort === 'list') {
      const visible = new Set(shown);
      for (const g of tree) g.update(visible, shown.length < all.length);
      setNodes(listEl, tree.map(g => g.el));
    } else {
      setNodes(listEl, flat.nodes);
      flat.show(shown);
    }
    count.textContent = `Showing ${shown.length.toLocaleString('en')} of ${all.length.toLocaleString('en')}`;
    none.hidden = shown.length > 0;
    badges.replaceChildren(...progress(list, all, state).map(p => h('span', {}, `${p.done.toLocaleString('en')} / ${p.total.toLocaleString('en')} ${p.label}`)));
    loadPictures();
  }

  // Asks only for pictures that have come onto the page since last time.
  function loadPictures() {
    if (images.length) loadImages(game, images.splice(0));
  }

  document.title = `${list.title || list.name} - ${game.name}`;
  root.replaceChildren(
    h('header', { class: 'page-head' },
      h('div', {}, h('h1', {}, list.title || list.name), list.description && h('p', {}, list.description)),
      badges),
    h('section', { class: 'controls', 'aria-label': 'Search and filters' },
      h('div', { class: 'row' }, search, numbers, h('button', { type: 'button', onclick: () => showList({ game, items }, list) }, 'Reset filters')),
      chipBoxes,
      h('div', { class: 'filters' }, filters),
      count),
    notice, listEl, none,
    backupSection(() => showList({ game, items }, list), { id: game.id, state }));
  update();
  return say;
}

// Export and import, for every game at once. current is the open game, whose progress
// is taken from the page in case the browser would not save it.
function backupSection(redraw, current) {
  const message = h('p', { role: 'status' });
  const dialogText = h('p');
  const addText = h('p', {}, 'Add keeps everything you have ticked and adds what is in the file.');
  const add = h('button', { value: 'add', class: 'main' }, 'Add to my progress');
  const replace = h('button', { value: 'ok' }, 'Replace my progress');
  const dialog = h('dialog', {}, dialogText, addText, h('form', { method: 'dialog' }, h('button', { value: 'cancel' }, 'Cancel'), replace, add));
  // The open game's progress comes from the page, as in an export.
  const progressNow = id => (current?.id === id ? current.state : loadState(id));

  function exportFile() {
    const games = Object.fromEntries(gameIds.filter(hasSaved).map(id => [id, loadState(id)]));
    if (current && [current.state.ticks, current.state.player].some(o => Object.keys(o).length)) games[current.id] = current.state;
    const url = URL.createObjectURL(new Blob([makeBackup(games, settings)], { type: 'application/json' }));
    h('a', { href: url, download: `game-tracker-backup-${new Date().toISOString().slice(0, 10)}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    message.textContent = 'Exported. Look for the file in your downloads.';
  }

  async function importFile(picked) {
    const backup = readBackup(await picked.text());
    const states = {};
    const added = {};
    const names = [];
    let count = 0;
    let skipped = 0;
    let unknown = 0;
    for (const [id, saved] of Object.entries(backup.games)) {
      if (!gameIds.includes(id)) { unknown++; continue; }
      const { game, items } = await loadGame(id);
      const checked = checkProgress(saved, game, items);
      states[id] = checked.state;
      added[id] = mergeProgress(progressNow(id), checked.state, game);
      names.push(game.name);
      count += checked.count;
      skipped += checked.skipped;
    }
    if (!names.length && !backup.settings) throw new Error('That backup is for a game this tracker does not have.');
    const when = backup.savedAt ? ` from ${new Date(backup.savedAt).toLocaleString()}` : '';
    const replaced = [names.length && `progress for ${names.join(', ')}`, backup.settings && 'dashboard settings'].filter(Boolean).join(' and your ');
    dialogText.textContent = `Import ${count} saved entries${when}? Replace swaps out your ${replaced} in this browser.`
      + (skipped ? ` ${skipped} saved entries do not match this version and will be left out.` : '')
      + (unknown ? ` ${unknown} ${unknown === 1 ? 'game is' : 'games are'} not in this version and will be left out.` : '');
    // Nothing to add to in a browser with no progress for these games.
    const canAdd = Object.keys(states).some(id => hasSaved(id) || Object.keys(progressNow(id).ticks).length);
    add.hidden = !canAdd;
    addText.hidden = !canAdd;
    replace.classList.toggle('main', !canAdd);
    dialog.returnValue = '';
    dialog.onclose = async () => {
      const adding = dialog.returnValue === 'add';
      if (!adding && dialog.returnValue !== 'ok') return;
      if (!saveBackup(adding ? added : states, adding ? null : backup.settings)) { message.textContent = 'This browser is not letting the tracker save, so nothing was imported.'; return; }
      settings = loadSettings();
      (await redraw())?.(`${adding ? 'Added' : 'Imported'} ${count} saved entries.`);
      window.scrollTo(0, 0);
    };
    dialog.showModal();
  }

  const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, async onchange() {
    const picked = file.files[0];
    file.value = '';
    if (!picked) return;
    message.textContent = '';
    try {
      await importFile(picked);
    } catch (error) {
      message.textContent = error.message;
    }
  } });
  return h('section', { class: 'backup' },
    h('h2', {}, 'Import and export'),
    h('p', {}, 'Your progress is saved only in this browser. To move to a new device, export a file here, open the tracker there and import it. The file holds all your games and dashboard settings, and is also a backup.'),
    h('button', { type: 'button', onclick: exportFile }, 'Export progress'),
    h('button', { type: 'button', onclick: () => file.click() }, 'Import progress'),
    file, message, dialog);
}

function percent(share) {
  if (share > 0 && share < 0.01) return '<1%';
  return `${Math.floor(share * 100)}%`;
}

const NEXT_SHOWN = 3;

// Shows part of a page in a game's own look.
const themed = (cls, { id, theme }) => ({ class: `${cls} themed`, 'data-theme': id, style: theme?.primary ? `--primary: ${theme.primary}` : null });
const bar = share => h('span', { class: 'bar', 'aria-hidden': 'true' }, h('span', { style: `width: ${share * 100}%` }));

// Names a button so that change() can find it again.
const keyed = (key, node) => { node.dataset.key = key; return node; };

// Saves a changed setting and redraws, keeping keyboard focus on the same button.
async function change(redraw, edit, text) {
  edit();
  const saved = saveSettings(settings);
  const key = document.activeElement?.dataset?.key;
  const tell = await redraw();
  if (!tell) return;
  if (!saved) tell(SAVE_FAILED);
  else if (text) tell(text);
  let target = key && root.querySelector(`[data-key="${CSS.escape(key)}"]`);
  // An arrow is switched off at the end of the list, so its neighbour takes over.
  if (target?.disabled) target = target.parentElement.querySelector('button:not(:disabled)');
  target?.focus({ preventScroll: true });
}

const toggled = (ids, id) => (ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id]);

function pinButton(id, name, pinned, onclick) {
  return keyed(`pin-${id}`, h('button', { type: 'button', class: 'pin', 'aria-pressed': String(pinned), 'aria-label': `Pin ${name} to the top`, onclick }, pinned ? '★ Pinned' : '☆ Pin'));
}

// The dashboard: the player's own games, then every game there is.
// Returns a function that shows a message on it, or nothing if the player has moved on.
async function showDashboard() {
  const mine = visit;
  const failed = [];
  const attempt = (load, id) => load(id).catch(error => { failed.push(error.message); return null; });
  const all = (await Promise.all(gameIds.map(id => attempt(loadInfo, id)))).filter(Boolean);
  const own = (await Promise.all(sortGames(all.filter(g => isMine(settings, g.id)), settings).map(g => attempt(loadGame, g.id)))).filter(Boolean);
  if (mine !== visit) return null;

  const notice = h('div', { class: 'notice', role: 'status', hidden: true });
  const say = text => { notice.textContent = text; notice.hidden = false; };

  const pin = game => pinButton(game.id, game.name, settings.pinned.includes(game.id), () => change(showDashboard, () => { settings.pinned = toggled(settings.pinned, game.id); }));

  function objective(step) {
    const next = step.check.levels ? nextLevel(step.check, step.value) : null;
    const waiting = step.unlocks.length;
    return h('li', {}, h('b', {}, stepName(step), next !== null && `: ${levelName(step.check, next)}`),
      h('span', {}, [step.list.name, waiting && `holding up ${waiting}`, step.status === 'check' && 'check requirements'].filter(Boolean).join(' · ')));
  }

  function gameCard({ game, items }) {
    const state = loadState(game.id);
    const share = completion(game, items, state);
    const next = whatNext(game, items, state).slice(0, NEXT_SHOWN);
    return h('article', themed('game', game),
      h('div', { class: 'game-top' }, h('h3', {}, h('a', { href: link(game.id) }, game.name)), pin(game)),
      h('div', { class: 'done' }, h('b', {}, percent(share)), ' complete', bar(share)),
      h('ul', { class: 'stats' }, pagesOf(game).filter(l => l.id !== 'next').map(l => {
        const p = progress(l, items[l.id], state)[0];
        return h('li', {}, h('a', { href: link(game.id, l.id) }, h('span', {}, l.name), h('b', {}, `${p.done} / ${p.total}`)));
      })),
      h('h4', {}, 'Next up'),
      next.length ? h('ol', { class: 'objectives' }, next.map(objective)) : h('p', {}, share === 1 ? 'Everything is done!' : 'Nothing to do here right now.'),
      h('a', { class: 'see-all', href: link(game.id, 'next') }, 'See everything in What next'));
  }

  function gameRow({ game, items }) {
    const share = completion(game, items, loadState(game.id));
    return h('article', themed('game-row', game),
      h('h3', {}, h('a', { href: link(game.id) }, game.name)), bar(share), h('b', {}, percent(share)), pin(game));
  }

  function anyGameRow(game) {
    const added = isMine(settings, game.id);
    return h('div', themed('game-row', game),
      h('h3', {}, h('a', { href: link(game.id) }, game.name)),
      h('span', { class: 'lists' }, game.lists.map(l => l.name).join(', ')),
      keyed(`mine-${game.id}`, h('button', {
        type: 'button', 'aria-label': `${added ? 'Remove' : 'Add'} ${game.name} ${added ? 'from' : 'to'} My Games`,
        onclick: () => change(showDashboard, () => {
          settings.mine[game.id] = !added;
          if (added) settings.pinned = settings.pinned.filter(id => id !== game.id);
        }, added ? `${game.name} was removed from My Games. Your progress is kept.` : `${game.name} was added to My Games.`),
      }, added ? 'Remove' : '+ Add')));
  }

  const viewButton = (view, text) => keyed(`view-${view}`, h('button', {
    type: 'button', 'aria-pressed': String(settings.view === view), onclick: () => change(showDashboard, () => { settings.view = view; }),
  }, text));

  applyTheme(null);
  document.title = APP_NAME;
  root.replaceChildren(...[
    notice,
    failed.length > 0 && h('div', { class: 'notice', role: 'alert' }, [...new Set(failed)].join(' ')),
    h('section', { class: 'dash' },
      h('div', { class: 'dash-head' }, h('h2', {}, 'My Games'),
        own.length > 0 && h('div', { class: 'views', role: 'group', 'aria-label': 'Show My Games as' }, viewButton('cards', 'Cards'), viewButton('list', 'List'))),
      own.length
        ? h('div', { class: settings.view === 'list' ? 'game-list' : 'game-cards' }, own.map(settings.view === 'list' ? gameRow : gameCard))
        : h('p', { class: 'none' }, 'No games here yet. Add the ones you play from All Games below.')),
    h('section', { class: 'dash' },
      h('div', { class: 'dash-head' }, h('h2', {}, 'All Games')),
      h('div', { class: 'game-list' }, [...all].sort((a, b) => a.name.localeCompare(b.name)).map(anyGameRow))),
    backupSection(showDashboard),
  ].filter(Boolean));
  return say;
}

// A game's own dashboard: every page it has, to open, pin or move.
function showGame({ game, items }, reordering = false) {
  const state = loadState(game.id);
  const share = completion(game, items, state);
  const pages = pagesOf(game);
  const notice = h('div', { class: 'notice', role: 'status', hidden: true });
  const redraw = () => showGame({ game, items }, reordering);
  const prefs = () => (settings.pages[game.id] ??= { order: [], pinned: [] });

  function pageRow(page) {
    const move = (step, text, arrow) => {
      const order = movePage(pages, settings.pages[game.id], page.id, step);
      return keyed(`${text}-${page.id}`, h('button', {
        type: 'button', disabled: !order, 'aria-label': `Move ${page.name} ${text}`,
        onclick: () => change(redraw, () => { prefs().order = order; }),
      }, arrow));
    };
    const pinned = Boolean(settings.pages[game.id]?.pinned.includes(page.id));
    const p = page.checks && progress(page, items[page.id], state)[0];
    return h('div', { class: 'game-row page-row' },
      h('div', { class: 'page-name' },
        h('h3', {}, h('a', { href: link(game.id, page.id) }, page.name)),
        h('span', {}, p ? `${p.done} / ${p.total} ${p.label}` : `${whatNext(game, items, state).length} things you may be able to get now`)),
      p && bar(p.total ? p.done / p.total : 0),
      reordering
        ? h('div', { class: 'moves' }, move(-1, 'up', '▲'), move(1, 'down', '▼'))
        : pinButton(page.id, page.name, pinned, () => change(redraw, () => { prefs().pinned = toggled(prefs().pinned, page.id); })));
  }

  document.title = game.name;
  root.replaceChildren(
    notice,
    h('section', { class: 'dash' },
      h('div', { class: 'done' }, h('b', {}, percent(share)), ' complete', bar(share))),
    h('section', { class: 'dash' },
      h('div', { class: 'dash-head' }, h('h2', {}, 'Pages'),
        keyed('reorder', h('button', { type: 'button', onclick() {
          showGame({ game, items }, !reordering);
          root.querySelector('[data-key="reorder"]').focus({ preventScroll: true });
        } }, reordering ? 'Done' : 'Reorder'))),
      h('div', { class: 'game-list' }, pages.map(pageRow))),
    backupSection(redraw, { id: game.id, state }));
  return text => { notice.textContent = text; notice.hidden = false; };
}

const install = document.getElementById('install');
const siteTitle = document.getElementById('site-title');
const menuButton = document.getElementById('menu-button');
const menu = document.getElementById('menu');

// The header shows the open game's name and menu. With no game open it shows the app's name.
function setHeader(game, pageId) {
  menu.close();
  siteTitle.textContent = game ? game.name : APP_NAME;
  siteTitle.href = game ? link(game.id) : '#/';
  menuButton.hidden = !game;
  menuButton.onclick = game && (() => {
    const item = (href, text, current) => h('a', { href, 'aria-current': current ? 'page' : null, onclick: () => menu.close() }, text);
    menu.replaceChildren(
      h('div', { class: 'menu-head' }, h('b', {}, game.name), h('button', { type: 'button', 'aria-label': 'Close menu', onclick: () => menu.close() }, '✕')),
      h('nav', { 'aria-label': `${game.name} pages` },
        item(link(game.id), 'Dashboard', !pageId),
        pagesOf(game).map(p => item(link(game.id, p.id), p.name, p.id === pageId))));
    menu.showModal();
  });
}
// The menu's own content covers it, so a click on the dialog itself is on the backdrop.
menu.addEventListener('click', e => { if (e.target === menu) menu.close(); });

// Shows the whole page in a game's look, or the app's own when there is no game.
function applyTheme(game) {
  const page = document.documentElement;
  if (game) page.dataset.theme = game.id;
  else delete page.dataset.theme;
  if (game?.theme?.primary) page.style.setProperty('--primary', game.theme.primary);
  else page.style.removeProperty('--primary');
  // Phones colour their status bar to match the header.
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.querySelector('.site')).backgroundColor;
}

let visit = 0;
async function route() {
  const mine = ++visit;
  try {
    const [gameId, listId] = location.hash.replace(/^#\/?/, '').split('/');
    if (!gameIds.includes(gameId)) {
      setHeader(null);
      await showDashboard();
      if (mine === visit) window.scrollTo(0, 0);
      return;
    }
    const data = await loadGame(gameId);
    if (mine !== visit) return;
    applyTheme(data.game);
    const list = data.game.lists.find(l => l.id === listId);
    setHeader(data.game, listId === 'next' ? 'next' : list?.id);
    if (listId === 'next') showNext(data);
    else if (list) showList(data, list);
    else showGame(data);
    window.scrollTo(0, 0);
  } catch (error) {
    if (mine !== visit) return;
    setHeader(null);
    applyTheme(null);
    root.replaceChildren(h('p', { class: 'none', role: 'alert' }, error.message, ' ', h('a', { href: '#/' }, 'Go to the dashboard')));
  }
}

let installPrompt = null;
const setInstallPrompt = prompt => { installPrompt = prompt; install.hidden = !prompt; };
install.addEventListener('click', () => { const prompt = installPrompt; setInstallPrompt(null); prompt?.prompt(); });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); setInstallPrompt(e); });
window.addEventListener('appinstalled', () => setInstallPrompt(null));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

try {
  gameIds = (await getJson('games/index.json')).games;
  window.addEventListener('hashchange', route);
  await route();
} catch (error) {
  root.replaceChildren(h('p', { class: 'none', role: 'alert' }, error.message));
}
