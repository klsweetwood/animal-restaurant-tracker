// Saves ticks and player numbers in the browser, and reads and writes backup files.

import { levelsOf } from './engine.js';

const KEY = gameId => `tracker:${gameId}`;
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

// Returns false when the browser refuses, so the page can say so.
export function saveState(gameId, state) {
  try {
    localStorage.setItem(KEY(gameId), JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

// value: true for a tick, a level for a check with levels, or false for neither.
export function setTick(state, listId, checkId, itemId, value) {
  const ticks = ((state.ticks[listId] ??= {})[checkId] ??= {});
  if (value) ticks[itemId] = value;
  else delete ticks[itemId];
}

export function makeBackup(gameId, state) {
  return JSON.stringify({ type: BACKUP_TYPE, format: 1, game: gameId, savedAt: new Date().toISOString(), ...state }, null, 2);
}

// Throws an Error with a message for the player when the file cannot be used.
// Progress this version has no entry or level for is left out and counted in `skipped`.
export function readBackup(text, game, itemsByList) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('That file is not a tracker backup.');
  }
  if (data?.type !== BACKUP_TYPE) throw new Error('That file is not a tracker backup.');
  if (data.format !== 1) throw new Error('That backup was made by a newer version of the tracker.');
  if (data.game !== game.id) throw new Error(`That backup is for a different game (${data.game}).`);
  const state = empty();
  let count = 0;
  let skipped = 0;
  for (const [listId, checks] of Object.entries(data.ticks || {})) {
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
    if (Number.isFinite(data.player?.[id])) state.player[id] = data.player[id];
  }
  return { state, count, skipped, savedAt: data.savedAt };
}
