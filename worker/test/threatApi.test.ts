import { describe, it, expect } from 'vitest';
import worker from '../src/index';
import { resetBlocklistMemory } from '../src/sources/blocklist';
import type { KvLike } from '../src/env';

const ORIGIN = 'https://site.example';
const ADDR = '0x098B716B8Aaf21512996dC57EB0615e2383E2f96';

function fakeKv(): KvLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: async (k) => data.get(k) ?? null, put: async (k, v) => { data.set(k, v); }, delete: async (k) => { data.delete(k); },
    list: async () => ({ keys: [], list_complete: true }) };
}
function setup(routes: (u: string) => unknown, withKv = true) {
  const kv = fakeKv();
  // блок-листы уже «скачаны», чтобы не ходить в сеть
  kv.data.set('bl:meta', '{"op":1,"pd":1}');
  kv.data.set('bl:op:h', '\nlisted.example\n'); kv.data.set('bl:op:u', '\n'); kv.data.set('bl:pd:h', '\n');
  resetBlocklistMemory();
  const calls: string[] = [];
  (globalThis as any).fetch = async (u: any) => { calls.push(String(u)); return new Response(JSON.stringify(routes(String(u))), { status: 200 }); };
  const env: any = { ALLOWED_ORIGINS: ORIGIN, ...(withKv ? { ALERTS: kv } : {}) };
  const call = (path: string) => worker.fetch(new Request(`https://w.example${path}`, { headers: { origin: ORIGIN, 'cf-connecting-ip': '1.1.1.' + Math.floor(Math.random() * 250) } }), env, { waitUntil: () => {} } as any);
  return { call, calls, kv };
}

describe('GET /wallet', () => {
  it('опасный адрес', async () => {
    const { call } = setup(() => ({ code: 1, result: { stealing_attack: '1', data_source: 'SlowMist' } }));
    const r = await call(`/wallet?address=${ADDR}`);
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(await r.json()).toMatchObject({ level: 'high', kind: 'evm', source: 'SlowMist' });
  });
  it('второй запрос берётся из кэша', async () => {
    const { call, calls } = setup(() => ({ code: 1, result: {} }));
    await call(`/wallet?address=${ADDR}`);
    const n = calls.length;
    await call(`/wallet?address=${ADDR.toLowerCase()}`);
    expect(calls.length).toBe(n);
  });
  it('плохой адрес — 400, сбой GoPlus — 502', async () => {
    const a = setup(() => ({}));
    expect((await a.call('/wallet?address=hello')).status).toBe(400);
    const b = setup(() => ({ code: 4029, message: 'rate' }));
    expect((await b.call(`/wallet?address=${ADDR}`)).status).toBe(502);
  });
  it('работает и без KV', async () => {
    const { call } = setup(() => ({ code: 1, result: {} }), false);
    expect(await (await call(`/wallet?address=${ADDR}`)).json()).toMatchObject({ level: 'low' });
  });
});

describe('GET /site', () => {
  it('GoPlus нашёл фишинг', async () => {
    const { call } = setup(() => ({ code: 1, result: { phishing_site: 1 } }));
    expect(await (await call('/site?url=https://evil.example/x')).json()).toMatchObject({ level: 'high', host: 'evil.example', source: 'GoPlus' });
  });
  it('GoPlus чисто, но домен в запасном списке', async () => {
    const { call } = setup(() => ({ code: 1, result: { phishing_site: 0 } }));
    expect(await (await call('/site?url=sub.listed.example')).json()).toMatchObject({ level: 'high', source: 'OpenPhish' });
  });
  it('чистый сайт; сбой GoPlus даёт unknown, а не ошибку', async () => {
    const a = setup(() => ({ code: 1, result: { phishing_site: 0 } }));
    expect((await (await a.call('/site?url=good.example')).json() as any).level).toBe('low');
    const b = setup(() => ({ code: 4029 }));
    expect((await (await b.call('/site?url=other.example')).json() as any).level).toBe('unknown');
  });
  it('мусор вместо ссылки — 400', async () => {
    const { call } = setup(() => ({}));
    expect((await call('/site?url=')).status).toBe(400);
    expect((await call('/site?url=just%20words')).status).toBe(400);
    expect((await call('/site?url=localhost')).status).toBe(400);
  });
});
