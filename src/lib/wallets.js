// wallets.js — кошельки в портфеле: какие сети поддерживаем и как проверить адрес. Общий файл для сайта и воркера.
export const WALLET_CHAINS = [
  { id: 'evm', name: 'EVM', hint: 'Ethereum, BNB Chain, Polygon, Arbitrum, Base, Optimism, Avalanche — один адрес 0x… на все сети' },
  { id: 'sol', name: 'Solana', hint: 'SOL и токены Solana' },
  { id: 'btc', name: 'Bitcoin', hint: 'адрес bc1…, 1… или 3…' },
  { id: 'ton', name: 'TON', hint: 'TON и жетоны (USDT и другие)' },
  { id: 'tron', name: 'TRON', hint: 'TRX и токены TRC-20 (USDT и другие)' },
];
export const MAX_WALLETS = 10;

const RE = {
  evm: /^0x[0-9a-fA-F]{40}$/,
  sol: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  btc: /^(bc1[02-9ac-hj-np-z]{11,71}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/,
  ton: /^([EUk0]Q[A-Za-z0-9_-]{46}|-?[0-9]:[0-9a-fA-F]{64})$/,
  tron: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
};

export function walletChainName(id) {
  return WALLET_CHAINS.find((c) => c.id === id)?.name ?? id;
}

export function isWalletAddress(chain, address) {
  return !!RE[chain] && RE[chain].test(String(address ?? ''));
}

// Сеть по виду адреса (Solana и TRON отличаются: TRON всегда начинается с T и длиной 34)
export function guessWalletChain(address) {
  const a = String(address ?? '').trim();
  for (const id of ['evm', 'btc', 'tron', 'ton', 'sol']) if (RE[id].test(a)) return id;
  return null;
}
