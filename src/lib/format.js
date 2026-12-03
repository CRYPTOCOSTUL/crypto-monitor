// format.js — форматирование чисел и защита текста для вставки в HTML.
// Экспорт: money(v, cur), big(v, cur), pct(v), esc(s)

export function money(v, cur) {
  if (v == null) return '—';
  const d = v >= 1 ? 2 : (v >= 0.01 ? 4 : 6);
  try {
    return new Intl.NumberFormat('ru-RU', {
      style: 'currency', currency: cur.toUpperCase(),
      minimumFractionDigits: d, maximumFractionDigits: d,
    }).format(v);
  } catch { return v.toFixed(d); }
}

export function big(v, cur) {
  if (v == null) return '—';
  try {
    return new Intl.NumberFormat('ru-RU', {
      style: 'currency', currency: cur.toUpperCase(),
      notation: 'compact', maximumFractionDigits: 2,
    }).format(v);
  } catch { return String(v); }
}

export function pct(v) {
  if (v == null || Number.isNaN(v)) return '—';
  return (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(2) + '%';
}

export function esc(s) {
  const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(s).replace(/[&<>"']/g, (c) => map[c]);
}
