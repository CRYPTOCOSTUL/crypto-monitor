import { describe, it, expect } from 'vitest';
import { assess } from '../src/risk/engine';
import { buildInput } from '../src/risk/collect';
import type { RiskInput } from '../src/types';

function clean(over: Partial<RiskInput> = {}): RiskInput {
  return {
    isHoneypot: false, buyTax: 0, sellTax: 0, canBlockSells: false, hiddenMint: false, canMint: false,
    liquidityUsd: 500_000, liquidityLocked: true, ownerRenounced: true, pairAgeHours: 24 * 100,
    holders: 5000, top10Percent: 20, verified: true, tokenFound: true, sourcesOk: 3,
    ...over,
  };
}
const ids = (r: ReturnType<typeof assess>) => r.flags.map((f) => f.id);

describe('assess', () => {
  it('чистый токен получает низкий риск', () => {
    const r = assess(clean());
    expect(r.level).toBe('low');
    expect(r.score).toBe(0);
    expect(ids(r)).toContain('liquidity-locked');
  });

  it('honeypot даёт высокий риск и стоит первым', () => {
    const r = assess(clean({ isHoneypot: true }));
    expect(r.level).toBe('high');
    expect(r.score).toBeGreaterThanOrEqual(90);
    expect(r.flags[0].id).toBe('honeypot');
  });

  it('налог на продажу больше 30% — критично', () => {
    const r = assess(clean({ sellTax: 45 }));
    expect(r.level).toBe('high');
    expect(ids(r)).toContain('sell-tax-critical');
  });

  it('налог 15% — серьёзно, не ниже среднего', () => {
    const r = assess(clean({ buyTax: 5, sellTax: 15 }));
    expect(ids(r)).toContain('high-tax');
    expect(r.level).toBe('medium');
  });

  it('мало ликвидности и новая пара — средний риск и выше', () => {
    const r = assess(clean({ liquidityUsd: 5000, pairAgeHours: 3, liquidityLocked: false, ownerRenounced: false }));
    expect(ids(r)).toContain('low-liquidity');
    expect(ids(r)).toContain('new-pair');
    expect(r.level).toBe('high');
  });

  it('неполные данные не дают низкий риск', () => {
    const r = assess(clean({ liquidityUsd: null }));
    expect(r.level).toBe('medium');
    expect(ids(r)).toContain('incomplete-data');
  });

  it('GoPlus не ответил — низкий риск ставить нельзя', () => {
    const r = assess(clean({ canBlockSells: null, ownerRenounced: null, hiddenMint: null, canMint: null, liquidityLocked: null, top10Percent: null }));
    expect(r.level).toBe('medium');
    expect(ids(r)).toContain('incomplete-data');
  });

  it('нет ответов от источников — unknown', () => {
    const r = assess(clean({ sourcesOk: 0, tokenFound: false }));
    expect(r.level).toBe('unknown');
    expect(ids(r)).toContain('sources-down');
  });

  it('токен не найден — unknown', () => {
    const r = assess(clean({ tokenFound: false }));
    expect(r.level).toBe('unknown');
    expect(ids(r)).toContain('not-found');
  });
});

describe('buildInput', () => {
  const goplus = { found: true, isHoneypot: false, sellTax: 0, buyTax: 0, ownerRenounced: true, holders: 900 };
  const dex = { found: true, liquidityUsd: 80_000, pairAgeHours: 500 };

  it('падение одного источника не ломает результат', () => {
    const input = buildInput({ goplus, dex, honeypot: null });
    expect(input.sourcesOk).toBe(2);
    expect(input.tokenFound).toBe(true);
    const r = assess(input);
    expect(r.level).not.toBe('unknown');
  });

  it('honeypot из любого источника побеждает', () => {
    const input = buildInput({ goplus, dex, honeypot: { found: true, isHoneypot: true } });
    expect(input.isHoneypot).toBe(true);
  });

  it('налоги берутся из симуляции, если она есть', () => {
    const input = buildInput({ goplus, dex, honeypot: { found: true, sellTax: 12 } });
    expect(input.sellTax).toBe(12);
  });

  describe('крупные токены', () => {
    const big = { liquidityUsd: 50_000_000, pairAgeHours: 24 * 1000, holders: 1_000_000 };

    it('права владельца и выпуск у крупного токена не дают жёлтый', () => {
      const r = assess(clean({ ...big, ownerRenounced: false, canMint: true, liquidityLocked: null }));
      expect(r.level).toBe('low');
      expect(ids(r)).toContain('established');
      expect(ids(r)).toContain('owner-active');
      expect(r.flags.find((f) => f.id === 'owner-active')!.severity).toBe('medium');
    });
    it('заморозка адресов у крупного токена — не красный', () => {
      const r = assess(clean({ ...big, canBlockSells: true }));
      expect(r.level).not.toBe('high');
      expect(r.flags.find((f) => f.id === 'blockable-sells')!.severity).toBe('medium');
    });
    it('у мелкого токена права владельца по-прежнему серьёзны', () => {
      const r = assess(clean({ liquidityUsd: 200_000, pairAgeHours: 24 * 1000, ownerRenounced: false }));
      expect(r.level).toBe('medium');
      expect(r.flags.find((f) => f.id === 'owner-active')!.severity).toBe('serious');
      expect(ids(r)).not.toContain('established');
    });
    it('ловушка и скрытый выпуск остаются красными даже при больших деньгах', () => {
      expect(assess(clean({ ...big, isHoneypot: true })).level).toBe('high');
      expect(assess(clean({ ...big, hiddenMint: true })).level).toBe('high');
    });
    it('высокий налог отменяет статус «крупного»', () => {
      const r = assess(clean({ ...big, sellTax: 12, ownerRenounced: false }));
      expect(ids(r)).not.toContain('established');
    });
    it('без данных о ликвидности статус «крупного» не даётся', () => {
      expect(ids(assess(clean({ ...big, liquidityUsd: null })))).not.toContain('established');
    });
  });

  it('GoPlus ответил частично (прокси-контракт вроде USDC) — это не «нет данных»', () => {
    const r = assess(clean({ canBlockSells: null, ownerRenounced: null, hiddenMint: null, canMint: null, liquidityLocked: null,
      top10Percent: 23, liquidityUsd: 15_000_000, pairAgeHours: 24 * 2000, holders: 9_000_000 }));
    expect(ids(r)).not.toContain('incomplete-data');
    expect(r.level).toBe('low');
  });
});
