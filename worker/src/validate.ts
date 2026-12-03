// validate.ts — проверка сети и адреса из запроса.
import type { Chain } from './types';

export const CHAINS: Chain[] = ['eth', 'bsc', 'base', 'arb', 'poly', 'op', 'avax', 'sol'];
const EVM = /^0x[0-9a-fA-F]{40}$/;
const SOLANA = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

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
  return { ok: true, chain: chain as Chain, address: a };
}
