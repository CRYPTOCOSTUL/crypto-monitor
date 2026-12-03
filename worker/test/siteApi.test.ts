import { describe, it, expect } from 'vitest';
import worker from '../src/index';
import { AlertStore } from '../src/alerts/store';
import { prevWeekStart } from '../src/alerts/top';
import type { KvLike } from '../src/env';

const A = '0x55d398326f99059fF775485246999027B3197955';
function fakeKv(): KvLike {
  const data = new Map<string, string>();
  return { get: async (k) => data.get(k) ?? null, put: async (k, v) => { data.set(k, v); }, delete: async (k) => { data.delete(k); },
    list: async ({ prefix = '' }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
}
const call = (path: string, env: any) => worker.fetch(new Request(`https://w.example${path}`, { headers: { origin: 'https://site.example' } }), { ALLOWED_ORIGINS: 'https://site.example', RATE_LIMIT_PER_MIN: '1000', ...env }, { waitUntil() {} });

describe('API для сайта', () => {
  it('/top: прошлая неделя со скамом недели', async () => {
    const kv = fakeKv(); const store = new AlertStore(kv);
    const week = prevWeekStart(Date.now());
    const r = (address: string, level: any, score: number): any => ({ chain: 'bsc', address, level, score });
    await store.recordCheck(week, r(A, 'low', 5)); await store.recordCheck(week, r(A, 'low', 5));
    await store.recordCheck(week, r('0x2170Ed0880ac9A755fd29B2688956BD959F933F8', 'high', 80));
    const res = await call('/top', { ALERTS: kv });
    const j: any = await res.json();
    expect(res.status).toBe(200);
    expect(j.week).toBe(week);
    expect(j.current).toBe(false);
    expect(j.entries[0].n).toBe(2);
    expect(j.scam.l).toBe('high');
  });
  it('/top без данных: пустой список', async () => {
    const j: any = await (await call('/top', { ALERTS: fakeKv() })).json();
    expect(j.entries).toEqual([]);
    expect(j.scam).toBe(null);
  });
  it('/reports: считает жалобы, в том числе без сети; плохой ввод — 400', async () => {
    const kv = fakeKv(); const store = new AlertStore(kv);
    await store.addReport('bsc', A, '1'); await store.addReport('any', A, '2');
    const j: any = await (await call(`/reports?chain=bsc&address=${A}`, { ALERTS: kv })).json();
    expect(j.count).toBe(2);
    expect((await call('/reports?chain=bsc&address=nope', { ALERTS: kv })).status).toBe(400);
  });
  it('/whatif: плохая сумма и плохой адрес — 400', async () => {
    expect((await call(`/whatif?chain=bsc&address=${A}&amount=0`, {})).status).toBe(400);
    expect((await call(`/whatif?chain=bsc&address=${A}&amount=abc`, {})).status).toBe(400);
    expect((await call('/whatif?chain=bsc&address=zzz', {})).status).toBe(400);
  });
});
