// auth/hub.ts — Durable Object с пользователями (одна копия на весь воркер) и обращение к нему.
import { AuthError, AuthLogic, type AuthStorage } from './logic';
import type { DoNamespaceLike } from '../counters';

export const AUTH_OPS = ['register', 'login', 'tgStart', 'tgConfirm', 'tgPoll', 'me', 'logout', 'profile',
  'setPassword', 'unlink', 'addWallet', 'removeWallet', 'resolve'] as const;
export type AuthOp = (typeof AUTH_OPS)[number];

export class AuthHub {
  private logic: AuthLogic;
  constructor(state: { storage: AuthStorage }) {
    this.logic = new AuthLogic(state.storage);
  }

  async fetch(request: Request): Promise<Response> {
    const op = new URL(request.url).pathname.slice(1) as AuthOp;
    if (request.method !== 'POST' || !AUTH_OPS.includes(op)) return new Response('not found', { status: 404 });
    try {
      const args = (await request.json()) as unknown[];
      if (!Array.isArray(args)) return Response.json({ message: 'bad args' }, { status: 400 });
      const fn = this.logic[op] as (...a: unknown[]) => Promise<unknown>;
      return Response.json((await fn.apply(this.logic, args)) ?? null);
    } catch (e) {
      if (e instanceof AuthError) return Response.json({ error: e.code, message: e.message }, { status: e.status });
      console.warn(`[auth] ${op}: ${e instanceof Error ? e.message : String(e)}`);
      return Response.json({ error: 'auth_failed', message: 'Сервис входа временно недоступен. Попробуйте ещё раз.' }, { status: 502 });
    }
  }
}

export async function callAuth(ns: DoNamespaceLike, op: AuthOp, args: unknown[]): Promise<{ status: number; body: any }> {
  const stub = ns.get(ns.idFromName('global'));
  const r = await stub.fetch(`https://auth/${op}`, { method: 'POST', body: JSON.stringify(args) });
  return { status: r.status, body: await r.json() };
}
