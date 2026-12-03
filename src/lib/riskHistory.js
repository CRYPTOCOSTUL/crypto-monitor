// riskHistory.js — история риска простыми словами.
import { LEVELS } from './checkFormat.js';

const DAY = 86400000;
const dayNum = (d) => Math.floor(Date.parse(`${d}T00:00:00Z`) / DAY);

export function daysAgoText(n) {
  if (n <= 0) return 'сегодня';
  if (n === 1) return 'вчера';
  const a = n % 10, b = n % 100;
  return `${n} ${a === 1 && b !== 11 ? 'день' : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 'дня' : 'дней'} назад`;
}

// Главная фраза: «Уровень не менялся …» или «3 дня назад было 🟢, сегодня 🔴»
// today — номер сегодняшнего дня (для тестов можно подставить)
export function describeHistory(points, today = Math.floor(Date.now() / DAY)) {
  if (!Array.isArray(points) || points.length === 0) return null;
  const last = points[points.length - 1];
  if (points.length === 1) return `Мы начали следить за этим токеном ${daysAgoText(today - dayNum(last.d))}. История появится по мере проверок.`;
  let i = points.length - 1;
  while (i > 0 && points[i - 1].l === last.l) i--;
  if (i === 0) {
    const n = today - dayNum(points[0].d);
    return n <= 0 ? 'Уровень риска пока не менялся.' : `Уровень риска не менялся уже ${n} ${n === 1 ? 'день' : 'дн.'}: ${LEVELS[last.l]?.emoji || ''}.`;
  }
  const prev = points[i - 1];
  const emoji = (l) => (LEVELS[l] || LEVELS.unknown).emoji;
  return `${daysAgoText(today - dayNum(prev.d))} было ${emoji(prev.l)}, ${daysAgoText(today - dayNum(points[i].d)) === 'сегодня' ? 'сегодня' : 'с ' + points[i].d} ${emoji(last.l)}.`;
}
