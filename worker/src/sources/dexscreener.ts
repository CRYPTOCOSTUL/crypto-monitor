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

// --- Определение сети по адресу (только EVM) ---
const DEX_TO_CHAIN: Record<string, Chain> = { ethereum: 'eth', bsc: 'bsc', base: 'base' };

export interface DetectedChain { chain: Chain; liquidityUsd: number }

// Из списка пар выбирает сети, где токен торгуется; самая ликвидная — первая.
export function pickChains(pairs: any[]): DetectedChain[] {
  const sums = new Map<Chain, number>();
  for (const p of Array.isArray(pairs) ? pairs : []) {
    const c = DEX_TO_CHAIN[p?.chainId];
    if (!c) continue;
    sums.set(c, (sums.get(c) ?? 0) + (Number(p?.liquidity?.usd) || 0));
  }
  return [...sums.entries()]
    .map(([chain, liquidityUsd]) => ({ chain, liquidityUsd }))
    .sort((a, b) => b.liquidityUsd - a.liquidityUsd);
}

export async function detectChains(address: string): Promise<DetectedChain[]> {
  const d = await getJson<any>(`https://api.dexscreener.com/latest/dex/tokens/${address}`);
  return pickChains(d?.pairs);
}
