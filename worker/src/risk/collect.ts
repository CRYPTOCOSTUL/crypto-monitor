// collect.ts — объединяет данные из трёх источников в один RiskInput.
// null вместо источника = он не ответил.
import type { RiskInput, SourceSignals } from '../types';

export interface Sources {
  goplus: SourceSignals | null;
  dex: SourceSignals | null;
  honeypot: SourceSignals | null;
}

type Field = keyof Omit<RiskInput, 'tokenFound' | 'sourcesOk'>;

export function buildInput(s: Sources): RiskInput {
  const list = (...xs: (SourceSignals | null)[]) => xs.filter((x): x is SourceSignals => x !== null);
  const pick = <K extends Field>(field: K, ...xs: (SourceSignals | null)[]): RiskInput[K] => {
    for (const x of list(...xs)) {
      const v = x[field];
      if (v !== undefined && v !== null) return v as RiskInput[K];
    }
    return null as RiskInput[K];
  };

  const hp = list(s.honeypot, s.goplus).map((x) => x.isHoneypot);
  const isHoneypot = hp.includes(true) ? true : hp.includes(false) ? false : null;

  return {
    isHoneypot,
    buyTax: pick('buyTax', s.honeypot, s.goplus),
    sellTax: pick('sellTax', s.honeypot, s.goplus),
    canBlockSells: pick('canBlockSells', s.goplus),
    hiddenMint: pick('hiddenMint', s.goplus),
    canMint: pick('canMint', s.goplus),
    liquidityUsd: pick('liquidityUsd', s.dex, s.honeypot, s.goplus),
    liquidityLocked: pick('liquidityLocked', s.goplus),
    ownerRenounced: pick('ownerRenounced', s.goplus),
    pairAgeHours: pick('pairAgeHours', s.dex, s.honeypot),
    // 0 держателей у живого токена — это «нет данных», а не факт
    holders: ((h) => (h !== null && h > 0 ? h : null))(pick('holders', s.goplus, s.honeypot)),
    top10Percent: pick('top10Percent', s.goplus),
    verified: pick('verified', s.goplus, s.honeypot),
    tokenFound: list(s.goplus, s.dex, s.honeypot).some((x) => x.found),
    sourcesOk: list(s.goplus, s.dex, s.honeypot).length,
  };
}
