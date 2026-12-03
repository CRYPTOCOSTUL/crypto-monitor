import { describe, it, expect, vi } from 'vitest';
import { getReportCount, getTop, getWhatIf } from './extra.js';
import { compareWinner, categoryRows } from './compare.js';
import { parseAmount, whatifView } from './whatifFormat.js';

const ok = (body) => vi.fn(async () => ({ ok: true, status: 200, json: async () => body }));

describe('extra', () => {
  it('getTop и getWhatIf ходят в воркер с нужными параметрами', async () => {
    const f = ok({ entries: [] });
    globalThis.fetch = f;
    await getTop({ baseUrl: 'https://w.example' });
    expect(f.mock.calls[0][0]).toBe('https://w.example/top?');
    await getWhatIf('bsc', '0xabc', 100, { baseUrl: 'https://w.example' });
    expect(f.mock.calls[1][0]).toContain('/whatif?chain=bsc&address=0xabc&amount=100');
  });
  it('счётчик жалоб: число, а при ошибке или без адреса сервиса 0', async () => {
    globalThis.fetch = ok({ count: 3 });
    expect(await getReportCount('bsc', '0x1', { baseUrl: 'https://w.example' })).toBe(3);
    globalThis.fetch = vi.fn(async () => { throw new Error('offline'); });
    expect(await getReportCount('bsc', '0x1', { baseUrl: 'https://w.example' })).toBe(0);
    expect(await getReportCount('bsc', '0x1', { baseUrl: '' })).toBe(0);
  });
});

describe('сравнение', () => {
  const r = (score, level = 'low', categories = []) => ({ score, level, categories });
  it('у кого ниже оценка; разница меньше 5 — одинаково; нет данных — null', () => {
    expect(compareWinner(r(10), r(40))).toBe('a');
    expect(compareWinner(r(60, 'high'), r(30, 'medium'))).toBe('b');
    expect(compareWinner(r(10), r(12))).toBe('tie');
    expect(compareWinner(r(10), r(0, 'unknown'))).toBe(null);
  });
  it('категории только общие', () => {
    const rows = categoryRows(r(1, 'low', [{ id: 'x', title: 'X' }, { id: 'y', title: 'Y' }]), r(1, 'low', [{ id: 'y', title: 'Y' }]));
    expect(rows.map((x) => x.id)).toEqual(['y']);
  });
});

describe('что если', () => {
  it('разбор суммы', () => {
    expect(parseAmount('$1 000,5')).toBe(1000.5);
    expect(parseAmount('abc')).toBe(null);
  });
  it('ловушка: продать нельзя; обычный токен: цифры и предупреждения', () => {
    const base = { amount: 100, buyTax: 0, sellTax: 0, liquidityUsd: 50000, impactPct: 0.4, holdingUsd: 99, backUsd: 97, lossPct: 3, cannotSell: false, ownerCanBlock: false, safeAmountUsd: 250, bigTrade: false };
    const v = whatifView({ level: 'low', score: 5, sim: base });
    expect(v.back).toBe('$97');
    expect(v.safeAmount).toBe('$250');
    expect(v.warnings).toEqual([]);
    const t = whatifView({ level: 'high', score: 90, sim: { ...base, cannotSell: true, backUsd: 0, lossPct: 100 } });
    expect(t.cannotSell).toBe(true);
    expect(t.safeAmount).toBe(null);
    expect(t.warnings.length).toBe(1);
    expect(whatifView({ level: 'unknown' }).unknown).toBe(true);
  });
});

import { getHistory } from './extra.js';
describe('история', () => {
  it('отдаёт точки; при ошибке или без адреса сервиса пусто', async () => {
    globalThis.fetch = ok({ points: [{ d: '2026-01-01', l: 'low', s: 3 }] });
    expect((await getHistory('bsc', '0x1', { baseUrl: 'https://w.example' })).length).toBe(1);
    globalThis.fetch = vi.fn(async () => { throw new Error('offline'); });
    expect(await getHistory('bsc', '0x1', { baseUrl: 'https://w.example' })).toEqual([]);
    expect(await getHistory('bsc', '0x1', { baseUrl: '' })).toEqual([]);
  });
});
