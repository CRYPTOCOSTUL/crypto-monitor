// nativeCoins.js — основные монеты сетей (BTC, ETH, BNB …). Контракта у них нет, проверять саму монету нечего.
// На DEX их покупают в «обёрнутом» виде: это отдельные токены-контракты с той же ценой (WBTC, WETH …).
// Их и показываем на странице монеты — для проверки и расчёта «Что если вложить».
// Адреса сверены с DexScreener.

export const NATIVE_COINS = {
  BTC: {
    ids: ['bitcoin', 'btc-bitcoin'],
    wrapped: [
      { symbol: 'WBTC', chain: 'eth', address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599' },
      { symbol: 'BTCB', chain: 'bsc', address: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c' },
      { symbol: 'cbBTC', chain: 'base', address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf' },
    ],
  },
  ETH: {
    ids: ['ethereum', 'eth-ethereum'],
    wrapped: [
      { symbol: 'WETH', chain: 'eth', address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' },
      { symbol: 'WETH', chain: 'base', address: '0x4200000000000000000000000000000000000006' },
      { symbol: 'WETH', chain: 'arb', address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1' },
      { symbol: 'WETH', chain: 'op', address: '0x4200000000000000000000000000000000000006' },
      { symbol: 'ETH', chain: 'bsc', address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8' },
    ],
  },
  BNB: { ids: ['binancecoin', 'bnb-bnb'], wrapped: [{ symbol: 'WBNB', chain: 'bsc', address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c' }] },
  SOL: { ids: ['solana', 'sol-solana'], wrapped: [{ symbol: 'wSOL', chain: 'sol', address: 'So11111111111111111111111111111111111111112' }] },
  AVAX: { ids: ['avalanche-2', 'avax-avalanche'], wrapped: [{ symbol: 'WAVAX', chain: 'avax', address: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7' }] },
  POL: {
    ids: ['polygon-ecosystem-token', 'matic-network', 'pol-polygon-ecosystem-token', 'matic-polygon'],
    wrapped: [{ symbol: 'WPOL', chain: 'poly', address: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270' }],
  },
};

// Основная монета по идентификатору из таблицы: CoinGecko, CoinPaprika или Binance (там id = символ).
// Только по id, не по символу: у мелких токенов бывают символы BTC и ETH.
export function nativeFor(id) {
  if (!id) return null;
  for (const [sym, n] of Object.entries(NATIVE_COINS)) {
    if (n.ids.includes(id) || id === sym) return { symbol: sym, ...n };
  }
  return null;
}
