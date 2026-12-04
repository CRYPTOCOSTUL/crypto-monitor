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
  // Остальные крупные токены из топ-50 (адреса сверены с DexScreener)
  STETH: { chain: 'eth', address: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84' },
  WSTETH: { chain: 'eth', address: '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0' },
  WEETH: { chain: 'eth', address: '0xCd5fE23C85820F7B72D0926FC9b05b43E359b7ee' },
  CBBTC: { chain: 'base', address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf' },
  WETH: { chain: 'eth', address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' },
  USDE: { chain: 'eth', address: '0x4c9EDD5852cd905f086C759E8383e09bff1E68B3' },
  USDS: { chain: 'eth', address: '0xdC035D45d973E3EC169d2276DDab16f1e407384F' },
  PYUSD: { chain: 'eth', address: '0x6c3ea9036406852006290770BEdFcAbA0e23A0e8' },
  FDUSD: { chain: 'eth', address: '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409' },
  USD1: { chain: 'eth', address: '0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d' },
  PAXG: { chain: 'eth', address: '0x45804880De22913dAFE09f4980848ECE6EcbAf78' },
  XAUT: { chain: 'eth', address: '0x68749665FF8D2d112Fa859AA293F07A622782F38' },
  ENA: { chain: 'eth', address: '0x57e114B691Db790C35207b2e685D4A43181e6061' },
  ONDO: { chain: 'eth', address: '0xfAbA6f8e4a5E8Ab82F62fe7C39859FA577269BE3' },
  WLD: { chain: 'eth', address: '0x163f8C2467924be0ae7B5347228CABF260318753' },
  MNT: { chain: 'eth', address: '0x3c3a81e81dc49A522A592e7622A7E711c06bf354' },
  LDO: { chain: 'eth', address: '0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32' },
  ARB: { chain: 'arb', address: '0x912CE59144191C1204E64559FE8253a0e49E6548' },
  OP: { chain: 'op', address: '0x4200000000000000000000000000000000000042' },
  JUP: { chain: 'sol', address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' },
  BONK: { chain: 'sol', address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263' },
};

export const contractFor = (symbol) => COIN_CONTRACTS[String(symbol || '').toUpperCase()] || null;

const KEY = 'coinRisk.v2'; // v2: новая оценка (проверенные токены Solana)
// 6 часов: оценка крупных токенов меняется редко, а каждая проверка тратит лимиты воркера и источников
const TTL = 6 * 60 * 60 * 1000;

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
