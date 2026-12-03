// chains.js — список сетей и проверка адресов.
export const CHAINS = [
  { id: 'eth', label: 'Ethereum', evm: true },
  { id: 'bsc', label: 'BNB Chain', evm: true },
  { id: 'base', label: 'Base', evm: true },
  { id: 'arb', label: 'Arbitrum', evm: true },
  { id: 'poly', label: 'Polygon', evm: true },
  { id: 'op', label: 'Optimism', evm: true },
  { id: 'avax', label: 'Avalanche', evm: true },
  { id: 'sol', label: 'Solana', evm: false },
];

const EVM_RE = /^0x[0-9a-fA-F]{40}$/;
const SOL_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Нулевой и «сжигающий» адреса — служебные, это не токены
export function isSpecialAddress(address) {
  const a = (address || '').trim();
  return /^0x0{40}$/.test(a) || /^0x0{36}dead$/i.test(a);
}

export function chainLabel(id) {
  const c = CHAINS.find((x) => x.id === id);
  return c ? c.label : id;
}

export function isValidChain(id) {
  return CHAINS.some((c) => c.id === id);
}

// 'evm' | 'sol' | null — по формату адреса
export function addressKind(address) {
  const a = (address || '').trim();
  if (EVM_RE.test(a)) return 'evm';
  if (SOL_RE.test(a)) return 'sol';
  return null;
}

export function isValidAddress(chain, address) {
  const kind = addressKind(address);
  if (!kind || isSpecialAddress(address)) return false;
  return chain === 'sol' ? kind === 'sol' : kind === 'evm';
}

// Подбирает сеть по формату адреса, не меняя выбор пользователя без нужды.
export function suggestChain(current, address) {
  const kind = addressKind(address);
  if (kind === 'sol') return 'sol';
  if (kind === 'evm') return current === 'sol' ? 'eth' : current;
  return current;
}
