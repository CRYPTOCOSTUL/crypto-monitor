// storage.js — сохранение настроек в localStorage (избранное и валюта).
// Экспорт: loadFavs(), saveFavs(ids), loadCur(), saveCur(cur)

const FAVS_KEY = 'cm_favs';
const CUR_KEY = 'cm_cur';

export function loadFavs() {
  try { return JSON.parse(localStorage.getItem(FAVS_KEY) || '[]'); } catch { return []; }
}
export function saveFavs(ids) {
  try { localStorage.setItem(FAVS_KEY, JSON.stringify(ids)); } catch {}
}
export function loadCur() {
  try { return localStorage.getItem(CUR_KEY) || 'usd'; } catch { return 'usd'; }
}
export function saveCur(cur) {
  try { localStorage.setItem(CUR_KEY, cur); } catch {}
}
