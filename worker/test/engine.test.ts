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
    expect(r.score).toBeLessThan(20);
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
    expect(r.score).toBeGreaterThan(24);
    expect(r.score).toBeLessThan(55);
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
      expect(r.flags.find((f) => f.id === 'owner-active')!.severity).toBe('info');
      expect(r.score).toBeLessThan(25);
    });
    it('заморозка адресов у крупного токена — не красный', () => {
      const r = assess(clean({ ...big, canBlockSells: true }));
      expect(r.level).not.toBe('high');
      expect(r.flags.find((f) => f.id === 'blockable-sells')!.severity).not.toBe('critical');
    });
    it('у мелкого токена права владельца по-прежнему серьёзны', () => {
      const r = assess(clean({ liquidityUsd: 200_000, pairAgeHours: 24 * 1000, ownerRenounced: false }));
      expect(r.level).toBe('medium');
      expect(ids(r)).not.toContain('established');
      expect(r.flags.find((f) => f.id === 'owner-active')).toBeTruthy();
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

  it('Solana: нет симуляции и налогов — это не «данных недостаточно»', () => {
    const r = assess(clean({ tradeSimulated: false, isHoneypot: null, sellTax: null, buyTax: null }));
    expect(ids(r)).not.toContain('incomplete-data');
    expect(r.level).toBe('low');
  });
  it('в сетях с симуляцией отсутствие налогов по-прежнему тревожит', () => {
    const r = assess(clean({ sellTax: null }));
    expect(ids(r)).toContain('incomplete-data');
  });
});

describe('градуированная оценка', () => {
  it('больше денег в пуле — меньше риск', () => {
    const a = assess(clean({ liquidityUsd: 5_000 })).score;
    const b = assess(clean({ liquidityUsd: 50_000 })).score;
    const c = assess(clean({ liquidityUsd: 5_000_000 })).score;
    expect(a).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(c);
  });
  it('налог растёт — риск растёт плавно', () => {
    const s = [0, 5, 10, 20, 28].map((t) => assess(clean({ sellTax: t })).score);
    for (let i = 1; i < s.length; i++) expect(s[i]).toBeGreaterThanOrEqual(s[i - 1]);
    expect(s[4]).toBeGreaterThan(s[0] + 15);
  });
  it('оценки не только 0 и 31: разные токены дают разные баллы', () => {
    const scores = new Set([
      assess(clean()).score,
      assess(clean({ liquidityUsd: 30_000, holders: 150 })).score,
      assess(clean({ liquidityUsd: 30_000, holders: 150, top10Percent: 60, ownerRenounced: false })).score,
      assess(clean({ liquidityUsd: 8_000, holders: 60, top10Percent: 70, pairAgeHours: 5, liquidityLocked: false })).score,
    ]);
    expect(scores.size).toBe(4);
  });
  it('несколько умеренных проблем вместе хуже одной', () => {
    const one = assess(clean({ top10Percent: 60 })).score;
    const many = assess(clean({ top10Percent: 60, holders: 120, liquidityUsd: 40_000 })).score;
    expect(many).toBeGreaterThan(one);
  });
  it('свежая мемка с тонким пулом — высокий риск', () => {
    const r = assess(clean({ liquidityUsd: 20_000, pairAgeHours: 3, holders: 80, top10Percent: 60, ownerRenounced: false, liquidityLocked: false, canMint: true }));
    expect(r.level).toBe('high');
  });
  it('критичный признак поднимает оценку не ниже 90', () => {
    for (const o of [{ isHoneypot: true }, { hiddenMint: true }, { ownerChangeBalance: true }, { fakeToken: true }, { sellTax: 50 }] as Partial<RiskInput>[]) {
      const r = assess(clean(o));
      expect(r.level).toBe('high');
      expect(r.score).toBeGreaterThanOrEqual(90);
    }
  });
  it('гигант вроде USDT: менять балансы может эмитент — это не критично; у обычного токена — критично', () => {
    const giant = { ownerChangeBalance: true, liquidityUsd: 50_000_000, holders: 4_000_000, pairAgeHours: 24 * 800 };
    const g = assess(clean(giant));
    expect(g.level).not.toBe('high');
    expect(ids(g)).toContain('owner-change-balance');
    expect(assess(clean({ ownerChangeBalance: true, trustList: true })).level).not.toBe('high');
    expect(assess(clean({ ownerChangeBalance: true })).level).toBe('high');
    expect(assess(clean({ ...giant, hiddenMint: true })).level).toBe('high');
  });
  it('GoPlus-список доверенных ослабляет обычные признаки, но не ловушку', () => {
    const base = { liquidityUsd: 400_000, pairAgeHours: 24 * 50, holders: 8000, ownerRenounced: false, canMint: true, isProxy: true };
    const plain = assess(clean(base)).score;
    const trusted = assess(clean({ ...base, trustList: true })).score;
    expect(trusted).toBeLessThan(plain);
    expect(assess(clean({ ...base, trustList: true, isHoneypot: true })).level).toBe('high');
  });
  it('много держателей LP смягчает «пул не заблокирован»', () => {
    const few = assess(clean({ liquidityLocked: false })).score;
    const many = assess(clean({ liquidityLocked: false, lpHolderCount: 300 })).score;
    expect(many).toBeLessThan(few);
  });
  it('создатель держит большую долю — риск', () => {
    const r = assess(clean({ creatorPercent: 40 }));
    expect(ids(r)).toContain('creator-holds');
  });
  it('много неудачных продаж у держателей — серьёзный сигнал', () => {
    const r = assess(clean({ sellFailRatio: 0.4 }));
    expect(ids(r)).toContain('holders-cannot-sell');
    expect(r.score).toBeGreaterThan(30);
  });
});

describe('крупные токены без лишних предупреждений', () => {
  it('у стейблкоина с большим пулом нет жёлтых флагов «мало денег» и «прокси»', () => {
    const r = assess(clean({ liquidityUsd: 42_000_000, fdvUsd: 75_000_000_000, pairAgeHours: 24 * 2000, holders: 9_000_000, trustList: true, isProxy: true, ownerRenounced: null }));
    expect(ids(r)).not.toContain('thin-vs-value');
    expect(r.flags.filter((f) => f.severity === 'medium' || f.severity === 'serious')).toHaveLength(0);
  });
  it('у токена со множеством держателей «мало денег к цене» не показываем (данные о пуле могут быть неполными)', () => {
    const r = assess(clean({ liquidityUsd: 2_900_000, fdvUsd: 1_000_000_000, holders: 800_000 }));
    expect(ids(r)).not.toContain('thin-vs-value');
  });
  it('у мелкого токена «мало денег к цене» по-прежнему считается', () => {
    const r = assess(clean({ liquidityUsd: 40_000, fdvUsd: 50_000_000 }));
    expect(ids(r)).toContain('thin-vs-value');
  });
});

describe('Solana', () => {
  const sol = { tradeSimulated: false, isHoneypot: null, sellTax: null, buyTax: null, verified: null, liquidityLocked: null };
  it('то, что в Solana проверить нельзя (налоги, «ловушка», открытый код, блокировка пула), не считается непроверенным', () => {
    const r = assess(clean(sol));
    expect(r.confidence).toEqual({ known: 7, total: 7 });
  });
  it('высокая доля крупных кошельков в Solana действует вдвое слабее', () => {
    const evm = assess(clean({ top10Percent: 65 })).score;
    const s = assess(clean({ ...sol, top10Percent: 65 })).score;
    expect(s).toBeLessThan(evm);
  });
  it('JUP-подобный токен (много держателей, 65% у крупных) — низкий риск', () => {
    const r = assess(clean({ ...sol, top10Percent: 64.6, holders: 825_000, liquidityUsd: 2_900_000, pairAgeHours: 24 * 700, liquidityLocked: null, ownerRenounced: true, verified: null }));
    expect(r.level).toBe('low');
  });
});

describe('категории и уверенность', () => {
  it('возвращает пять категорий', () => {
    const r = assess(clean());
    expect(r.categories.map((c) => c.id)).toEqual(['contract', 'liquidity', 'holders', 'trading', 'history']);
  });
  it('ловушка краснит категорию «Торговля», остальные остаются низкими', () => {
    const r = assess(clean({ isHoneypot: true }));
    const by = (id: string) => r.categories.find((c) => c.id === id)!;
    expect(by('trading').level).toBe('high');
    expect(by('contract').level).toBe('low');
  });
  it('нет данных по категории — unknown', () => {
    const r = assess(clean({ holders: null, top10Percent: null }));
    expect(r.categories.find((c) => c.id === 'holders')!.level).toBe('unknown');
  });
  it('уверенность считает известные ключевые поля', () => {
    expect(assess(clean()).confidence).toEqual({ known: 12, total: 12 });
    const r = assess(clean({ holders: null, top10Percent: null, verified: null }));
    expect(r.confidence.known).toBe(9);
  });
  it('unknown-вердикты тоже отдают категории', () => {
    const r = assess(clean({ sourcesOk: 0, tokenFound: false }));
    expect(r.categories).toHaveLength(5);
    expect(r.categories.every((c) => c.level === 'unknown')).toBe(true);
  });
});


describe('сохранённые рыночные данные', () => {
  it('при лимите источников берутся данные из хранилища', async () => {
    const { runCheck } = await import('../src/check');
    const addr = '0x1111111111111111111111111111111111111111';
    const store = new Map<string, string>([[`mkt:bsc:${addr}`, JSON.stringify({ found: true, liquidityUsd: 777000, pairAgeHours: 2000 })]]);
    const kv: any = { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => { store.set(k, v); }, delete: async () => {}, list: async () => ({ keys: [], list_complete: true }) };
    const real = globalThis.fetch;
    (globalThis as any).fetch = async (url: string) => {
      const u = String(url);
      return new Response('{}', { status: u.includes('dexscreener.com') || u.includes('geckoterminal.com') ? 429 : 500 });
    };
    try {
      const r = await runCheck('bsc', addr, { ALERTS: kv } as any);
      expect(r.details.liquidityUsd).toBe(777000);
    } finally { (globalThis as any).fetch = real; }
  }, 30_000);
});

describe('крупные стейблкоины без списка доверенных GoPlus', () => {
  // USDS и PYUSD: пул на $150–200 млн, самому крупному пулу 324 дня, деньги держат протоколы и биржи
  const usds = { liquidityUsd: 208_000_000, pairAgeHours: 24 * 324, holders: 18_000, top10Percent: 89.6, isProxy: true,
    liquidityLocked: false, lpHolderCount: 400, ownerRenounced: null };
  it('пул от $50 млн старше 90 дней — крупный проверенный токен, не красный', () => {
    const r = assess(clean(usds));
    expect(r.level).not.toBe('high');
    expect(ids(r)).toContain('established');
  });
  it('тот же пул моложе 90 дней и обычный пул меньше года — правило не срабатывает', () => {
    expect(ids(assess(clean({ ...usds, pairAgeHours: 24 * 60 })))).not.toContain('established');
    expect(ids(assess(clean({ ...usds, liquidityUsd: 20_000_000 })))).not.toContain('established');
  });
});
