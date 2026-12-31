// Filtering, sorting and "is it ready" rules. No page code and nothing about any
// particular game: everything it knows comes from a game's data files.

export const optionValue = o => (typeof o === 'object' ? o.value : o);
export const valuesOf = (item, field) =>
  [].concat(item[field.id] ?? []).filter(v => v !== '' && v !== field.wildcard);

// A check is a tick (true) or, when it has "levels", one of those levels (a string).
// Levels are written as a list, ["D", "C", "B"], or a range, { "from": 0, "to": 24 }.
export function levelsOf(check) {
  if (!check.levels) return null;
  if (Array.isArray(check.levels)) return check.levels;
  const { from, to } = check.levels;
  return Array.from({ length: to - from + 1 }, (_, i) => String(from + i));
}
export const levelName = (check, level) => (check.levelPrefix || '') + level;

export const valueOf = (ticks, listId, itemId, checkId) => ticks[listId]?.[checkId]?.[itemId];

// Has it at all, at any level.
export function isTicked(ticks, listId, itemId, checkId) {
  return Boolean(valueOf(ticks, listId, itemId, checkId));
}

// Nothing left to do: ticked, or at the top level.
export function isComplete(check, value) {
  return check.levels ? value === levelsOf(check).at(-1) : Boolean(value);
}

// The level after this one, or null at the top.
export function nextLevel(check, value) {
  const levels = levelsOf(check);
  return levels[levels.indexOf(value) + 1] ?? null;
}

export const appliesTo = (check, item) => !check.onlyWith || Boolean(item[check.onlyWith]);

// "letters/some-letter" or "customers/someone#order"
export function parseRef(ref) {
  const [path, check] = ref.split('#');
  const slash = path.indexOf('/');
  return { list: path.slice(0, slash), item: path.slice(slash + 1), check };
}

// The named check of a list, or its main one.
export function findCheck(game, listId, checkId) {
  const { checks } = game.lists.find(l => l.id === listId);
  return checkId ? checks.find(c => c.id === checkId) : checks[0];
}

// true, false, or null when the player has not said (for example, no rating entered).
export function needMet(need, game, state) {
  if (typeof need === 'string') {
    const { list, item, check } = parseRef(need);
    return isTicked(state.ticks, list, item, findCheck(game, list, check).id);
  }
  if (need.item) {
    const { list, item, check } = parseRef(need.item);
    const target = findCheck(game, list, check);
    const levels = levelsOf(target);
    return levels.indexOf(valueOf(state.ticks, list, item, target.id)) >= levels.indexOf(need.atLeast);
  }
  const value = state.player[need.player];
  return value == null ? null : value >= need.atLeast;
}

// What it takes to do this check next: { needs, needsText, cost }. For levels that is
// what the next level takes, plus the entry's own needs while it is not unlocked at all.
export function requirements(item, check, list, value) {
  const main = check === list.checks[0];
  if (!main) {
    // A second tick comes after the main one, unless the entry needs it first.
    const self = `${list.id}/${item.id}`;
    return { needs: (item.needs || []).includes(`${self}#${check.id}`) ? [] : [self], needsText: '' };
  }
  const step = (check.levels && item[check.nextField]?.[nextLevel(check, value)]) || {};
  const own = value ? {} : item;
  return {
    needs: [...(own.needs || []), ...(step.needs || [])],
    needsText: [own.needsText, step.needsText].filter(Boolean).join(', '),
    cost: step.cost,
  };
}

// 'done' | 'blocked' | 'check' (something the app cannot confirm) | 'ready'
export function checkStatus(item, check, list, game, state) {
  const value = valueOf(state.ticks, list.id, item.id, check.id);
  if (isComplete(check, value)) return 'done';
  const { needs, needsText } = requirements(item, check, list, value);
  const met = needs.map(n => needMet(n, game, state));
  if (met.includes(false)) return 'blocked';
  if (needsText || met.includes(null)) return 'check';
  return check === list.checks[0] && !value && (list.unconfirmed || []).some(id => [].concat(item[id] ?? []).length) ? 'check' : 'ready';
}

export const readiness = (item, list, game, state) => checkStatus(item, list.checks[0], list, game, state);

// Everything that can be done now, with whatever is holding up the most first.
// Each result says what it unlocks: entries that need it directly, then ones further along.
export function whatNext(game, itemsByList, state) {
  const steps = new Map();
  for (const list of game.lists) {
    for (const item of itemsByList[list.id]) {
      for (const check of list.checks) {
        const value = valueOf(state.ticks, list.id, item.id, check.id);
        if (appliesTo(check, item) && !isComplete(check, value)) {
          steps.set(`${list.id}/${item.id}#${check.id}`, { list, item, check, value, waiting: [] });
        }
      }
    }
  }
  for (const step of steps.values()) {
    for (const need of requirements(step.item, step.check, step.list, step.value).needs) {
      const ref = typeof need === 'string' ? need : need.item;
      if (!ref || needMet(need, game, state)) continue;
      const { list, item, check } = parseRef(ref);
      steps.get(`${list}/${item}#${findCheck(game, list, check).id}`)?.waiting.push(step);
    }
  }
  const unlockedBy = first => {
    const found = new Set([first]);
    for (const step of found) step.waiting.forEach(s => found.add(s));
    found.delete(first);
    return [...found];
  };
  return [...steps.values()]
    .map(step => ({ ...step, status: checkStatus(step.item, step.check, step.list, game, state), unlocks: unlockedBy(step) }))
    .filter(s => s.status !== 'blocked')
    .sort((a, b) => b.unlocks.length - a.unlocks.length || b.waiting.length - a.waiting.length
      // With nothing waiting for either, new things come before upgrades.
      || (!a.unlocks.length && Boolean(a.value) - Boolean(b.value)) || (a.status === 'check') - (b.status === 'check'));
}

function matchesField(item, field, wanted, mode) {
  const have = valuesOf(item, field);
  if (Array.isArray(wanted)) {
    if (!wanted.length) return true;
    if (mode === 'any') return wanted.some(v => have.includes(v));
    if (mode === 'only') return have.length > 0 && have.every(v => wanted.includes(v));
    return wanted.every(v => have.includes(v));
  }
  if (wanted === null) return have.length === 0;
  return have.includes(wanted);
}

export function choicesFor(field, items) {
  if (field.options) return field.options.map(optionValue);
  return [...new Set(items.flatMap(i => valuesOf(i, field)))].sort((a, b) => a.localeCompare(b));
}

export function sortsFor(list) {
  const sorts = [
    { id: 'list', label: 'List order' },
    { id: 'name:asc', label: 'Name (A → Z)' },
    { id: 'name:desc', label: 'Name (Z → A)' },
  ];
  for (const f of list.fields.filter(f => f.sort)) {
    if (f.type === 'number') {
      sorts.push({ id: `${f.id}:desc`, label: `${f.label} (High → Low)` }, { id: `${f.id}:asc`, label: `${f.label} (Low → High)` });
    } else if (f.options) {
      const [a, b] = [f.options[0], f.options.at(-1)].map(optionValue);
      sorts.push({ id: `${f.id}:asc`, label: `${f.label} (${a} → ${b})` }, { id: `${f.id}:desc`, label: `${f.label} (${b} → ${a})` });
    } else {
      sorts.push({ id: `${f.id}:asc`, label: f.label });
    }
  }
  for (const check of list.checks.filter(c => c.levels)) {
    sorts.push({ id: `check/${check.id}:desc`, label: `${check.label} (High → Low)` }, { id: `check/${check.id}:asc`, label: `${check.label} (Low → High)` });
  }
  return [...sorts, { id: 'status', label: 'Not done first' }];
}

function comparer(list, state, sort) {
  const [key, direction] = (sort || 'list').split(':');
  const sign = direction === 'desc' ? -1 : 1;
  const byName = (a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  if (key === 'list') return () => 0;
  if (key === 'name') return (a, b) => sign * byName(a, b);
  if (key === 'status') {
    const main = list.checks[0];
    const done = i => Number(isComplete(main, valueOf(state.ticks, list.id, i.id, main.id)));
    return (a, b) => done(a) - done(b);
  }
  if (key.startsWith('check/')) {
    const check = list.checks.find(c => c.id === key.slice('check/'.length));
    const levels = levelsOf(check);
    const rank = i => levels.indexOf(valueOf(state.ticks, list.id, i.id, check.id));
    return (a, b) => sign * (rank(a) - rank(b));
  }
  const field = list.fields.find(f => f.id === key);
  if (field.type === 'number') return (a, b) => sign * ((a[key] || 0) - (b[key] || 0)) || byName(a, b);
  if (field.options) {
    const order = field.options.map(optionValue);
    const rank = i => (order.includes(i[key]) ? order.indexOf(i[key]) : order.length);
    return (a, b) => sign * (rank(a) - rank(b)) || byName(a, b);
  }
  return (a, b) => sign * String(a[key] ?? '').localeCompare(String(b[key] ?? '')) || byName(a, b);
}

// query: { search, sort, ready, fields: {id: value | null | [values]}, modes: {id: mode},
//          checks: {id: 'done' | 'todo' | 'has' | 'none' | 'level:<level>'} }
function matchesCheck(check, value, wanted) {
  if (wanted === 'has') return true;
  if (wanted === 'none') return !value;
  if (wanted.startsWith('level:')) return value === wanted.slice('level:'.length);
  return isComplete(check, value) === (wanted === 'done');
}

export function visibleItems({ game, list, items, state, query, searchText }) {
  const words = (query.search || '').trim().toLowerCase();
  const fields = Object.fromEntries(list.fields.map(f => [f.id, f]));
  return items.filter(item => {
    for (const check of list.checks) {
      const wanted = query.checks?.[check.id];
      if (!wanted) continue;
      if (!appliesTo(check, item)) return false;
      if (!matchesCheck(check, valueOf(state.ticks, list.id, item.id, check.id), wanted)) return false;
    }
    if (query.ready && readiness(item, list, game, state) !== query.ready) return false;
    for (const [id, wanted] of Object.entries(query.fields || {})) {
      if (wanted !== undefined && !matchesField(item, fields[id], wanted, query.modes?.[id])) return false;
    }
    return !words || searchText(item).includes(words);
  }).sort(comparer(list, state, query.sort));
}

export function progress(list, items, state) {
  return list.checks.flatMap(check => {
    const relevant = items.filter(i => appliesTo(check, i));
    const count = test => relevant.filter(i => test(valueOf(state.ticks, list.id, i.id, check.id))).length;
    const total = relevant.length;
    if (!check.levels) return [{ label: check.label, done: count(Boolean), total }];
    return [
      { label: check.haveLabel || 'Unlocked', done: count(Boolean), total },
      { label: `at ${levelName(check, levelsOf(check).at(-1))}`, done: count(v => isComplete(check, v)), total },
    ];
  });
}

// How much of a whole game is done, from 0 to 1. Every tick counts the same, and
// something with levels counts for as far up as it has got.
export function completion(game, itemsByList, state) {
  let done = 0;
  let total = 0;
  for (const list of game.lists) {
    for (const check of list.checks) {
      const levels = levelsOf(check);
      for (const item of itemsByList[list.id].filter(i => appliesTo(check, i))) {
        const value = valueOf(state.ticks, list.id, item.id, check.id);
        total += 1;
        done += levels ? (levels.indexOf(value) + 1) / levels.length : Number(Boolean(value));
      }
    }
  }
  return total ? done / total : 0;
}

// Problems with a game's files, as sentences. An empty array means the game is usable.
export function checkGame(game, itemsByList) {
  const problems = [];
  const lists = Object.fromEntries(game.lists.map(l => [l.id, l]));
  const ids = {};
  for (const list of game.lists) {
    if (list.id === 'next') problems.push('next: this list id is used by the app');
    if (!list.checks?.length) problems.push(`${list.id}: needs at least one check`);
    ids[list.id] = new Set();
    for (const item of itemsByList[list.id]) {
      if (!item.id || !item.name) problems.push(`${list.id}: an entry has no id or name (${JSON.stringify(item).slice(0, 60)})`);
      if (ids[list.id].has(item.id)) problems.push(`${list.id}: "${item.id}" is used twice`);
      ids[list.id].add(item.id);
      for (const id of list.groups || []) if (typeof item[id] !== 'string' || !item[id]) problems.push(`${list.id}/${item.id}: has no "${id}" to group it by`);
      for (const f of list.fields.filter(f => f.options)) {
        const allowed = f.options.map(optionValue);
        for (const v of valuesOf(item, f)) if (!allowed.includes(v)) problems.push(`${list.id}/${item.id}: ${f.id} "${v}" is not one of its options`);
      }
    }
  }
  for (const list of game.lists) {
    for (const item of itemsByList[list.id]) {
      const steps = list.checks.filter(c => c.levels && item[c.nextField]).flatMap(c => {
        for (const level of Object.keys(item[c.nextField])) if (!levelsOf(c).includes(level)) problems.push(`${list.id}/${item.id}: "${level}" is not one of its levels`);
        return Object.values(item[c.nextField]);
      });
      for (const need of [item, ...steps].flatMap(s => s.needs || [])) {
        if (typeof need === 'string' || need.item) {
          const ref = parseRef(need.item || need);
          const target = lists[ref.list];
          if (!target || !ids[ref.list].has(ref.item) || (ref.check && !target.checks.some(c => c.id === ref.check))) {
            problems.push(`${list.id}/${item.id}: needs "${need.item || need}", which does not exist`);
          } else if (need.item && !levelsOf(findCheck(game, ref.list, ref.check))?.includes(need.atLeast)) {
            problems.push(`${list.id}/${item.id}: needs "${need.item}" at "${need.atLeast}", which is not one of its levels`);
          }
        } else if (!(game.player || []).some(p => p.id === need.player) || typeof need.atLeast !== 'number') {
          problems.push(`${list.id}/${item.id}: has a need the app does not understand`);
        }
      }
    }
  }
  return problems;
}
