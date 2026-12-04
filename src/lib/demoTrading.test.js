import { describe, expect, it } from 'vitest';
import {
  cancelOrder, normalizeAccount, orderType, placeOrder, processBars, rollWeek, weekStart,
  accountState, checkStops, closePosition, createAccount, liquidationPrice, openPosition, positionPnl,
  quote, resetAccount, stats, tick, updateSettings,
} from './demoTrading.js';
import { fromBinanceTickers, fromKrakenTicker, withLive } from './livePrices.js';
import { pivotLevels, zigzag } from './indicators.js';

const acc0 = (o = {}) => createAccount({ name: 'Тест', start: 10000, leverage: 10, spread: 0, ...o }, 1);

describe('демо-счёт', () => {
  it('создаётся с проверкой параметров', () => {
    const a = acc0();
    expect(a).toMatchObject({ name: 'Тест', start: 10000, balance: 10000, leverage: 10, spread: 0, positions: [], history: [] });
    expect(() => acc0({ leverage: 7 })).toThrow(/плечо/i);
    expect(() => acc0({ spread: 5 })).toThrow(/Спред/);
    expect(() => acc0({ start: 0 })).toThrow(/баланс/);
  });

  it('спред: покупка по ask, продажа по bid', () => {
    expect(quote(100, 1)).toEqual({ bid: 99.5, ask: 100.5, mid: 100 });
    const a = acc0({ spread: 1 });
    const { acc, pos } = openPosition(a, { sym: 'BTC', side: 'buy', margin: 100, leverage: 10 }, { BTC: 100 });
    expect(pos.entry).toBe(100.5);
    // сразу после открытия — минус на весь спред: продать можно только по 99,5
    expect(positionPnl(pos, 100, 1)).toBeCloseTo(-(1 / 100.5) * 1000, 6);
    expect(accountState(acc, { BTC: 100 }).used).toBe(100);
  });

  it('плечо умножает результат', () => {
    const { acc, pos } = openPosition(acc0(), { sym: 'BTC', side: 'buy', margin: 100, leverage: 10 }, { BTC: 100 });
    expect(pos.qty).toBe(10);
    expect(positionPnl(pos, 101, 0)).toBeCloseTo(10); // +1% цены = +10% залога
    const short = openPosition(acc, { sym: 'ETH', side: 'sell', margin: 100, leverage: 5 }, { BTC: 100, ETH: 50 }).pos;
    expect(positionPnl(short, 45, 0)).toBeCloseTo(50); // цена −10% × 5 = +50%
  });

  it('не даёт плечо выше счёта и залог больше свободных средств', () => {
    const a = acc0({ start: 1000, leverage: 5 });
    expect(() => openPosition(a, { sym: 'BTC', side: 'buy', margin: 100, leverage: 10 }, { BTC: 100 })).toThrow(/до 5×/);
    expect(() => openPosition(a, { sym: 'BTC', side: 'buy', margin: 1001, leverage: 5 }, { BTC: 100 })).toThrow(/Не хватает/);
    expect(() => openPosition(a, { sym: 'BTC', side: 'buy', margin: 10, leverage: 5 }, {})).toThrow(/Нет цены/);
  });

  it('проверяет сторону стопов', () => {
    expect(checkStops('buy', 100, '95', '110')).toEqual({ sl: 95, tp: 110 });
    expect(checkStops('buy', 100, '105', '').error).toMatch(/ниже/);
    expect(checkStops('sell', 100, '95', '').error).toMatch(/выше/);
    expect(checkStops('sell', 100, '105', '90,5')).toEqual({ sl: 105, tp: 90.5 });
    expect(checkStops('buy', 100, '', '')).toEqual({ sl: null, tp: null });
  });

  it('закрытие переносит результат в баланс и историю', () => {
    const { acc, pos } = openPosition(acc0(), { sym: 'BTC', side: 'buy', margin: 100, leverage: 10 }, { BTC: 100 });
    const r = closePosition(acc, pos.id, { BTC: 110 }, 'manual', 5);
    expect(r.trade).toMatchObject({ exit: 110, pnl: 100, reason: 'manual', closedAt: 5 });
    expect(r.acc.balance).toBe(10100);
    expect(r.acc.positions).toEqual([]);
    expect(stats(r.acc)).toMatchObject({ trades: 1, wins: 1, winRate: 100, realized: 100 });
  });

  it('срабатывают стоп-лосс и тейк-профит', () => {
    let { acc } = openPosition(acc0(), { sym: 'BTC', side: 'buy', margin: 100, leverage: 10, sl: 95, tp: 120 }, { BTC: 100 });
    acc = openPosition(acc, { sym: 'ETH', side: 'sell', margin: 100, leverage: 10, tp: 40 }, { BTC: 100, ETH: 50 }).acc;
    expect(tick(acc, { BTC: 99, ETH: 49 }).events).toEqual([]);
    const r = tick(acc, { BTC: 94, ETH: 39 });
    expect(r.events.map((e) => [e.sym, e.reason])).toEqual([['BTC', 'sl'], ['ETH', 'tp']]);
    expect(r.acc.positions).toEqual([]);
    expect(r.acc.balance).toBeCloseTo(10000 - 60 + 220);
  });

  it('стоп-аут закрывает самую убыточную позицию при уровне маржи 50%', () => {
    let { acc } = openPosition(acc0({ start: 1000, leverage: 100 }), { sym: 'BTC', side: 'buy', margin: 500, leverage: 100 }, { BTC: 100 });
    acc = openPosition(acc, { sym: 'ETH', side: 'buy', margin: 100, leverage: 1 }, { BTC: 100, ETH: 10 }).acc;
    // залог 600, стоп-аут при средствах 300, то есть при минусе 700; позиция BTC — 500 монет: цена −1,4
    const liq = liquidationPrice(acc, acc.positions[0].id, { BTC: 100, ETH: 10 });
    expect(liq).toBeCloseTo(98.6, 6);
    expect(tick(acc, { BTC: 98.7, ETH: 10 }).events).toEqual([]);
    const r = tick(acc, { BTC: 98.5, ETH: 10 });
    expect(r.events.map((e) => [e.sym, e.reason])).toEqual([['BTC', 'stopout']]);
    expect(r.acc.positions.map((p) => p.sym)).toEqual(['ETH']);
    expect(r.acc.balance).toBeCloseTo(1000 - 750);
  });

  it('баланс не уходит в минус после стоп-аута', () => {
    const { acc } = openPosition(acc0({ start: 100, leverage: 100 }), { sym: 'BTC', side: 'buy', margin: 100, leverage: 100 }, { BTC: 100 });
    const r = tick(acc, { BTC: 50 }); // гэп: цена рухнула сразу на 50%
    expect(r.events[0].reason).toBe('stopout');
    expect(r.acc.balance).toBe(0);
  });

  it('без плеча стоп-аут — при падении цены вдвое', () => {
    const { acc, pos } = openPosition(acc0({ start: 100, leverage: 1 }), { sym: 'BTC', side: 'buy', margin: 100, leverage: 1 }, { BTC: 100 });
    expect(liquidationPrice(acc, pos.id, { BTC: 100 })).toBeCloseTo(50);
  });

  it('настройки и сброс', () => {
    const a = updateSettings(acc0(), { leverage: 50, spread: 0.5, name: 'Новый' });
    expect(a).toMatchObject({ leverage: 50, spread: 0.5, name: 'Новый' });
    expect(() => updateSettings(a, { spread: -1 })).toThrow();
    const { acc } = openPosition(a, { sym: 'BTC', side: 'buy', margin: 100, leverage: 10 }, { BTC: 100 });
    expect(resetAccount(acc)).toMatchObject({ balance: 10000, positions: [], history: [] });
  });
});

describe('заявки и свечи', () => {
  const bar = (t, o, h, l, c) => ({ t, o, h, l, c });

  it('тип заявки зависит от цены относительно рынка', () => {
    expect(orderType('buy', 90, 100, 0)).toBe('limit');
    expect(orderType('buy', 110, 100, 0)).toBe('stop');
    expect(orderType('sell', 110, 100, 0)).toBe('limit');
    expect(orderType('sell', 90, 100, 0)).toBe('stop');
    expect(orderType('buy', 100, 100, 0)).toBe(null);
  });

  it('лимитная покупка открывается, когда цена опустилась до неё, и не раньше начала заявки', () => {
    const { acc, order } = placeOrder(acc0(), { sym: 'BTC', side: 'buy', price: '95', margin: 100, leverage: 10, sl: '90' }, { BTC: 100 }, 60_000);
    expect(order).toMatchObject({ type: 'limit', price: 95, sl: 90 });
    // минута до заявки с минимумом 94 не считается
    expect(processBars(acc, { BTC: [bar(0, 100, 100, 94, 99)] }, 200_000).events).toEqual([]);
    const r = processBars(acc, { BTC: [bar(120_000, 99, 99, 94, 96)] }, 200_000);
    expect(r.events.map((e) => e.reason)).toEqual(['filled']);
    expect(r.acc.orders).toEqual([]);
    expect(r.acc.positions[0]).toMatchObject({ entry: 95, qty: 1000 / 95, sl: 90, fromOrder: order.id });
    // стоп той же минуты не трогаем: неизвестно, что было раньше
    expect(r.acc.positions).toHaveLength(1);
  });

  it('стоп-заявка на пробое исполняется по худшей цене при гэпе', () => {
    const { acc } = placeOrder(acc0(), { sym: 'BTC', side: 'buy', price: 105, margin: 100, leverage: 10 }, { BTC: 100 }, 0);
    const r = processBars(acc, { BTC: [bar(60_000, 107, 108, 106, 107)] }, 100_000);
    expect(r.acc.positions[0].entry).toBe(107);
  });

  it('стоп-лосс по минимуму свечи: срабатывает, даже если цена вернулась', () => {
    const { acc } = openPosition(acc0(), { sym: 'BTC', side: 'buy', margin: 100, leverage: 10, sl: 95, tp: 120 }, { BTC: 100 }, 1000);
    const r = processBars(acc, { BTC: [bar(60_000, 100, 101, 94, 100)] }, 100_000);
    expect(r.events[0]).toMatchObject({ reason: 'sl', exit: 95, pnl: -50 });
  });

  it('заявку без свободных средств отменяем', () => {
    let { acc } = placeOrder(acc0({ start: 200 }), { sym: 'BTC', side: 'buy', price: 95, margin: 150, leverage: 10 }, { BTC: 100 }, 0);
    acc = openPosition(acc, { sym: 'ETH', side: 'buy', margin: 150, leverage: 1 }, { BTC: 100, ETH: 10 }, 0).acc;
    const r = processBars(acc, { BTC: [bar(60_000, 96, 96, 94, 95)], ETH: [bar(60_000, 10, 10, 10, 10)] }, 100_000);
    expect(r.events.map((e) => e.reason)).toEqual(['nomargin']);
    expect(r.acc.orders).toEqual([]);
    expect(r.acc.events[0].type).toBe('cancelled');
  });

  it('проверяет заявку и снимает её', () => {
    expect(() => placeOrder(acc0(), { sym: 'BTC', side: 'buy', price: 95, margin: 100, leverage: 10, sl: 96 }, { BTC: 100 })).toThrow(/ниже цены заявки/);
    expect(() => placeOrder(acc0(), { sym: 'BTC', side: 'buy', price: 100, margin: 100, leverage: 10 }, { BTC: 100 })).toThrow(/по рынку/);
    const { acc, order } = placeOrder(acc0(), { sym: 'BTC', side: 'sell', price: 110, margin: 100, leverage: 10 }, { BTC: 100 });
    expect(cancelOrder(acc, order.id).orders).toEqual([]);
  });

  it('неделя: итог прошлой и новые средства на начало', () => {
    const mon = Date.UTC(2026, 10, 30); // понедельник
    expect(weekStart(mon + 3 * 86400000 + 5000)).toBe(mon);
    let acc = createAccount({ start: 1000, leverage: 10, spread: 0 }, mon + 1000);
    acc = { ...acc, balance: 1100, history: [{ pnl: 100, closedAt: mon + 5000 }] };
    expect(rollWeek(acc, {}, mon + 86400000)).toBe(acc);
    const next = rollWeek(acc, {}, mon + 8 * 86400000);
    expect(next.week).toEqual({ id: mon + 7 * 86400000, equity: 1100 });
    expect(next.lastWeek).toEqual({ id: mon, ret: expect.closeTo(0.1, 9), trades: 1 });
  });

  it('счёт из старой версии получает новые поля', () => {
    const a = normalizeAccount({ id: 'a', start: 100, balance: 120, positions: [], history: [] }, 0);
    expect(a).toMatchObject({ orders: [], events: [], week: { id: weekStart(0), equity: 120 }, nick: '', public: false });
  });
});

describe('ZigZag и пивоты', () => {
  const pts = (arr) => arr.map((p, i) => [i * 60000, p]);
  it('соединяет развороты больше порога и не замечает мелкие', () => {
    const z = zigzag(pts([100, 101, 105, 104, 106, 100, 101, 99, 103]), 3);
    expect(z.map((x) => [x.i, x.kind, x.confirmed])).toEqual([[0, 'lo', true], [4, 'hi', true], [7, 'lo', true], [8, 'hi', false]]);
    expect(zigzag(pts([100, 101, 100.5, 101]), 5)).toEqual([]);
  });
  it('пивоты по вчерашнему дню', () => {
    const day = Date.UTC(2026, 11, 3);
    const candles = Array.from({ length: 24 }, (_, h) => ({ t: day + h * 3600000, h: 110, l: 90, c: 100 }));
    expect(pivotLevels(candles, day + 86400000 + 5)).toEqual({ P: 100, R1: 110, S1: 90, R2: 120, S2: 80 });
    expect(pivotLevels(candles, day + 5)).toBe(null);
  });
});

describe('котировки', () => {
  it('разбирает Binance и Kraken', () => {
    expect(fromBinanceTickers([{ symbol: 'BTCUSDT', lastPrice: '100000.5', openPrice: '99000' }, { symbol: 'XUSDT', lastPrice: '0' }]))
      .toEqual({ BTC: { price: 100000.5, open: 99000 } });
    expect(fromKrakenTicker({ error: [], result: { XXBTZUSD: { c: ['95000.1', '1'], o: '94000' } } })).toEqual({ price: 95000.1, open: 94000 });
    expect(() => fromKrakenTicker({ error: ['EQuery:Unknown asset pair'] })).toThrow(/Unknown/);
  });

  it('живая цена двигает последнюю свечу или добавляет новую', () => {
    const pts = [[0, 1], [60000, 2]];
    expect(withLive(pts, 60000, 5, 100000)).toEqual([[0, 1], [60000, 5]]);
    expect(withLive(pts, 60000, 5, 130000)).toEqual([[60000, 2], [130000, 5]]);
  });
});
