// Saves progress and the player's settings in the browser, and reads and writes backup files.

import { levelsOf } from './engine.js';

const KEY = gameId => `tracker:${gameId}`;
const SETTINGS_KEY = 'tracker-settings';
const BACKUP_TYPE = 'game-tracker-backup';
const empty = () => ({ ticks: {}, player: {} });

export function loadState(gameId) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY(gameId)));
    return { ticks: saved?.ticks || {}, player: saved?.player || {} };
  } catch {
    return empty();
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// These return false when the browser refuses, so the page can say so.
export const saveState = (gameId, state) => save(KEY(gameId), state);
export const saveSettings = settings => save(SETTINGS_KEY, settings);

// Whether this browser has ever saved progress for a game.
export function hasSaved(gameId) {
  try {
    return localStorage.getItem(KEY(gameId)) !== null;
  } catch {
    return false;
  }
}

// Settings: { view: 'cards' | 'list', mine: { gameId: true | false }, pinned: [gameId],
//             pages: { gameId: { order: [pageId], pinned: [pageId] } } }
// Anything unusable is dropped, since this also reads settings out of backup files.
const cleanIds = ids => (Array.isArray(ids) ? [...new Set(ids.filter(id => typeof id === 'string'))] : []);

export function cleanSettings(data) {
  return {
    view: data?.view === 'list' ? 'list' : 'cards',
    mine: Object.fromEntries(Object.entries(data?.mine || {}).filter(([, v]) => typeof v === 'boolean')),
    pinned: cleanIds(data?.pinned),
    pages: Object.fromEntries(Object.entries(data?.pages || {}).map(([id, p]) => [id, { order: cleanIds(p?.order), pinned: cleanIds(p?.pinned) }])),
  };
}

export function loadSettings() {
  try {
    return cleanSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY)));
  } catch {
    return cleanSettings(null);
  }
}

// A game is one of the player's when they added it, or when they have started
// tracking it and have not removed it.
export const isMine = (settings, gameId) => settings.mine[gameId] ?? hasSaved(gameId);

// Pinned games first, then by name. games: [{ id, name }]
export function sortGames(games, settings) {
  const pinned = g => Number(settings.pinned.includes(g.id));
  return [...games].sort((a, b) => pinned(b) - pinned(a) || a.name.localeCompare(b.name));
}

// A game's pages in the player's order, pinned ones first. Pages the player has never
// moved, such as ones added since, follow in the game's own order.
export function sortPages(pages, { order = [], pinned = [] } = {}) {
  const place = p => (order.includes(p.id) ? order.indexOf(p.id) : order.length);
  const isPinned = p => Number(pinned.includes(p.id));
  return [...pages].sort((a, b) => isPinned(b) - isPinned(a) || place(a) - place(b));
}

// The new order after moving a page up (-1) or down (1), or null if it cannot go that
// way. Pinned pages stay above the others.
export function movePage(pages, prefs, id, step) {
  const ids = sortPages(pages, prefs).map(p => p.id);
  const from = ids.indexOf(id);
  const other = ids[from + step];
  const pinned = prefs?.pinned || [];
  if (!other || pinned.includes(id) !== pinned.includes(other)) return null;
  [ids[from], ids[from + step]] = [other, id];
  return ids;
}

// value: true for a tick, a level for a check with levels, or false for neither.
export function setTick(state, listId, checkId, itemId, value) {
  const ticks = ((state.ticks[listId] ??= {})[checkId] ??= {});
  if (value) ticks[itemId] = value;
  else delete ticks[itemId];
}

// games: { gameId: state }
export function makeBackup(games, settings) {
  return JSON.stringify({ type: BACKUP_TYPE, format: 2, savedAt: new Date().toISOString(), settings, games }, null, 2);
}

// Reads a backup file into { savedAt, settings, games: { gameId: unchecked progress } }.
// Format 1 files hold one game and no settings, so settings is null for those.
// Throws an Error with a message for the player when the file cannot be used.
export function readBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file is not a tracker backup.');
  }
  if (data?.type !== BACKUP_TYPE) throw new Error('That file is not a tracker backup.');
  if (data.format === 1) return { savedAt: data.savedAt, settings: null, games: { [data.game]: data } };
  if (data.format !== 2) throw new Error('That backup was made by a newer version of the tracker.');
  return { savedAt: data.savedAt, settings: cleanSettings(data.settings), games: data.games || {} };
}

// Checks one game's progress from a backup. Anything this version has no entry or
// level for is left out and counted in `skipped`.
export function checkProgress(data, game, itemsByList) {
  const state = empty();
  let count = 0;
  let skipped = 0;
  for (const [listId, checks] of Object.entries(data?.ticks || {})) {
    const list = game.lists.find(l => l.id === listId);
    const ids = new Set((itemsByList[listId] || []).map(i => i.id));
    for (const [checkId, ticks] of Object.entries(checks || {})) {
      const check = list?.checks.find(c => c.id === checkId);
      const usable = value => (check?.levels ? levelsOf(check).includes(value) : check && value === true);
      for (const [itemId, value] of Object.entries(ticks || {})) {
        if (ids.has(itemId) && usable(value)) {
          setTick(state, listId, checkId, itemId, value);
          count++;
        } else skipped++;
      }
    }
  }
  for (const { id } of game.player || []) {
    if (Number.isFinite(data?.player?.[id])) state.player[id] = data.player[id];
  }
  return { state, count, skipped };
}

// Both sets of progress together. The higher level wins, and numbers the player has
// already entered stay as they are.
export function mergeProgress(state, added, game) {
  const merged = { ticks: structuredClone(state.ticks), player: { ...added.player, ...state.player } };
  for (const [listId, checks] of Object.entries(added.ticks)) {
    for (const [checkId, ticks] of Object.entries(checks)) {
      const levels = levelsOf(game.lists.find(l => l.id === listId).checks.find(c => c.id === checkId));
      for (const [itemId, value] of Object.entries(ticks)) {
        const have = merged.ticks[listId]?.[checkId]?.[itemId];
        if (!have || (levels && levels.indexOf(value) > levels.indexOf(have))) setTick(merged, listId, checkId, itemId, value);
      }
    }
  }
  return merged;
}

// Saves everything from a backup, or nothing if the browser refuses part of it.
export function saveBackup(states, settings) {
  const wanted = Object.entries(states).map(([id, state]) => [KEY(id), state]);
  if (settings) wanted.push([SETTINGS_KEY, settings]);
  let before;
  try {
    before = wanted.map(([key]) => [key, localStorage.getItem(key)]);
  } catch {
    return false;
  }
  if (wanted.every(([key, value]) => save(key, value))) return true;
  for (const [key, old] of before) {
    if (old === null) localStorage.removeItem(key);
    else localStorage.setItem(key, old);
  }
  return false;
}
