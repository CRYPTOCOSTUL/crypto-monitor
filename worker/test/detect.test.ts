import { describe, it, expect } from 'vitest';
import { pickChains } from '../src/sources/dexscreener';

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
});
