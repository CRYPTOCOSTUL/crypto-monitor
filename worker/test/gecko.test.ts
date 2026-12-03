import { describe, it, expect } from 'vitest';
import { configureGecko, geckoDetect, geckoMarket } from '../src/sources/gecko';

const ADDR = '0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE';

async function withFetch<T>(handler: (url: string) => Response, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  (globalThis as any).fetch = async (url: string) => handler(String(url));
  try { return await fn(); } finally { (globalThis as any).fetch = real; }
}
const ok = (liq: string) => new Response(JSON.stringify({ data: { attributes: { total_reserve_in_usd: liq } } }), { status: 200 });
const notFound = () => new Response('{}', { status: 404 });

describe('geckoDetect', () => {
  it('находит сеть и сортирует по ликвидности', async () => {
    const r = await withFetch((u) => (u.includes('/eth/') ? ok('500') : u.includes('/bsc/') ? ok('9000') : notFound()),
      () => geckoDetect(ADDR));
    expect(r.map((x) => x.chain)).toEqual(['bsc', 'eth']);
  });
  it('не нашёл нигде — пустой список, а не ошибка', async () => {
    const r = await withFetch(() => notFound(), () => geckoDetect(ADDR));
    expect(r).toEqual([]);
  });
  it('если популярные сети пусты, проверяет остальные', async () => {
    const r = await withFetch((u) => (u.includes('/arbitrum/') ? ok('42') : notFound()), () => geckoDetect(ADDR));
    expect(r.map((x) => x.chain)).toEqual(['arb']);
  });
  it('сплошные сбои — ошибка (бот предложит выбрать сеть кнопками)', async () => {
    let threw = false;
    try { await withFetch(() => new Response('{}', { status: 500 }), () => geckoDetect(ADDR)); } catch { threw = true; }
    expect(threw).toBe(true);
  });
  it('часть сетей не ответила — ошибка, чтобы не выбрать сеть наугад', async () => {
    let threw = false;
    try {
      await withFetch((u) => (u.includes('/base/') ? ok('7') : u.includes('/eth/') ? new Response('{}', { status: 429 }) : notFound()),
        () => geckoDetect(ADDR));
    } catch { threw = true; }
    expect(threw).toBe(true);
  });
});

describe('geckoMarket', () => {
  const pools = (arr: any[]) => new Response(JSON.stringify({ data: arr }), { status: 200 });
  const pool = (liq: string, created: string, vol = '10') => ({ attributes: { reserve_in_usd: liq, pool_created_at: created, volume_usd: { h24: vol }, fdv_usd: '1000000', price_change_percentage: { h24: '-12.5' } } });
  it('суммирует пулы и берёт возраст самого ликвидного', async () => {
    const old = new Date(Date.now() - 48 * 3_600_000).toISOString();
    const r = await withFetch(() => pools([pool('1000', old), pool('500', new Date().toISOString())]), () => geckoMarket('sol', ADDR));
    expect(r.found).toBe(true);
    expect(r.liquidityUsd).toBe(1500);
    expect(Math.round(r.pairAgeHours as number)).toBe(48);
    expect(r.priceChange24h).toBe(-12.5);
    expect(r.fdvUsd).toBe(1000000);
  });
  it('404 или пусто — токен не найден', async () => {
    expect((await withFetch(() => notFound(), () => geckoMarket('eth', ADDR))).found).toBe(false);
    expect((await withFetch(() => pools([]), () => geckoMarket('eth', ADDR))).found).toBe(false);
  });
});

describe('geckoDetect: быстрый поиск', () => {
  it('находит сети одним запросом по поиску пулов', async () => {
    let calls = 0;
    const pool = (net: string, liq: string) => ({ relationships: { network: { data: { id: net } }, base_token: { data: { id: `${net}_${ADDR.toLowerCase()}` } }, quote_token: { data: { id: `${net}_0xother` } } }, attributes: { reserve_in_usd: liq } });
    const r = await withFetch((u) => { calls++; return u.includes('/search/pools') ? new Response(JSON.stringify({ data: [pool('eth', '1000'), pool('eth', '500'), pool('base', '200')] }), { status: 200 }) : notFound(); },
      () => geckoDetect(ADDR));
    expect(r).toEqual([{ chain: 'eth', liquidityUsd: 1500 }, { chain: 'base', liquidityUsd: 200 }]);
    expect(calls).toBe(1);
  });
  it('чужие токены в выдаче поиска игнорируются', async () => {
    const other = { relationships: { network: { data: { id: 'bsc' } }, base_token: { data: { id: 'bsc_0xabc' } }, quote_token: { data: { id: 'bsc_0xdef' } } }, attributes: { reserve_in_usd: '9' } };
    const r = await withFetch((u) => (u.includes('/search/pools') ? new Response(JSON.stringify({ data: [other] }), { status: 200 }) : notFound()), () => geckoDetect(ADDR));
    expect(r).toEqual([]);
  });
});

describe('ключ CoinGecko и лимиты', () => {
  it('с ключом идёт на api.coingecko.com с заголовком', async () => {
    configureGecko('KEY123');
    const seen: { url: string; key: string | null }[] = [];
    const real = globalThis.fetch;
    (globalThis as any).fetch = async (url: string, init: any) => { seen.push({ url: String(url), key: init?.headers?.['x-cg-demo-api-key'] ?? null }); return new Response('{}', { status: 404 }); };
    try { await geckoMarket('eth', ADDR); } finally { (globalThis as any).fetch = real; configureGecko(''); }
    expect(seen[0].url.startsWith('https://api.coingecko.com/api/v3/onchain/networks/eth/')).toBe(true);
    expect(seen[0].key).toBe('KEY123');
  });
  it('429 на поиске — сразу ошибка, без опроса всех сетей', async () => {
    let calls = 0;
    let threw = false;
    try { await withFetch(() => { calls++; return new Response('{}', { status: 429 }); }, () => geckoDetect(ADDR)); } catch { threw = true; }
    expect(threw).toBe(true);
    expect(calls).toBeLessThan(3);
  });
});
