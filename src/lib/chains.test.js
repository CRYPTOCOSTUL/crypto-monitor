import { describe, it, expect } from 'vitest';
import { CHAINS, addressKind, isValidAddress, suggestChain } from './chains.js';

const EVM = '0x55d398326f99059fF775485246999027B3197955';
const SOL = 'So11111111111111111111111111111111111111112';

describe('chains', () => {
  it('определяет формат адреса', () => {
    expect(addressKind(EVM)).toBe('evm');
    expect(addressKind(SOL)).toBe('sol');
    expect(addressKind('0x123')).toBe(null);
  });
  it('проверяет адрес под сеть', () => {
    expect(isValidAddress('bsc', EVM)).toBe(true);
    expect(isValidAddress('sol', EVM)).toBe(false);
    expect(isValidAddress('sol', SOL)).toBe(true);
    expect(isValidAddress('eth', SOL)).toBe(false);
  });
  it('подсказывает сеть по формату', () => {
    expect(suggestChain('eth', SOL)).toBe('sol');
    expect(suggestChain('sol', EVM)).toBe('eth');
    expect(suggestChain('bsc', EVM)).toBe('bsc');
    expect(suggestChain('bsc', 'abc')).toBe('bsc');
  });
  it('знает новые сети', () => {
    const ids = CHAINS.map((c) => c.id);
    for (const id of ['arb', 'poly', 'op', 'avax']) expect(ids).toContain(id);
    expect(isValidAddress('arb', EVM)).toBe(true);
  });
  it('не принимает нулевой адрес', () => {
    expect(isValidAddress('eth', '0x0000000000000000000000000000000000000000')).toBe(false);
    expect(isValidAddress('bsc', '0x000000000000000000000000000000000000dEaD')).toBe(false);
  });
});
