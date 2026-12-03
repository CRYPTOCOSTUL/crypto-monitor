import { describe, it, expect } from 'vitest';
import { validateInput } from '../src/validate';

describe('validateInput', () => {
  it('принимает корректный EVM-адрес', () => {
    const r = validateInput('bsc', '0x55d398326f99059fF775485246999027B3197955');
    expect(r.ok).toBe(true);
  });
  it('отклоняет короткий EVM-адрес', () => {
    const r = validateInput('eth', '0x123');
    expect(r.ok).toBe(false);
  });
  it('принимает адрес Solana', () => {
    const r = validateInput('sol', 'So11111111111111111111111111111111111111112');
    expect(r.ok).toBe(true);
  });
  it('отклоняет EVM-адрес для Solana', () => {
    const r = validateInput('sol', '0x55d398326f99059fF775485246999027B3197955');
    expect(r.ok).toBe(false);
  });
  it('отклоняет неизвестную сеть и пустой адрес', () => {
    expect(validateInput('doge', '0x55d398326f99059fF775485246999027B3197955').ok).toBe(false);
    expect(validateInput('eth', '').ok).toBe(false);
    expect(validateInput(null, null).ok).toBe(false);
  });
  it('принимает новые EVM-сети', () => {
    for (const c of ['arb', 'poly', 'op', 'avax']) {
      expect(validateInput(c, '0x55d398326f99059fF775485246999027B3197955').ok).toBe(true);
    }
  });
  it('служебные адреса не принимаются', () => {
    expect(validateInput('eth', '0x0000000000000000000000000000000000000000').ok).toBe(false);
    expect(validateInput('bsc', '0x000000000000000000000000000000000000dEaD').ok).toBe(false);
  });
});
