import { describe, it, expect } from 'vitest';
import { SNAP_VERSION, confirmLiquidityDrop, diffSnapshots, isReliable, toSnapshot, type Snapshot } from '../src/alerts/diff';
import { AlertStore, MAX_SUBS } from '../src/alerts/store';
import { handleCallback, handleMessage, parseStartPayload, type BotDeps } from '../src/alerts/bot';
import { extractAddress, portfolioMessage, verdictMessage } from '../src/alerts/text';
import { runAlerts, isDue } from '../src/alerts/cron';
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
    chain: 'bsc', address: ADDR, checkedAt: new Date().toISOString(), score: 5, level, flags: [], categories: [], confidence: { known: 12, total: 12 },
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
  it('резкое падение ликвидности: сначала ждём подтверждения', () => {
    const next = snap({ liquidityUsd: 1_000 });
    confirmLiquidityDrop(snap(), next);
    expect(next.liquidityUsd).toBe(100_000);
    expect(next.liqSuspect).toBe(true);
    expect(diffSnapshots(snap(), next)).toEqual([]);
    // подтвердилось на следующей проверке
    const again = snap({ liquidityUsd: 1_000 });
    confirmLiquidityDrop(snap({ liqSuspect: true }), again);
    expect(again.liquidityUsd).toBe(1_000);
    expect(diffSnapshots(snap({ liqSuspect: true }), again)[0]).toContain('Деньги в пуле упали');
    // вернулось в норму — метка снимается
    const ok = snap();
    confirmLiquidityDrop(snap({ liqSuspect: true }), ok);
    expect(ok.liqSuspect === undefined).toBe(true);
  });
  it('ликвидность упала больше чем на 30%', () => {
    const r = diffSnapshots(snap(), snap({ liquidityUsd: 10_000 }));
    expect(r[0]).toContain('Деньги в пуле упали');
    expect(diffSnapshots(snap(), snap({ liquidityUsd: 60_000 }))[0]).toContain('Деньги в пуле упали');   // −40%
    expect(diffSnapshots(snap(), snap({ liquidityUsd: 80_000 }))).toEqual([]);                          // −20%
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
      respectInterval: false,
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

describe('частота перепроверок и повторы', () => {
  const at = (minAgo: number, level: Level) => snap({ level, v: SNAP_VERSION, checkedAt: new Date(Date.now() - minAgo * 60_000).toISOString() });
  it('спокойный токен реже перепроверяется, рискованный чаще', () => {
    const now = Date.now();
    expect(isDue(at(60, 'low'), now)).toBe(false);
    expect(isDue(at(200, 'low'), now)).toBe(true);
    expect(isDue(at(40, 'medium'), now)).toBe(false);
    expect(isDue(at(60, 'medium'), now)).toBe(true);
    expect(isDue(at(26, 'high'), now)).toBe(true);
    expect(isDue(null, now)).toBe(true);
  });
  it('токен с недавней проверкой cron пропускает', async () => {
    const kv = fakeKv(); const store = new AlertStore(kv);
    await store.addSub('1', 'bsc', ADDR);
    await store.putSnap('bsc', ADDR, at(10, 'low'));
    let calls = 0;
    const r = await runAlerts({}, { store, check: async () => { calls++; return resp(); }, send: async () => 'ok' });
    expect(calls).toBe(0);
    expect(r.checked).toBe(0);
  });
  it('одно и то же оповещение не повторяется при «качелях» в течение суток', async () => {
    const kv = fakeKv(); const store = new AlertStore(kv);
    await store.addSub('1', 'bsc', ADDR);
    const sent: string[] = [];
    let cur = resp();
    const deps = { respectInterval: false, store, check: async () => cur, send: async (_c: string, t: string) => { sent.push(t); return 'ok' as const; } };
    await runAlerts({}, deps);                       // первый снимок
    cur = resp({ score: 90 }, 'high'); await runAlerts({}, deps);   // тревога
    cur = resp(); await runAlerts({}, deps);         // вернулось в норму
    cur = resp({ score: 90 }, 'high'); await runAlerts({}, deps);   // то же самое снова
    expect(sent).toHaveLength(1);
  });
});

describe('/portfolio', () => {
  const sub = (a: string, chain: Chain = 'bsc') => ({ chain, address: a, addedAt: '2026-12-01T00:00:00Z' });
  const A = '0x1111111111111111111111111111111111111111', B = '0x2222222222222222222222222222222222222222', C = '0x3333333333333333333333333333333333333333';
  it('считает токены по уровням и ставит самые рискованные первыми', () => {
    const now = Date.now();
    const t = portfolioMessage([
      { sub: sub(A), snap: snap({ level: 'low', score: 4, checkedAt: new Date(now - 30 * 60000).toISOString() }) },
      { sub: sub(B), snap: snap({ level: 'high', score: 95, bad: [{ id: 'honeypot', title: 'Токен нельзя продать' }], checkedAt: new Date(now - 5 * 3600000).toISOString() }) },
      { sub: sub(C), snap: null },
    ], now);
    expect(t).toContain('В вашем списке 1 токен высокого риска из 3');
    expect(t).toContain('🔴 высокий: 1 · 🟡 средний: 0 · 🟢 низкий: 1 · ⚪ ждут проверки: 1');
    expect(t.indexOf('0x2222')).toBeLessThan(t.indexOf('0x1111'));
    expect(t.indexOf('0x1111')).toBeLessThan(t.indexOf('0x3333'));
    expect(t).toContain('95/100 · Токен нельзя продать (5 ч назад)');
    expect(t).toContain('ещё не проверен');
  });
  it('если высокого риска нет — так и пишет; склоняет «токена»', () => {
    const t = portfolioMessage([{ sub: sub(A), snap: snap() }, { sub: sub(B), snap: snap() }]);
    expect(t).toContain('2 токена, высокого риска нет');
  });
  it('пустой список — подсказка', () => {
    expect(portfolioMessage([])).toContain('Список пуст');
  });
  it('команда /portfolio читает сохранённые снимки и не делает новых проверок', async () => {
    const kv = fakeKv(); const store = new AlertStore(kv); const sent: string[] = [];
    await store.addSub('1', 'bsc', ADDR);
    await store.putSnap('bsc', ADDR, snap({ level: 'medium', score: 40 }));
    const deps: BotDeps = { store, send: async (_i, t) => { sent.push(t); },
      check: async () => { throw new Error('не должно вызываться'); }, detect: async () => { throw new Error('нет'); } };
    await handleMessage('1', '/portfolio', deps);
    expect(sent[0]).toContain('🟡 средний: 1');
    expect(sent[0]).toContain('40/100');
  });
});

describe('проверка адреса в боте', () => {
  function env2(detect?: BotDeps['detect']) {
    const kv = fakeKv();
    const sent: { text: string; markup?: any }[] = [];
    const deps: BotDeps = {
      store: new AlertStore(kv),
      send: async (_id, text, markup) => { sent.push({ text, markup }); },
      check: async (chain) => resp({ chain, score: 31 }, 'medium'),
      detect,
      answer: async () => {},
      siteUrl: 'https://example.com/app',
    };
    return { sent, deps };
  }
  const buttons = (m: any) => (m?.inline_keyboard ?? []).flat();

  it('адрес в сообщении → вердикт и кнопки', async () => {
    const { sent, deps } = env2(async () => [{ chain: 'bsc', liquidityUsd: 9 }]);
    await handleMessage('1', `проверь ${ADDR} пожалуйста`, deps);
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('Средний риск');
    expect(sent[0].text).toContain('BNB Chain');
    const cbs = buttons(sent[0].markup).map((b: any) => b.callback_data).filter(Boolean);
    expect(cbs).toContain(`w:bsc:${ADDR}`);
    expect(buttons(sent[0].markup).some((b: any) => String(b.url).includes('#/check/bsc/'))).toBe(true);
  });
  it('если токен в нескольких сетях — берёт главную и предлагает остальные', async () => {
    const { sent, deps } = env2(async () => [{ chain: 'eth', liquidityUsd: 9 }, { chain: 'arb', liquidityUsd: 1 }]);
    await handleMessage('1', ADDR, deps);
    expect(sent[0].text).toContain('Ethereum');
    expect(sent[0].text).toContain('Arbitrum');
    expect(buttons(sent[0].markup).map((b: any) => b.callback_data)).toContain(`c:arb:${ADDR}`);
  });
  it('адрес Solana проверяется без определения сети', async () => {
    const { sent, deps } = env2(async () => { throw new Error('не должно вызываться'); });
    await handleMessage('1', 'So11111111111111111111111111111111111111112', deps);
    expect(sent[0].text).toContain('Solana');
  });
  it('сеть не определилась — просит выбрать', async () => {
    const { sent, deps } = env2(async () => null);
    await handleMessage('1', ADDR, deps);
    expect(sent[0].text).toContain('Выберите');
    expect(buttons(sent[0].markup).length).toBeGreaterThanOrEqual(7);
  });
  it('токен нигде не найден — так и говорит', async () => {
    const { sent, deps } = env2(async () => []);
    await handleMessage('1', ADDR, deps);
    expect(sent[0].text).toContain('не нашёл');
  });
  it('слишком частые проверки блокируются', async () => {
    const { sent, deps } = env2(async () => [{ chain: 'bsc', liquidityUsd: 9 }]);
    deps.allow = () => false;
    await handleMessage('1', ADDR, deps);
    expect(sent[0].text).toContain('Слишком много');
  });
  it('кнопка «Следить» подписывает, кнопка сети проверяет', async () => {
    const { sent, deps } = env2();
    await handleCallback('1', 'cb1', `w:bsc:${ADDR}`, deps);
    expect(await deps.store.getSubs('1')).toHaveLength(1);
    expect(sent[0].text).toContain('Слежу за токеном');
    await handleCallback('1', 'cb2', `c:arb:${ADDR}`, deps);
    expect(sent[1].text).toContain('Arbitrum');
    await handleCallback('1', 'cb3', 'w:xxx:мусор', deps); // мусор игнорируется
    expect(sent).toHaveLength(2);
  });
});

describe('extractAddress и verdictMessage', () => {
  it('находит адрес в тексте и в ссылке', () => {
    expect(extractAddress(`смотри https://dexscreener.com/bsc/${ADDR} вот`)).toEqual({ kind: 'evm', address: ADDR });
    expect(extractAddress('So11111111111111111111111111111111111111112')!.kind).toBe('sol');
    expect(extractAddress('просто текст без адреса')).toBeNull();
    expect(extractAddress('0x123')).toBeNull();
  });
  it('в вердикте есть оценка, флаги, факты и предупреждение', () => {
    const r = resp({ score: 90, flags: [{ id: 'honeypot', severity: 'critical', title: 'Токен нельзя продать', explanation: '' }] }, 'high');
    const t = verdictMessage(r);
    expect(t).toContain('Высокий риск');
    expect(t).toContain('🔴 Токен нельзя продать');
    expect(t).toContain('Деньги в пуле');
    expect(t).toContain('не гарантия');
  });
  it('в вердикте есть разбивка по категориям и число проверенных показателей', () => {
    const r = resp({ score: 40, categories: [
      { id: 'contract', title: 'Контракт', score: 9, level: 'low' },
      { id: 'liquidity', title: 'Ликвидность', score: 55, level: 'high' },
      { id: 'holders', title: 'Держатели', score: 0, level: 'unknown' },
    ], confidence: { known: 9, total: 12 } }, 'medium');
    const t = verdictMessage(r);
    expect(t).toContain('По категориям:');
    expect(t).toContain('🟢 Контракт — небольшие замечания');
    expect(t).toContain('🔴 Ликвидность — опасно');
    expect(t).toContain('⚪ Держатели — нет данных');
    expect(t).toContain('Проверено показателей: 9 из 12');
    expect(verdictMessage(resp({ categories: [{ id: 'contract', title: 'Контракт', score: 0, level: 'low' }, { id: 'holders', title: 'Держатели', score: 30, level: 'medium' }] }))).toContain('🟢 Контракт — без замечаний');
  });
  it('без категорий (старый ответ) вердикт не ломается', () => {
    const t = verdictMessage(resp());
    expect(t).not.toContain('По категориям');
  });

  it('бот не проверяет нулевой адрес', async () => {
    const kv = fakeKv(); const sent: string[] = [];
    const deps: BotDeps = { store: new AlertStore(kv), send: async (_i, t) => { sent.push(t); },
      check: async () => { throw new Error('не должно вызываться'); }, detect: async () => { throw new Error('нет'); } };
    await handleMessage('1', '0x0000000000000000000000000000000000000000', deps);
    expect(sent[0]).toContain('служебный адрес');
  });
});
