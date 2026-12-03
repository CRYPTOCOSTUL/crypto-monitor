// portfolioFormat.js — сводка по списку слежения: подсчёт по уровням, порядок и подписи.
const ORDER = { high: 0, medium: 1, low: 2, unknown: 3 };

export function plural(n, one, few, many) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export function summarize(items) {
  const count = (l) => items.filter((i) => (ORDER[i.level] === undefined ? 'unknown' : i.level) === l).length;
  return { total: items.length, high: count('high'), medium: count('medium'), low: count('low'), unknown: count('unknown') };
}

// Сначала самые рискованные, внутри уровня — по убыванию оценки
export function sortItems(items) {
  const rank = (i) => (ORDER[i.level] === undefined ? 3 : ORDER[i.level]);
  return [...items].sort((a, b) => rank(a) - rank(b) || (b.score ?? 0) - (a.score ?? 0));
}

export function headline(items) {
  const s = summarize(items);
  if (s.total === 0) return 'Список пуст';
  if (s.high > 0) return `В вашем списке ${s.high} ${plural(s.high, 'токен', 'токена', 'токенов')} высокого риска из ${s.total}`;
  return `В вашем списке ${s.total} ${plural(s.total, 'токен', 'токена', 'токенов')}, высокого риска нет`;
}

export function ago(iso, now = Date.now()) {
  if (!iso) return 'ещё не проверен';
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (min < 60) return `${min} мин назад`;
  if (min < 48 * 60) return `${Math.round(min / 60)} ч назад`;
  return `${Math.round(min / 1440)} дн. назад`;
}
