// volatility.js — уровень волатильности для плашки в торговом терминале.
// Берём часовые свечи за неделю: «истинный диапазон» каждого часа в процентах (как в ATR).
// Сравниваем последние 4 часа с обычным часом этой недели (медианой) и с абсолютной меркой.
// Это оценка по колебаниям цены, а не прогноз и не совет.
import { LEVERAGES } from './demoTrading.js';

const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export const VOL_LEVELS = {
  low: {
    label: 'Низкая', verdict: 'Торговать можно',
    text: 'Рынок спокойный: движения меньше обычного. Цели ставьте ближе — до далёких цена может не дойти, а пробои чаще оказываются ложными.',
  },
  normal: {
    label: 'Обычная', verdict: 'Торговать можно',
    text: 'Обычная активность для этой монеты. Подходящее время торговать по плану: со стоп-лоссом и понятной целью.',
  },
  high: {
    label: 'Высокая', verdict: 'Осторожно',
    text: 'Цена ходит заметно резче обычного. Если торговать — с меньшим плечом и более широким стоп-лоссом, иначе его выбьет случайным колебанием.',
  },
  extreme: {
    label: 'Очень высокая', verdict: 'Лучше не торговать',
    text: 'Очень резкие движения. Новые сделки сейчас — почти лотерея: стопы исполняются с проскальзыванием, плечо быстро доводит до стоп-аута. Разумнее переждать.',
  },
};

// candles — [{ t, o, h, l, c }] часовые, по возрастанию
export function volatility(candles) {
  const k = (candles || []).filter((x) => x.h > 0 && x.l > 0 && x.c > 0);
  if (k.length < 24) return null;
  const tr = k.slice(1).map((x, i) => {
    const pc = k[i].c;
    return (Math.max(x.h - x.l, Math.abs(x.h - pc), Math.abs(x.l - pc)) / pc) * 100;
  });
  const base = median(tr);
  const recent = tr.slice(-4);
  const now = recent.reduce((s, v) => s + v, 0) / recent.length;
  const ratio = base > 0 ? now / base : 1;
  const day = k.slice(-24);
  const range24 = ((Math.max(...day.map((x) => x.h)) - Math.min(...day.map((x) => x.l))) / day[day.length - 1].c) * 100;

  let level = ratio < 0.6 ? 'low' : ratio < 1.5 ? 'normal' : ratio < 2.5 ? 'high' : 'extreme';
  // абсолютная мерка: час с размахом 3% и больше — это много для любой крупной монеты
  if (now >= 3 && (level === 'low' || level === 'normal')) level = 'high';
  if (now >= 6) level = 'extreme';

  // Разумное плечо: чтобы четыре типичных часовых движения против вас не довели до стоп-аута (половина залога)
  let cap = 12.5 / Math.max(now, base, 0.05);
  if (level === 'high') cap /= 2;
  if (level === 'extreme') cap /= 4;
  const maxLev = [...LEVERAGES].reverse().find((l) => l <= cap) || 1;

  return { level, ...VOL_LEVELS[level], hourPct: now, basePct: base, ratio, range24, maxLev };
}
