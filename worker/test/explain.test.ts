import { describe, it, expect } from 'vitest';
import { HELP } from '../src/risk/help';
import { explainMessage } from '../src/alerts/text';
import { handleCallback, handleMessage, type BotDeps } from '../src/alerts/bot';

const A = '0x55d398326f99059fF775485246999027B3197955';

function resp(flags: any[]): any {
  return { chain: 'bsc', address: A, checkedAt: '', score: 90, level: 'high', flags, categories: [], confidence: { known: 12, total: 12 },
    details: { liquidityUsd: 1, buyTax: 0, sellTax: 0, pairAgeHours: 1, holders: 1, top10Percent: 1, ownerRenounced: null, verified: null, sources: { goplus: 'ok', dexscreener: 'ok', honeypot: 'ok' } } };
}

describe('объяснения', () => {
  it('у каждого тревожного флага из движка есть объяснение', () => {
    // Список ключей из engine.ts (плюсы вроде «продать можно» объяснять не нужно). При новом флаге добавьте его сюда и в help.ts.
    const ids = ['honeypot', 'sell-tax-critical', 'high-tax', 'high-buy-tax', 'blockable-sells', 'holders-cannot-sell', 'cannot-buy',
      'hidden-mint', 'owner-change-balance', 'fake-token', 'airdrop-scam', 'creator-honeypots', 'selfdestruct', 'owner-active',
      'owner-takeback', 'tax-changeable', 'mintable', 'proxy', 'limits-changeable', 'unverified', 'low-liquidity',
      'liquidity-unlocked', 'thin-vs-value', 'few-holders', 'concentrated', 'creator-holds', 'new-pair', 'price-crash',
      'price-pump', 'abnormal-volume', 'incomplete-data', 'sources-down', 'not-found'];
    for (const id of ids) expect(HELP[id], `нет объяснения для ${id}`).toBeTruthy();
  });
  it('текст объяснения: только тревожные флаги, до 6 штук', () => {
    const t = explainMessage(resp([
      { id: 'honeypot', severity: 'critical', title: 'Токен нельзя продать', explanation: '', help: HELP.honeypot },
      { id: 'sell-ok', severity: 'positive', title: 'Продать можно', explanation: '', help: 'x' },
    ]));
    expect(t).toContain('Токен нельзя продать');
    expect(t).toContain('ловушка');
    expect(t).not.toContain('Продать можно');
  });
  it('нет тревожных флагов — короткий ответ', () => {
    expect(explainMessage(resp([]))).toContain('объяснять нечего');
  });
  it('кнопка и обработчик', async () => {
    const sent: { t: string; m?: any }[] = [];
    const d: BotDeps = { store: {} as any, send: async (_c, t, m) => { sent.push({ t, m }); },
      detect: async () => [{ chain: 'bsc', liquidityUsd: 1 }] as any,
      check: async () => resp([{ id: 'honeypot', severity: 'critical', title: 'Токен нельзя продать', explanation: '', help: HELP.honeypot }]) };
    await handleMessage('1', A, d);
    const kb = JSON.stringify(sent[0].m);
    expect(kb).toContain('Что это значит');
    const cb = /x:bsc:0x[0-9a-fA-F]{40}/.exec(kb)![0];
    expect(cb.length <= 64).toBe(true);
    await handleCallback('1', 'cb', cb, d);
    expect(sent[1].t).toContain('ловушка');
  });
});
