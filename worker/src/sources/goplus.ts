// goplus.ts — GoPlus Security: налоги, права владельца, держатели, блокировка ликвидности.
// Формат ответа внешнего API нестрогий, поэтому читаем его осторожно (any).
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Chain, SourceSignals } from '../types';
import { getJson, postJson } from '../http';
import { num, flag, isDead } from './util';

const CHAIN_ID: Record<string, string> = { eth: '1', bsc: '56', base: '8453', arb: '42161', poly: '137', op: '10', avax: '43114' };

// Ключи GoPlus (необязательно): с ними лимит запросов выше. Хранятся как секреты воркера.
export interface GoPlusCreds { appKey?: string; appSecret?: string }

let tokenCache: { token: string; expires: number; key: string } | null = null;

async function sha1Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Возвращает заголовок авторизации или пустой объект, если ключей нет или токен получить не удалось.
async function authHeaders(c: GoPlusCreds): Promise<Record<string, string>> {
  if (!c.appKey || !c.appSecret) return {};
  const now = Date.now();
  if (tokenCache && tokenCache.key === c.appKey && tokenCache.expires > now) {
    return { authorization: `Bearer ${tokenCache.token}` };
  }
  try {
    const time = Math.floor(now / 1000);
    const sign = await sha1Hex(c.appKey + time + c.appSecret);
    const d = await postJson<any>('https://api.gopluslabs.io/api/v1/token', { app_key: c.appKey, time, sign });
    console.log(`[goplus-auth] token response code=${d?.code} message=${d?.message ?? ''} keys=${Object.keys(d?.result ?? d ?? {}).join(',')}`);
    const token = d?.result?.access_token ?? d?.access_token;
    if (!token) throw new Error(`GoPlus token code ${d?.code}`);
    const ttl = Number(d?.result?.expires_in ?? d?.expires_in) || 3600;
    tokenCache = { token, key: c.appKey, expires: now + Math.max(60, ttl - 300) * 1000 };
    return { authorization: `Bearer ${token}` };
  } catch (e) {
    console.warn(`[goplus-auth] ${e instanceof Error ? e.message : String(e)}`);
    return {};
  }
}

// GET к GoPlus: пробуем Bearer-токен, затем токен «как есть», затем без авторизации.
export async function gpGet(url: string, c: GoPlusCreds): Promise<any> {
  const h = await authHeaders(c);
  const bearer = h.authorization;
  const attempts: Array<Record<string, string>> = [];
  // Практика показала: GoPlus принимает токен без слова Bearer. Его пробуем первым.
  if (bearer) { attempts.push({ authorization: bearer.replace(/^Bearer /, '') }); attempts.push(h); }
  attempts.push({});
  let last: any = null;
  for (let i = 0; i < attempts.length; i++) {
    last = await getJson<any>(url, 6000, attempts[i]);
    const code = last?.code;
    if (code === undefined || code === 1) {
      if (i > 0 && bearer) console.log(`[goplus-auth] сработал запасной вариант авторизации #${i}`);
      return last;
    }
    if (code !== 4012 && code !== 4023 && code !== 4011) return last;
    if (i === 0) tokenCache = null;
  }
  return last;
}

// Доля в GoPlus приходит дробью (0.05 = 5%); пустое значение — данных нет
function pct100(v: unknown): number | null {
  const n = num(v);
  return n === null ? null : n * 100;
}

// true, если хоть одно из значений «1»; null, если нет ни одного значения
function orFlag(...vs: unknown[]): boolean | null {
  const f = vs.map(flag);
  return f.includes(true) ? true : f.every((x) => x === null) ? null : false;
}

function top10Percent(holders: any): number | null {
  if (!Array.isArray(holders) || holders.length === 0) return null;
  const eligible = holders
    .slice(0, 10)
    .filter((h) => String(h?.is_locked) !== '1' && !h?.tag && !isDead(h?.address));
  // Все крупные держатели оказались биржами, программами или заблокированы — считать нечего
  if (eligible.length === 0) return null;
  return eligible.reduce((s, h) => s + (Number(h?.percent) || 0), 0) * 100;
}

async function fetchEvm(chain: Chain, address: string, c: GoPlusCreds): Promise<SourceSignals> {
  const d = await gpGet(`https://api.gopluslabs.io/api/v1/token_security/${CHAIN_ID[chain]}?contract_addresses=${address}`, c);
  if (d?.code !== undefined && d.code !== 1) { if (d.code === 4012 || d.code === 4023 || d.code === 4011) tokenCache = null; throw new Error(`GoPlus code ${d.code} ${d.message ?? ''}`.trim()); }
  const r = d?.result?.[address.toLowerCase()];
  if (!r || Object.keys(r).length === 0) return { found: false };

  const buy = num(r.buy_tax), sell = num(r.sell_tax);
  const blockers = [flag(r.transfer_pausable), flag(r.is_blacklisted), flag(r.cannot_sell_all)];
  const canBlockSells = blockers.includes(true) ? true : blockers.every((x) => x === null) ? null : false;

  const hidden = flag(r.hidden_owner), mintable = flag(r.is_mintable);
  const hiddenMint = hidden !== null && mintable !== null ? hidden && mintable : null;

  let ownerRenounced: boolean | null = null;
  if (r.owner_address !== undefined) {
    if (flag(r.can_take_back_ownership) || hidden) ownerRenounced = false;
    else ownerRenounced = r.owner_address === '' || isDead(r.owner_address);
  }

  let liquidityLocked: boolean | null = null;
  let lpLocked: number | null = null;
  if (Array.isArray(r.lp_holders) && r.lp_holders.length > 0) {
    const locked = r.lp_holders
      .filter((h: any) => String(h?.is_locked) === '1' || isDead(h?.address))
      .reduce((s: number, h: any) => s + (Number(h?.percent) || 0), 0);
    liquidityLocked = locked >= 0.5;
    lpLocked = locked;
  }

  const dexLiquidity = Array.isArray(r.dex)
    ? r.dex.reduce((s: number, p: any) => s + (Number(p?.liquidity) || 0), 0)
    : null;

  return {
    found: true,
    isHoneypot: flag(r.is_honeypot),
    buyTax: buy === null ? null : buy * 100,
    sellTax: sell === null ? null : sell * 100,
    canBlockSells,
    hiddenMint,
    canMint: mintable,
    liquidityUsd: dexLiquidity && dexLiquidity > 0 ? dexLiquidity : null,
    liquidityLocked,
    ownerRenounced,
    holders: num(r.holder_count),
    top10Percent: top10Percent(r.holders),
    verified: flag(r.is_open_source),
    // Дополнительные сигналы для более точной оценки
    creatorPercent: pct100(r.creator_percent),
    ownerPercent: pct100(r.owner_percent),
    isProxy: flag(r.is_proxy),
    canTakeBackOwnership: flag(r.can_take_back_ownership),
    ownerChangeBalance: flag(r.owner_change_balance),
    slippageModifiable: orFlag(r.slippage_modifiable, r.personal_slippage_modifiable),
    selfdestruct: flag(r.selfdestruct),
    cannotBuy: flag(r.cannot_buy),
    antiWhaleModifiable: flag(r.anti_whale_modifiable),
    isAirdropScam: flag(r.is_airdrop_scam),
    honeypotSameCreator: flag(r.honeypot_with_same_creator),
    fakeToken: flag(r.fake_token?.value),
    trustList: flag(r.trust_list),
    lpHolderCount: num(r.lp_holder_count),
    lpLockedPercent: lpLocked === null ? null : lpLocked * 100,
  };
}

async function fetchSolana(address: string, c: GoPlusCreds): Promise<SourceSignals> {
  const d = await gpGet(`https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${address}`, c);
  if (d?.code !== undefined && d.code !== 1) { if (d.code === 4012 || d.code === 4023 || d.code === 4011) tokenCache = null; throw new Error(`GoPlus code ${d.code} ${d.message ?? ''}`.trim()); }
  const r = d?.result?.[address];
  if (!r || Object.keys(r).length === 0) return { found: false };

  const mint = flag(r.mintable?.status);
  const freeze = flag(r.freezable?.status);
  const balanceMutable = flag(r.balance_mutable_authority?.status);
  const nonTransferable = flag(r.non_transferable);

  const blockers = [freeze, balanceMutable];
  return {
    found: true,
    isHoneypot: nonTransferable === true ? true : null,
    canBlockSells: blockers.includes(true) ? true : blockers.every((x) => x === null) ? null : false,
    canMint: mint,
    ownerRenounced: mint === null && freeze === null ? null : !(mint || freeze),
    holders: num(r.holder_count),
    top10Percent: top10Percent(r.holders),
    // «Проверенный» токен у GoPlus (USDC, USDT, JUP…): заморозка и выпуск у таких — часть устройства, а не ловушка
    trustList: flag(r.trusted_token),
  };
}

export function fetchGoPlus(chain: Chain, address: string, creds: GoPlusCreds = {}): Promise<SourceSignals> {
  return chain === 'sol' ? fetchSolana(address, creds) : fetchEvm(chain, address, creds);
}
