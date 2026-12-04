import { describe, expect, it } from 'vitest';
import {
  accountState, checkStops, closePosition, createAccount, liquidationPrice, openPosition, positionPnl,
  quote, resetAccount, stats, tick, updateSettings,
} from './demoTrading.js';
import { fromBinanceTickers, fromKrakenTicker, withLive } from './livePrices.js';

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
