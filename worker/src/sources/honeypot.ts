// honeypot.ts — Honeypot.is: симуляция покупки и продажи (только EVM-сети).
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Chain, SourceSignals } from '../types';
import { getJson } from '../http';
import { num } from './util';

const CHAIN_ID: Record<string, number> = { eth: 1, bsc: 56, base: 8453 };

// Симуляцию покупки и продажи Honeypot.is делает не во всех сетях
export const supportsHoneypot = (chain: Chain) => chain in CHAIN_ID;

export async function fetchHoneypot(chain: Chain, address: string): Promise<SourceSignals> {
  const d = await getJson<any>(
    `https://api.honeypot.is/v2/IsHoneypot?address=${address}&chainID=${CHAIN_ID[chain]}`
  );
  const simulated = d?.simulationSuccess === true;
  const created = num(d?.pair?.createdAtTimestamp); // секунды

  const out: SourceSignals = {
    found: simulated || d?.pair != null,
    verified: typeof d?.contractCode?.openSource === 'boolean' ? d.contractCode.openSource : null,
    liquidityUsd: num(d?.pair?.liquidity),
    pairAgeHours: created ? Math.max(0, (Date.now() / 1000 - created) / 3600) : null,
    holders: num(d?.token?.totalHolders),
  };
  // Как повели себя реальные держатели при продаже (если сервис это посчитал)
  const ha = d?.holderAnalysis;
  const analysed = num(ha?.holders), failed = num(ha?.failed);
  if (analysed !== null && analysed >= 20 && failed !== null) out.sellFailRatio = Math.min(1, failed / analysed);
  if (simulated) {
    const h = d?.honeypotResult?.isHoneypot;
    out.isHoneypot = typeof h === 'boolean' ? h : null;
    out.buyTax = num(d?.simulationResult?.buyTax);
    out.sellTax = num(d?.simulationResult?.sellTax);
  }
  return out;
}

// Третий запасной способ определить сеть (когда DexScreener и GeckoTerminal отвечают 429):
// у Honeypot.is свои лимиты. Сеть считаем найденной, если там есть торговая пара. Покрывает Ethereum, BNB Chain и Base.
export async function honeypotDetect(address: string): Promise<{ chain: Chain; liquidityUsd: number }[]> {
  const chains = Object.keys(CHAIN_ID) as Chain[];
  const res = await Promise.allSettled(chains.map((c) =>
    getJson<any>(`https://api.honeypot.is/v2/IsHoneypot?address=${address}&chainID=${CHAIN_ID[c]}`)));
  const found: { chain: Chain; liquidityUsd: number }[] = [];
  res.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value?.pair != null) found.push({ chain: chains[i], liquidityUsd: num(r.value.pair.liquidity) ?? 0 });
  });
  return found.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
}
