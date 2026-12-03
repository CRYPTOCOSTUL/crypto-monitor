// dexscreener.ts — DexScreener: ликвидность и возраст торговой пары.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Chain, SourceSignals } from '../types';
import { getJson } from '../http';
import { TtlCache } from '../cache';
import type { KvLike } from '../env';
import { geckoDetect, geckoMarket } from './gecko';
import { honeypotDetect } from './honeypot';
import { solanaMarket } from './solana';

// Один ответ DexScreener переиспользуем: и для определения сети, и для проверки.
// При лимите запросов (429) ждём секунду и пробуем ещё раз.
const pairsCache = new TtlCache<any[]>(2 * 60 * 1000, 300);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchPairs(address: string, dexChain?: string, attempts = 3): Promise<any[]> {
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
        if (!(e instanceof Error) || e.message !== 'HTTP 429' || attempt >= attempts - 1) throw e;
        await sleep(1000 * (attempt + 1));
      }
    }
    pairs = Array.isArray(d?.pairs) ? d.pairs : [];
  } catch (e) {
    if (!(e instanceof Error) || e.message !== 'HTTP 429') throw e;
    console.warn('[dexscreener] 429, пробуем запасной метод');
    if (dexChain) {
      // Сеть известна: другой метод DexScreener
      const d2 = await getJson<any>(`https://api.dexscreener.com/tokens/v1/${dexChain}/${address}`, 6000, {}, 120);
      pairs = Array.isArray(d2) ? d2 : [];
    } else {
      // Сеть неизвестна: общий поиск; берём только пары, где наш токен — один из двух
      const d2 = await getJson<any>(`https://api.dexscreener.com/latest/dex/search?q=${address}`, 6000, {}, 120);
      const low = address.toLowerCase();
      pairs = (Array.isArray(d2?.pairs) ? d2.pairs : []).filter((p: any) =>
        String(p?.baseToken?.address).toLowerCase() === low || String(p?.quoteToken?.address).toLowerCase() === low);
    }
  }
  pairsCache.set(key, pairs);
  return pairs;
}

const CHAIN_ID: Record<Chain, string> = {
  eth: 'ethereum', bsc: 'bsc', base: 'base', arb: 'arbitrum', poly: 'polygon', op: 'optimism', avax: 'avalanche', sol: 'solana',
};

export async function fetchDex(chain: Chain, address: string): Promise<SourceSignals> {
  let all: any[];
  try {
    all = await fetchPairs(address, CHAIN_ID[chain]);
  } catch (e) {
    // DexScreener недоступен (часто 429 с общих адресов Cloudflare) — берём рыночные данные у GeckoTerminal
    if (chain === 'sol') {
      // Для Solana есть свои бесплатные источники (Jupiter и Raydium)
      console.warn('[dexscreener] недоступен, берём данные у Jupiter и Raydium');
      try { const m = await solanaMarket(address); if (m.found) return m; } catch { /* пробуем GeckoTerminal */ }
    }
    console.warn('[dexscreener] недоступен, берём данные у GeckoTerminal');
    try { return await geckoMarket(chain, address); } catch { throw e; }
  }
  const pairs: any[] = all.filter((p: any) => p?.chainId === CHAIN_ID[chain]);
  if (pairs.length === 0) return { found: false };

  const liq = (p: any) => Number(p?.liquidity?.usd) || 0;
  const liquidityUsd = pairs.reduce((s, p) => s + liq(p), 0);
  const top = [...pairs].sort((a, b) => liq(b) - liq(a))[0];
  const created = Number(top?.pairCreatedAt);
  const pairAgeHours = Number.isFinite(created) && created > 0 ? Math.max(0, (Date.now() - created) / 3_600_000) : null;

  const volume24hUsd = pairs.reduce((s, p) => s + (Number(p?.volume?.h24) || 0), 0);
  const change = Number(top?.priceChange?.h24);
  return {
    found: true,
    liquidityUsd,
    pairAgeHours,
    fdvUsd: Number(top?.fdv) > 0 ? Number(top.fdv) : null,
    marketCapUsd: Number(top?.marketCap) > 0 ? Number(top.marketCap) : null,
    volume24hUsd: volume24hUsd > 0 ? volume24hUsd : null,
    priceChange24h: top?.priceChange?.h24 !== undefined && Number.isFinite(change) ? change : null,
  };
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

// Сеть токена почти не меняется, поэтому найденный результат помним неделю (если есть хранилище KV).
export async function detectChains(address: string, kv?: KvLike): Promise<DetectedChain[]> {
  const key = `det:${address.toLowerCase()}`;
  if (kv) {
    try {
      const raw = await kv.get(key);
      const v = raw ? JSON.parse(raw) : null;
      if (Array.isArray(v) && v.length > 0) return v as DetectedChain[];
    } catch { /* нет кэша — идём в DexScreener */ }
  }
  let chains: DetectedChain[];
  try {
    chains = pickChains(await fetchPairs(address, undefined, 3));
  } catch (e) {
    // DexScreener недоступен (лимит запросов): спрашиваем GeckoTerminal
    console.warn(`[detect] DexScreener недоступен (${e instanceof Error ? e.message : String(e)}), пробуем GeckoTerminal`);
    try {
      chains = await geckoDetect(address);
    } catch (e2) {
      // GeckoTerminal тоже недоступен: пробуем Honeypot.is (Ethereum, BNB Chain, Base)
      console.warn(`[detect] GeckoTerminal недоступен (${e2 instanceof Error ? e2.message : String(e2)}), пробуем Honeypot.is`);
      chains = await honeypotDetect(address).catch(() => []);
      if (chains.length === 0) throw e2; // ничего не нашли: пусть пользователь выберет сеть сам
    }
  }
  if (kv && chains.length > 0) {
    try { await kv.put(key, JSON.stringify(chains), { expirationTtl: 7 * 24 * 3600 }); } catch { /* не страшно */ }
  }
  return chains;
}
