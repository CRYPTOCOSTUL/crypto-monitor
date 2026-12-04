import { describe, it, expect, beforeAll } from 'vitest';
import { CounterLogic, type SqlLike } from '../src/counters/logic';
import { Counters, DoCounters, KvCounters } from '../src/counters';
import { AlertStore } from '../src/alerts/store';
import type { KvLike } from '../src/env';

// Настоящий SQLite из Node (тот же диалект, что в Durable Object)
let DatabaseSync: any;
beforeAll(async () => { ({ DatabaseSync } = await import('node:sqlite' as string)); });

function memSql(): SqlLike & { execLike: (q: string, ...b: unknown[]) => { toArray(): Record<string, unknown>[] } } {
  const db = new DatabaseSync(':memory:');
  const conv = (b: unknown[]) => b.map((x) => (x === undefined ? null : x));
  return {
    all: (q, ...b) => db.prepare(q).all(...conv(b)),
    run: (q, ...b) => { db.prepare(q).run(...conv(b)); },
    execLike: (q, ...b) => {
      const st = db.prepare(q);
      return { toArray: () => (/^\s*select/i.test(q) ? st.all(...conv(b)) : (st.run(...conv(b)), [])) };
    },
  };
}

// KV с задержкой: как настоящий, ответы приходят не сразу, поэтому запросы перемешиваются
function slowKv(init: Record<string, string> = {}): KvLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(init));
  const tick = () => new Promise((r) => setTimeout(r, Math.random() * 5));
  return {
    data,
    get: async (k) => { await tick(); return data.get(k) ?? null; },
    put: async (k, v) => { await tick(); data.set(k, v); },
    delete: async (k) => { await tick(); data.delete(k); },
    list: async ({ prefix = '' }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  };
}

const W = '2026-11-30';
const tok = { c: 'bsc' as const, a: '0xabc', l: 'high' as const, s: 80 };

describe('счётчики: одновременные запросы', () => {
  it('старая схема на KV теряет увеличения (поэтому её и заменили)', async () => {
    const kv = new KvCounters(slowKv());
    await Promise.all(Array.from({ length: 50 }, () => kv.recordCheck(W, 'bsc:0xabc', tok)));
    expect((await kv.top(W))['bsc:0xabc'].n).toBeLessThan(50);
  });

  it('Durable Object не теряет ни одной проверки', async () => {
    const c = new CounterLogic(memSql(), slowKv());
    await Promise.all(Array.from({ length: 50 }, () => c.recordCheck(W, 'bsc:0xabc', tok)));
    expect((await c.top(W))['bsc:0xabc'].n).toBe(50);
  });

  it('жалобы: 30 разных людей одновременно — 30 жалоб, повтор не считается', async () => {
    const c = new CounterLogic(memSql(), slowKv());
    const res = await Promise.all(Array.from({ length: 30 }, (_, i) => c.addReport('bsc:0xabc', String(i))));
    expect(res.filter((r) => r.result === 'added')).toHaveLength(30);
    expect(await c.reportCount(['bsc:0xabc'])).toBe(30);
    const dups = await Promise.all([c.addReport('bsc:0xabc', '1'), c.addReport('bsc:0xabc', '1')]);
    expect(dups.every((r) => r.result === 'dup')).toBe(true);
    expect(await c.reportCount(['bsc:0xabc'])).toBe(30);
  });

  it('реферал: двойное нажатие /start засчитывается один раз', async () => {
    const c = new CounterLogic(memSql(), slowKv());
    const got = await Promise.all([c.claim('ref:by:5', '1'), c.claim('ref:by:5', '1'), c.claim('ref:by:5', '1')]);
    expect(got.filter(Boolean)).toHaveLength(1);
    await Promise.all(Array.from({ length: 7 }, () => c.incr('ref:n:1')));
    expect((await c.get(['ref:n:1']))['ref:n:1']).toBe(7);
  });
});

describe('счётчики: перенос старых данных из KV', () => {
  it('рейтинг недели продолжается с того места, где был', async () => {
    const legacy = slowKv({ [`top:${W}`]: JSON.stringify({ 'bsc:0xabc': { c: 'bsc', a: '0xabc', n: 12, l: 'high', s: 70 } }) });
    const c = new CounterLogic(memSql(), legacy);
    await Promise.all(Array.from({ length: 5 }, () => c.recordCheck(W, 'bsc:0xabc', tok)));
    const t = await c.top(W);
    expect(t['bsc:0xabc'].n).toBe(17);
    expect(t['bsc:0xabc'].s).toBe(80);
  });

  it('жалобы: сохраняются число и кто уже жаловался (в KV было больше 200)', async () => {
    const u = Array.from({ length: 200 }, (_, i) => String(i));
    const c = new CounterLogic(memSql(), slowKv({ 'rep:bsc:0xabc': JSON.stringify({ n: 250, u }) }));
    expect(await c.reportCount(['bsc:0xabc', 'any:0xabc'])).toBe(250);
    expect((await c.addReport('bsc:0xabc', '7')).result).toBe('dup');
    expect(await c.addReport('bsc:0xabc', 'new')).toEqual({ result: 'added', total: 251 });
  });

  it('рефералы и «уже приглашён» берутся из KV', async () => {
    const c = new CounterLogic(memSql(), slowKv({ 'ref:n:1': '3', 'ref:by:9': '1' }));
    expect(await c.claim('ref:by:9', '2')).toBe(false);
    expect(await c.incr('ref:n:1')).toBe(4);
  });

  it('KV не ответил — перенос откладывается, а не теряется', async () => {
    let fail = true;
    const kv = slowKv({ 'ref:n:1': '3' });
    const flaky = { get: async (k: string) => { if (fail) throw new Error('kv down'); return kv.get(k); } };
    const c = new CounterLogic(memSql(), flaky);
    expect(await c.incr('ref:n:1')).toBe(1);
    fail = false;
    expect((await c.get(['ref:n:1']))['ref:n:1']).toBe(4);
  });
});

describe('счётчики: время жизни', () => {
  it('дневной лимит обнуляется после срока', async () => {
    const c = new CounterLogic(memSql());
    const t0 = 1_000_000_000_000;
    expect(await c.incr('repcnt:1:d', 86400, t0)).toBe(1);
    expect(await c.incr('repcnt:1:d', 86400, t0 + 1000)).toBe(2);
    expect((await c.get(['repcnt:1:d'], t0 + 86400_000 + 1))['repcnt:1:d']).toBe(0);
    expect(await c.incr('repcnt:1:d', 86400, t0 + 86400_000 + 1)).toBe(1);
  });

  it('старые недели рейтинга удаляются', async () => {
    const c = new CounterLogic(memSql());
    await c.recordCheck('2026-09-07', 'bsc:0xabc', tok, Date.parse('2026-09-08'));
    await c.recordCheck(W, 'bsc:0xabc', tok, Date.parse('2026-12-01'));
    expect(Object.keys(await c.top('2026-09-07'))).toHaveLength(0);
    expect(Object.keys(await c.top(W))).toHaveLength(1);
  });
});

describe('Durable Object целиком: воркер → Counters.fetch → SQLite', () => {
  function setup(legacy?: KvLike) {
    const sql = memSql();
    const obj = new Counters({ storage: { sql: { exec: sql.execLike } } }, { ALERTS: legacy });
    const ns = { idFromName: (n: string) => n, get: () => ({ fetch: (url: string, init?: RequestInit) => obj.fetch(new Request(url, init)) }) };
    return new DoCounters(ns);
  }

  it('AlertStore поверх Durable Object: рейтинг, жалобы, рефералы', async () => {
    const kv = slowKv();
    const store = new AlertStore(kv, setup(kv));
    const r: any = { chain: 'bsc', address: '0xABC', level: 'high', score: 77 };
    await Promise.all(Array.from({ length: 20 }, () => store.recordCheck(W, r)));
    await store.recordCheck(W, { ...r, level: 'unknown' });
    const top = await store.getTop(W);
    expect(top['bsc:0xabc']).toEqual({ c: 'bsc', a: '0xABC', n: 20, l: 'high', s: 77 });

    await store.addReport('any', '0xABC', '1');
    await store.addReport('bsc', '0xABC', '2');
    expect(await store.reportCount('bsc', '0xABC')).toBe(2);

    expect(await store.registerReferral('5', '1')).toBe('ok');
    expect(await store.registerReferral('5', '1')).toBe('known');
    expect(await store.refCount('1')).toBe(1);
    expect(await store.subLimit('1')).toBe(6);

    expect(await store.bump('repcnt:1:d', 86400)).toBe(1);
    expect(await store.countOf('repcnt:1:d')).toBe(1);
  });

  it('неизвестная операция — 404', async () => {
    const sql = memSql();
    const obj = new Counters({ storage: { sql: { exec: sql.execLike } } }, {});
    expect((await obj.fetch(new Request('https://counters/drop', { method: 'POST', body: '[]' }))).status).toBe(404);
  });
});
