// coinRisk.js — риск-светофор для монет из таблицы курсов.
// Проверить можно только токены-контракты. Основные монеты (BTC, ETH, SOL …) — это сами сети, контракта у них нет.
export const COIN_CONTRACTS = {
  USDT: { chain: 'eth', address: '0xdAC17F958D2ee523a2206206994597C13D831ec7' },
  USDC: { chain: 'eth', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' },
  DAI: { chain: 'eth', address: '0x6B175474E89094C44Da98b954EedeAC495271d0F' },
  LINK: { chain: 'eth', address: '0x514910771AF9Ca656af840dff83E8264EcF986CA' },
  UNI: { chain: 'eth', address: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984' },
  SHIB: { chain: 'eth', address: '0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE' },
  WBTC: { chain: 'eth', address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599' },
  PEPE: { chain: 'eth', address: '0x6982508145454Ce325dDbE47a25d4ec3d2311933' },
  AAVE: { chain: 'eth', address: '0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9' },
};

export const contractFor = (symbol) => COIN_CONTRACTS[String(symbol || '').toUpperCase()] || null;

const KEY = 'coinRisk.v1';
const TTL = 60 * 60 * 1000;

export function loadRiskCache(now = Date.now()) {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '{}');
    const out = {};
    for (const [k, e] of Object.entries(v)) if (e && now - e.t < TTL) out[k] = e;
    return out;
  } catch { return {}; }
}
export function saveRiskCache(map) {
  try { localStorage.setItem(KEY, JSON.stringify(map)); } catch { /* не страшно */ }
}
