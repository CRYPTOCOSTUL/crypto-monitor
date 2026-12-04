// indicators.js — индикаторы для графика монеты: скользящие средние, полосы Боллинджера, RSI, MACD,
// уровни Фибоначчи, максимум и минимум периода.
// Все функции берут массив цен и возвращают массив той же длины; там, где данных ещё мало
// (первые period точек), стоит null — линия на графике начинается позже.

const ok = (v) => v != null && Number.isFinite(v);

// Простая скользящая средняя
export function sma(values, period) {
  const out = new Array(values.length).fill(null);
  if (!(period >= 1)) return out;
  let sum = 0, count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!ok(v)) { sum = 0; count = 0; continue; }
    sum += v; count++;
    if (count > period) { sum -= values[i - period]; count = period; }
    if (count === period) out[i] = sum / period;
  }
  return out;
}

// Экспоненциальная скользящая средняя. Первое значение — SMA за period точек, дальше сглаживание 2/(n+1).
// Пропуски (null) в начале допускаются: отсчёт идёт с первой настоящей цены.
export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (!(period >= 1)) return out;
  const k = 2 / (period + 1);
  let start = values.findIndex(ok);
  if (start < 0) return out;
  let prev = null, sum = 0, count = 0;
  for (let i = start; i < values.length; i++) {
    const v = values[i];
    if (!ok(v)) continue;
    if (prev == null) {
      sum += v; count++;
      if (count === period) { prev = sum / period; out[i] = prev; }
      continue;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

// RSI по Уайлдеру: среднее повышение против среднего понижения за period шагов, шкала 0–100
export function rsi(values, period) {
  const out = new Array(values.length).fill(null);
  if (!(period >= 1) || values.length <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d > 0) gain += d; else loss -= d;
  }
  gain /= period; loss /= period;
  const val = () => (loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  out[period] = val();
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = val();
  }
  return out;
}

// Полосы Боллинджера: средняя ± mult стандартных отклонений за period точек
export function bollinger(values, period, mult) {
  const mid = sma(values, period);
  const upper = new Array(values.length).fill(null);
  const lower = new Array(values.length).fill(null);
  for (let i = 0; i < values.length; i++) {
    if (mid[i] == null) continue;
    let s = 0;
    for (let j = i - period + 1; j <= i; j++) s += (values[j] - mid[i]) ** 2;
    const sd = Math.sqrt(s / period);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
  }
  return { mid, upper, lower };
}

// MACD: разница быстрой и медленной EMA, сигнальная линия — EMA от неё, гистограмма — их разница
export function macd(values, fast, slow, signal) {
  const f = ema(values, fast), s = ema(values, slow);
  const line = values.map((_, i) => (f[i] != null && s[i] != null ? f[i] - s[i] : null));
  const sig = ema(line, signal);
  const hist = line.map((v, i) => (v != null && sig[i] != null ? v - sig[i] : null));
  return { line, signal: sig, hist };
}

// ---------- Фибоначчи ----------

export const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

// Уровни коррекции между двумя точками. Как в TradingView: 0 — во второй точке (конец движения),
// 1 — в первой (начало). Коррекция 61,8% — на 61,8% пути назад от конца к началу.
export function fibLevels(p1, p2) {
  return FIB_RATIOS.map((r) => ({ ratio: r, price: p2 + (p1 - p2) * r }));
}

// Автоматически: от минимума к максимуму периода (или наоборот), в том порядке, в каком они случились
export function autoFib(points) {
  const ex = extremes(points);
  if (!ex || ex.hi.p === ex.lo.p) return null;
  const [a, b] = ex.lo.t <= ex.hi.t ? [ex.lo, ex.hi] : [ex.hi, ex.lo];
  return { t1: a.t, p1: a.p, t2: b.t, p2: b.p, auto: true, levels: fibLevels(a.p, b.p) };
}

// Максимум и минимум цены за период
export function extremes(points) {
  if (!points?.length) return null;
  let hi = null, lo = null;
  for (const [t, p] of points) {
    if (!hi || p > hi.p) hi = { t, p };
    if (!lo || p < lo.p) lo = { t, p };
  }
  return { hi, lo };
}

// ---------- всё вместе для графика ----------

// Слова для зоны RSI (описание, не совет)
export function rsiZone(v, upper, lower) {
  if (v == null) return '';
  if (v >= upper) return 'перекупленность';
  if (v <= lower) return 'перепроданность';
  return 'нейтрально';
}

// ZigZag: соединяет развороты, после которых цена прошла не меньше dev процентов. Мелкие колебания пропускает.
// → [{ i, t, p, kind: 'hi'|'lo', confirmed }]. Последняя вершина не подтверждена: цена ещё может её обновить.
export function zigzag(points, dev) {
  const d = dev / 100;
  if (!points || points.length < 3 || !(d > 0)) return [];
  const out = [];
  let trend = 0;
  let hi = { i: 0, p: points[0][1] }, lo = { i: 0, p: points[0][1] }, cand = null;
  const at = (x, kind, confirmed) => ({ i: x.i, t: points[x.i][0], p: x.p, kind, confirmed });
  for (let i = 1; i < points.length; i++) {
    const p = points[i][1];
    if (trend === 0) {
      if (p > hi.p) hi = { i, p };
      if (p < lo.p) lo = { i, p };
      if (p >= lo.p * (1 + d) && lo.i < i) { out.push(at(lo, 'lo', true)); trend = 1; cand = { i, p }; }
      else if (p <= hi.p * (1 - d) && hi.i < i) { out.push(at(hi, 'hi', true)); trend = -1; cand = { i, p }; }
    } else if (trend === 1) {
      if (p > cand.p) cand = { i, p };
      else if (p <= cand.p * (1 - d)) { out.push(at(cand, 'hi', true)); trend = -1; cand = { i, p }; }
    } else {
      if (p < cand.p) cand = { i, p };
      else if (p >= cand.p * (1 + d)) { out.push(at(cand, 'lo', true)); trend = 1; cand = { i, p }; }
    }
  }
  if (cand) out.push(at(cand, trend === 1 ? 'hi' : 'lo', false));
  return out;
}

// Классические точки разворота по прошлому дню (UTC): P = (H + L + C) / 3, R1/S1, R2/S2.
// candles — [{ t, h, l, c }] часовые или мельче, нужен хотя бы один полный прошлый день.
export function pivotLevels(candles, now = Date.now()) {
  const day = 86400000;
  const today = Math.floor(now / day) * day;
  const prev = (candles || []).filter((k) => k.t >= today - day && k.t < today);
  if (prev.length < 12) return null;
  const H = Math.max(...prev.map((k) => k.h)), L = Math.min(...prev.map((k) => k.l)), C = prev[prev.length - 1].c;
  const P = (H + L + C) / 3;
  return { P, R1: 2 * P - L, S1: 2 * P - H, R2: P + (H - L), S2: P - (H - L) };
}

// points — [t, price][], tools — настройки из chartTools.js, fibManual — { t1, p1, t2, p2 } или null.
// Считает только включённые инструменты.
export function computeIndicators(points, tools, fibManual = null) {
  const close = points.map((p) => p[1]);
  const out = { ma: [], bb: null, rsi: null, macd: null, fib: null, extremes: null, zigzag: null };
  if (tools.ma.on) {
    tools.ma.lines.forEach((l, i) => {
      if (!l.on) return;
      const values = (l.type === 'ema' ? ema : sma)(close, l.period);
      out.ma.push({ key: `ma${i}`, color: i, label: `${l.type.toUpperCase()} ${l.period}`, period: l.period, values, empty: !values.some(ok) });
    });
  }
  if (tools.bb.on) {
    const b = bollinger(close, tools.bb.period, tools.bb.mult);
    out.bb = { ...b, label: `BB ${tools.bb.period}, ${String(tools.bb.mult).replace('.', ',')}`, empty: !b.mid.some(ok) };
  }
  if (tools.rsi.on) {
    const values = rsi(close, tools.rsi.period);
    out.rsi = { values, period: tools.rsi.period, upper: tools.rsi.upper, lower: tools.rsi.lower, label: `RSI ${tools.rsi.period}`, empty: !values.some(ok) };
  }
  if (tools.macd.on) {
    const { fast, slow, signal } = tools.macd;
    const m = macd(close, fast, slow, signal);
    out.macd = { ...m, label: `MACD ${fast} ${slow} ${signal}`, empty: !m.hist.some(ok) };
  }
  if (tools.fib.on) {
    if (tools.fib.mode === 'manual' && fibManual) out.fib = { ...fibManual, auto: false, levels: fibLevels(fibManual.p1, fibManual.p2) };
    else if (tools.fib.mode === 'auto') out.fib = autoFib(points);
  }
  if (tools.extremes.on) out.extremes = extremes(points);
  if (tools.zigzag?.on) { out.zigzag = zigzag(points, tools.zigzag.dev); out.zigzagDev = tools.zigzag.dev; }
  return out;
}
