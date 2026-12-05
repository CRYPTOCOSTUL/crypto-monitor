// demo/hub.ts — Durable Object с демо-счетами (одна копия на весь воркер) и обращение к нему.
// Будильник (alarm) срабатывает раз в минуту, пока есть счета с открытыми позициями или заявками.
import { DemoError, DemoLogic, type DemoStorage } from './logic';
import { livePrices } from './prices';
import type { DoNamespaceLike } from '../counters';

interface DoState {
  storage: DemoStorage & { getAlarm(): Promise<number | null>; setAlarm(t: number): Promise<void> };
}

export const DEMO_OPS = ['state', 'create', 'import', 'settings', 'reset', 'remove', 'open', 'close', 'closeAll', 'stops', 'place', 'cancel', 'leaderboard', 'adopt'] as const;
export type DemoOp = (typeof DEMO_OPS)[number];
const TICK_MS = 60_000;

export class DemoHub {
  private logic: DemoLogic;
  constructor(private state: DoState) {
    this.logic = new DemoLogic(state.storage, livePrices);
  }

  private async ensureAlarm() {
    if (!(await this.logic.hasActive())) return;
    if ((await this.state.storage.getAlarm()) == null) await this.state.storage.setAlarm(Date.now() + TICK_MS);
  }

  async fetch(request: Request): Promise<Response> {
    const op = new URL(request.url).pathname.slice(1) as DemoOp;
    if (request.method !== 'POST' || !DEMO_OPS.includes(op)) return new Response('not found', { status: 404 });
    try {
      const args = (await request.json()) as unknown[];
      if (!Array.isArray(args)) return Response.json({ message: 'bad args' }, { status: 400 });
      const fn = this.logic[op] as (...a: unknown[]) => Promise<unknown>;
      const result = await fn.apply(this.logic, args);
      if (op !== 'leaderboard') await this.ensureAlarm();
      return Response.json(result ?? null);
    } catch (e) {
      if (e instanceof DemoError) return Response.json({ message: e.message }, { status: e.status });
      console.warn(`[demo] ${op}: ${e instanceof Error ? e.message : String(e)}`);
      return Response.json({ message: 'Сервис демо-торговли временно недоступен. Попробуйте ещё раз.' }, { status: 502 });
    }
  }

  async alarm(): Promise<void> {
    try {
      const r = await this.logic.alarm();
      if (r.events) console.log(`[demo] alarm: ${r.checked} счетов, изменилось ${r.events}`);
    } catch (e) {
      console.warn(`[demo] alarm: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (await this.logic.hasActive()) await this.state.storage.setAlarm(Date.now() + TICK_MS);
  }
}

export async function callDemo(ns: DoNamespaceLike, op: DemoOp, args: unknown[]): Promise<{ status: number; body: unknown }> {
  const stub = ns.get(ns.idFromName('global'));
  const r = await stub.fetch(`https://demo/${op}`, { method: 'POST', body: JSON.stringify(args) });
  return { status: r.status, body: await r.json() };
}
