import { describe, it, expect } from 'vitest';
import { AlertStore } from '../src/alerts/store';
import { handleUpdate, type BotDeps } from '../src/alerts/bot';
import type { KvLike } from '../src/env';

const A = '0x55d398326f99059fF775485246999027B3197955';
function fakeKv(): KvLike {
  const data = new Map<string, string>();
  return { get: async (k) => data.get(k) ?? null, put: async (k, v) => { data.set(k, v); }, delete: async (k) => { data.delete(k); },
    list: async ({ prefix = '' }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
}
const resp = (level: string = 'high'): any => ({ chain: 'bsc', address: A, checkedAt: '', score: 80, level,
  flags: [{ id: 'honeypot', severity: 'critical', title: 'Токен нельзя продать', explanation: '' }], categories: [], confidence: { known: 1, total: 1 },
  details: { liquidityUsd: 5000, buyTax: 0, sellTax: 99, pairAgeHours: 1, holders: 1, top10Percent: 1, ownerRenounced: null, verified: null, sources: {} } });

function setup(over: Partial<BotDeps> = {}) {
  const out: { id: string; results: any[] }[] = [];
  const deps: BotDeps = {
    store: new AlertStore(fakeKv()), send: async () => {}, check: async () => resp(),
    detect: async () => [{ chain: 'bsc', liquidityUsd: 1 }] as any, botName: async () => 'test_bot', allow: () => true,
    answerInline: async (id, results) => { out.push({ id, results }); }, siteUrl: 'https://example.com/app/', ...over,
  };
  return { out, deps };
}
const q = (query: string) => ({ inline_query: { id: 'q1', from: { id: 5 }, query } });

describe('inline-режим', () => {
  it('адрес: один результат со светофором и кнопкой в бота', async () => {
    const { out, deps } = setup();
    await handleUpdate(q(` ${A} `), {} as any, deps);
    const r = out[0].results[0];
    expect(r.title).toContain('Высокий риск');
    expect(r.description).toContain('BNB Chain');
    expect(r.input_message_content.message_text).toContain('Токен нельзя продать');
    expect(JSON.stringify(r.reply_markup)).toContain('https://t.me/test_bot?start=v_bsc_' + A);
    expect(r.id.length <= 64).toBe(true);
  });
  it('пустой запрос и неполный адрес: подсказка, источники не трогаем', async () => {
    let calls = 0;
    const { out, deps } = setup({ detect: async () => { calls++; return []; } });
    await handleUpdate(q(''), {} as any, deps);
    await handleUpdate(q('0x55d398'), {} as any, deps);
    expect(out[0].results[0].id).toBe('hint');
    expect(out[1].results[0].id).toBe('hint');
    expect(calls).toBe(0);
  });
  it('не найден, данных мало, сбой, лимит', async () => {
    const a = setup({ detect: async () => [] });
    await handleUpdate(q(A), {} as any, a.deps);
    expect(a.out[0].results[0].id).toBe('nf');
    const b = setup({ check: async () => resp('unknown') });
    await handleUpdate(q(A), {} as any, b.deps);
    expect(b.out[0].results[0].id).toBe('few');
    const c = setup({ check: async () => { throw new Error('x'); } });
    await handleUpdate(q(A), {} as any, c.deps);
    expect(c.out[0].results[0].id).toBe('err');
    const d = setup({ allow: () => false });
    await handleUpdate(q(A), {} as any, d.deps);
    expect(d.out[0].results[0].id).toBe('limit');
  });
});
