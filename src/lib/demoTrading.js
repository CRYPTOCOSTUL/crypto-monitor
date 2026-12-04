// demoTrading.js — демо-счета и сделки с плечом. Деньги ненастоящие, сделки нигде не исполняются:
// всё считается в браузере по рыночной цене. Чистые функции без React и localStorage — их легко проверить тестами.
//
// Счёт: { id, name, start, balance, leverage, spread, createdAt, positions, orders, history, events, week, lastWeek, nick, public }
//   balance  — деньги на счёте без учёта открытых позиций (меняется только при закрытии)
//   leverage — наибольшее плечо счёта; в сделке можно выбрать меньше
//   spread   — спред в процентах от цены: покупаем по ask = цена + половина спреда, продаём по bid = цена − половина
// Позиция: { id, sym, side: 'buy'|'sell', qty, entry, margin, leverage, sl, tp, openedAt }
// Заявка: { id, sym, side, type: 'limit'|'stop', price, margin, leverage, sl, tp, createdAt } — откроется, когда цена дойдёт
//   limit — по цене лучше рынка (покупка дешевле, продажа дороже), stop — на пробое (покупка дороже, продажа дешевле)
// Сделка в истории: позиция + { exit, pnl, reason: 'manual'|'sl'|'tp'|'stopout', closedAt }
// Свечи (processBars): стопы и заявки проверяются по максимуму и минимуму каждой минуты — так они срабатывают,
// даже если цена дошла до уровня между обновлениями. Свеча учитывается, только если началась после открытия
// позиции или заявки: что было до сделки, на неё не влияет.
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
export const MAX_ORDERS = 20;
export const NICK_RE = /^[\p{L}\p{N} _.-]{2,24}$/u;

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
    orders: [],
    history: [],
    events: [],
    week: { id: weekStart(now), equity: round2(s) },
    lastWeek: null,
    nick: '',
    public: false,
  };
}

// Счёт из старой версии или из браузера: недостающие поля
export function normalizeAccount(a, now = Date.now()) {
  return {
    ...a,
    positions: Array.isArray(a.positions) ? a.positions : [],
    orders: Array.isArray(a.orders) ? a.orders : [],
    history: Array.isArray(a.history) ? a.history : [],
    events: Array.isArray(a.events) ? a.events : [],
    week: a.week && Number.isFinite(a.week.id) && a.week.equity > 0 ? a.week : { id: weekStart(now), equity: a.balance > 0 ? a.balance : a.start },
    lastWeek: a.lastWeek || null,
    nick: typeof a.nick === 'string' ? a.nick : '',
    public: !!a.public,
  };
}

export function updateSettings(acc, { name, leverage, spread, nick, public: pub }) {
  const next = { ...acc };
  if (nick !== undefined) {
    const n = String(nick).trim().replace(/\s+/g, ' ');
    if (n && !NICK_RE.test(n)) throw new Error('Ник — от 2 до 24 букв, цифр, пробелов, точек, дефисов');
    next.nick = n;
  }
  if (pub !== undefined) next.public = !!pub;
  if (next.public && !next.nick) throw new Error('Чтобы попасть в рейтинг, придумайте ник');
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

export const resetAccount = (acc, now = Date.now()) => ({
  ...acc, balance: acc.start, positions: [], orders: [], history: [], events: [],
  week: { id: weekStart(now), equity: acc.start },
});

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
  return closeAt(acc, posId, closePrice(p.side, mid, acc.spread), reason, now);
}

// Закрытие по готовой цене выхода (уже со спредом)
export function closeAt(acc, posId, exit, reason, now) {
  const p = acc.positions.find((x) => x.id === posId);
  if (!p) return { acc, trade: null };
  const pnl = round2((p.side === 'buy' ? exit - p.entry : p.entry - exit) * p.qty);
  const trade = { ...p, exit, pnl, reason, closedAt: now };
  return {
    acc: {
      ...acc,
      balance: round2(acc.balance + pnl),
      positions: acc.positions.filter((x) => x.id !== posId),
      history: [trade, ...(acc.history || [])].slice(0, 200),
      events: pushEvents(acc.events, [{ type: 'close', ...trade, t: now }]),
    },
    trade,
  };
}

const pushEvents = (list, add) => [...add, ...(list || [])].slice(0, 30);

// ---------- отложенные заявки ----------

// Тип заявки по цене: покупка ниже рынка — лимитная, выше — на пробое; у продажи наоборот
export function orderType(side, price, mid, spread) {
  const q = quote(mid, spread);
  const ref = side === 'buy' ? q.ask : q.bid;
  if (!isPos(price) || Math.abs(price / ref - 1) < 1e-9) return null;
  if (side === 'buy') return price < ref ? 'limit' : 'stop';
  return price > ref ? 'limit' : 'stop';
}

export function placeOrder(acc, order, prices, now = Date.now()) {
  const { sym, side } = order;
  const mid = prices[sym];
  const price = Number(String(order.price ?? '').replace(',', '.').replace(/\s/g, ''));
  const margin = Number(order.margin), lev = Number(order.leverage);
  if (!instrumentFor(sym)) throw new Error('Неизвестный инструмент');
  if (side !== 'buy' && side !== 'sell') throw new Error('Выберите «Купить» или «Продать»');
  if (!isPos(mid)) throw new Error('Нет цены — подождите, пока загрузятся котировки');
  if (!isPos(price)) throw new Error('Укажите цену заявки');
  if (price > mid * 10 || price < mid / 10) throw new Error('Цена заявки слишком далеко от рынка');
  if (!LEVERAGES.includes(lev) || lev > acc.leverage) throw new Error(`Плечо на этом счёте — до ${acc.leverage}×`);
  if (!isPos(margin) || margin < MIN_MARGIN) throw new Error(`Залог — от $${MIN_MARGIN}`);
  if (margin > accountState(acc, prices).free + 1e-9) throw new Error('Не хватает свободных средств для такого залога');
  if ((acc.orders || []).length >= MAX_ORDERS) throw new Error(`Можно держать до ${MAX_ORDERS} заявок`);
  const type = orderType(side, price, mid, acc.spread);
  if (!type) throw new Error('Цена совпадает с рыночной — откройте сделку «по рынку»');
  const stops = checkStops(side, price, order.sl, order.tp);
  if (stops.error) throw new Error(stops.error.replace('текущей цены', 'цены заявки'));
  const o = { id: newId('o'), sym, side, type, price, margin: round2(margin), leverage: lev, sl: stops.sl, tp: stops.tp, createdAt: now };
  return { acc: { ...acc, orders: [...(acc.orders || []), o] }, order: o };
}

export function cancelOrder(acc, orderId) {
  return { ...acc, orders: (acc.orders || []).filter((o) => o.id !== orderId) };
}

// ---------- проверка по свечам ----------

// bars: { BTC: [{ t, o, h, l, c }] } по возрастанию времени. Возвращает новый счёт и события.
export function processBars(acc0, bars, now = Date.now()) {
  let a = acc0;
  const events = [];
  const times = [...new Set(Object.values(bars).flatMap((list) => list.map((b) => b.t)))].sort((x, y) => x - y);
  const last = {};
  for (const t of times) {
    const step = {};
    for (const [sym, list] of Object.entries(bars)) {
      const b = list.find((x) => x.t === t);
      if (b && isPos(b.l) && isPos(b.h)) { step[sym] = b; last[sym] = b; }
    }
    a = applyStep(a, step, last, events, Math.min(now, t));
  }
  if (a.balance < 0 && !a.positions.length) a = { ...a, balance: 0 };
  return { acc: a, events };
}

function sides(b, spread) {
  const h = (Number(spread) || 0) / 200;
  return {
    ask: { o: b.o * (1 + h), h: b.h * (1 + h), l: b.l * (1 + h), c: b.c * (1 + h) },
    bid: { o: b.o * (1 - h), h: b.h * (1 - h), l: b.l * (1 - h), c: b.c * (1 - h) },
  };
}

function applyStep(acc, step, last, events, t) {
  let a = acc;
  const closes = Object.fromEntries(Object.entries(last).map(([k, b]) => [k, b.c]));

  // 1. заявки
  for (const o of a.orders || []) {
    const b = step[o.sym];
    if (!b || b.t < o.createdAt) continue;
    const { ask, bid } = sides(b, a.spread);
    let fill = null;
    if (o.side === 'buy' && o.type === 'limit' && ask.l <= o.price) fill = Math.min(o.price, ask.o);
    if (o.side === 'buy' && o.type === 'stop' && ask.h >= o.price) fill = Math.max(o.price, ask.o);
    if (o.side === 'sell' && o.type === 'limit' && bid.h >= o.price) fill = Math.max(o.price, bid.o);
    if (o.side === 'sell' && o.type === 'stop' && bid.l <= o.price) fill = Math.min(o.price, bid.o);
    if (fill === null) continue;
    a = { ...a, orders: a.orders.filter((x) => x.id !== o.id) };
    if (o.margin > accountState(a, closes).free + 1e-9) {
      const ev = { type: 'cancelled', reason: 'nomargin', id: o.id, sym: o.sym, side: o.side, price: o.price, pnl: 0, t };
      events.push(ev);
      a = { ...a, events: pushEvents(a.events, [ev]) };
      continue;
    }
    const pos = {
      id: newId('p'), sym: o.sym, side: o.side, qty: (o.margin * o.leverage) / fill, entry: fill, margin: o.margin,
      leverage: o.leverage, sl: o.sl, tp: o.tp, openedAt: t + 1, fromOrder: o.id,
    };
    const ev = { type: 'filled', reason: 'filled', id: o.id, sym: o.sym, side: o.side, price: fill, leverage: o.leverage, pnl: 0, t };
    events.push(ev);
    a = { ...a, positions: [...a.positions, pos], events: pushEvents(a.events, [ev]) };
  }

  // 2. стоп-лосс и тейк-профит (при одной свече с обоими уровнями считаем, что первым сработал стоп)
  for (const p of a.positions) {
    const b = step[p.sym];
    if (!b || b.t < p.openedAt) continue;
    const { ask, bid } = sides(b, a.spread);
    let fill = null, reason = null;
    if (p.side === 'buy') {
      if (p.sl != null && bid.l <= p.sl) { fill = Math.min(p.sl, bid.o); reason = 'sl'; }
      else if (p.tp != null && bid.h >= p.tp) { fill = Math.max(p.tp, bid.o); reason = 'tp'; }
    } else {
      if (p.sl != null && ask.h >= p.sl) { fill = Math.max(p.sl, ask.o); reason = 'sl'; }
      else if (p.tp != null && ask.l <= p.tp) { fill = Math.min(p.tp, ask.o); reason = 'tp'; }
    }
    if (fill !== null) {
      const r = closeAt(a, p.id, fill, reason, t);
      a = r.acc;
      events.push(r.trade);
    }
  }

  // 3. стоп-аут по худшей цене минуты
  const exitOf = (p) => {
    const b = step[p.sym];
    if (b && b.t >= p.openedAt) {
      const { ask, bid } = sides(b, a.spread);
      return p.side === 'buy' ? bid.l : ask.h;
    }
    return last[p.sym] ? closePrice(p.side, last[p.sym].c, a.spread) : p.entry;
  };
  const pnlAt = (p) => (p.side === 'buy' ? exitOf(p) - p.entry : p.entry - exitOf(p)) * p.qty;
  for (;;) {
    if (!a.positions.length) break;
    const used = a.positions.reduce((s, p) => s + p.margin, 0);
    const equity = a.balance + a.positions.reduce((s, p) => s + pnlAt(p), 0);
    if ((equity / used) * 100 > STOP_OUT) break;
    const worst = a.positions.reduce((w, p) => (pnlAt(p) < pnlAt(w) ? p : w));
    const r = closeAt(a, worst.id, exitOf(worst), 'stopout', t);
    a = r.acc;
    events.push(r.trade);
  }
  return a;
}

// ---------- неделя для рейтинга ----------

// Начало недели (понедельник 00:00 UTC)
export function weekStart(t) {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
}

// Новая неделя: запоминаем итог прошлой и средства на её начало
export function rollWeek(acc, prices, now = Date.now()) {
  const id = weekStart(now);
  if (acc.week && acc.week.id === id) return acc;
  const equity = accountState(acc, prices).equity;
  const lastWeek = acc.week
    ? { id: acc.week.id, ret: acc.week.equity > 0 ? equity / acc.week.equity - 1 : 0, trades: weekTrades(acc, acc.week.id) }
    : acc.lastWeek || null;
  return { ...acc, week: { id, equity: round2(equity) }, lastWeek };
}

export const weekTrades = (acc, from) => (acc.history || []).filter((t) => t.closedAt >= from && t.closedAt < from + 7 * 86400000).length;

// Проверка по текущей цене: стопы, цели, заявки и стоп-аут. Возвращает новый счёт и закрытые сделки.
export function tick(acc, prices, now = Date.now()) {
  const bars = {};
  for (const [sym, m] of Object.entries(prices)) if (isPos(m)) bars[sym] = [{ t: now, o: m, h: m, l: m, c: m }];
  return processBars(acc, bars, now);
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

export const REASONS = {
  manual: 'закрыта вручную', sl: 'стоп-лосс', tp: 'тейк-профит', stopout: 'стоп-аут',
  filled: 'заявка исполнена', nomargin: 'заявка отменена: не хватило средств',
};
export const ORDER_TYPES = {
  'buy-limit': 'покупка по лимиту', 'buy-stop': 'покупка на пробое',
  'sell-limit': 'продажа по лимиту', 'sell-stop': 'продажа на пробое',
};
