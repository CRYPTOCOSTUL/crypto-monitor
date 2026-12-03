// goplus.ts — GoPlus Security: налоги, права владельца, держатели, блокировка ликвидности.
// Формат ответа внешнего API нестрогий, поэтому читаем его осторожно (any).
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Chain, SourceSignals } from '../types';
import { getJson } from '../http';
import { num, flag, isDead } from './util';

const CHAIN_ID: Record<string, string> = { eth: '1', bsc: '56', base: '8453' };

function top10Percent(holders: any): number | null {
  if (!Array.isArray(holders) || holders.length === 0) return null;
  const sum = holders
    .slice(0, 10)
    .filter((h) => String(h?.is_locked) !== '1' && !h?.tag && !isDead(h?.address))
    .reduce((s, h) => s + (Number(h?.percent) || 0), 0);
  return sum * 100;
}

async function fetchEvm(chain: Chain, address: string): Promise<SourceSignals> {
  const d = await getJson<any>(
    `https://api.gopluslabs.io/api/v1/token_security/${CHAIN_ID[chain]}?contract_addresses=${address}`
  );
  if (d?.code !== undefined && d.code !== 1) throw new Error(`GoPlus code ${d.code}`);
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
  if (Array.isArray(r.lp_holders) && r.lp_holders.length > 0) {
    const locked = r.lp_holders
      .filter((h: any) => String(h?.is_locked) === '1' || isDead(h?.address))
      .reduce((s: number, h: any) => s + (Number(h?.percent) || 0), 0);
    liquidityLocked = locked >= 0.5;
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
  };
}

async function fetchSolana(address: string): Promise<SourceSignals> {
  const d = await getJson<any>(
    `https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${address}`
  );
  if (d?.code !== undefined && d.code !== 1) throw new Error(`GoPlus code ${d.code}`);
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
  };
}

export function fetchGoPlus(chain: Chain, address: string): Promise<SourceSignals> {
  return chain === 'sol' ? fetchSolana(address) : fetchEvm(chain, address);
}
