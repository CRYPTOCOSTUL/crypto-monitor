// checkStorage.js — история проверок и избранное в localStorage.
// Запись: { chain, address, level, score, checkedAt }
const HISTORY_KEY = 'cm_check_history';
const FAVS_KEY = 'cm_check_favs';
const MAX_HISTORY = 30;

export const keyOf = (chain, address) => `${chain}:${chain === 'sol' ? address : address.toLowerCase()}`;

function read(key) {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}
function write(key, list) {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* хранилище недоступно */ }
}

export const loadHistory = () => read(HISTORY_KEY);
export const loadFavorites = () => read(FAVS_KEY);
export const saveHistory = (list) => write(HISTORY_KEY, list);
export const saveFavorites = (list) => write(FAVS_KEY, list);

export function upsertEntry(list, entry, max = MAX_HISTORY) {
  const k = keyOf(entry.chain, entry.address);
  return [entry, ...list.filter((e) => keyOf(e.chain, e.address) !== k)].slice(0, max);
}

export function removeEntry(list, chain, address) {
  const k = keyOf(chain, address);
  return list.filter((e) => keyOf(e.chain, e.address) !== k);
}

export function hasEntry(list, chain, address) {
  const k = keyOf(chain, address);
  return list.some((e) => keyOf(e.chain, e.address) === k);
}

export function toggleEntry(list, entry) {
  return hasEntry(list, entry.chain, entry.address)
    ? removeEntry(list, entry.chain, entry.address)
    : [entry, ...list];
}

// Обновляет уровень риска у записи, если она есть в списке.
export function refreshEntry(list, entry) {
  const k = keyOf(entry.chain, entry.address);
  return list.map((e) => (keyOf(e.chain, e.address) === k ? { ...e, ...entry } : e));
}
