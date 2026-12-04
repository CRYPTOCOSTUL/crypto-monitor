// livePrices.js — котировки и свечи для демо-торговли. Цены к доллару (пары к USDT на Binance, к USD на Kraken).
// Экспорт:
//   fetchTickers(syms) → Promise<{ src, prices: { BTC: { price, open } } }>  — цена сейчас и цена 24 ч назад
//   fetchCandles(sym, tf) → Promise<{ src, points: [t, price][], ohlc: { t, o, h, l, c, v }[], step }>
//   TIMEFRAMES — периоды графика платформы

export const TIMEFRAMES = [
  { key: '1h', label: '1 ч', binance: ['1m', 60], kraken: 1, days: 1 },
  { key: '6h', label: '6 ч', binance: ['5m', 72], kraken: 5, days: 1 },
  { key: '24h', label: '24 ч', binance: ['15m', 96], kraken: 15, days: 1 },
  { key: '7d', label: '7 д', binance: ['1h', 168], kraken: 60, days: 7 },
  { key: '30d', label: '30 д', binance: ['4h', 180], kraken: 240, days: 30 },
];

const KRAKEN_SYM = { BTC: 'XBT', DOGE: 'XDG' };

async function getJSON(url, signal) {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  signal?.addEventListener('abort', stop);
  const timer = setTimeout(stop, 8000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

// Binance: одна строка на монету — { symbol: 'BTCUSDT', lastPrice, openPrice }
export function fromBinanceTickers(rows) {
  const prices = {};
  for (const r of Array.isArray(rows) ? rows : []) {
    const sym = String(r.symbol || '').replace(/USDT$/, '');
    const price = Number(r.lastPrice), open = Number(r.openPrice);
    if (sym && price > 0) prices[sym] = { price, open: open > 0 ? open : null };
  }
  return prices;
}

// Kraken: { result: { XXBTZUSD: { c: [последняя цена, объём], o: цена открытия дня } } }
export function fromKrakenTicker(d) {
  if (Array.isArray(d?.error) && d.error.length) throw new Error(String(d.error[0]));
  const v = Object.values(d?.result || {})[0];
  const price = Number(v?.c?.[0]), open = Number(v?.o);
  if (!(price > 0)) throw new Error('пустой ответ');
  return { price, open: open > 0 ? open : null };
}

export async function fetchTickers(syms, { signal } = {}) {
  try {
    const list = JSON.stringify(syms.map((s) => `${s}USDT`));
    const rows = await getJSON(`https://api.binance.com/api/v3/ticker/24hr?type=MINI&symbols=${encodeURIComponent(list)}`, signal);
    const prices = fromBinanceTickers(rows);
    if (Object.keys(prices).length) return { src: 'Binance', prices };
    throw new Error('пустой ответ');
  } catch (e) {
    if (signal?.aborted) throw e;
    // Binance недоступен — берём Kraken по одной паре: неизвестная пара ломает весь запрос
    const prices = {};
    await Promise.all(syms.map(async (s) => {
      try {
        const d = await getJSON(`https://api.kraken.com/0/public/Ticker?pair=${KRAKEN_SYM[s] || s}USD`, signal);
        prices[s] = fromKrakenTicker(d);
      } catch { /* у Kraken этой монеты может не быть */ }
    }));
    if (!Object.keys(prices).length) throw new Error(`котировки недоступны (Binance: ${e.message || e})`);
    return { src: 'Kraken', prices };
  }
}

export async function fetchCandles(sym, tf, { signal } = {}) {
  const t = TIMEFRAMES.find((x) => x.key === tf) || TIMEFRAMES[0];
  try {
    const [interval, limit] = t.binance;
    const rows = await getJSON(`https://api.binance.com/api/v3/klines?symbol=${sym}USDT&interval=${interval}&limit=${limit}`, signal);
    // объём в долларах (quote volume)
    return { src: 'Binance', ...series(rows.map((k) => ({ t: Number(k[0]), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]), v: Number(k[7]) }))) };
  } catch (e) {
    if (signal?.aborted) throw e;
    const d = await getJSON(`https://api.kraken.com/0/public/OHLC?pair=${KRAKEN_SYM[sym] || sym}USD&interval=${t.kraken}`, signal);
    if (Array.isArray(d?.error) && d.error.length) throw new Error(String(d.error[0]));
    const key = Object.keys(d?.result || {}).find((k) => k !== 'last');
    const rows = (key ? d.result[key] : []).slice(-t.binance[1]);
    return { src: 'Kraken', ...series(rows.map((k) => ({ t: Number(k[0]) * 1000, o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]), v: Number(k[6]) * Number(k[5]) }))) };
  }
}

function series(candles) {
  const ohlc = candles.filter((k) => k.c > 0 && k.l > 0 && k.h > 0);
  if (ohlc.length < 2) throw new Error('пустой ответ');
  return { ohlc, points: ohlc.map((k) => [k.t, k.c]), step: ohlc[1].t - ohlc[0].t };
}

// Свечи с живой ценой: последняя свеча растёт вместе с котировкой, новая минута — новая свеча
export function withLiveOhlc(ohlc, step, price, now = Date.now()) {
  if (!ohlc?.length || !(price > 0)) return ohlc;
  const k = ohlc[ohlc.length - 1];
  if (now - k.t < step) return [...ohlc.slice(0, -1), { ...k, c: price, h: Math.max(k.h, price), l: Math.min(k.l, price) }];
  const t = k.t + Math.floor((now - k.t) / step) * step;
  return [...ohlc.slice(1), { t, o: k.c, h: Math.max(k.c, price), l: Math.min(k.c, price), c: price, v: 0 }];
}

// Свечи + живая цена: последняя точка графика двигается вместе с котировкой
export function withLive(points, step, price, now = Date.now()) {
  if (!points?.length || !(price > 0)) return points;
  const last = points[points.length - 1];
  if (now - last[0] < step) return [...points.slice(0, -1), [last[0], price]];
  return [...points.slice(1), [now, price]];
}
