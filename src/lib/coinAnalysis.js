// coinAnalysis.js — короткий разбор движения цены за 7 дней простыми словами.
// Только описание прошлого движения: никаких прогнозов и советов купить или продать.
//
// analyze7d(points, { volume, userLevels, fmt }) → null | {
//   tone: 'up' | 'down' | 'flat',
//   trend: { key, label },
//   facts: { change, change24, high, low, highT, lowT, position, dailyVol, volLabel, drawdown, rally, volumeRatio },
//   levels: { support: Level[], resistance: Level[] },   Level = { price, touches }
//   paragraphs: string[],
// }
// points — [время мс, цена][] по возрастанию времени (почасовые или чаще)

const DAY = 86400_000;
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

export const whenText = (t) => {
  const d = new Date(t);
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:00`;
};

const pctAbs = (x) => `${(Math.abs(x) * 100).toFixed(Math.abs(x) < 0.1 ? 1 : 0)}%`;
const pctSigned = (x) => `${x >= 0 ? '+' : '−'}${(Math.abs(x) * 100).toFixed(1)}%`;
const times = (n) => {
  const m10 = n % 10, m100 = n % 100;
  return `${n} ${m10 === 1 && m100 !== 11 ? 'раз' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'раза' : 'раз'}`;
};

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}

// Линейная регрессия логарифма цены по времени (в днях): наклон и R²
export function trendFit(points) {
  const n = points.length;
  const t0 = points[0][0];
  const xs = points.map((p) => (p[0] - t0) / DAY);
  const ys = points.map((p) => Math.log(p[1]));
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  const slope = sxx ? sxy / sxx : 0;
  const r2 = sxx && syy ? (sxy * sxy) / (sxx * syy) : 0;
  return { perDay: Math.exp(slope) - 1, r2 };
}

// Средний дневной размах колебаний (стандартное отклонение доходностей, приведённое к суткам)
export function dailyVolatility(points) {
  const rets = [];
  for (let i = 1; i < points.length; i++) rets.push(Math.log(points[i][1] / points[i - 1][1]));
  if (rets.length < 2) return 0;
  const m = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / (rets.length - 1));
  const step = median(points.slice(1).map((p, i) => p[0] - points[i][0])) || 3600_000;
  return sd * Math.sqrt(DAY / step);
}

// Самая сильная просадка от пика и самый сильный подъём от минимума
export function swings(points) {
  let peak = points[0][1], trough = points[0][1], drawdown = 0, rally = 0;
  for (const [, p] of points) {
    peak = Math.max(peak, p);
    trough = Math.min(trough, p);
    drawdown = Math.max(drawdown, (peak - p) / peak);
    rally = Math.max(rally, (p - trough) / trough);
  }
  return { drawdown, rally };
}

// Уровни, от которых цена разворачивалась: локальные минимумы и максимумы, близкие друг к другу объединяем
export function pivotLevels(points, { window, tolerance = 0.01 } = {}) {
  const n = points.length;
  const step = median(points.slice(1).map((p, i) => p[0] - points[i][0])) || 3600_000;
  const w = window ?? Math.max(2, Math.round((DAY / step) / 4)); // ±6 часов
  const lows = [], highs = [];
  for (let i = w; i < n - w; i++) {
    const p = points[i][1];
    let isLow = true, isHigh = true;
    for (let j = i - w; j <= i + w; j++) {
      if (j === i) continue;
      if (points[j][1] < p) isLow = false;
      if (points[j][1] > p) isHigh = false;
    }
    if (isLow) lows.push(p);
    if (isHigh) highs.push(p);
  }
  const cluster = (arr) => {
    const out = [];
    for (const p of [...arr].sort((a, b) => a - b)) {
      const last = out[out.length - 1];
      if (last && (p - last.price) / last.price <= tolerance) {
        last.sum += p; last.touches++; last.price = last.sum / last.touches;
      } else out.push({ price: p, sum: p, touches: 1 });
    }
    return out.map(({ price, touches }) => ({ price, touches }));
  };
  return { lows: cluster(lows), highs: cluster(highs) };
}

export function analyze7d(points, { volume = null, userLevels = [], fmt = (v) => String(v) } = {}) {
  const pts = (points || []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] > 0);
  if (pts.length < 24) return null;

  const first = pts[0][1];
  const lastT = pts[pts.length - 1][0];
  const last = pts[pts.length - 1][1];
  const change = last / first - 1;
  const p24 = (pts.find((p) => p[0] >= lastT - DAY) || pts[0])[1];
  const change24 = last / p24 - 1;

  let hi = pts[0], lo = pts[0];
  for (const p of pts) { if (p[1] > hi[1]) hi = p; if (p[1] < lo[1]) lo = p; }
  const range = hi[1] - lo[1];
  const position = range > 0 ? (last - lo[1]) / range : 0.5;

  const fit = trendFit(pts);
  const dailyVol = dailyVolatility(pts);
  const { drawdown, rally } = swings(pts);
  const flatRange = range / lo[1] < 0.015;

  // Характер движения
  let trend;
  if (flatRange) trend = { key: 'flat', label: 'цена почти стоит на месте' };
  else if (fit.r2 >= 0.5 && change > 0.03) trend = { key: 'up', label: 'устойчивый рост' };
  else if (fit.r2 >= 0.5 && change < -0.03) trend = { key: 'down', label: 'устойчивое снижение' };
  else if (fit.r2 < 0.25 || Math.abs(change) <= 0.03) trend = { key: 'range', label: 'боковое движение без явного направления' };
  else if (change > 0) trend = { key: 'up-choppy', label: 'рост с заметными откатами' };
  else trend = { key: 'down-choppy', label: 'снижение с отскоками' };

  const volLabel = dailyVol < 0.015 ? 'низкие' : dailyVol < 0.04 ? 'умеренные' : dailyVol < 0.08 ? 'высокие' : 'очень высокие';
  const volumeRatio = volume && volume.avg > 0 ? volume.last / volume.avg : null;

  // Поддержка и сопротивление по разворотам; если разворотов мало — границы недели
  const piv = pivotLevels(pts);
  const byNear = (a, b) => Math.abs(a.price - last) - Math.abs(b.price - last);
  let support = piv.lows.filter((l) => l.price < last * 0.997).sort(byNear).slice(0, 2);
  let resistance = piv.highs.filter((l) => l.price > last * 1.003).sort(byNear).slice(0, 2);
  if (!support.length && lo[1] < last * 0.997) support = [{ price: lo[1], touches: 1 }];
  if (!resistance.length && hi[1] > last * 1.003) resistance = [{ price: hi[1], touches: 1 }];

  // ---- текст ----
  const out = [];
  const dir = Math.abs(change) < 0.005 ? `почти не изменилась (${pctSigned(change)})` : change > 0 ? `выросла на ${pctAbs(change)}` : `снизилась на ${pctAbs(change)}`;
  out.push(`За 7 дней цена ${dir}: с ${fmt(first)} до ${fmt(last)}. Характер движения — ${trend.label}.`);

  if (flatRange) {
    out.push(`Весь недельный диапазон не шире 1,5%: от ${fmt(lo[1])} до ${fmt(hi[1])}. Так обычно ведут себя стейблкоины и монеты, привязанные к другому активу.`);
  } else {
    const where = position >= 0.8 ? 'у верхней границы этого диапазона' : position <= 0.2 ? 'у нижней границы этого диапазона' : position >= 0.55 ? 'в верхней половине диапазона' : position <= 0.45 ? 'в нижней половине диапазона' : 'примерно посередине диапазона';
    out.push(`Минимум недели — ${fmt(lo[1])} (${whenText(lo[0])}), максимум — ${fmt(hi[1])} (${whenText(hi[0])}). Сейчас цена ${where}.`);
    out.push(`Колебания ${volLabel}: в среднем цена ходила примерно на ${pctAbs(dailyVol)} за сутки. Самая сильная просадка от пика за неделю — ${pctAbs(drawdown)}, самый сильный подъём от минимума — ${pctAbs(rally)}.`);
  }

  const last24 = [`За последние сутки: ${pctSigned(change24)}.`];
  if (Math.abs(change24) >= 0.01 && Math.sign(change24) !== Math.sign(change) && Math.abs(change) >= 0.02) {
    last24.push(change24 > 0 ? 'Это отскок против недельного снижения.' : 'Это откат после недельного роста.');
  } else if (Math.abs(change24) >= Math.max(0.02, Math.abs(change) * 0.7) && Math.sign(change24) === Math.sign(change)) {
    last24.push('Бо́льшая часть недельного движения пришлась на последние сутки.');
  }
  if (volumeRatio != null) {
    if (volumeRatio >= 1.3) last24.push(`Объём торгов за сутки выше среднего за неделю на ${pctAbs(volumeRatio - 1)}: к монете сейчас повышенное внимание.`);
    else if (volumeRatio <= 0.7) last24.push(`Объём торгов за сутки ниже среднего за неделю на ${pctAbs(1 - volumeRatio)}: торгуют вяло.`);
    else last24.push('Объём торгов около среднего за неделю.');
  }
  out.push(last24.join(' '));

  if (!flatRange && (support.length || resistance.length)) {
    const parts = [];
    if (support[0]) parts.push(`поддержка около ${fmt(support[0].price)}${support[0].touches > 1 ? ` (цена разворачивалась здесь ${times(support[0].touches)})` : ''}, это ${pctAbs(1 - support[0].price / last)} ниже текущей цены`);
    if (resistance[0]) parts.push(`сопротивление около ${fmt(resistance[0].price)}${resistance[0].touches > 1 ? ` (${times(resistance[0].touches)})` : ''}, на ${pctAbs(resistance[0].price / last - 1)} выше`);
    out.push(`Уровни по графику недели: ${parts.join('; ')}.`);
  }

  const mine = (userLevels || []).map(Number).filter((p) => Number.isFinite(p) && p > 0);
  if (mine.length) {
    const above = mine.filter((p) => p > last).sort((a, b) => a - b)[0];
    const below = mine.filter((p) => p <= last).sort((a, b) => b - a)[0];
    const parts = [];
    if (above != null) parts.push(`до ближайшего сверху ${fmt(above)} — ${pctAbs(above / last - 1)}`);
    if (below != null) parts.push(`до ближайшего снизу ${fmt(below)} — ${pctAbs(1 - below / last)}`);
    const crossed = mine.filter((p) => p >= lo[1] && p <= hi[1]); // цена за неделю проходила через уровень
    out.push(`Ваши уровни: ${parts.join(', ')}.${crossed.length ? ` За неделю цена доходила до ${crossed.length === 1 ? 'уровня' : 'уровней'} ${crossed.sort((a, b) => a - b).map(fmt).join(', ')}.` : ''}`);
  }

  return {
    tone: Math.abs(change) < 0.005 ? 'flat' : change > 0 ? 'up' : 'down',
    trend,
    facts: { change, change24, high: hi[1], low: lo[1], highT: hi[0], lowT: lo[0], position, dailyVol, volLabel, drawdown, rally, volumeRatio },
    levels: { support, resistance },
    paragraphs: out,
  };
}
