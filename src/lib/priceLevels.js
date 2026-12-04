// priceLevels.js — уровни цены, которые пользователь отмечает на графике монеты.
// Хранятся в localStorage отдельно для каждой монеты и валюты: уровень в долларах не имеет смысла в евро.
// Запись: { id, price }

const KEY = 'cm_levels';
export const MAX_LEVELS = 10;

const slot = (coinId, cur) => `${coinId}:${cur}`;

function readAll() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
function writeAll(all) {
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* не страшно */ }
}

export function loadLevels(coinId, cur) {
  const list = readAll()[slot(coinId, cur)];
  return Array.isArray(list) ? list.filter((l) => l && Number.isFinite(l.price) && l.price > 0) : [];
}

export function saveLevels(coinId, cur, levels) {
  const all = readAll();
  if (levels.length) all[slot(coinId, cur)] = levels.slice(0, MAX_LEVELS);
  else delete all[slot(coinId, cur)];
  writeAll(all);
}

// Красивое округление: 5 значащих цифр (69 432,17 → 69 432; 0,000123456 → 0,00012346)
export function roundPrice(p) {
  if (!Number.isFinite(p) || p <= 0) return null;
  return Number(p.toPrecision(5));
}

// Цена из поля ввода: «69 500», «69500,5», «0.0012»
export function parsePrice(text) {
  const s = String(text || '').replace(/[\s $€]/g, '').replace(',', '.');
  if (!/^\d*\.?\d+$/.test(s)) return null;
  return roundPrice(Number(s));
}

let seq = 0;
export const newLevel = (price) => ({ id: `${Date.now().toString(36)}${(seq++).toString(36)}`, price: roundPrice(price) });
