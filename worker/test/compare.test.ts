import { describe, it, expect } from 'vitest';
import { compareMessage, compareWinner } from '../src/alerts/text';
import { handleMessage, type BotDeps } from '../src/alerts/bot';
import type { CheckResponse } from '../src/types';

const A = '0x55d398326f99059fF775485246999027B3197955';
const B = '0x2170Ed0880ac9A755fd29B2688956BD959F933F8';
const SOL = 'So11111111111111111111111111111111111111112';

function resp(address: string, score: number, level: any, chain: any = 'bsc'): CheckResponse {
  return { chain, address, checkedAt: '', score, level, flags: [], confidence: { known: 12, total: 12 },
    categories: [{ id: 'contract', title: 'Контракт', level, score } as any],
    details: { liquidityUsd: 1_000_000, buyTax: 0, sellTax: 1, pairAgeHours: 1, holders: 5000, top10Percent: 10, ownerRenounced: true, verified: true, sources: { goplus: 'ok', dexscreener: 'ok', honeypot: 'ok' } } } as any;
}

describe('сравнение', () => {
  it('побеждает токен с меньшей оценкой, близкие — ничья, неизвестный — без вердикта', () => {
    expect(compareWinner(resp(A, 10, 'low'), resp(B, 80, 'high'))).toBe('a');
    expect(compareWinner(resp(A, 80, 'high'), resp(B, 10, 'low'))).toBe('b');
    expect(compareWinner(resp(A, 10, 'low'), resp(B, 13, 'low'))).toBe('tie');
    expect(compareWinner(resp(A, 10, 'low'), resp(B, 0, 'unknown'))).toBeNull();
  });
  it('текст содержит обе стороны и вердикт', () => {
    const t = compareMessage(resp(A, 10, 'low'), resp(B, 80, 'high'));
    expect(t).toContain('A ·');
    expect(t).toContain('B ·');
    expect(t).toContain('Риск ниже у токена A');
    expect(t).toContain('Контракт: A — небольшие замечания, B — опасно');
  });
});

describe('бот: /compare', () => {
  function deps(over: Partial<BotDeps> = {}) {
    const sent: string[] = [];
    const checked: string[] = [];
    const d: BotDeps = {
      store: {} as any, send: async (_c, t) => { sent.push(t); },
      detect: async () => [{ chain: 'bsc', liquidityUsd: 1 }] as any,
      check: async (chain, address) => { checked.push(`${chain}:${address}`); return resp(address, address === A ? 10 : 80, address === A ? 'low' : 'high', chain); },
      ...over,
    };
    return { d, sent, checked };
  }
  it('сравнивает два токена, сеть определяет сам', async () => {
    const { d, sent, checked } = deps();
    await handleMessage('1', `/compare ${A} ${B}`, d);
    expect(checked.length).toBe(2);
    expect(sent[0]).toContain('Риск ниже у токена A');
  });
  it('EVM и Solana вместе', async () => {
    const { d, checked } = deps();
    await handleMessage('1', `/compare ${A} ${SOL}`, d);
    expect(checked).toContain(`sol:${SOL}`);
  });
  it('нужны два разных адреса', async () => {
    const { d, sent } = deps();
    await handleMessage('1', `/compare ${A}`, d);
    await handleMessage('1', `/compare ${A} ${A.toLowerCase()}`, d);
    expect(sent[0]).toContain('два адреса');
    expect(sent[1]).toContain('один и тот же');
  });
  it('сеть не определилась — понятное сообщение, а не ошибка', async () => {
    const { d, sent } = deps({ detect: async () => null });
    await handleMessage('1', `/compare ${A} ${B}`, d);
    expect(sent[0]).toContain('Не удалось определить сеть первого');
  });
  it('сбой проверки', async () => {
    const { d, sent } = deps({ check: async () => { throw new Error('x'); } });
    await handleMessage('1', `/compare ${A} ${B}`, d);
    expect(sent[0]).toContain('Не получилось сравнить');
  });
});
