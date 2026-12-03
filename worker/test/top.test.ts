import { describe, it, expect } from 'vitest';
import { AlertStore } from '../src/alerts/store';
import { handleMessage, handleUpdate, type BotDeps } from '../src/alerts/bot';
import { MAX_ENTRIES, pickScam, prevWeekStart, recordInto, topMessage, weekLabel, weekStart, type TopMap } from '../src/alerts/top';
import { runAlerts } from '../src/alerts/cron';
import type { KvLike } from '../src/env';

const A = '0x55d398326f99059fF775485246999027B3197955';
const B = '0x2170Ed0880ac9A755fd29B2688956BD959F933F8';

function fakeKv(): KvLike {
  const data = new Map<string, string>();
  return {
    get: async (k) => data.get(k) ?? null,
    put: async (k, v) => { data.set(k, v); },
    delete: async (k) => { data.delete(k); },
    list: async ({ prefix = '' }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  };
}
const r = (address: string, level: 'low' | 'high' | 'medium' | 'unknown' = 'low', score = 5): any => ({ chain: 'bsc', address, level, score, flags: [], categories: [], checkedAt: '', confidence: { known: 1, total: 1 }, details: { sources: {} } });

// Четверг 3 декабря 2026
const THU = Date.UTC(2026, 11, 3, 12);

describe('рейтинг недели', () => {
  it('границы недели и подпись', () => {
    expect(weekStart(THU)).toBe('2026-11-30');
    expect(weekStart(Date.UTC(2026, 11, 6, 23))).toBe('2026-11-30'); // воскресенье
    expect(weekStart(Date.UTC(2026, 11, 7, 0))).toBe('2026-12-07');  // понедельник
    expect(prevWeekStart(THU)).toBe('2026-11-23');
    expect(weekLabel('2026-11-23')).toBe('23 ноя – 29 ноя');
  });
  it('счётчик по токену, адрес без учёта регистра, unknown не считаем', () => {
    const m: TopMap = {};
    recordInto(m, r(A)); recordInto(m, r(A.toLowerCase())); recordInto(m, r(B, 'unknown'));
    expect(Object.keys(m).length).toBe(1);
    expect(Object.values(m)[0].n).toBe(2);
  });
  it('таблица не растёт выше лимита', () => {
    const m: TopMap = {};
    for (let i = 0; i < MAX_ENTRIES + 20; i++) recordInto(m, r('0x' + String(i).padStart(40, '0')));
    expect(Object.keys(m).length).toBe(MAX_ENTRIES);
  });
  it('скам недели: самый проверяемый из красных', () => {
    const m: TopMap = {};
    recordInto(m, r(A, 'low')); recordInto(m, r(A, 'low')); recordInto(m, r(A, 'low'));
    recordInto(m, r(B, 'high', 80)); recordInto(m, r(B, 'high', 80));
    expect(pickScam(Object.values(m))?.a).toBe(B);
    const t = topMessage(m, 'Рейтинг', 'https://example.com/app/')!;
    expect(t).toContain('1. 🟢 0x55d3…7955');
    expect(t).toContain('3 проверки');
    expect(t).toContain('Скам недели: 0x2170…33F8');
    expect(topMessage({}, 'x')).toBe(null);
  });
  it('без красных токенов: так и пишем', () => {
    const m: TopMap = {}; recordInto(m, r(A));
    expect(topMessage(m, 'x')).toContain('Скама среди проверенных');
  });
  it('/top в личке: прошлая неделя, а если пусто — текущая', async () => {
    const store = new AlertStore(fakeKv());
    const sent: string[] = [];
    const d: BotDeps = { store, send: async (_c, t) => { sent.push(t); }, check: async () => r(A), now: () => THU };
    await handleMessage('1', '/top', d);
    expect(sent[0]).toContain('Пока нечего показывать');
    await store.recordCheck('2026-11-30', r(A));
    await handleMessage('1', '/top', d);
    expect(sent[1]).toContain('пока за эту неделю');
    await store.recordCheck('2026-11-23', r(B, 'high', 70));
    await handleMessage('1', '/top', d);
    expect(sent[2]).toContain('Рейтинг недели 23 ноя');
  });
  it('проверка в личке и в группе попадает в рейтинг', async () => {
    const store = new AlertStore(fakeKv());
    const d: Partial<BotDeps> = { store, send: async () => {}, check: async () => r(A), detect: async () => [{ chain: 'bsc', liquidityUsd: 1 }] as any, allow: () => true, botName: async () => 'b',
      record: (x) => store.recordCheck(weekStart(Date.now()), x) };
    await handleUpdate({ message: { message_id: 1, text: A, chat: { id: 5, type: 'private' } } }, {} as any, d);
    await handleUpdate({ message: { message_id: 2, text: B, chat: { id: -9, type: 'group' }, from: { id: 1, is_bot: false } } }, {} as any, { ...d, check: async () => r(B) });
    const top = await store.getTop(weekStart(Date.now()));
    expect(Object.keys(top).length).toBe(2);
  });
  it('канал: по понедельникам после 12:00 UTC, один раз', async () => {
    const store = new AlertStore(fakeKv());
    await store.recordCheck('2026-11-23', r(A));
    const sent: { to: string; t: string }[] = [];
    const send = async (to: string, t: string) => { sent.push({ to, t }); return 'ok' as const; };
    const env: any = { TOP_CHANNEL: '@chan' };
    const mon = Date.UTC(2026, 10, 30, 13);
    await runAlerts(env, { store, send, now: Date.UTC(2026, 10, 30, 9), pools: async () => [] });
    expect(sent.length).toBe(0); // рано
    await runAlerts(env, { store, send, now: mon, pools: async () => [] });
    expect(sent.length).toBe(1);
    expect(sent[0].to).toBe('@chan');
    await runAlerts(env, { store, send, now: mon + 1800_000, pools: async () => [] });
    expect(sent.length).toBe(1); // повторно не шлём
  });
});
