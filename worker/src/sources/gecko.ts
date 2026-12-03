// gecko.ts — запасной способ определить сеть токена через GeckoTerminal (когда DexScreener недоступен).
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Chain, SourceSignals } from '../types';
import type { DetectedChain } from './dexscreener';
import { getJson } from '../http';

// Ключ CoinGecko Demo (необязателен). С ним запросы идут через api.coingecko.com и лимит считается по ключу,
// а не по общему адресу Cloudflare, где публичный GeckoTerminal часто отвечает 429.
let geckoKey = '';
export function configureGecko(key?: string): void { geckoKey = (key ?? '').trim(); }
const base = () => (geckoKey ? 'https://api.coingecko.com/api/v3/onchain' : 'https://api.geckoterminal.com/api/v2');
const authHeaders = (): Record<string, string> => (geckoKey ? { 'x-cg-demo-api-key': geckoKey } : {});

const NETWORK: Partial<Record<Chain, string>> = {
  eth: 'eth', bsc: 'bsc', base: 'base', arb: 'arbitrum', poly: 'polygon_pos', op: 'optimism', avax: 'avax', sol: 'solana',
};

// Сначала самые популярные сети, остальные — только если там ничего не нашли
const WAVES: Chain[][] = [['eth', 'bsc', 'base'], ['arb', 'poly', 'op', 'avax']];

type Probe = { chain: Chain; liquidityUsd: number } | null; // null — в этой сети токена нет

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Один повтор при лимите запросов (429), причину сбоя пишем в лог
async function getGecko<T>(path: string): Promise<T> {
  const url = base() + path;
  try {
    return await getJson<T>(url, 6000, authHeaders(), 120);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg !== 'HTTP 429') { if (msg !== 'HTTP 404') console.warn('[gecko]', msg, path); throw e; }
    await sleep(1500);
    try { return await getJson<T>(url, 6000, authHeaders(), 120); } catch (e2) {
      if (!(e2 instanceof Error && e2.message === 'HTTP 404')) console.warn('[gecko]', e2 instanceof Error ? e2.message : String(e2), path);
      throw e2;
    }
  }
}

async function probe(chain: Chain, address: string): Promise<Probe> {
  try {
    const d = await getGecko<any>(`/networks/${NETWORK[chain]}/tokens/${address}`);
    const attrs = d?.data?.attributes;
    if (!attrs) return null;
    return { chain, liquidityUsd: Number(attrs.total_reserve_in_usd) || 0 };
  } catch (e) {
    if (e instanceof Error && e.message === 'HTTP 404') return null; // токена в этой сети нет
    throw e; // сбой или лимит — это не «нет токена»
  }
}

const NET_TO_CHAIN: Record<string, Chain> = Object.fromEntries(
  Object.entries(NETWORK).filter(([c]) => c !== 'sol').map(([c, n]) => [n as string, c as Chain]));

// Один запрос вместо опроса каждой сети: поиск пулов по адресу токена. Пусто или сбой — вернёт null.
async function searchNetworks(address: string): Promise<DetectedChain[] | null> {
  try {
    const d = await getGecko<any>(`/search/pools?query=${address}&page=1`);
    const low = address.toLowerCase();
    const sums = new Map<Chain, number>();
    for (const p of Array.isArray(d?.data) ? d.data : []) {
      const ours = [p?.relationships?.base_token?.data?.id, p?.relationships?.quote_token?.data?.id]
        .some((id) => String(id).toLowerCase().endsWith('_' + low));
      const chain = NET_TO_CHAIN[String(p?.relationships?.network?.data?.id)];
      if (!ours || !chain) continue;
      sums.set(chain, (sums.get(chain) ?? 0) + (Number(p?.attributes?.reserve_in_usd) || 0));
    }
    if (sums.size === 0) { console.warn('[gecko] поиск не нашёл токен, pools:', Array.isArray(d?.data) ? d.data.length : 'нет data'); return null; }
    return [...sums.entries()].map(([chain, liquidityUsd]) => ({ chain, liquidityUsd })).sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  } catch (e) {
    // Лимит запросов: опрос по сетям только усугубит, сразу сообщаем об ошибке
    if (e instanceof Error && e.message === 'HTTP 429') throw new Error('GeckoTerminal: лимит запросов (429)');
    return null;
  }
}

// Возвращает сети, где токен найден (самая ликвидная первая). Бросает ошибку, если хоть одна сеть не ответила.
export async function geckoDetect(address: string): Promise<DetectedChain[]> {
  const quick = await searchNetworks(address);
  if (quick) return quick;
  const found: DetectedChain[] = [];
  let failed = false;
  for (const wave of WAVES) {
    const res = await Promise.allSettled(wave.map((c) => probe(c, address)));
    for (const r of res) {
      if (r.status === 'rejected') failed = true;
      else if (r.value) found.push(r.value);
    }
    if (found.length > 0) break;
  }
  // Если часть сетей не ответила, надёжно выбрать сеть нельзя (токен мог быть именно там)
  if (failed) throw new Error('GeckoTerminal ответил не полностью');
  return found.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
}

// Запасной источник рыночных данных (когда DexScreener отдаёт 429): пулы токена в GeckoTerminal.
export async function geckoMarket(chain: Chain, address: string): Promise<SourceSignals> {
  const net = NETWORK[chain];
  if (!net) throw new Error('нет сети в GeckoTerminal');
  let d: any;
  try {
    d = await getGecko<any>(`/networks/${net}/tokens/${address}/pools?page=1`);
  } catch (e) {
    if (e instanceof Error && e.message === 'HTTP 404') return { found: false };
    throw e;
  }
  const pools: any[] = Array.isArray(d?.data) ? d.data : [];
  if (pools.length === 0) return { found: false };
  const liq = (p: any) => Number(p?.attributes?.reserve_in_usd) || 0;
  const num = (v: any) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  const top = [...pools].sort((a, b) => liq(b) - liq(a))[0];
  const created = Date.parse(top?.attributes?.pool_created_at);
  const volume = pools.reduce((sum, p) => sum + (Number(p?.attributes?.volume_usd?.h24) || 0), 0);
  const fdv = num(top?.attributes?.fdv_usd);
  const mc = num(top?.attributes?.market_cap_usd);
  return {
    found: true,
    liquidityUsd: pools.reduce((sum, p) => sum + liq(p), 0),
    pairAgeHours: Number.isFinite(created) ? Math.max(0, (Date.now() - created) / 3_600_000) : null,
    fdvUsd: fdv && fdv > 0 ? fdv : null,
    marketCapUsd: mc && mc > 0 ? mc : null,
    volume24hUsd: volume > 0 ? volume : null,
    priceChange24h: num(top?.attributes?.price_change_percentage?.h24),
  };
}

// Свежие пулы сети (GeckoTerminal /new_pools): токены, которые только что вышли на рынок.
export interface NewPool { chain: Chain; address: string; name: string; liquidityUsd: number; createdAt: number }

export async function geckoNewPools(chain: Chain): Promise<NewPool[]> {
  const net = NETWORK[chain];
  if (!net) return [];
  const d = await getGecko<any>(`/networks/${net}/new_pools?page=1`);
  const out: NewPool[] = [];
  for (const p of Array.isArray(d?.data) ? d.data : []) {
    const id = String(p?.relationships?.base_token?.data?.id ?? '');          // вид «bsc_0x…»
    const address = id.includes('_') ? id.slice(id.indexOf('_') + 1) : '';
    const created = Date.parse(p?.attributes?.pool_created_at);
    if (!address || !Number.isFinite(created)) continue;
    out.push({ chain, address, name: String(p?.attributes?.name ?? '').slice(0, 40), liquidityUsd: Number(p?.attributes?.reserve_in_usd) || 0, createdAt: created });
  }
  return out;
}
