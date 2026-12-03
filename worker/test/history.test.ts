import { describe, it, expect } from 'vitest';
import worker from '../src/index';
import { dayOf, lastChange, readHistory, recordHistory } from '../src/history';
import type { KvLike } from '../src/env';

const A = '0x55d398326f99059fF775485246999027B3197955';
function fakeKv() {
  const data = new Map<string, string>(); let puts = 0;
  const kv: KvLike = { get: async (k) => data.get(k) ?? null, put: async (k, v) => { puts++; data.set(k, v); }, delete: async (k) => { data.delete(k); },
    list: async () => ({ keys: [], list_complete: true }) };
  return { kv, puts: () => puts };
}
const DAY = 86400000;

describe('история риска', () => {
  it('одна точка в сутки, лишних записей нет, 30 дней максимум', async () => {
    const { kv, puts } = fakeKv(); const t0 = Date.UTC(2026, 0, 1, 12);
    await recordHistory(kv, 'bsc', A, 'low', 5, t0);
    await recordHistory(kv, 'bsc', A, 'low', 6, t0 + 1000);          // тот же день и уровень: без записи
    expect(puts()).toBe(1);
    await recordHistory(kv, 'bsc', A, 'high', 80, t0 + 2000);        // тот же день, уровень другой: заменить
    let h = await readHistory(kv, 'bsc', A);
    expect(h).toEqual([{ d: dayOf(t0), l: 'high', s: 80 }]);
    for (let i = 1; i <= 35; i++) await recordHistory(kv, 'bsc', A, i % 2 ? 'low' : 'medium', 10, t0 + i * DAY);
    h = await readHistory(kv, 'bsc', A);
    expect(h.length).toBe(30);
    expect(h[h.length - 1].d).toBe(dayOf(t0 + 35 * DAY));
  });
  it('неизвестный уровень не пишем; адрес EVM без учёта регистра', async () => {
    const { kv, puts } = fakeKv();
    await recordHistory(kv, 'bsc', A, 'unknown', 0);
    expect(puts()).toBe(0);
    await recordHistory(kv, 'bsc', A, 'low', 5);
    expect((await readHistory(kv, 'bsc', A.toLowerCase())).length).toBe(1);
  });
  it('lastChange находит последнюю смену уровня', () => {
    expect(lastChange([{ d: '1', l: 'low', s: 1 }, { d: '2', l: 'low', s: 1 }])).toBe(null);
    expect(lastChange([{ d: '1', l: 'low', s: 1 }, { d: '2', l: 'high', s: 9 }, { d: '3', l: 'high', s: 9 }])).toEqual({ from: 'low', to: 'high', since: '2' });
  });
  it('/history отдаёт точки; плохой адрес — 400', async () => {
    const { kv } = fakeKv();
    await recordHistory(kv, 'bsc', A, 'low', 5);
    const env: any = { ALLOWED_ORIGINS: 'https://site.example', RATE_LIMIT_PER_MIN: '1000', ALERTS: kv };
    const req = (p: string) => worker.fetch(new Request(`https://w.example${p}`, { headers: { origin: 'https://site.example' } }), env, { waitUntil() {} });
    const j: any = await (await req(`/history?chain=bsc&address=${A}`)).json();
    expect(j.points.length).toBe(1);
    expect((await req('/history?chain=bsc&address=zz')).status).toBe(400);
  });
});
