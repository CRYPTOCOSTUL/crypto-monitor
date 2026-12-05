// wallets/balances.ts — монеты на кошельке по публичным данным блокчейнов (без ключей API).
//   EVM: Ethereum — ethplorer (все токены с ценой); BNB Chain, Polygon, Arbitrum, Base, Optimism, Avalanche —
//        публичные RPC: родная монета и основные токены (USDT, USDC, WETH, WBTC…).
//   Solana — Jupiter (остатки, названия, цены), запасной путь — RPC; Bitcoin — mempool.space; TON — tonapi.io; TRON — TronGrid.
// Цены родных монет — Binance. Мелочь дешевле $0,01 и токены без цены (часто спам-раздачи) скрываем и считаем.
import { getJson, postJson } from '../http';
import { livePrices } from '../demo/prices';
import { isWalletAddress } from '../../../src/lib/wallets.js';

export interface Holding { sym: string; name: string; net: string; amount: number; price: number | null; value: number | null; logo?: string }
export interface WalletBalances { chain: string; address: string; total: number; items: Holding[]; hidden: number; failed: string[]; t: number }

export interface Fetchers {
  get: <T>(url: string, timeoutMs?: number, headers?: Record<string, string>) => Promise<T>;
  post: <T>(url: string, body: unknown, timeoutMs?: number) => Promise<T>;
  prices: (syms: string[]) => Promise<Record<string, number>>;
}
const live: Fetchers = { get: (u, t, h) => getJson(u, t ?? 8000, h ?? {}), post: (u, b, t) => postJson(u, b, t ?? 8000), prices: (s) => livePrices.tickers(s) };

const STABLE = new Set(['USDT', 'USDC', 'USDC.e', 'DAI', 'FDUSD', 'USDD', 'TUSD', 'USDe', 'PYUSD']);
// Обёрнутые монеты и их цена на Binance
const PRICE_AS: Record<string, string> = { WETH: 'ETH', WBTC: 'BTC', BTCB: 'BTC', cbBTC: 'BTC', WBNB: 'BNB', WPOL: 'POL', WAVAX: 'AVAX', WSOL: 'SOL' };
const MIN_VALUE = 0.01;

const toNum = (raw: string | number | bigint, decimals: number) => {
  const s = BigInt(raw).toString().padStart(decimals + 1, '0');
  return Number(`${s.slice(0, s.length - decimals)}.${s.slice(s.length - decimals) || '0'}`);
};

// ---------- EVM ----------
interface Net { id: string; name: string; rpc: string; native: string; tokens: [string, string, number][] }
export const EVM_NETS: Net[] = [
  { id: 'bsc', name: 'BNB Chain', rpc: 'https://bsc-rpc.publicnode.com', native: 'BNB', tokens: [
    ['USDT', '0x55d398326f99059fF775485246999027B3197955', 18], ['USDC', '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', 18],
    ['ETH', '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', 18], ['BTCB', '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', 18],
    ['FDUSD', '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409', 18], ['CAKE', '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', 18]] },
  { id: 'polygon', name: 'Polygon', rpc: 'https://polygon-bor-rpc.publicnode.com', native: 'POL', tokens: [
    ['USDT', '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', 6], ['USDC', '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', 6],
    ['USDC.e', '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', 6], ['WETH', '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', 18],
    ['WBTC', '0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6', 8]] },
  { id: 'arbitrum', name: 'Arbitrum', rpc: 'https://arbitrum-one-rpc.publicnode.com', native: 'ETH', tokens: [
    ['USDT', '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', 6], ['USDC', '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 6],
    ['ARB', '0x912CE59144191C1204E64559FE8253a0e49E6548', 18], ['WETH', '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', 18],
    ['WBTC', '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', 8]] },
  { id: 'base', name: 'Base', rpc: 'https://base-rpc.publicnode.com', native: 'ETH', tokens: [
    ['USDC', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 6], ['USDT', '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', 6],
    ['WETH', '0x4200000000000000000000000000000000000006', 18], ['cbBTC', '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', 8]] },
  { id: 'optimism', name: 'Optimism', rpc: 'https://optimism-rpc.publicnode.com', native: 'ETH', tokens: [
    ['USDC', '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', 6], ['USDT', '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', 6],
    ['OP', '0x4200000000000000000000000000000000000042', 18], ['WETH', '0x4200000000000000000000000000000000000006', 18]] },
  { id: 'avalanche', name: 'Avalanche', rpc: 'https://avalanche-c-chain-rpc.publicnode.com', native: 'AVAX', tokens: [
    ['USDC', '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', 6], ['USDT', '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', 6]] },
];

// Сырые остатки сети: [символ, количество]
export async function evmRpcBalances(net: Net, address: string, f: Fetchers): Promise<[string, number][]> {
  const data = `0x70a08231${address.slice(2).toLowerCase().padStart(64, '0')}`; // balanceOf(address)
  const calls = [
    { jsonrpc: '2.0', id: 0, method: 'eth_getBalance', params: [address, 'latest'] },
    ...net.tokens.map(([, token], i) => ({ jsonrpc: '2.0', id: i + 1, method: 'eth_call', params: [{ to: token, data }, 'latest'] })),
  ];
  const res = await f.post<{ id: number; result?: string }[]>(net.rpc, calls);
  if (!Array.isArray(res)) throw new Error('RPC: неожиданный ответ');
  const out: [string, number][] = [];
  for (const r of res) {
    if (typeof r?.result !== 'string' || !/^0x[0-9a-fA-F]*$/.test(r.result) || /^0x0*$/.test(r.result)) continue;
    if (r.id === 0) out.push([net.native, toNum(BigInt(r.result), 18)]);
    else { const t = net.tokens[r.id - 1]; if (t) out.push([t[0], toNum(BigInt(r.result), t[2])]); }
  }
  return out;
}

// Ethereum целиком: ETH и все токены с ценой. Спам с «ценой» без торгов отсекаем по объёму за сутки.
export function parseEthplorer(d: any): { items: Holding[]; hidden: number } {
  const items: Holding[] = [];
  let hidden = 0;
  const eth = Number(d?.ETH?.balance) || 0;
  const ethPx = Number(d?.ETH?.price?.rate) || null;
  if (eth > 0) items.push({ sym: 'ETH', name: 'Ethereum', net: 'Ethereum', amount: eth, price: ethPx, value: ethPx ? eth * ethPx : null });
  for (const t of Array.isArray(d?.tokens) ? d.tokens : []) {
    const info = t?.tokenInfo ?? {};
    const dec = Number(info.decimals) || 0;
    const amount = Number(t.rawBalance ? toNum(t.rawBalance, dec) : (Number(t.balance) || 0) / 10 ** dec);
    const p = info.price;
    const known = STABLE.has(info.symbol) || PRICE_AS[info.symbol];
    const price = p && Number(p.rate) > 0 && (known || Number(p.volume24h) >= 10_000) ? Number(p.rate) : null;
    if (!(amount > 0) || price === null || amount * price < MIN_VALUE) { hidden++; continue; }
    items.push({ sym: String(info.symbol || '?').slice(0, 12), name: String(info.name || info.symbol || '').slice(0, 40), net: 'Ethereum', amount, price, value: amount * price });
  }
  return { items, hidden };
}

async function evm(address: string, f: Fetchers) {
  const failed: string[] = [];
  const items: Holding[] = [];
  let hidden = 0;
  const raw: [string, string, number][] = []; // [сеть, символ, количество]
  await Promise.all([
    f.get<any>(`https://api.ethplorer.io/getAddressInfo/${address}?apiKey=freekey`, 9000)
      .then((d) => { const r = parseEthplorer(d); items.push(...r.items); hidden += r.hidden; })
      .catch(() => evmRpcBalances({ id: 'eth', name: 'Ethereum', rpc: 'https://ethereum-rpc.publicnode.com', native: 'ETH', tokens: [
        ['USDT', '0xdAC17F958D2ee523a2206206994597C13D831ec7', 6], ['USDC', '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 6],
        ['WBTC', '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', 8]] }, address, f)
        .then((r) => r.forEach(([s, n]) => raw.push(['Ethereum', s, n])))
        .catch(() => failed.push('Ethereum'))),
    ...EVM_NETS.map((net) => evmRpcBalances(net, address, f)
      .then((r) => r.forEach(([s, n]) => raw.push([net.name, s, n])))
      .catch(() => failed.push(net.name))),
  ]);
  return { items, hidden, raw, failed };
}

// ---------- Solana ----------
// Остатки — Jupiter (одним запросом, даже если на кошельке сотни спам-токенов), запасной путь — RPC.
// Названия и цены — каталог токенов Jupiter: берём проверенные или с ликвидностью от $10 000.
const SOL_RPC = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];
const SPL = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
const SOL_STABLE: Record<string, string> = { EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC', Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT' };
const JUP = 'https://lite-api.jup.ag';

// Каталог Jupiter → { mint: { sym, name, price, logo } } для настоящих токенов
type JupToken = { sym: string; name: string; price: number; logo?: string; verified: boolean; liq: number };
export function jupTokens(list: any[]): Record<string, JupToken> {
  const out: Record<string, JupToken> = {};
  for (const t of Array.isArray(list) ? list : []) {
    const price = Number(t?.usdPrice);
    if (!t?.id || !(price > 0) || !(t.isVerified === true || Number(t.liquidity) >= 10_000)) continue;
    out[t.id] = { sym: String(t.symbol || '?').slice(0, 12), name: String(t.name || '').slice(0, 40), price, logo: t.icon || undefined, verified: t.isVerified === true, liq: Number(t.liquidity) || 0 };
  }
  return out;
}

async function solHoldings(address: string, f: Fetchers): Promise<{ sol: number; tokens: Record<string, number>; partial: boolean }> {
  try {
    const d = await f.get<Record<string, { uiAmount?: number }>>(`${JUP}/ultra/v1/balances/${address}`, 8000);
    if (!d || typeof d !== 'object' || 'error' in d) throw new Error('Jupiter: нет данных');
    const tokens: Record<string, number> = {};
    for (const [mint, v] of Object.entries(d)) if (mint !== 'SOL' && Number(v?.uiAmount) > 0) tokens[mint] = Number(v.uiAmount);
    return { sol: Number(d.SOL?.uiAmount) || 0, tokens, partial: false };
  } catch { /* запасной путь — RPC */ }
  const rpc = async (method: string, params: unknown[]) => {
    let err: unknown;
    for (const url of SOL_RPC) {
      try {
        const r = await f.post<any>(url, { jsonrpc: '2.0', id: 1, method, params });
        if (r?.error) throw new Error(String(r.error.message ?? 'RPC error'));
        return r;
      } catch (e) { err = e; }
    }
    throw err instanceof Error ? err : new Error(String(err));
  };
  let partial = false;
  const [bal, ...accs] = await Promise.all([
    rpc('getBalance', [address]),
    ...SPL.map((programId) => rpc('getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed' }]).catch(() => { partial = true; return null; })),
  ]);
  const tokens: Record<string, number> = {};
  for (const r of accs) for (const a of (r as any)?.result?.value ?? []) {
    const info = a?.account?.data?.parsed?.info;
    const n = Number(info?.tokenAmount?.uiAmountString);
    if (info?.mint && n > 0) tokens[info.mint] = (tokens[info.mint] ?? 0) + n;
  }
  return { sol: (Number(bal?.result?.value) || 0) / 1e9, tokens, partial };
}

async function sol(address: string, f: Fetchers) {
  const h = await solHoldings(address, f);
  const raw: [string, string, number][] = [];
  if (h.sol > 0) raw.push(['Solana', 'SOL', h.sol]);
  const mints = Object.keys(h.tokens).filter((m) => !SOL_STABLE[m]);
  for (const [m, sym] of Object.entries(SOL_STABLE)) if (h.tokens[m]) raw.push(['Solana', sym, h.tokens[m]]);
  const meta: ReturnType<typeof jupTokens> = {};
  for (let i = 0; i < mints.length && i < 300; i += 100) {
    try { Object.assign(meta, jupTokens(await f.get<any[]>(`${JUP}/tokens/v2/search?query=${mints.slice(i, i + 100).join(',')}`, 8000))); } catch { /* без цен */ }
  }
  const items: Holding[] = [];
  let hidden = 0;
  for (const m of mints) {
    const t = meta[m];
    // токен «стоит» больше, чем есть денег в его пулах, — обычно раздача-приманка: продать её по такой цене нельзя
    if (!t || h.tokens[m] * t.price < MIN_VALUE || (t.liq > 0 ? h.tokens[m] * t.price > t.liq : !t.verified)) { hidden++; continue; }
    items.push({ sym: t.sym, name: t.name, net: 'Solana', amount: h.tokens[m], price: t.price, value: h.tokens[m] * t.price, logo: t.logo });
  }
  return { items, hidden, raw, failed: h.partial ? ['токены Solana'] : [] };
}

// ---------- Bitcoin ----------
async function btc(address: string, f: Fetchers) {
  const d = await f.get<any>(`https://mempool.space/api/address/${address}`);
  const st = (k: string) => (Number(d?.chain_stats?.[k]) || 0) + (Number(d?.mempool_stats?.[k]) || 0);
  const amount = (st('funded_txo_sum') - st('spent_txo_sum')) / 1e8;
  return { items: [] as Holding[], hidden: 0, raw: amount > 0 ? [['Bitcoin', 'BTC', amount]] as [string, string, number][] : [], failed: [] as string[] };
}

// ---------- TON ----------
export function parseTonJettons(d: any): { items: Holding[]; hidden: number } {
  const items: Holding[] = [];
  let hidden = 0;
  for (const b of Array.isArray(d?.balances) ? d.balances : []) {
    const j = b?.jetton ?? {};
    const amount = toNum(String(b?.balance ?? '0').replace(/\D/g, '') || '0', Number(j.decimals) || 9);
    const price = Number(b?.price?.prices?.USD) || 0;
    // непроверенные жетоны TON часто спам с «ценой» — показываем только из белого списка tonapi
    if (!(amount > 0) || j.verification !== 'whitelist' || !(price > 0) || amount * price < MIN_VALUE) { hidden++; continue; }
    items.push({ sym: String(j.symbol || '?').slice(0, 12), name: String(j.name || '').slice(0, 40), net: 'TON', amount, price, value: amount * price, logo: j.image });
  }
  return { items, hidden };
}

async function ton(address: string, f: Fetchers) {
  const a = encodeURIComponent(address);
  const [acc, jet] = await Promise.all([
    f.get<any>(`https://tonapi.io/v2/accounts/${a}`),
    f.get<any>(`https://tonapi.io/v2/accounts/${a}/jettons?currencies=usd`).catch(() => null),
  ]);
  const raw: [string, string, number][] = [];
  const nano = Number(acc?.balance) || 0;
  if (nano > 0) raw.push(['TON', 'TON', nano / 1e9]);
  const j = jet ? parseTonJettons(jet) : { items: [], hidden: 0 };
  return { ...j, raw, failed: jet ? [] : ['жетоны TON'] };
}

// ---------- TRON ----------
const TRC20: Record<string, [string, number]> = {
  TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: ['USDT', 6], TEkxiTehnzSmSe2XqrBj4w32RUN966rdz8: ['USDC', 6],
  TPYmHEhy5n8TCEfYGqW2rPxsghSfzghPDn: ['USDD', 18], TAFjULxiVgT4qWk6UZwjqwZXTSaGaqnVp4: ['BTT', 18],
  TCFLL5dx5ZJdKnWuesXxi1VPwjLVmWZZy9: ['JST', 18], TSSMHYeV2uE9qYH95DqyoCuNCzEL1NvU3S: ['SUN', 18], TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7: ['WIN', 6],
};
async function tron(address: string, f: Fetchers) {
  const d = await f.get<any>(`https://api.trongrid.io/v1/accounts/${address}`);
  const a = d?.data?.[0];
  const raw: [string, string, number][] = [];
  let hidden = 0;
  if (!a) return { items: [] as Holding[], hidden, raw, failed: [] as string[] };
  if (Number(a.balance) > 0) raw.push(['TRON', 'TRX', Number(a.balance) / 1e6]);
  for (const row of Array.isArray(a.trc20) ? a.trc20 : []) {
    for (const [contract, v] of Object.entries(row ?? {})) {
      const k = TRC20[contract];
      if (!k) { hidden++; continue; }
      const n = toNum(String(v).replace(/\D/g, '') || '0', k[1]);
      if (n > 0) raw.push(['TRON', k[0], n]);
    }
  }
  return { items: [] as Holding[], hidden, raw, failed: [] as string[] };
}

const NAMES: Record<string, string> = {
  BTC: 'Bitcoin', ETH: 'Ethereum', BNB: 'BNB', POL: 'Polygon', AVAX: 'Avalanche', SOL: 'Solana', TON: 'Toncoin', TRX: 'TRON',
  USDT: 'Tether USD', USDC: 'USD Coin', 'USDC.e': 'USD Coin (мост)', FDUSD: 'First Digital USD', USDD: 'USDD', ARB: 'Arbitrum', OP: 'Optimism',
  CAKE: 'PancakeSwap', WETH: 'Wrapped Ether', WBTC: 'Wrapped Bitcoin', BTCB: 'Bitcoin (BNB Chain)', cbBTC: 'Coinbase Wrapped BTC',
  BTT: 'BitTorrent', JST: 'JUST', SUN: 'SUN', WIN: 'WINkLink',
};

export async function walletBalances(chain: string, address: string, f: Fetchers = live, now = Date.now()): Promise<WalletBalances> {
  if (!isWalletAddress(chain, address)) throw new Error('bad address');
  const run = { evm, sol, btc, ton, tron }[chain as 'evm'];
  const r = await run(address, f);
  // Цены для монет из «сырых» остатков: стейблкоины — $1, остальное — Binance
  const need = [...new Set(r.raw.map(([, s]) => PRICE_AS[s] ?? s).filter((s) => !STABLE.has(s)))];
  let px: Record<string, number> = {};
  if (need.length) { try { px = await f.prices(need); } catch { /* без цен */ } }
  const items = [...r.items];
  let hidden = r.hidden;
  for (const [net, sym, amount] of r.raw) {
    const price = STABLE.has(sym) ? 1 : px[PRICE_AS[sym] ?? sym] ?? null;
    const value = price != null ? amount * price : null;
    if (value != null && value < MIN_VALUE) { hidden++; continue; }
    items.push({ sym, name: NAMES[sym] ?? sym, net, amount, price, value });
  }
  items.sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const total = items.reduce((s, i) => s + (i.value ?? 0), 0);
  return { chain, address, total, items, hidden, failed: r.failed, t: now };
}
