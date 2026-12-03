// validate.ts — проверка сети и адреса из запроса.
import type { Chain } from './types';

export const CHAINS: Chain[] = ['eth', 'bsc', 'base', 'arb', 'poly', 'op', 'avax', 'sol'];
const EVM = /^0x[0-9a-fA-F]{40}$/;
const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

// Служебные адреса: нулевой и «сжигающий». Это не токены.
export const isSpecialEvm = (a: string) => /^0x0{40}$/.test(a) || /^0x0{36}dead$/i.test(a);
export const SPECIAL_ADDRESS_MESSAGE =
  'Это служебный адрес (нулевой или «сжигающий»), а не токен. Основные монеты сетей (ETH, BNB и т. п.) проверять не нужно. Нужен адрес контракта токена.';

export type Validation =
  | { ok: true; chain: Chain; address: string }
  | { ok: false; message: string };

export function validateInput(chain: string | null, address: string | null): Validation {
  if (!chain || !CHAINS.includes(chain as Chain)) {
    return { ok: false, message: 'Укажите сеть: eth, bsc, base, arb, poly, op, avax или sol.' };
  }
  if (!address || !address.trim()) {
    return { ok: false, message: 'Укажите адрес контракта токена.' };
  }
  const a = address.trim();
  if (chain === 'sol') {
    if (!SOLANA.test(a)) return { ok: false, message: 'Адрес в сети Solana — это 32–44 символа из букв и цифр.' };
  } else if (!EVM.test(a)) {
    return { ok: false, message: 'Адрес должен начинаться с 0x и содержать ещё 40 символов (цифры и буквы a–f).' };
  }
  if (chain !== 'sol' && isSpecialEvm(a)) return { ok: false, message: SPECIAL_ADDRESS_MESSAGE };
  return { ok: true, chain: chain as Chain, address: a };
}
