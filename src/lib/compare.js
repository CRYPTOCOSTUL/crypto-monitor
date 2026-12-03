// compare.js — сравнение двух результатов проверки (та же логика, что у /compare в боте).
// Меньше риска у того, у кого ниже оценка; при разнице меньше 5 баллов считаем, что примерно одинаково.
export function compareWinner(a, b) {
  if (!a || !b || a.level === 'unknown' || b.level === 'unknown') return null;
  if (Math.abs(a.score - b.score) < 5) return 'tie';
  return a.score < b.score ? 'a' : 'b';
}

export const WINNER_TEXT = {
  a: 'Риск ниже у токена A.',
  b: 'Риск ниже у токена B.',
  tie: 'Риск примерно одинаковый.',
};

// Строки «по категориям»: [{ id, title, a, b }] для категорий, которые есть у обоих
export function categoryRows(a, b) {
  const out = [];
  for (const ca of a.categories || []) {
    const cb = (b.categories || []).find((x) => x.id === ca.id);
    if (cb) out.push({ id: ca.id, title: ca.title, a: ca, b: cb });
  }
  return out;
}
