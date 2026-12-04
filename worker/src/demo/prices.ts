// demo/prices.ts — цены для демо-торговли на стороне воркера.
// Binance отдаёт рыночные данные и с зеркала data-api.binance.vision (оно не закрыто по стране, как api.binance.com
// для части адресов Cloudflare). Запасной источник — Kraken.
import { getJson } from '../http';

const BINANCE = ['https://data-api.binance.vision', 'https://api.binance.com'];
const KRAKEN_SYM: Record<string, string> = { BTC: 'XBT', DOGE: 'XDG' };

export interface Bar { t: number; o: number; h: number; l: number; c: number }
export interface PriceSource {
  tickers(syms: string[]): Promise<Record<string, number>>;
  bars(sym: string, since: number): Promise<Bar[]>;
}

async function firstOk<T>(fns: (() => Promise<T>)[]): Promise<T> {
  let err: unknown;
  for (const fn of fns) { try { return await fn(); } catch (e) { err = e; } }
  throw err instanceof Error ? err : new Error(String(err));
}

export const livePrices: PriceSource = {
  async tickers(syms) {
    if (!syms.length) return {};
    try {
      const list = encodeURIComponent(JSON.stringify(syms.map((s) => `${s}USDT`)));
      const rows = await firstOk(BINANCE.map((b) => () => getJson<{ symbol: string; price: string }[]>(`${b}/api/v3/ticker/price?symbols=${list}`, 5000)));
      const out: Record<string, number> = {};
      for (const r of rows) { const p = Number(r.price); if (p > 0) out[r.symbol.replace(/USDT$/, '')] = p; }
      if (Object.keys(out).length) return out;
      throw new Error('пустой ответ');
    } catch {
      const out: Record<string, number> = {};
      await Promise.all(syms.map(async (s) => {
        try {
          const d = await getJson<{ error?: string[]; result?: Record<string, { c?: string[] }> }>(`https://api.kraken.com/0/public/Ticker?pair=${KRAKEN_SYM[s] ?? s}USD`, 5000);
          const v = Object.values(d.result ?? {})[0];
          const p = Number(v?.c?.[0]);
          if (p > 0) out[s] = p;
        } catch { /* у Kraken этой монеты может не быть */ }
      }));
      return out;
    }
  },

  // Минутные свечи начиная с since (не больше 1000 штук — около 16 часов)
  async bars(sym, since) {
    try {
      const rows = await firstOk(BINANCE.map((b) => () => getJson<unknown[][]>(`${b}/api/v3/klines?symbol=${sym}USDT&interval=1m&startTime=${Math.floor(since)}&limit=1000`, 6000)));
      return rows.map((k) => ({ t: Number(k[0]), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]) })).filter((b) => b.l > 0);
    } catch {
      const d = await getJson<{ error?: string[]; result?: Record<string, unknown[][]> }>(
        `https://api.kraken.com/0/public/OHLC?pair=${KRAKEN_SYM[sym] ?? sym}USD&interval=1&since=${Math.floor(since / 1000)}`, 6000);
      const key = Object.keys(d.result ?? {}).find((k) => k !== 'last');
      return (key ? d.result![key] : []).map((k) => ({ t: Number(k[0]) * 1000, o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]) })).filter((b) => b.l > 0);
    }
  },
};
