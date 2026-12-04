// counters/index.ts — счётчики: рейтинг недели, жалобы, рефералы, дневные лимиты.
//   Counters    — Durable Object (одна копия на весь воркер), внутри SQLite и CounterLogic.
//   DoCounters  — обращение к нему из воркера.
//   KvCounters  — старая схема на KV: запасной вариант, если привязки COUNTERS нет (и для тестов).
import { recordInto, type TopMap } from '../alerts/top';
import type { KvLike } from '../env';
import { CounterLogic, type ReportResult, type TopInput } from './logic';

export interface CounterApi {
  recordCheck(week: string, key: string, e: TopInput): Promise<void>;
  top(week: string): Promise<TopMap>;
  addReport(tk: string, chatId: string): Promise<ReportResult>;
  reportCount(tks: string[]): Promise<number>;
  get(keys: string[]): Promise<Record<string, number>>;
  incr(key: string, ttlSec?: number): Promise<number>;
  claim(key: string, value: string): Promise<boolean>;
}

const OPS = ['recordCheck', 'top', 'addReport', 'reportCount', 'get', 'incr', 'claim'] as const;
type Op = (typeof OPS)[number];

// ---- Durable Object ----
interface DoStateLike {
  storage: { sql: { exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] } } };
}

export class Counters {
  private logic: CounterLogic;

  constructor(state: DoStateLike, env: { ALERTS?: KvLike }) {
    const sql = state.storage.sql;
    this.logic = new CounterLogic({
      all: (q, ...b) => sql.exec(q, ...b).toArray(),
      run: (q, ...b) => { sql.exec(q, ...b).toArray(); },
    }, env.ALERTS);
  }

  async fetch(request: Request): Promise<Response> {
    const op = new URL(request.url).pathname.slice(1) as Op;
    if (request.method !== 'POST' || !OPS.includes(op)) return new Response('not found', { status: 404 });
    try {
      const args = (await request.json()) as unknown[];
      if (!Array.isArray(args)) return new Response('bad args', { status: 400 });
      const fn = this.logic[op] as (...a: unknown[]) => Promise<unknown>;
      const result = await fn.apply(this.logic, args);
      return Response.json(result ?? null);
    } catch (e) {
      console.warn(`[counters] ${op}: ${e instanceof Error ? e.message : String(e)}`);
      return new Response('error', { status: 500 });
    }
  }
}

// ---- обращение к Durable Object ----
export interface DoNamespaceLike {
  idFromName(name: string): unknown;
  get(id: any): { fetch(url: string, init?: RequestInit): Promise<Response> };
}

export class DoCounters implements CounterApi {
  constructor(private ns: DoNamespaceLike) {}

  private async call<T>(op: Op, ...args: unknown[]): Promise<T> {
    const stub = this.ns.get(this.ns.idFromName('global'));
    const r = await stub.fetch(`https://counters/${op}`, { method: 'POST', body: JSON.stringify(args) });
    if (!r.ok) throw new Error(`counters ${op}: HTTP ${r.status}`);
    return (await r.json()) as T;
  }

  recordCheck(week: string, key: string, e: TopInput) { return this.call<void>('recordCheck', week, key, e); }
  top(week: string) { return this.call<TopMap>('top', week); }
  addReport(tk: string, chatId: string) { return this.call<ReportResult>('addReport', tk, chatId); }
  reportCount(tks: string[]) { return this.call<number>('reportCount', tks); }
  get(keys: string[]) { return keys.length ? this.call<Record<string, number>>('get', keys) : Promise.resolve({}); }
  incr(key: string, ttlSec?: number) { return this.call<number>('incr', key, ttlSec); }
  claim(key: string, value: string) { return this.call<boolean>('claim', key, value); }
}

// ---- старая схема на KV (не атомарна: при одновременных запросах часть увеличений теряется) ----
export class KvCounters implements CounterApi {
  constructor(private kv: KvLike) {}

  async recordCheck(week: string, _key: string, e: TopInput): Promise<void> {
    const map = await this.top(week);
    recordInto(map, { chain: e.c, address: e.a, level: e.l, score: e.s });
    await this.kv.put(`top:${week}`, JSON.stringify(map), { expirationTtl: 28 * 86400 });
  }
  async top(week: string): Promise<TopMap> {
    const raw = await this.kv.get(`top:${week}`);
    if (!raw) return {};
    try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
  }
  async addReport(tk: string, chatId: string): Promise<ReportResult> {
    const key = `rep:${tk}`;
    let rep: { n: number; u: string[] } = { n: 0, u: [] };
    const raw = await this.kv.get(key);
    if (raw) { try { const v = JSON.parse(raw); if (v && Array.isArray(v.u)) rep = { n: Number(v.n) || v.u.length, u: v.u }; } catch { /* пусто */ } }
    if (rep.u.includes(chatId)) return { result: 'dup', total: rep.n };
    rep.u = [...rep.u, chatId].slice(-200);
    rep.n++;
    await this.kv.put(key, JSON.stringify(rep));
    return { result: 'added', total: rep.n };
  }
  async reportCount(tks: string[]): Promise<number> {
    let sum = 0;
    for (const tk of tks) {
      const raw = await this.kv.get(`rep:${tk}`);
      if (raw) { try { sum += Number(JSON.parse(raw).n) || 0; } catch { /* пусто */ } }
    }
    return sum;
  }
  async get(keys: string[]): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const k of keys) out[k] = Number(await this.kv.get(k)) || 0;
    return out;
  }
  async incr(key: string, ttlSec?: number): Promise<number> {
    const n = (Number(await this.kv.get(key)) || 0) + 1;
    await this.kv.put(key, String(n), ttlSec ? { expirationTtl: ttlSec } : undefined);
    return n;
  }
  async claim(key: string, value: string): Promise<boolean> {
    if (await this.kv.get(key)) return false;
    await this.kv.put(key, value);
    return true;
  }
}
