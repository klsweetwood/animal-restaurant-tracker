import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkGame, completion, progress, readiness, visibleItems, whatNext } from '../engine.js';
import { checkProgress, cleanSettings, makeBackup, mergeProgress, movePage, readBackup, sortGames, sortPages } from '../progress.js';

const read = path => JSON.parse(readFileSync(new URL(`../games/${path}`, import.meta.url)));

for (const id of read('index.json').games) {
  test(`${id}: data files have no mistakes`, () => {
    const game = read(`${id}/game.json`);
    assert.equal(game.id, id);
    assert.deepEqual(checkGame(game, Object.fromEntries(game.lists.map(l => [l.id, read(`${id}/${l.items}`)]))), []);
  });
}

const game = {
  format: 1, id: 'farm', name: 'Farm', player: [{ id: 'level', label: 'Level' }],
  lists: [
    { id: 'fish', name: 'Fish', checks: [{ id: 'caught', label: 'Caught' }], fields: [{ id: 'bait', label: 'Bait', type: 'choice', filter: true, match: ['all', 'any', 'only'], wildcard: '*' }] },
    { id: 'people', name: 'People', checks: [{ id: 'met', label: 'Met' }, { id: 'gift', label: 'Gift', onlyWith: 'gift' }], fields: [] },
  ],
};
const items = {
  fish: [
    { id: 'cod', name: 'Cod', bait: ['worm', '*'], needs: ['people/ann#gift'] },
    { id: 'eel', name: 'Eel', bait: ['worm', 'fly'], needs: [{ player: 'level', atLeast: 5 }] },
    { id: 'koi', name: 'Koi', needsText: 'Rain' },
  ],
  people: [{ id: 'ann', name: 'Ann', gift: 'Hat' }, { id: 'bob', name: 'Bob' }],
};
const [fish, people] = game.lists;
const restore = (state, g = game, all = items) => checkProgress(readBackup(makeBackup({ farm: state }, cleanSettings(null))).games.farm, g, all);
const show = (list, query, state = { ticks: {}, player: {} }) => visibleItems({ game, list, items: items[list.id], state, query, searchText: i => i.name.toLowerCase() }).map(i => i.id);

test('ready rules use other lists, player numbers and unknowns', () => {
  const status = (i, state) => readiness(items.fish[i], fish, game, state);
  const blank = { ticks: {}, player: {} };
  assert.deepEqual([0, 1, 2].map(i => status(i, blank)), ['blocked', 'check', 'check']);
  assert.equal(status(0, { ticks: { people: { met: { ann: true } } }, player: {} }), 'blocked');
  assert.equal(status(0, { ticks: { people: { gift: { ann: true } } }, player: {} }), 'ready');
  assert.equal(status(1, { ticks: {}, player: { level: 4 } }), 'blocked');
  assert.equal(status(1, { ticks: {}, player: { level: 5 } }), 'ready');
  assert.equal(status(2, { ticks: { fish: { caught: { koi: true } } }, player: {} }), 'done');
});

test('multi-value matching and second ticks', () => {
  const bait = (values, mode) => show(fish, { fields: { bait: values }, modes: { bait: mode } });
  assert.deepEqual(bait(['worm', 'fly'], 'all'), ['eel']);
  assert.deepEqual(bait(['worm', 'fly'], 'any'), ['cod', 'eel']);
  assert.deepEqual(bait(['worm'], 'only'), ['cod']);
  assert.deepEqual(bait([], 'only'), ['cod', 'eel', 'koi']);
  assert.deepEqual(show(people, { checks: { gift: 'todo' } }), ['ann']);
});

test('data mistakes are named', () => {
  const bad = { ...items, people: [{ id: 'ann', name: 'Ann' }, { id: 'ann', name: 'Ann' }], fish: [{ id: 'cod', name: 'Cod', needs: ['people/zed', { player: 'luck', atLeast: 1 }] }] };
  assert.equal(checkGame(game, bad).length, 3);
  assert.match(checkGame({ ...game, lists: [{ ...fish, groups: ['pond'] }, people] }, items)[0], /no "pond" to group it by/);
});

test('backups restore exactly and reject the wrong file', () => {
  const state = { ticks: { fish: { caught: { cod: true } }, people: { gift: { ann: true } } }, player: { level: 7 } };
  assert.deepEqual(restore(state).state, state);
  const extra = restore({ ticks: { fish: { caught: { gone: true, eel: true } }, moon: { x: { y: true } } }, player: {} });
  assert.deepEqual([extra.count, extra.skipped], [1, 2]);
  assert.throws(() => readBackup('hello'), /not a tracker backup/);
  assert.throws(() => readBackup('null'), /not a tracker backup/);
  assert.throws(() => readBackup('{"type":"game-tracker-backup","format":3}'), /newer version/);
  const old = readBackup(JSON.stringify({ type: 'game-tracker-backup', format: 1, game: 'farm', ...state }));
  assert.equal(old.settings, null);
  assert.deepEqual(checkProgress(old.games.farm, game, items).state, state);
});

test('settings: kept in backups, cleaned, and used to order games', () => {
  const settings = { view: 'list', mine: { farm: true, moon: false }, pinned: ['moon'], pages: { farm: { order: ['b', 'a'], pinned: ['a'] } } };
  assert.deepEqual(readBackup(makeBackup({}, settings)).settings, settings);
  assert.deepEqual(cleanSettings({ view: 'x', mine: { a: 1 }, pinned: [2, 'a', 'a'], pages: { farm: null } }), { view: 'cards', mine: {}, pinned: ['a'], pages: { farm: { order: [], pinned: [] } } });
  const games = [{ id: 'zoo', name: 'Zoo' }, { id: 'farm', name: 'Farm' }, { id: 'moon', name: 'Moon' }];
  assert.deepEqual(sortGames(games, settings).map(g => g.id), ['moon', 'farm', 'zoo']);
});

test('pages: pinned first, moved within their group, new ones last', () => {
  const pages = ['a', 'b', 'c', 'd'].map(id => ({ id }));
  const order = prefs => sortPages(pages, prefs).map(p => p.id).join('');
  assert.equal(order(undefined), 'abcd');
  assert.equal(order({ order: ['c', 'a', 'gone'], pinned: ['d'] }), 'dcab');
  assert.deepEqual(movePage(pages, undefined, 'b', -1), ['b', 'a', 'c', 'd']);
  assert.equal(movePage(pages, undefined, 'a', -1), null);
  assert.equal(movePage(pages, { order: [], pinned: ['d'] }, 'a', -1), null);
  assert.equal(movePage(pages, { order: [], pinned: ['d'] }, 'd', 1), null);
});

test('completion counts every tick equally and levels by how far up they are', () => {
  const g = { ...game, lists: [people, { id: 'staff', checks: [{ id: 'raise', label: 'Raise', levels: ['1', '2', '3', '4'] }] }] };
  const all = { people: items.people, staff: [{ id: 's', name: 's' }] };
  const share = (met, raise) => completion(g, all, { ticks: { people: { met, gift: met }, staff: { raise } } });
  assert.equal(share({}, {}), 0);
  assert.equal(share({ bob: true }, { s: '2' }), 1.5 / 4);
  assert.equal(share({ ann: true, bob: true }, { s: '4' }), 1);
});

test('levels: filters, progress, needs and backups', () => {
  const g = { ...game, lists: [
    { id: 'staff', name: 'Staff', checks: [{ id: 'raise', label: 'Raise', levels: { from: 0, to: 12 } }], fields: [] },
    { id: 'jobs', name: 'Jobs', checks: [{ id: 'have', label: 'Done' }], fields: [] },
  ] };
  const all = { staff: ['a', 'b', 'c'].map(id => ({ id, name: id })), jobs: [{ id: 'j', name: 'j', needs: [{ item: 'staff/a', atLeast: '9' }] }] };
  const [staff, jobs] = g.lists;
  const at = raise => ({ ticks: { staff: { raise } }, player: {} });
  const state = at({ a: '10', b: '0' });
  const list = query => visibleItems({ game: g, list: staff, items: all.staff, state, query, searchText: i => i.name }).map(i => i.id).join('');
  assert.deepEqual(checkGame(g, all), []);
  assert.equal(list({ checks: { raise: 'none' } }), 'c');
  assert.equal(list({ checks: { raise: 'level:0' } }), 'b');
  assert.equal(list({ checks: { raise: 'todo' } }), 'abc');
  assert.equal(list({ sort: 'check/raise:asc' }), 'cba');
  assert.deepEqual(progress(staff, all.staff, at({ a: '12', b: '0' })).map(p => p.done), [2, 1]);
  assert.equal(readiness(all.jobs[0], jobs, g, state), 'ready');
  assert.equal(readiness(all.jobs[0], jobs, g, at({ a: '2' })), 'blocked');
  assert.equal(readiness(all.jobs[0], jobs, g, at({})), 'blocked');
  assert.equal(checkGame(g, { ...all, jobs: [{ id: 'j', name: 'j', needs: [{ item: 'staff/a', atLeast: '13' }] }] }).length, 1);
  assert.deepEqual(restore(state, g, all).state, state);
  assert.deepEqual(restore(at({ a: '99', b: true, c: '3' }), g, all).skipped, 2);
});

test('what next: biggest blockers first, following chains', () => {
  const g = { ...game, lists: [
    { id: 'things', name: 'Things', checks: [{ id: 'have', label: 'Have' }, { id: 'order', label: 'Order', onlyWith: 'order' }], fields: [] },
    { id: 'staff', name: 'Staff', checks: [{ id: 'raise', label: 'Raise', levels: { from: 0, to: 3 }, nextField: 'up' }], fields: [] },
  ] };
  const it = (id, needs, more) => ({ id, name: id, needs, ...more });
  const all = {
    things: [
      it('lone'), it('a'), it('b', ['things/a']), it('c', ['things/b']), it('d', [{ item: 'staff/s', atLeast: '2' }]),
      it('self', ['things/self#order'], { order: 'x' }), it('loop1', ['things/loop2']), it('loop2', ['things/loop1']),
    ],
    staff: [it('s', [], { up: { 1: { needs: [{ player: 'level', atLeast: 5 }] } } })],
  };
  assert.deepEqual(checkGame(g, all), []);
  const next = state => whatNext(g, all, state).map(s => `${s.item.id}.${s.check.id}:${s.unlocks.length}:${s.status}`);
  assert.deepEqual(next({ ticks: {}, player: {} }), ['a.have:2:ready', 'self.order:1:ready', 's.raise:1:ready', 'lone.have:0:ready']);
  const later = { ticks: { things: { have: { a: true, lone: true }, order: { self: true } }, staff: { raise: { s: '0' } } }, player: { level: 4 } };
  assert.deepEqual(next(later), ['b.have:1:ready', 'self.have:0:ready']);
  later.player.level = 5;
  assert.deepEqual(next(later), ['b.have:1:ready', 's.raise:1:ready', 'self.have:0:ready']);
});

test('theme files exist and only style their own game', () => {
  for (const id of read('index.json').games) {
    const { theme } = read(`${id}/game.json`);
    for (const file of theme?.files || []) assert.ok(existsSync(new URL(`../games/${id}/${file}`, import.meta.url)), file);
    if (!theme?.css) continue;
    const css = readFileSync(new URL(`../games/${id}/${theme.css}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    let depth = 0;
    let rule = '';
    for (const c of css) {
      if (c === '{' && depth++ === 0) assert.ok(['@font-face', `[data-theme="${id}"]`].includes(rule.trim()), `${id}: "${rule.trim()}" is not limited to this game`);
      if (depth === 0) rule += c;
      if (c === '}' && --depth === 0) rule = '';
    }
    assert.equal(depth, 0);
  }
});

test('adding a file keeps existing progress and the higher level', () => {
  const g = { lists: [fish, { id: 'staff', checks: [{ id: 'raise', levels: { from: 0, to: 12 } }] }] };
  const mine = { ticks: { fish: { caught: { cod: true } }, staff: { raise: { a: '10', b: '2' } } }, player: { level: 7 } };
  const file = { ticks: { fish: { caught: { eel: true } }, staff: { raise: { a: '9', b: '11' } } }, player: { level: 3 } };
  const before = structuredClone(mine);
  assert.deepEqual(mergeProgress(mine, file, g), { ticks: { fish: { caught: { cod: true, eel: true } }, staff: { raise: { a: '10', b: '11' } } }, player: { level: 7 } });
  assert.deepEqual(mine, before);
});
