// chartTools.js — настройки инструментов анализа графика (общие для всех монет) и ручная сетка Фибоначчи
// (своя для каждой монеты и валюты). Всё хранится в localStorage.
//
// Значения по умолчанию — классические, с которыми индикаторы обычно и смотрят:
//   EMA 20 и SMA 50 (короткий и средний тренд), SMA 200 — выключена, для длинных периодов;
//   Боллинджер 20 / 2σ; RSI 14 с границами 70 и 30; MACD 12 / 26 / 9.

const KEY = 'cm_chart_tools';
const FIB_KEY = 'cm_fib';

export const DEFAULT_TOOLS = {
  ma: { on: false, lines: [{ on: true, type: 'ema', period: 20 }, { on: true, type: 'sma', period: 50 }, { on: false, type: 'sma', period: 200 }] },
  bb: { on: false, period: 20, mult: 2 },
  rsi: { on: false, period: 14, upper: 70, lower: 30 },
  macd: { on: false, fast: 12, slow: 26, signal: 9 },
  fib: { on: false, mode: 'auto' }, // auto — по максимуму и минимуму периода, manual — по двум точкам
  sr: { on: true },                 // поддержка и сопротивление из разбора за 7 дней
  extremes: { on: false },          // максимум и минимум периода
  zigzag: { on: false, dev: 2 },    // развороты от 2%: на часовом графике отсекает шум, на годовом лучше 10%
  pivots: { on: false },            // точки разворота прошлого дня (только в торговом терминале)
};

// Допустимые значения параметров: [мин, макс, шаг]
export const LIMITS = {
  period: [2, 300, 1],
  mult: [0.5, 5, 0.5],
  upper: [51, 95, 1],
  lower: [5, 49, 1],
  fast: [2, 100, 1],
  slow: [3, 300, 1],
  signal: [2, 100, 1],
  dev: [0.1, 30, 0.1],
};

const clone = (o) => JSON.parse(JSON.stringify(o));

export function clampParam(kind, v, fallback) {
  const [min, max, step] = LIMITS[kind];
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  const r = Math.round(n / step) * step;
  return Number(Math.min(max, Math.max(min, r)).toFixed(2));
}

// Приводит что угодно из хранилища к правильной форме, недостающее берёт из умолчаний
export function normalizeTools(raw) {
  const d = clone(DEFAULT_TOOLS);
  if (!raw || typeof raw !== 'object') return d;
  const on = (x, def) => (typeof x === 'boolean' ? x : def);
  const t = d;
  t.ma.on = on(raw.ma?.on, t.ma.on);
  if (Array.isArray(raw.ma?.lines)) {
    t.ma.lines = t.ma.lines.map((def, i) => {
      const l = raw.ma.lines[i] || {};
      return { on: on(l.on, def.on), type: l.type === 'ema' || l.type === 'sma' ? l.type : def.type, period: clampParam('period', l.period, def.period) };
    });
  }
  t.bb = { on: on(raw.bb?.on, t.bb.on), period: clampParam('period', raw.bb?.period, t.bb.period), mult: clampParam('mult', raw.bb?.mult, t.bb.mult) };
  t.rsi = {
    on: on(raw.rsi?.on, t.rsi.on),
    period: clampParam('period', raw.rsi?.period, t.rsi.period),
    upper: clampParam('upper', raw.rsi?.upper, t.rsi.upper),
    lower: clampParam('lower', raw.rsi?.lower, t.rsi.lower),
  };
  const fast = clampParam('fast', raw.macd?.fast, t.macd.fast);
  let slow = clampParam('slow', raw.macd?.slow, t.macd.slow);
  if (slow <= fast) slow = Math.min(LIMITS.slow[1], fast + 1); // медленная всегда длиннее быстрой
  t.macd = { on: on(raw.macd?.on, t.macd.on), fast, slow, signal: clampParam('signal', raw.macd?.signal, t.macd.signal) };
  t.fib = { on: on(raw.fib?.on, t.fib.on), mode: raw.fib?.mode === 'manual' ? 'manual' : 'auto' };
  t.sr = { on: on(raw.sr?.on, t.sr.on) };
  t.extremes = { on: on(raw.extremes?.on, t.extremes.on) };
  t.zigzag = { on: on(raw.zigzag?.on, t.zigzag.on), dev: clampParam('dev', raw.zigzag?.dev, t.zigzag.dev) };
  t.pivots = { on: on(raw.pivots?.on, t.pivots.on) };
  return t;
}

export function loadTools() {
  try { return normalizeTools(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { return clone(DEFAULT_TOOLS); }
}
export function saveTools(tools) {
  try { localStorage.setItem(KEY, JSON.stringify(tools)); } catch { /* не страшно */ }
}

// Сколько инструментов включено (для значка на кнопке). Поддержка/сопротивление включены по умолчанию — не считаем.
export function activeCount(t) {
  return [t.ma.on && t.ma.lines.some((l) => l.on), t.bb.on, t.rsi.on, t.macd.on, t.fib.on, t.extremes.on, t.zigzag?.on, t.pivots?.on].filter(Boolean).length;
}

// ---------- ручная сетка Фибоначчи: { t1, p1, t2, p2 } ----------

const slot = (coinId, cur) => `${coinId}:${cur}`;
function readFib() {
  try { const v = JSON.parse(localStorage.getItem(FIB_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
export function loadFib(coinId, cur) {
  const f = readFib()[slot(coinId, cur)];
  return f && [f.t1, f.p1, f.t2, f.p2].every(Number.isFinite) && f.p1 > 0 && f.p2 > 0 && f.p1 !== f.p2 ? f : null;
}
export function saveFib(coinId, cur, fib) {
  const all = readFib();
  if (fib) all[slot(coinId, cur)] = { t1: fib.t1, p1: fib.p1, t2: fib.t2, p2: fib.p2 };
  else delete all[slot(coinId, cur)];
  try { localStorage.setItem(FIB_KEY, JSON.stringify(all)); } catch { /* не страшно */ }
}
