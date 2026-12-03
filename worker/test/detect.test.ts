import { describe, it, expect } from 'vitest';
import { detectChains, pickChains } from '../src/sources/dexscreener';

describe('pickChains', () => {
  it('самая ликвидная сеть идёт первой', () => {
    const r = pickChains([
      { chainId: 'ethereum', liquidity: { usd: 100 } },
      { chainId: 'bsc', liquidity: { usd: 5000 } },
      { chainId: 'bsc', liquidity: { usd: 1000 } },
    ]);
    expect(r.map((x) => x.chain)).toEqual(['bsc', 'eth']);
    expect(r[0].liquidityUsd).toBe(6000);
  });
  it('чужие сети и мусор игнорируются', () => {
    expect(pickChains([{ chainId: 'solana', liquidity: { usd: 9 } }, null as any])).toEqual([]);
    expect(pickChains(undefined as any)).toEqual([]);
  });
  it('понимает новые сети', () => {
    const r = pickChains([{ chainId: 'arbitrum', liquidity: { usd: 5 } }, { chainId: 'polygon', liquidity: { usd: 9 } }]);
    expect(r.map((x) => x.chain)).toEqual(['poly', 'arb']);
  });
  it('сеть из хранилища берётся без обращения в сеть', async () => {
    const data = new Map<string, string>([['det:0xabc', JSON.stringify([{ chain: 'bsc', liquidityUsd: 5 }])]]);
    const kv: any = { get: async (k: string) => data.get(k) ?? null, put: async () => {}, delete: async () => {}, list: async () => ({ keys: [], list_complete: true }) };
    expect(await detectChains('0xABC', kv)).toEqual([{ chain: 'bsc', liquidityUsd: 5 }]);
  });
});

describe('detectChains: третий запасной способ', () => {
  it('если DexScreener и GeckoTerminal в лимите, сеть определяет Honeypot.is', async () => {
    const real = globalThis.fetch;
    (globalThis as any).fetch = async (url: string) => {
      const u = String(url);
      if (u.includes('honeypot.is') && u.includes('chainID=56')) return new Response(JSON.stringify({ pair: { liquidity: 12345 } }), { status: 200 });
      if (u.includes('honeypot.is')) return new Response('{}', { status: 404 });
      return new Response('{}', { status: 429 });
    };
    try {
      const r = await detectChains('0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c');
      expect(r).toEqual([{ chain: 'bsc', liquidityUsd: 12345 }]);
    } finally { (globalThis as any).fetch = real; }
  }, 30_000); // внутри — паузы между повторами при лимите (429)
});
