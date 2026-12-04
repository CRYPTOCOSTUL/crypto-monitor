import { describe, it, expect } from 'vitest';
import { solanaMarket } from '../src/sources/solana';

const MINT = 'MEW1gQWJ3nEXg2qgERiKu7FAFj79PHvQVREQUzScPP5';
async function withFetch<T>(handler: (url: string) => Response, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  (globalThis as any).fetch = async (url: string) => handler(String(url));
  try { return await fn(); } finally { (globalThis as any).fetch = real; }
}
const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });

describe('solanaMarket', () => {
  const jup = [{ id: MINT, liquidity: 6406444.4, fdv: 26638262, mcap: 26638262, stats24h: { priceChange: -3.5, buyVolume: 100, sellVolume: 300 } }];
  const ray = { data: { data: [{ tvl: 6142452, openTime: '1711430515', day: { volume: 318015 } }, { tvl: 10, openTime: '1811430515', day: { volume: 1 } }] } };

  it('Jupiter даёт деньги в пуле и оценку, Raydium — возраст', async () => {
    const r = await withFetch((u) => (u.includes('jup.ag') ? json(jup) : json(ray)), () => solanaMarket(MINT));
    expect(r.found).toBe(true);
    expect(r.liquidityUsd).toBe(6406444.4);
    expect(r.fdvUsd).toBe(26638262);
    expect(r.volume24hUsd).toBe(400);
    expect(r.priceChange24h).toBe(-3.5);
    expect(Math.round((r.pairAgeHours as number) / 24)).toBeGreaterThan(500); // открыт в марте 2024
  });
  it('если Jupiter молчит, хватает Raydium', async () => {
    const r = await withFetch((u) => (u.includes('jup.ag') ? new Response('{}', { status: 500 }) : json(ray)), () => solanaMarket(MINT));
    expect(r.found).toBe(true);
    expect(r.liquidityUsd).toBeGreaterThan(6_000_000);
  });
  it('оба молчат — ошибка, а не «токен не найден»', async () => {
    let threw = false;
    try { await withFetch(() => new Response('{}', { status: 500 }), () => solanaMarket(MINT)); } catch { threw = true; }
    expect(threw).toBe(true);
  });
  it('токена нет ни там, ни там — found: false', async () => {
    const r = await withFetch((u) => (u.includes('jup.ag') ? json([]) : json({ data: { data: [] } })), () => solanaMarket(MINT));
    expect(r.found).toBe(false);
  });
});

describe('GoPlus Solana: проверенные токены', () => {
  const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  // Сокращённый ответ GoPlus для USDC: у Circle есть право заморозки и выпуска, но токен в списке проверенных
  const gp = (trusted: number) => ({
    code: 1,
    result: {
      [USDC]: {
        freezable: { status: '1' }, mintable: { status: '1' }, balance_mutable_authority: { status: '0' },
        non_transferable: '0', holder_count: '9791391', holders: [], trusted_token: trusted,
      },
    },
  });

  it('USDC в Solana: заморозка и выпуск не делают риск высоким', async () => {
    const { fetchGoPlus } = await import('../src/sources/goplus');
    const { assess } = await import('../src/risk/engine');
    const { buildInput } = await import('../src/risk/collect');
    const run = async (trusted: number) => {
      const s = await withFetch(() => json(gp(trusted)), () => fetchGoPlus('sol', USDC));
      const dex = { found: true, liquidityUsd: 80_000_000, pairAgeHours: 24 * 900, fdvUsd: 7e9 };
      return { s, r: assess(buildInput({ goplus: s, dex, honeypot: null }, { tradeSimulated: false })) };
    };
    const ok = await run(1);
    expect(ok.s.trustList).toBe(true);
    expect(ok.r.level).toBe('low');
    expect(ok.r.flags.find((f) => f.id === 'blockable-sells')?.title).toBe('Владелец может заморозить отдельные адреса');
    // тот же набор прав у неизвестного токена — по-прежнему опасно
    const unknown = await run(0);
    expect(unknown.r.level).toBe('high');
  });
});
