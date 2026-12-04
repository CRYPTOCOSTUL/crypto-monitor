// coinApi.js — данные одной монеты для страницы монеты: описание, рыночные данные и график цены.
// Источники по очереди: CoinGecko → CoinPaprika (описание и цифры) и CoinGecko → Binance → Kraken (график).
// Ответы помним 2 минуты: CoinGecko без ключа быстро отвечает 429, а при переключении периодов
// и возврате на страницу повторные запросы не нужны.
//
// Экспорт:
//   fetchCoinDetails(id, symbol, cur) → Promise<CoinDetails>
//   fetchPriceSeries(id, symbol, cur, days) → Promise<{ points: [t, price][], volume: {last, avg}|null, src, cur }>
//   RANGES — периоды графика

export const RANGES = [
  { days: 1, label: '24 ч' },
  { days: 7, label: '7 д' },
  { days: 30, label: '30 д' },
  { days: 90, label: '90 д' },
  { days: 365, label: '1 год' },
];

// Сети CoinGecko → сети, которые умеет проверять наш воркер
export const PLATFORM_CHAINS = {
  ethereum: 'eth',
  'binance-smart-chain': 'bsc',
  base: 'base',
  'arbitrum-one': 'arb',
  'polygon-pos': 'poly',
  'optimistic-ethereum': 'op',
  avalanche: 'avax',
  solana: 'sol',
};

// То же для CoinPaprika
export const PAPRIKA_PLATFORM_CHAINS = {
  'eth-ethereum': 'eth',
  'bnb-bnb': 'bsc',
  'arb-arbitrum': 'arb',
  'matic-polygon': 'poly',
  'op-optimism': 'op',
  'avax-avalanche': 'avax',
  'sol-solana': 'sol',
};

const TTL = 120_000;
const cache = new Map(); // key → { t, promise }

function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.promise;
  const promise = fn();
  cache.set(key, { t: Date.now(), promise });
  promise.catch(() => cache.delete(key)); // ошибку не запоминаем
  return promise;
}
export function clearCoinCache() { cache.clear(); }

// Запросы не отменяем при уходе со страницы: ответ общий (лежит в кеше) и пригодится при возврате.
// Страница сама не показывает ответ, если параметры уже сменились (см. useLoad).
async function getJSON(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw Object.assign(new Error(r.status === 429 ? 'лимит запросов' : 'HTTP ' + r.status), { status: r.status });
    return await r.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('таймаут 12 с');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function firstOk(sources) {
  const errs = [];
  for (const [name, fn] of sources) {
    try { return await fn(); } catch (e) {
      errs.push(`${name}: ${e?.message || e}`);
    }
  }
  throw new Error(errs.join('; '));
}

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
// Откуда идентификатор: у CoinPaprika он вида «символ-название» (btc-bitcoin), у Binance — сам символ (BTC),
// у CoinGecko — строчные буквы и дефисы (bitcoin, usd-coin)
export const isPaprikaId = (id, symbol) => !!symbol && String(id).startsWith(String(symbol).toLowerCase() + '-');
export const isGeckoId = (id, symbol) => /^[a-z0-9-]+$/.test(String(id)) && !isPaprikaId(id, symbol);

// HTML из описания → обычный текст по абзацам
export function plainParagraphs(html) {
  if (!html) return [];
  let text = String(html);
  try {
    text = new DOMParser().parseFromString(text.replace(/<br\s*\/?>/gi, '\n'), 'text/html').body.textContent || '';
  } catch {
    text = text.replace(/<[^>]+>/g, '');
  }
  return text.split(/\r?\n\s*\r?\n|\r?\n/).map((s) => s.trim()).filter(Boolean);
}

// ---------- описание и рыночные данные ----------

export function fromGeckoCoin(d, cur) {
  const m = d.market_data || {};
  const c = (obj) => (obj && typeof obj === 'object' ? num(obj[cur]) : null);
  const desc = (d.description && (d.description.ru || d.description.en)) || '';
  const links = d.links || {};
  const platforms = Object.entries(d.platforms || {})
    .filter(([p, a]) => p && a)
    .map(([platform, address]) => ({ platform, address, chain: PLATFORM_CHAINS[platform] || null }));
  return {
    id: d.id,
    name: d.name,
    symbol: String(d.symbol || '').toUpperCase(),
    image: d.image?.large || d.image?.small || '',
    rank: num(d.market_cap_rank),
    description: plainParagraphs(desc),
    descriptionLang: d.description?.ru ? 'ru' : 'en',
    categories: (d.categories || []).filter(Boolean),
    genesis: d.genesis_date || null,
    hashing: d.hashing_algorithm || null,
    links: {
      homepage: (links.homepage || []).find(Boolean) || null,
      whitepaper: links.whitepaper || null,
      explorers: (links.blockchain_site || []).filter(Boolean).slice(0, 3),
      twitter: links.twitter_screen_name ? `https://x.com/${links.twitter_screen_name}` : null,
      reddit: links.subreddit_url || null,
      telegram: links.telegram_channel_identifier ? `https://t.me/${links.telegram_channel_identifier}` : null,
      github: (links.repos_url?.github || []).find(Boolean) || null,
    },
    platforms,
    market: {
      price: c(m.current_price),
      change: {
        h1: c(m.price_change_percentage_1h_in_currency),
        h24: c(m.price_change_percentage_24h_in_currency),
        d7: c(m.price_change_percentage_7d_in_currency),
        d30: c(m.price_change_percentage_30d_in_currency),
        y1: c(m.price_change_percentage_1y_in_currency),
      },
      marketCap: c(m.market_cap),
      fdv: c(m.fully_diluted_valuation),
      volume: c(m.total_volume),
      high24: c(m.high_24h),
      low24: c(m.low_24h),
      ath: c(m.ath), athDate: m.ath_date?.[cur] || null, athChange: c(m.ath_change_percentage),
      atl: c(m.atl), atlDate: m.atl_date?.[cur] || null, atlChange: c(m.atl_change_percentage),
      circulating: num(m.circulating_supply),
      total: num(m.total_supply),
      max: num(m.max_supply),
    },
    src: 'CoinGecko',
  };
}

export function fromPaprikaCoin(info, ticker, cur) {
  const q = ticker?.quotes?.[cur.toUpperCase()] || {};
  const links = info.links || {};
  const ext = info.links_extended || [];
  const extOf = (type) => ext.find((l) => l.type === type)?.url || null;
  return {
    id: info.id,
    name: info.name,
    symbol: String(info.symbol || '').toUpperCase(),
    image: info.logo || `https://static.coinpaprika.com/coin/${info.id}/logo.png`,
    rank: num(info.rank),
    description: plainParagraphs(info.description),
    descriptionLang: 'en',
    categories: (info.tags || []).map((t) => t.name).filter(Boolean).slice(0, 8),
    genesis: info.started_at ? String(info.started_at).slice(0, 10) : null,
    hashing: info.hash_algorithm && info.hash_algorithm !== 'None' ? info.hash_algorithm : null,
    links: {
      homepage: (links.website || []).find(Boolean) || null,
      whitepaper: info.whitepaper?.link || null,
      explorers: (links.explorer || []).filter(Boolean).slice(0, 3),
      twitter: extOf('twitter'),
      reddit: (links.reddit || []).find(Boolean) || extOf('reddit'),
      telegram: extOf('telegram'),
      github: (links.source_code || []).find(Boolean) || null,
    },
    platforms: (info.contracts || [])
      .filter((c) => c && c.contract && c.platform)
      .map((c) => ({ platform: c.platform, address: c.contract, chain: PAPRIKA_PLATFORM_CHAINS[c.platform] || null })),
    market: {
      price: num(q.price),
      change: { h1: num(q.percent_change_1h), h24: num(q.percent_change_24h), d7: num(q.percent_change_7d), d30: num(q.percent_change_30d), y1: num(q.percent_change_1y) },
      marketCap: num(q.market_cap),
      fdv: null,
      volume: num(q.volume_24h),
      high24: null, low24: null,
      ath: num(q.ath_price), athDate: q.ath_date || null, athChange: num(q.percent_from_price_ath),
      atl: null, atlDate: null, atlChange: null,
      circulating: num(ticker?.circulating_supply),
      total: num(ticker?.total_supply),
      max: num(ticker?.max_supply) || null,
    },
    src: 'CoinPaprika',
  };
}

async function paprikaIdFor(id, symbol) {
  if (isPaprikaId(id, symbol)) return id;
  if (!symbol) throw new Error('нет символа монеты');
  const r = await getJSON(`https://api.coinpaprika.com/v1/search/?q=${encodeURIComponent(symbol)}&c=currencies&limit=10`);
  const list = (r.currencies || []).filter((c) => String(c.symbol).toUpperCase() === symbol.toUpperCase() && c.rank > 0);
  list.sort((a, b) => a.rank - b.rank);
  if (!list.length) throw new Error('монета не найдена');
  return list[0].id;
}

export function fetchCoinDetails(id, symbol, cur) {
  return cached(`d:${id}:${cur}`, () => firstOk([
    ['CoinGecko', async () => {
      if (!isGeckoId(id, symbol)) throw new Error('не идентификатор CoinGecko');
      const d = await getJSON(`https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}?localization=true&tickers=false&community_data=false&developer_data=false&sparkline=false`);
      return fromGeckoCoin(d, cur);
    }],
    ['CoinPaprika', async () => {
      const pid = await paprikaIdFor(id, symbol);
      const [info, ticker] = await Promise.all([
        getJSON(`https://api.coinpaprika.com/v1/coins/${pid}`),
        getJSON(`https://api.coinpaprika.com/v1/tickers/${pid}?quotes=${cur.toUpperCase()}`).catch(() => null),
      ]);
      return fromPaprikaCoin(info, ticker, cur);
    }],
  ]));
}

// ---------- график цены ----------

const KLINE = { 1: ['15m', 96], 7: ['1h', 168], 30: ['4h', 180], 90: ['12h', 180], 365: ['1d', 365] };

// Объём: последние сутки против среднего за сутки. kind: 'rolling24' — у CoinGecko каждая точка уже объём за 24 ч,
// 'perCandle' — у Binance объём каждой свечи.
export function volumeSummary(series, kind, pointsPerDay) {
  const v = (series || []).map((x) => Number(x[1])).filter((x) => Number.isFinite(x) && x >= 0);
  if (v.length < 4) return null;
  if (kind === 'rolling24') {
    const last = v[v.length - 1];
    const avg = v.reduce((a, b) => a + b, 0) / v.length;
    return avg > 0 ? { last, avg } : null;
  }
  const per = Math.max(1, Math.round(pointsPerDay));
  if (v.length < per * 2) return null;
  const last = v.slice(-per).reduce((a, b) => a + b, 0);
  const avg = (v.reduce((a, b) => a + b, 0) / v.length) * per;
  return avg > 0 ? { last, avg } : null;
}

export function fromGeckoChart(d) {
  const points = (d.prices || []).filter((p) => Number.isFinite(p[1]));
  if (points.length < 2) throw new Error('пустой ответ');
  return { points, volume: volumeSummary(d.total_volumes, 'rolling24') };
}

export function fromKlines(rows, days) {
  const points = rows.map((k) => [Number(k[0]), Number(k[4])]).filter((p) => Number.isFinite(p[1]));
  if (points.length < 2) throw new Error('пустой ответ');
  const perDay = (KLINE[days]?.[1] || points.length) / days;
  return { points, volume: volumeSummary(rows.map((k) => [k[0], Number(k[7])]), 'perCandle', perDay) };
}

// Kraken — третий источник графика: свои пары к USD и EUR (в том числе USDT/USD, которой нет на Binance).
// Строка свечи: [время в секундах, open, high, low, close, vwap, объём в монетах, сделок]
const KRAKEN = { 1: [15, 96], 7: [60, 168], 30: [240, 180], 90: [1440, 90], 365: [1440, 365] };
const KRAKEN_SYM = { BTC: 'XBT', DOGE: 'XDG' };
export function fromKraken(d, days) {
  if (Array.isArray(d?.error) && d.error.length) throw new Error(String(d.error[0]));
  const key = Object.keys(d?.result || {}).find((k) => k !== 'last');
  const [, count] = KRAKEN[days] || [60, 168];
  const rows = (key ? d.result[key] : []).slice(-count);
  const points = rows.map((k) => [Number(k[0]) * 1000, Number(k[4])]).filter((p) => Number.isFinite(p[1]) && p[1] > 0);
  if (points.length < 2) throw new Error('пустой ответ');
  // объём в валюте: монеты × средняя цена свечи
  const vol = rows.map((k) => [Number(k[0]) * 1000, Number(k[6]) * Number(k[5])]);
  return { points, volume: volumeSummary(vol, 'perCandle', points.length / days) };
}

export function fetchPriceSeries(id, symbol, cur, days) {
  return cached(`s:${id}:${cur}:${days}`, () => firstOk([
    ['CoinGecko', async () => {
      if (!isGeckoId(id, symbol)) throw new Error('не идентификатор CoinGecko');
      const d = await getJSON(`https://api.coingecko.com/api/v3/coins/${encodeURIComponent(id)}/market_chart?vs_currency=${cur}&days=${days}`);
      return { ...fromGeckoChart(d), src: 'CoinGecko', cur };
    }],
    ['Binance', async () => {
      if (!symbol) throw new Error('нет символа монеты');
      const [interval, limit] = KLINE[days] || ['1h', 168];
      const sym = symbol.toUpperCase();
      // Сначала пара в выбранной валюте, затем к USDT (тогда график в долларах)
      // у самого USDT пары к USDT нет — его график возьмём у Kraken
      const pairs = (cur === 'usd' ? [[`${sym}USDT`, 'usd']] : [[`${sym}${cur.toUpperCase()}`, cur], [`${sym}USDT`, 'usd']])
        .filter(([pair]) => pair !== 'USDTUSDT');
      if (!pairs.length) throw new Error('нет пары');
      let lastErr;
      for (const [pair, inCur] of pairs) {
        try {
          const rows = await getJSON(`https://api.binance.com/api/v3/klines?symbol=${pair}&interval=${interval}&limit=${limit}`);
          return { ...fromKlines(rows, days), src: 'Binance', cur: inCur };
        } catch (e) { lastErr = e; }
      }
      throw lastErr || new Error('нет пары');
    }],
    ['Kraken', async () => {
      if (!symbol) throw new Error('нет символа монеты');
      const [interval] = KRAKEN[days] || [60];
      const sym = KRAKEN_SYM[symbol.toUpperCase()] || symbol.toUpperCase();
      // у Kraken нет реала: тогда график в долларах
      const quotes = cur === 'eur' ? ['eur', 'usd'] : ['usd'];
      let lastErr;
      for (const q of quotes) {
        try {
          const d = await getJSON(`https://api.kraken.com/0/public/OHLC?pair=${sym}${q.toUpperCase()}&interval=${interval}`);
          return { ...fromKraken(d, days), src: 'Kraken', cur: q };
        } catch (e) { lastErr = e; }
      }
      throw lastErr || new Error('нет пары');
    }],
  ]));
}

// ---------- монета по адресу контракта (для кнопки «Информация» на странице проверки) ----------

const invert = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const GECKO_PLATFORM = invert(PLATFORM_CHAINS);
const PAPRIKA_PLATFORM = invert(PAPRIKA_PLATFORM_CHAINS);

// → { id, symbol } или null, если монеты нет ни в одном источнике.
// Если источники не ответили (лимит, сеть), бросает ошибку: это не то же самое, что «не найдено».
export function findCoinByContract(chain, address) {
  const addr = chain === 'sol' ? address : String(address).toLowerCase();
  return cached(`c:${chain}:${addr}`, async () => {
    const errs = [];
    let notFound = 0;
    const tries = [];
    if (GECKO_PLATFORM[chain]) tries.push(['CoinGecko', async () => {
      const d = await getJSON(`https://api.coingecko.com/api/v3/coins/${GECKO_PLATFORM[chain]}/contract/${encodeURIComponent(addr)}`);
      return d && d.id ? { id: d.id, symbol: String(d.symbol || '').toUpperCase() } : null;
    }]);
    if (PAPRIKA_PLATFORM[chain]) tries.push(['CoinPaprika', async () => {
      // CoinPaprika перенаправляет на тикер монеты: /v1/tickers/<id>
      const d = await getJSON(`https://api.coinpaprika.com/v1/contracts/${PAPRIKA_PLATFORM[chain]}/${encodeURIComponent(addr)}`);
      return d && d.id ? { id: d.id, symbol: String(d.symbol || '').toUpperCase() } : null;
    }]);
    for (const [name, fn] of tries) {
      try {
        const r = await fn();
        if (r) return r;
        notFound++;
      } catch (e) {
        if (e && e.status === 404) notFound++;
        else errs.push(`${name}: ${e?.message || e}`);
      }
    }
    if (notFound || !tries.length) return null;
    throw new Error(errs.join('; '));
  });
}
