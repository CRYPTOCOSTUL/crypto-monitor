// api.js — загрузка данных о монетах из нескольких источников по очереди.
// Экспорт: fetchMarkets(cur) → Promise<{ src: string, list: Coin[] }>
// Coin: { id, name, symbol, image, market_cap_rank, current_price,
//         price_change_percentage_24h_in_currency, market_cap, sparkline_in_7d? }
// Если не ответил ни один источник, бросает Error со списком причин.

function getJSON(url) {
  const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('таймаут 12 с')), 12000));
  const req = fetch(url).then((r) => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  });
  return Promise.race([req, timeout]);
}

async function fromGecko(cur) {
  const d = await getJSON(
    `https://api.coingecko.com/api/v3/coins/markets?vs_currency=${cur}&order=market_cap_desc&per_page=50&page=1&sparkline=true&price_change_percentage=24h`
  );
  if (!Array.isArray(d) || !d.length) throw new Error('пустой ответ');
  return { src: 'CoinGecko', list: d };
}

async function fromPaprika(cur) {
  const Q = cur.toUpperCase();
  const d = await getJSON(`https://api.coinpaprika.com/v1/tickers?quotes=${Q}`);
  const list = d
    .filter((c) => c.rank > 0 && c.rank <= 50 && c.quotes && c.quotes[Q])
    .sort((a, b) => a.rank - b.rank)
    .map((c) => {
      const q = c.quotes[Q];
      return {
        id: c.id, name: c.name, symbol: c.symbol,
        image: `https://static.coinpaprika.com/coin/${c.id}/logo.png`,
        market_cap_rank: c.rank,
        current_price: q.price,
        price_change_percentage_24h_in_currency: q.percent_change_24h,
        market_cap: q.market_cap,
      };
    });
  if (!list.length) throw new Error('пустой ответ');
  return { src: 'CoinPaprika', list };
}

async function fromBinance() {
  const d = await getJSON('https://api.binance.com/api/v3/ticker/24hr');
  const list = d
    .filter((t) => /USDT$/.test(t.symbol) && !/(UP|DOWN|BULL|BEAR)USDT$/.test(t.symbol))
    .sort((a, b) => parseFloat(b.quoteVolume) - parseFloat(a.quoteVolume))
    .slice(0, 50)
    .map((t, i) => {
      const base = t.symbol.replace(/USDT$/, '');
      return {
        id: base, name: base, symbol: base, image: '',
        market_cap_rank: i + 1,
        current_price: parseFloat(t.lastPrice),
        price_change_percentage_24h_in_currency: parseFloat(t.priceChangePercent),
        market_cap: null,
      };
    });
  if (!list.length) throw new Error('пустой ответ');
  return { src: 'Binance (только USD, без капитализации)', list };
}

export async function fetchMarkets(cur) {
  const sources = [
    ['CoinGecko', () => fromGecko(cur)],
    ['CoinPaprika', () => fromPaprika(cur)],
    ['Binance', () => fromBinance()],
  ];
  const errs = [];
  for (const [name, fn] of sources) {
    try { return await fn(); } catch (e) { errs.push(`${name}: ${e.message || e}`); }
  }
  throw new Error(errs.join('; '));
}
