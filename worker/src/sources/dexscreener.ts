// dexscreener.ts — DexScreener: ликвидность и возраст торговой пары.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Chain, SourceSignals } from '../types';
import { getJson } from '../http';

const CHAIN_ID: Record<Chain, string> = { eth: 'ethereum', bsc: 'bsc', base: 'base', sol: 'solana' };

export async function fetchDex(chain: Chain, address: string): Promise<SourceSignals> {
  const d = await getJson<any>(`https://api.dexscreener.com/latest/dex/tokens/${address}`);
  const pairs: any[] = (Array.isArray(d?.pairs) ? d.pairs : []).filter((p: any) => p?.chainId === CHAIN_ID[chain]);
  if (pairs.length === 0) return { found: false };

  const liq = (p: any) => Number(p?.liquidity?.usd) || 0;
  const liquidityUsd = pairs.reduce((s, p) => s + liq(p), 0);
  const top = [...pairs].sort((a, b) => liq(b) - liq(a))[0];
  const created = Number(top?.pairCreatedAt);
  const pairAgeHours = Number.isFinite(created) && created > 0 ? Math.max(0, (Date.now() - created) / 3_600_000) : null;

  return { found: true, liquidityUsd, pairAgeHours };
}
