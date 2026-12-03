// solana.ts — рыночные данные Solana-токена, когда DexScreener и GeckoTerminal в лимите (429).
// Jupiter (lite-api, без ключа): деньги в пуле, оценка проекта, обороты. Raydium: возраст пула и оборот.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { SourceSignals } from '../types';
import { getJson } from '../http';

const n = (v: any): number | null => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

// Время приходит то строкой даты, то числом (секунды или миллисекунды)
function toMs(v: any): number | null {
  if (typeof v === 'string' && Number.isNaN(Number(v))) { const t = Date.parse(v); return Number.isFinite(t) ? t : null; }
  const x = n(v);
  if (x === null || x <= 0) return null;
  return x < 1e12 ? x * 1000 : x;
}

export async function solanaMarket(mint: string): Promise<SourceSignals> {
  const [jup, ray] = await Promise.allSettled([
    getJson<any>(`https://lite-api.jup.ag/tokens/v2/search?query=${mint}`, 6000, {}, 120),
    getJson<any>(`https://api-v3.raydium.io/pools/info/mint?mint1=${mint}&poolType=all&poolSortField=liquidity&sortType=desc&pageSize=5&page=1`, 6000, {}, 120),
  ]);
  if (jup.status === 'rejected' && ray.status === 'rejected') throw jup.reason;

  const out: SourceSignals = { found: false };

  if (jup.status === 'fulfilled') {
    const t = (Array.isArray(jup.value) ? jup.value : []).find((x: any) => x?.id === mint);
    if (t) {
      out.found = true;
      const liq = n(t.liquidity); if (liq !== null) out.liquidityUsd = liq;
      const fdv = n(t.fdv); out.fdvUsd = fdv && fdv > 0 ? fdv : null;
      const mc = n(t.mcap); out.marketCapUsd = mc && mc > 0 ? mc : null;
      const s = t.stats24h;
      const vol = (n(s?.buyVolume) ?? 0) + (n(s?.sellVolume) ?? 0);
      out.volume24hUsd = vol > 0 ? vol : null;
      out.priceChange24h = n(s?.priceChange);
      const created = toMs(t.firstPool?.createdAt);
      if (created) out.pairAgeHours = Math.max(0, (Date.now() - created) / 3_600_000);
    }
  }

  if (ray.status === 'fulfilled') {
    const pools: any[] = Array.isArray(ray.value?.data?.data) ? ray.value.data.data : [];
    if (pools.length > 0) {
      out.found = true;
      // Возраст — по самому раннему из крупнейших пулов
      const opens = pools.map((p) => toMs(p?.openTime)).filter((x): x is number => x !== null);
      if (out.pairAgeHours == null && opens.length) out.pairAgeHours = Math.max(0, (Date.now() - Math.min(...opens)) / 3_600_000);
      if (out.liquidityUsd == null) {
        const tvl = pools.reduce((sum, p) => sum + (n(p?.tvl) ?? 0), 0);
        if (tvl > 0) out.liquidityUsd = tvl;
      }
      if (out.volume24hUsd == null) {
        const v = pools.reduce((sum, p) => sum + (n(p?.day?.volume) ?? 0), 0);
        if (v > 0) out.volume24hUsd = v;
      }
    }
  }
  return out;
}
