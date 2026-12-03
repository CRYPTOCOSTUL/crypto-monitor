// dexscreener.ts — DexScreener: ликвидность и возраст торговой пары.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Chain, SourceSignals } from '../types';
import { getJson } from '../http';
import { TtlCache } from '../cache';

// Один ответ DexScreener переиспользуем: и для определения сети, и для проверки.
// При лимите запросов (429) ждём секунду и пробуем ещё раз.
const pairsCache = new TtlCache<any[]>(2 * 60 * 1000, 300);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchPairs(address: string, dexChain?: string): Promise<any[]> {
  const key = address.toLowerCase();
  const hit = pairsCache.get(key);
  if (hit) return hit;
  const url = `https://api.dexscreener.com/latest/dex/tokens/${address}`;
  let pairs: any[];
  try {
    let d: any;
    for (let attempt = 0; ; attempt++) {
      try {
        d = await getJson<any>(url, 6000, {}, 120);
        break;
      } catch (e) {
        // Лимит запросов (429): ждём всё дольше и пробуем снова, всего 3 попытки
        if (!(e instanceof Error) || e.message !== 'HTTP 429' || attempt >= 2) throw e;
        await sleep(1000 * (attempt + 1));
      }
    }
    pairs = Array.isArray(d?.pairs) ? d.pairs : [];
  } catch (e) {
    // Запасной путь: другой метод DexScreener для известной сети
    if (!dexChain || !(e instanceof Error) || e.message !== 'HTTP 429') throw e;
    console.warn('[dexscreener] 429, пробуем запасной метод');
    const d2 = await getJson<any>(`https://api.dexscreener.com/tokens/v1/${dexChain}/${address}`, 6000, {}, 120);
    pairs = Array.isArray(d2) ? d2 : [];
  }
  pairsCache.set(key, pairs);
  return pairs;
}

const CHAIN_ID: Record<Chain, string> = {
  eth: 'ethereum', bsc: 'bsc', base: 'base', arb: 'arbitrum', poly: 'polygon', op: 'optimism', avax: 'avalanche', sol: 'solana',
};

export async function fetchDex(chain: Chain, address: string): Promise<SourceSignals> {
  const pairs: any[] = (await fetchPairs(address, CHAIN_ID[chain])).filter((p: any) => p?.chainId === CHAIN_ID[chain]);
  if (pairs.length === 0) return { found: false };

  const liq = (p: any) => Number(p?.liquidity?.usd) || 0;
  const liquidityUsd = pairs.reduce((s, p) => s + liq(p), 0);
  const top = [...pairs].sort((a, b) => liq(b) - liq(a))[0];
  const created = Number(top?.pairCreatedAt);
  const pairAgeHours = Number.isFinite(created) && created > 0 ? Math.max(0, (Date.now() - created) / 3_600_000) : null;

  return { found: true, liquidityUsd, pairAgeHours };
}

// --- Определение сети по адресу (только EVM) ---
const DEX_TO_CHAIN: Record<string, Chain> = {
  ethereum: 'eth', bsc: 'bsc', base: 'base', arbitrum: 'arb', polygon: 'poly', optimism: 'op', avalanche: 'avax',
};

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
  return pickChains(await fetchPairs(address));
}
