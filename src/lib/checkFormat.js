// checkFormat.js — подписи и форматы для экрана результата.
export function fmtUsd(v) {
  if (v === null || v === undefined) return 'нет данных';
  return '$' + Math.round(v).toLocaleString('ru-RU');
}

export function fmtPercent(v) {
  if (v === null || v === undefined) return 'нет данных';
  return (Math.round(v * 10) / 10).toString().replace('.', ',') + '%';
}

export function fmtAge(hours) {
  if (hours === null || hours === undefined) return 'нет данных';
  if (hours < 1) return 'меньше часа';
  if (hours < 48) return Math.round(hours) + ' ч.';
  return Math.round(hours / 24) + ' дн.';
}

export function fmtBool(v, yes = 'да', no = 'нет') {
  if (v === null || v === undefined) return 'нет данных';
  return v ? yes : no;
}

export function fmtCount(v) {
  if (v === null || v === undefined) return 'нет данных';
  return Math.round(v).toLocaleString('ru-RU');
}

export function shortAddr(a) {
  if (!a || a.length <= 14) return a || '';
  return a.slice(0, 6) + '…' + a.slice(-4);
}

export const LEVELS = {
  low: { emoji: '🟢', label: 'Низкий риск', verdict: 'Явных признаков опасности не найдено' },
  medium: { emoji: '🟡', label: 'Средний риск', verdict: 'Есть признаки риска — будьте осторожны' },
  high: { emoji: '🔴', label: 'Высокий риск', verdict: 'Высокий риск — покупать не рекомендуется' },
  unknown: { emoji: '⚪', label: 'Нет данных', verdict: 'Оценить риск не удалось' },
};

export function levelInfo(level) {
  return LEVELS[level] || LEVELS.unknown;
}

export const SOURCE_STATUS = { ok: 'получено', fail: 'не ответил', 'n/a': 'не применимо' };
