import { describe, it, expect } from 'vitest';
import { diffSnapshots, isReliable, toSnapshot, type Snapshot } from '../src/alerts/diff';
import { AlertStore, MAX_SUBS } from '../src/alerts/store';
import { handleMessage, parseStartPayload, type BotDeps } from '../src/alerts/bot';
import { runAlerts } from '../src/alerts/cron';
import type { KvLike } from '../src/env';
import type { Chain, CheckResponse, Level } from '../src/types';

const ADDR = '0x55d398326f99059fF775485246999027B3197955';

function fakeKv(): KvLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    put: async (k, v) => { data.set(k, v); },
    delete: async (k) => { data.delete(k); },
    list: async ({ prefix = '' }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  };
}

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return { level: 'low', score: 5, liquidityUsd: 100_000, buyTax: 0, sellTax: 0, bad: [], checkedAt: '2026-12-01T00:00:00Z', ...over };
}

function resp(over: Partial<CheckResponse> = {}, level: Level = 'low'): CheckResponse {
  return {
    chain: 'bsc', address: ADDR, checkedAt: new Date().toISOString(), score: 5, level, flags: [],
    details: {
      liquidityUsd: 100_000, buyTax: 0, sellTax: 0, pairAgeHours: 1000, holders: 100, top10Percent: 20,
      ownerRenounced: true, verified: true, sources: { goplus: 'ok', dexscreener: 'ok', honeypot: 'ok' },
    },
    ...over,
  };
}

describe('diffSnapshots', () => {
  it('ничего не изменилось — пусто', () => {
    expect(diffSnapshots(snap(), snap())).toEqual([]);
  });
  it('улучшение не тревожит', () => {
    expect(diffSnapshots(snap({ level: 'high', score: 90 }), snap())).toEqual([]);
  });
  it('риск вырос', () => {
    const r = diffSnapshots(snap(), snap({ level: 'high', score: 90 }));
    expect(r).toHaveLength(1);
    expect(r[0]).toContain('Риск вырос');
  });
  it('ликвидность упала больше чем вдвое', () => {
    const r = diffSnapshots(snap(), snap({ liquidityUsd: 10_000 }));
    expect(r[0]).toContain('Деньги в пуле упали');
    expect(diffSnapshots(snap(), snap({ liquidityUsd: 60_000 }))).toEqual([]);
  });
  it('налог на продажу вырос на 5+ пунктов', () => {
    expect(diffSnapshots(snap(), snap({ sellTax: 20 }))[0]).toContain('Налог на продажу вырос');
    expect(diffSnapshots(snap(), snap({ sellTax: 3 }))).toEqual([]);
  });
  it('новый серьёзный признак', () => {
    const r = diffSnapshots(snap(), snap({ bad: [{ id: 'hidden-mint', title: 'Скрытый выпуск токенов' }] }));
    expect(r[0]).toContain('Скрытый выпуск токенов');
    // уже известный признак повторно не сообщаем
    const known = snap({ bad: [{ id: 'hidden-mint', title: 'x' }] });
    expect(diffSnapshots(known, known)).toEqual([]);
  });
});

describe('isReliable', () => {
  it('нужны ответы GoPlus и DexScreener', () => {
    expect(isReliable(resp())).toBe(true);
    const r = resp(); r.details.sources.goplus = 'fail';
    expect(isReliable(r)).toBe(false);
    expect(isReliable(resp({}, 'unknown'))).toBe(false);
    expect(toSnapshot(resp()).level).toBe('low');
  });
});

describe('parseStartPayload', () => {
  it('разбирает сеть и адрес', () => {
    expect(parseStartPayload(`bsc_${ADDR}`)).toEqual({ chain: 'bsc', address: ADDR });
    expect(parseStartPayload('bsc_0x123')).toBeNull();
    expect(parseStartPayload('nonsense')).toBeNull();
  });
});

function botEnv() {
  const kv = fakeKv();
  const sent: string[] = [];
  const deps: BotDeps = {
    store: new AlertStore(kv),
    send: async (_id, t) => { sent.push(t); },
    check: async () => resp({ score: 31 }, 'medium'),
    siteUrl: 'https://example.com/app',
  };
  return { kv, sent, deps };
}

describe('бот', () => {
  it('/start с токеном подписывает и показывает вердикт', async () => {
    const { sent, deps } = botEnv();
    await handleMessage('1', `/start bsc_${ADDR}`, deps);
    expect(await deps.store.getSubs('1')).toHaveLength(1);
    expect(sent[0]).toContain('Слежу за токеном');
    expect(sent[0]).toContain('оценка 31');
    expect(sent[0]).toContain('https://example.com/app/#/check/bsc/');
    expect(await deps.store.getSnap('bsc', ADDR)).not.toBeNull();
  });
  it('повторная подписка не дублируется', async () => {
    const { sent, deps } = botEnv();
    await handleMessage('1', `/start bsc_${ADDR}`, deps);
    await handleMessage('1', `/start bsc_${ADDR.toLowerCase()}`, deps);
    expect(await deps.store.getSubs('1')).toHaveLength(1);
    expect(sent[1]).toContain('уже слежу');
  });
  it('есть лимит подписок', async () => {
    const { deps } = botEnv();
    for (let i = 0; i < MAX_SUBS; i++) await deps.store.addSub('1', 'bsc', '0x' + String(i).padStart(40, '0'));
    expect(await deps.store.addSub('1', 'bsc', ADDR)).toBe('limit');
  });
  it('/list и /stop', async () => {
    const { sent, deps } = botEnv();
    await handleMessage('1', `/start bsc_${ADDR}`, deps);
    await handleMessage('1', '/list', deps);
    expect(sent[sent.length - 1]).toContain('1. 0x55d3');
    await handleMessage('1', '/stop 1', deps);
    expect(await deps.store.getSubs('1')).toHaveLength(0);
    await handleMessage('1', '/stop 7', deps);
    expect(sent[sent.length - 1]).toContain('номер');
  });
  it('/stop all и мусор не ломают бота', async () => {
    const { sent, deps } = botEnv();
    await handleMessage('1', `/start bsc_${ADDR}`, deps);
    await handleMessage('1', '/stop all', deps);
    expect(await deps.store.getSubs('1')).toHaveLength(0);
    await handleMessage('1', 'привет', deps);
    expect(sent[sent.length - 1]).toContain('/list');
    await handleMessage('1', '/start bsc_garbage', deps);
    expect(sent[sent.length - 1]).toContain('Не получилось');
  });
});

describe('runAlerts', () => {
  async function setup(first: CheckResponse) {
    const kv = fakeKv();
    const store = new AlertStore(kv);
    await store.addSub('1', 'bsc', ADDR);
    await store.addSub('2', 'bsc', ADDR);
    const sent: { chat: string; text: string }[] = [];
    let current = first;
    const deps = {
      store,
      check: async () => current,
      send: async (chat: string, text: string) => { sent.push({ chat, text }); return 'ok' as const; },
    };
    return { store, sent, deps, set: (r: CheckResponse) => { current = r; } };
  }

  it('первая проверка только запоминает, без оповещения', async () => {
    const s = await setup(resp());
    await runAlerts({}, s.deps);
    expect(s.sent).toHaveLength(0);
    expect(await s.store.getSnap('bsc', ADDR)).not.toBeNull();
  });
  it('ухудшение рассылается всем подписчикам токена', async () => {
    const s = await setup(resp());
    await runAlerts({ SITE_URL: 'https://example.com/app' }, s.deps);
    s.set(resp({ score: 90 }, 'high'));
    const r = await runAlerts({ SITE_URL: 'https://example.com/app' }, s.deps);
    expect(r.alerts).toBe(2);
    expect(s.sent.map((x) => x.chat).sort()).toEqual(['1', '2']);
    expect(s.sent[0].text).toContain('Риск вырос');
    // повторная проверка без новых изменений молчит
    await runAlerts({}, s.deps);
    expect(s.sent).toHaveLength(2);
  });
  it('неполные данные не вызывают ложной тревоги и не затирают прошлый снимок', async () => {
    const s = await setup(resp());
    await runAlerts({}, s.deps);
    const bad = resp({ score: 31 }, 'medium'); bad.details.sources.goplus = 'fail';
    s.set(bad);
    await runAlerts({}, s.deps);
    expect(s.sent).toHaveLength(0);
    expect((await s.store.getSnap('bsc', ADDR))!.level).toBe('low');
  });
  it('заблокировавший бота чат отписывается', async () => {
    const s = await setup(resp());
    await runAlerts({}, s.deps);
    s.set(resp({ score: 90 }, 'high'));
    await runAlerts({}, { ...s.deps, send: async (chat: string) => (chat === '1' ? 'blocked' as const : 'ok' as const) });
    expect(await s.store.getSubs('1')).toHaveLength(0);
    expect(await s.store.getSubs('2')).toHaveLength(1);
  });
});
