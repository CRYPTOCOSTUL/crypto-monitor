// demoTrading.js — демо-счета и сделки с плечом. Деньги ненастоящие, сделки нигде не исполняются:
// всё считается в браузере по рыночной цене. Чистые функции без React и localStorage — их легко проверить тестами.
//
// Счёт: { id, name, start, balance, leverage, spread, createdAt, positions: Position[], history: Trade[] }
//   balance  — деньги на счёте без учёта открытых позиций (меняется только при закрытии)
//   leverage — наибольшее плечо счёта; в сделке можно выбрать меньше
//   spread   — спред в процентах от цены: покупаем по ask = цена + половина спреда, продаём по bid = цена − половина
// Позиция: { id, sym, side: 'buy'|'sell', qty, entry, margin, leverage, sl, tp, openedAt }
// Сделка в истории: позиция + { exit, pnl, reason: 'manual'|'sl'|'tp'|'stopout', closedAt }
//
// Плечо: залог $100 с плечом 10× — позиция на $1000. Цена сдвинулась на 1% — результат ±$10, то есть ±10% залога.
// Стоп-аут: если средства (баланс + текущий результат) падают до половины залога всех позиций, закрываем
// самую убыточную позицию, пока уровень маржи не поднимется выше 50%.

export const INSTRUMENTS = [
  { sym: 'BTC', name: 'Bitcoin' },
  { sym: 'ETH', name: 'Ethereum' },
  { sym: 'SOL', name: 'Solana' },
  { sym: 'BNB', name: 'BNB' },
  { sym: 'XRP', name: 'XRP' },
  { sym: 'DOGE', name: 'Dogecoin' },
  { sym: 'ADA', name: 'Cardano' },
  { sym: 'TRX', name: 'TRON' },
  { sym: 'TON', name: 'Toncoin' },
  { sym: 'AVAX', name: 'Avalanche' },
  { sym: 'LINK', name: 'Chainlink' },
  { sym: 'DOT', name: 'Polkadot' },
  { sym: 'LTC', name: 'Litecoin' },
  { sym: 'SUI', name: 'Sui' },
];
export const instrumentFor = (sym) => INSTRUMENTS.find((i) => i.sym === String(sym || '').toUpperCase()) || null;

export const LEVERAGES = [1, 2, 3, 5, 10, 20, 50, 100];
export const START_BALANCES = [1000, 10000, 100000];
export const SPREAD_PRESETS = [
  { v: 0, label: 'Без спреда', hint: 'идеальный рынок — так не бывает, зато видно чистый результат' },
  { v: 0.02, label: 'Как на бирже', hint: 'узкий спред крупной биржи на BTC и ETH' },
  { v: 0.1, label: 'Как у брокера', hint: 'типичный спред брокера на криптовалюты' },
  { v: 0.5, label: 'Широкий', hint: 'мелкие монеты и неспокойный рынок' },
];
export const SPREAD_MAX = 2;      // %
export const STOP_OUT = 50;       // % уровня маржи
export const MIN_MARGIN = 1;      // $ — меньше сделку не открываем
export const MAX_ACCOUNTS = 5;

const round2 = (v) => Math.round(v * 100) / 100;
const isPos = (v) => Number.isFinite(v) && v > 0;
let seq = 0;
export const newId = (prefix) => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ---------- цена с учётом спреда ----------

export function quote(mid, spread) {
  const h = (mid * (Number(spread) || 0)) / 200;
  return { bid: mid - h, ask: mid + h, mid };
}
// Цена, по которой открывается позиция, и цена, по которой она сейчас закрылась бы
export const openPrice = (side, mid, spread) => (side === 'buy' ? quote(mid, spread).ask : quote(mid, spread).bid);
export const closePrice = (side, mid, spread) => (side === 'buy' ? quote(mid, spread).bid : quote(mid, spread).ask);

export function positionPnl(p, mid, spread) {
  if (!isPos(mid)) return 0;
  const exit = closePrice(p.side, mid, spread);
  return (p.side === 'buy' ? exit - p.entry : p.entry - exit) * p.qty;
}

// ---------- счёт ----------

export function createAccount({ name, start, leverage, spread }, now = Date.now()) {
  const s = Number(start);
  if (!isPos(s) || s > 10_000_000) throw new Error('Начальный баланс — от $1 до $10 000 000');
  if (!LEVERAGES.includes(Number(leverage))) throw new Error('Выберите плечо из списка');
  const sp = Number(spread);
  if (!Number.isFinite(sp) || sp < 0 || sp > SPREAD_MAX) throw new Error(`Спред — от 0 до ${SPREAD_MAX}%`);
  return {
    id: newId('a'),
    name: String(name || '').trim().slice(0, 40) || 'Демо-счёт',
    start: round2(s),
    balance: round2(s),
    leverage: Number(leverage),
    spread: sp,
    createdAt: now,
    positions: [],
    history: [],
  };
}

export function updateSettings(acc, { name, leverage, spread }) {
  const next = { ...acc };
  if (name !== undefined) next.name = String(name).trim().slice(0, 40) || acc.name;
  if (leverage !== undefined) {
    if (!LEVERAGES.includes(Number(leverage))) throw new Error('Выберите плечо из списка');
    // плечо открытых позиций не меняем: оно действует для новых сделок
    next.leverage = Number(leverage);
  }
  if (spread !== undefined) {
    const sp = Number(spread);
    if (!Number.isFinite(sp) || sp < 0 || sp > SPREAD_MAX) throw new Error(`Спред — от 0 до ${SPREAD_MAX}%`);
    next.spread = sp;
  }
  return next;
}

export const resetAccount = (acc) => ({ ...acc, balance: acc.start, positions: [], history: [] });

// prices: { BTC: число } — средняя рыночная цена. Позиции без цены считаем по цене входа (результат 0).
export function accountState(acc, prices) {
  let pnl = 0, used = 0;
  for (const p of acc.positions) {
    used += p.margin;
    pnl += positionPnl(p, prices[p.sym], acc.spread);
  }
  const equity = acc.balance + pnl;
  return {
    pnl,
    used,
    equity,
    free: equity - used,
    level: used > 0 ? (equity / used) * 100 : null,
  };
}

// Сделка: margin — сколько своих денег ставим в залог, плечо умножает размер позиции.
export function orderPreview(acc, { sym, side, margin, leverage }, mid) {
  const m = Number(margin), lev = Number(leverage);
  if (!isPos(mid)) return null;
  const price = openPrice(side, mid, acc.spread);
  const notional = m * lev;
  return { price, notional, qty: notional / price, spreadCost: (notional * acc.spread) / 100 };
}

export function openPosition(acc, order, prices, now = Date.now()) {
  const { sym, side, sl, tp } = order;
  const mid = prices[sym];
  const margin = Number(order.margin), lev = Number(order.leverage);
  if (!instrumentFor(sym)) throw new Error('Неизвестный инструмент');
  if (side !== 'buy' && side !== 'sell') throw new Error('Выберите «Купить» или «Продать»');
  if (!isPos(mid)) throw new Error('Нет цены — подождите, пока загрузятся котировки');
  if (!LEVERAGES.includes(lev) || lev > acc.leverage) throw new Error(`Плечо на этом счёте — до ${acc.leverage}×`);
  if (!isPos(margin) || margin < MIN_MARGIN) throw new Error(`Залог — от $${MIN_MARGIN}`);
  const st = accountState(acc, prices);
  if (margin > st.free + 1e-9) throw new Error(`Не хватает свободных средств: доступно ${round2(Math.max(0, st.free))} $`);
  const { price, qty } = orderPreview(acc, { sym, side, margin, leverage: lev }, mid);
  const stops = checkStops(side, mid, sl, tp);
  if (stops.error) throw new Error(stops.error);
  const pos = {
    id: newId('p'), sym, side, qty, entry: price, margin: round2(margin), leverage: lev,
    sl: stops.sl, tp: stops.tp, openedAt: now,
  };
  return { acc: { ...acc, positions: [...acc.positions, pos] }, pos };
}

// Стоп-лосс и тейк-профит: пустое поле — без стопа. Для покупки стоп ниже цены, цель выше; для продажи наоборот.
export function checkStops(side, mid, sl, tp) {
  const num = (v) => (v === '' || v == null ? null : Number(String(v).replace(',', '.').replace(/\s/g, '')));
  const s = num(sl), t = num(tp);
  if (s !== null && !isPos(s)) return { error: 'Стоп-лосс — положительное число' };
  if (t !== null && !isPos(t)) return { error: 'Тейк-профит — положительное число' };
  if (side === 'buy') {
    if (s !== null && s >= mid) return { error: 'При покупке стоп-лосс ставят ниже текущей цены' };
    if (t !== null && t <= mid) return { error: 'При покупке тейк-профит ставят выше текущей цены' };
  } else {
    if (s !== null && s <= mid) return { error: 'При продаже стоп-лосс ставят выше текущей цены' };
    if (t !== null && t >= mid) return { error: 'При продаже тейк-профит ставят ниже текущей цены' };
  }
  return { sl: s, tp: t };
}

export function setStops(acc, posId, { sl, tp }, prices) {
  const p = acc.positions.find((x) => x.id === posId);
  if (!p) throw new Error('Позиция уже закрыта');
  const mid = prices[p.sym];
  if (!isPos(mid)) throw new Error('Нет цены — подождите, пока загрузятся котировки');
  const stops = checkStops(p.side, mid, sl, tp);
  if (stops.error) throw new Error(stops.error);
  return { ...acc, positions: acc.positions.map((x) => (x.id === posId ? { ...x, sl: stops.sl, tp: stops.tp } : x)) };
}

export function closePosition(acc, posId, prices, reason = 'manual', now = Date.now()) {
  const p = acc.positions.find((x) => x.id === posId);
  if (!p) return { acc, trade: null };
  const mid = prices[p.sym];
  if (!isPos(mid)) throw new Error('Нет цены — подождите, пока загрузятся котировки');
  const exit = closePrice(p.side, mid, acc.spread);
  const pnl = round2(positionPnl(p, mid, acc.spread));
  const trade = { ...p, exit, pnl, reason, closedAt: now };
  return {
    acc: {
      ...acc,
      balance: round2(acc.balance + pnl),
      positions: acc.positions.filter((x) => x.id !== posId),
      history: [trade, ...acc.history].slice(0, 200),
    },
    trade,
  };
}

// Проверка на каждом обновлении цены: стопы, цели и стоп-аут. Возвращает новый счёт и закрытые сделки.
export function tick(acc, prices, now = Date.now()) {
  let a = acc;
  const events = [];
  for (const p of acc.positions) {
    const mid = prices[p.sym];
    if (!isPos(mid)) continue;
    const exit = closePrice(p.side, mid, a.spread);
    const long = p.side === 'buy';
    let reason = null;
    if (p.sl != null && (long ? exit <= p.sl : exit >= p.sl)) reason = 'sl';
    else if (p.tp != null && (long ? exit >= p.tp : exit <= p.tp)) reason = 'tp';
    if (reason) {
      const r = closePosition(a, p.id, prices, reason, now);
      a = r.acc;
      events.push(r.trade);
    }
  }
  // стоп-аут: закрываем самую убыточную позицию с ценой, пока уровень маржи не выше порога
  for (;;) {
    const st = accountState(a, prices);
    if (st.level === null || st.level > STOP_OUT) break;
    const priced = a.positions.filter((p) => isPos(prices[p.sym]));
    if (!priced.length) break;
    const worst = priced.reduce((w, p) => (positionPnl(p, prices[p.sym], a.spread) < positionPnl(w, prices[w.sym], a.spread) ? p : w));
    const r = closePosition(a, worst.id, prices, 'stopout', now);
    a = r.acc;
    events.push(r.trade);
  }
  // если всё ушло в минус больше баланса — баланс не бывает отрицательным (как защита от отрицательного баланса у брокеров)
  if (a.balance < 0 && !a.positions.length) a = { ...a, balance: 0 };
  return { acc: a, events };
}

// Цена, при которой стоп-аут закроет эту позицию (если остальные позиции не изменятся). null — не дойдёт.
export function liquidationPrice(acc, posId, prices) {
  const p = acc.positions.find((x) => x.id === posId);
  if (!p) return null;
  const st = accountState(acc, prices);
  const own = positionPnl(p, prices[p.sym], acc.spread);
  const others = st.equity - own; // средства без этой позиции
  const target = (STOP_OUT / 100) * st.used;
  const dir = p.side === 'buy' ? 1 : -1;
  const f = 1 + (dir === 1 ? -1 : 1) * ((acc.spread || 0) / 200); // closePrice = f × mid
  // others + dir × qty × (f × P − entry) = target
  const P = (p.entry + (target - others) / (dir * p.qty)) / f;
  return isPos(P) ? P : null;
}

export function stats(acc) {
  const h = acc.history;
  const wins = h.filter((t) => t.pnl > 0).length;
  const realized = h.reduce((s, t) => s + t.pnl, 0);
  return {
    trades: h.length,
    wins,
    winRate: h.length ? (wins / h.length) * 100 : null,
    realized: round2(realized),
    best: h.length ? Math.max(...h.map((t) => t.pnl)) : null,
    worst: h.length ? Math.min(...h.map((t) => t.pnl)) : null,
  };
}

export const REASONS = { manual: 'закрыта вручную', sl: 'стоп-лосс', tp: 'тейк-профит', stopout: 'стоп-аут' };
