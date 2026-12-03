import { describe, it, expect } from 'vitest';
import { SNAP_VERSION } from '../src/alerts/diff';
import { AlertStore } from '../src/alerts/store';
import { createLinkCode, redeemLinkCode, sessionChat, endSession, normalizeCode, prettyCode, portfolioFor } from '../src/alerts/link';
import { handleMessage, type BotDeps } from '../src/alerts/bot';
import worker from '../src/index';
import type { KvLike } from '../src/env';

const ADDR = '0x55d398326f99059fF775485246999027B3197955';

function fakeKv(): KvLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    put: async (k, v) => { data.set(k, v); },
    delete: async (k) => { data.delete(k); },
    list: async ({ prefix = '' }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  };
}

describe('коды привязки', () => {
  it('код из 8 знаков без похожих символов, обмен один раз', async () => {
    const store = new AlertStore(fakeKv());
    const code = await createLinkCode(store, '42');
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
    const token = await redeemLinkCode(store, prettyCode(code).toLowerCase());   // регистр и дефис не важны
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(await sessionChat(store, token!)).toBe('42');
    expect(await redeemLinkCode(store, code)).toBeNull();                         // повторно нельзя
  });
  it('неверный код и мусор', async () => {
    const store = new AlertStore(fakeKv());
    expect(await redeemLinkCode(store, 'AAAA-AAAA')).toBeNull();
    expect(await redeemLinkCode(store, '')).toBeNull();
    expect(await redeemLinkCode(store, 'abc')).toBeNull();
    expect(normalizeCode('ab-cd 12')).toBe('ABCD12');
  });
  it('ключ нельзя подобрать формой: чужие строки не проходят', async () => {
    const kv = fakeKv(); const store = new AlertStore(kv);
    kv.data.set('sess:abc', '42');
    expect(await sessionChat(store, 'abc')).toBeNull();
  });
  it('отзыв ключа', async () => {
    const store = new AlertStore(fakeKv());
    const token = (await redeemLinkCode(store, await createLinkCode(store, '7')))!;
    await endSession(store, token);
    expect(await sessionChat(store, token)).toBeNull();
  });
  it('/link в боте присылает код', async () => {
    const kv = fakeKv(); const sent: string[] = [];
    const deps: BotDeps = { store: new AlertStore(kv), send: async (_i, t) => { sent.push(t); },
      check: async () => { throw new Error('нет'); }, detect: async () => { throw new Error('нет'); } };
    await handleMessage('5', '/link', deps);
    const m = /Код для сайта: ([A-Z0-9]{4}-[A-Z0-9]{4})/.exec(sent[0]);
    expect(m).toBeTruthy();
    expect(await redeemLinkCode(deps.store, m![1])).not.toBeNull();
  });
});

describe('запросы сайта', () => {
  const ORIGIN = 'https://cryptocostul.github.io';
  function setup() {
    const kv = fakeKv();
    const env: any = { ALERTS: kv, ALLOWED_ORIGINS: ORIGIN };
    const call = (path: string, init: RequestInit = {}) =>
      worker.fetch(new Request(`https://w.example${path}`, { ...init, headers: { origin: ORIGIN, ...(init.headers as any) } }), env, { waitUntil: () => {} } as any);
    return { kv, env, call, store: new AlertStore(kv) };
  }

  it('полный путь: код → ключ → список → отвязка', async () => {
    const { call, store } = setup();
    await store.addSub('9', 'bsc', ADDR);
    await store.putSnap('bsc', ADDR, { v: SNAP_VERSION, level: 'high', score: 95, liquidityUsd: 1, buyTax: 0, sellTax: 0, bad: [{ id: 'honeypot', title: 'Токен нельзя продать' }], checkedAt: '2026-12-03T10:00:00Z' });
    const code = await createLinkCode(store, '9');

    const r1 = await call('/portfolio/link', { method: 'POST', body: JSON.stringify({ code }) });
    expect(r1.status).toBe(200);
    expect(r1.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const { token } = await r1.json() as any;

    const r2 = await call('/portfolio', { headers: { authorization: `Bearer ${token}` } });
    expect(r2.status).toBe(200);
    const body = await r2.json() as any;
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ chain: 'bsc', level: 'high', score: 95 });

    expect((await call('/portfolio/unlink', { method: 'POST', headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    expect((await call('/portfolio', { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
  });
  it('без ключа и с неверным кодом — отказ', async () => {
    const { call } = setup();
    expect((await call('/portfolio')).status).toBe(401);
    const r = await call('/portfolio/link', { method: 'POST', body: JSON.stringify({ code: 'ZZZZ-ZZZZ' }) });
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error).toBe('bad_code');
  });
  it('preflight разрешает заголовок Authorization и метод POST', async () => {
    const { call } = setup();
    const r = await call('/portfolio', { method: 'OPTIONS' });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-headers')).toContain('authorization');
    expect(r.headers.get('access-control-allow-methods')).toContain('POST');
  });
  it('чужой сайт не имеет доступа', async () => {
    const { env } = setup();
    const r = await worker.fetch(new Request('https://w.example/portfolio', { headers: { origin: 'https://evil.example' } }), env, { waitUntil: () => {} } as any);
    expect(r.status).toBe(403);
  });
  it('список без сохранённой оценки отдаётся как unknown', async () => {
    const store = new AlertStore(fakeKv());
    await store.addSub('1', 'bsc', ADDR);
    expect((await portfolioFor(store, '1'))[0]).toMatchObject({ level: 'unknown', score: null });
  });
  it('частые попытки ввода кода ограничиваются', async () => {
    const { call } = setup();
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await call('/portfolio/link', { method: 'POST', body: JSON.stringify({ code: 'ZZZZ-ZZZZ' }) })).status;
    expect(last).toBe(429);
  });
});
