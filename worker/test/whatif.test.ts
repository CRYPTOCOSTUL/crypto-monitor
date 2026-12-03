import { describe, it, expect } from 'vitest';
import { simulate, parseAmount, whatifMessage } from '../src/alerts/whatif';
import { handleMessage, type BotDeps } from '../src/alerts/bot';
import type { CheckResponse } from '../src/types';

const A = '0x55d398326f99059fF775485246999027B3197955';

function resp(over: any = {}, flags: any[] = [], level: any = 'low'): CheckResponse {
  return { chain: 'bsc', address: A, checkedAt: '', score: 5, level, flags, confidence: { known: 12, total: 12 }, categories: [],
    details: { liquidityUsd: 1_000_000, buyTax: 0, sellTax: 0, pairAgeHours: 1, holders: 5000, top10Percent: 10, ownerRenounced: true, verified: true,
      sources: { goplus: 'ok', dexscreener: 'ok', honeypot: 'ok' }, ...over } } as any;
}

describe('simulate', () => {
  it('глубокий пул без налогов: потеря — только комиссии и крохи проскальзывания', () => {
    const s = simulate(100, resp());
    expect(s.holdingUsd).toBeGreaterThan(99);
    expect(s.backUsd).toBeGreaterThan(99);
    expect(s.lossPct).toBeLessThan(1.5);
    expect(s.bigTrade).toBe(false);
  });
  it('налоги съедают деньги: 5% + 5% даёт потерю около 10%', () => {
    const s = simulate(100, resp({ buyTax: 5, sellTax: 5 }));
    expect(s.lossPct).toBeGreaterThan(9);
    expect(s.lossPct).toBeLessThan(12);
  });
  it('тонкий пул: сделка сильно двигает цену', () => {
    const s = simulate(1000, resp({ liquidityUsd: 5000 }));
    expect(s.bigTrade).toBe(true);
    expect(s.lossPct).toBeGreaterThan(25);
  });
  it('ловушка: вернётся 0', () => {
    const s = simulate(100, resp({}, [{ id: 'honeypot', severity: 'critical' }], 'high'));
    expect(s.cannotSell).toBe(true);
    expect(s.backUsd).toBe(0);
    expect(s.lossPct).toBe(100);
  });
  it('нет данных о пуле: считаются только налоги', () => {
    const s = simulate(100, resp({ liquidityUsd: null, buyTax: 10, sellTax: 10 }));
    expect(s.impactPct).toBeNull();
    expect(Math.round(s.backUsd)).toBe(81);
    expect(whatifMessage(resp({ liquidityUsd: null }), s, 'x')).toContain('Проскальзывание не посчитано');
  });
  it('безопасная сумма растёт с ликвидностью', () => {
    expect(simulate(100, resp({ liquidityUsd: 2_000_000 })).safeAmountUsd!).toBeGreaterThan(simulate(100, resp({ liquidityUsd: 200_000 })).safeAmountUsd!);
  });
});

describe('разбор суммы', () => {
  it('форматы', () => {
    expect(parseAmount('100')).toBe(100);
    expect(parseAmount('$250')).toBe(250);
    expect(parseAmount('50,5')).toBe(50.5);
    expect(parseAmount('1000$')).toBe(1000);
    expect(parseAmount(A)).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });
});

describe('бот: /whatif', () => {
  function deps(over: Partial<BotDeps> = {}) {
    const sent: string[] = [];
    const d: BotDeps = { store: {} as any, send: async (_c, t) => { sent.push(t); },
      detect: async () => [{ chain: 'bsc', liquidityUsd: 1 }] as any, check: async () => resp(), ...over };
    return { d, sent };
  }
  it('сумма и адрес в любом порядке', async () => {
    const a = deps(); await handleMessage('1', `/whatif 100 ${A}`, a.d);
    const b = deps(); await handleMessage('1', `/whatif ${A} $250`, b.d);
    expect(a.sent[0]).toContain('Что если вложить $100');
    expect(b.sent[0]).toContain('Что если вложить $250');
  });
  it('без суммы берёт $100; без адреса просит адрес', async () => {
    const a = deps(); await handleMessage('1', `/whatif ${A}`, a.d);
    expect(a.sent[0]).toContain('$100');
    const b = deps(); await handleMessage('1', '/whatif 100', b.d);
    expect(b.sent[0]).toContain('адрес токена');
  });
  it('слишком маленькая или большая сумма', async () => {
    const a = deps(); await handleMessage('1', `/whatif 0.5 ${A}`, a.d); await handleMessage('1', `/whatif 99999999 ${A}`, a.d);
    expect(a.sent[0]).toContain('Сумма должна быть');
    expect(a.sent[1]).toContain('Сумма должна быть');
  });
  it('данных мало — честный отказ', async () => {
    const a = deps({ check: async () => resp({}, [], 'unknown') });
    await handleMessage('1', `/whatif 100 ${A}`, a.d);
    expect(a.sent[0]).toContain('данных пока мало');
  });
});
