// livePrices.js — котировки и свечи для демо-торговли. Цены к доллару (пары к USDT на Binance, к USD на Kraken).
// Экспорт:
//   fetchTickers(syms) → Promise<{ src, prices: { BTC: { price, open } } }>  — цена сейчас и цена 24 ч назад
//   fetchCandles(sym, tf) → Promise<{ src, points: [t, price][], ohlc: { t, o, h, l, c, v }[], step }>
//   TIMEFRAMES — таймфреймы графика: одна свеча = 1 мин, 5 мин, 1 ч, 4 ч, 1 д, 7 д, 1 мес или 1 год
//   aggregate(candles, unit) — склеивает свечи в месячные ('month') или годовые ('year')

const DAY = 86400000;
// binance: [интервал, сколько свечей]; kraken: интервал в минутах (до 720 свечей), group — склеить в месяцы или годы
export const TIMEFRAMES = [
  { key: '1m', label: '1 мин', title: 'Свеча — 1 минута, видно 3 часа', binance: ['1m', 180], kraken: 1, step: 60000 },
  { key: '5m', label: '5 мин', title: 'Свеча — 5 минут, видно 15 часов', binance: ['5m', 180], kraken: 5, step: 300000 },
  { key: '1h', label: '1 ч', title: 'Свеча — 1 час, видно 7 дней', binance: ['1h', 168], kraken: 60, step: 3600000 },
  { key: '4h', label: '4 ч', title: 'Свеча — 4 часа, видно 30 дней', binance: ['4h', 180], kraken: 240, step: 4 * 3600000 },
  { key: '1d', label: '1 д', title: 'Свеча — 1 день, видно полгода', binance: ['1d', 180], kraken: 1440, step: DAY },
  { key: '1w', label: '7 д', title: 'Свеча — неделя, видно 3 года', binance: ['1w', 156], kraken: 10080, step: 7 * DAY },
  { key: '1M', label: '1 мес', title: 'Свеча — месяц, видно 8 лет', binance: ['1M', 96], kraken: 1440, krakenGroup: 'month', step: 30.44 * DAY },
  { key: '1y', label: '1 год', title: 'Свеча — год, вся история торгов', binance: ['1M', 1000], group: 'year', kraken: 10080, krakenGroup: 'year', step: 365.25 * DAY },
];
export const tfInfo = (key) => TIMEFRAMES.find((x) => x.key === key) || TIMEFRAMES[1];

// Склейка свечей по календарным месяцам или годам (UTC)
export function aggregate(candles, unit) {
  const out = [];
  let cur = null, curKey = null;
  for (const k of candles) {
    const d = new Date(k.t);
    const key = unit === 'year' ? d.getUTCFullYear() : d.getUTCFullYear() * 12 + d.getUTCMonth();
    if (key !== curKey) {
      if (cur) out.push(cur);
      curKey = key;
      cur = { ...k };
    } else {
      cur.h = Math.max(cur.h, k.h);
      cur.l = Math.min(cur.l, k.l);
      cur.c = k.c;
      cur.v = (cur.v || 0) + (k.v || 0);
    }
  }
  if (cur) out.push(cur);
  return out;
}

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
  const t = tfInfo(tf);
  try {
    const [interval, limit] = t.binance;
    const rows = await getJSON(`https://api.binance.com/api/v3/klines?symbol=${sym}USDT&interval=${interval}&limit=${limit}`, signal);
    // объём в долларах (quote volume)
    let list = rows.map((k) => ({ t: Number(k[0]), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]), v: Number(k[7]) }));
    if (t.group) list = aggregate(list, t.group);
    return { src: 'Binance', ...series(list, t.step) };
  } catch (e) {
    if (signal?.aborted) throw e;
    const d = await getJSON(`https://api.kraken.com/0/public/OHLC?pair=${KRAKEN_SYM[sym] || sym}USD&interval=${t.kraken}`, signal);
    if (Array.isArray(d?.error) && d.error.length) throw new Error(String(d.error[0]));
    const key = Object.keys(d?.result || {}).find((k) => k !== 'last');
    let list = (key ? d.result[key] : []).map((k) => ({ t: Number(k[0]) * 1000, o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]), v: Number(k[6]) * Number(k[5]) }));
    if (t.krakenGroup) list = aggregate(list, t.krakenGroup);
    return { src: 'Kraken', ...series(list.slice(-t.binance[1]), t.step) };
  }
}

function series(candles, step) {
  const ohlc = candles.filter((k) => k.c > 0 && k.l > 0 && k.h > 0);
  if (ohlc.length < 2) throw new Error('пустой ответ');
  return { ohlc, points: ohlc.map((k) => [k.t, k.c]), step: step || ohlc[1].t - ohlc[0].t };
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
