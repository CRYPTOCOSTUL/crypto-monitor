import { describe, it, expect } from 'vitest';
import { MAX_RADAR_PER_DAY, MAX_ALERTS_PER_DAY, MAX_CHECKS_PER_RUN, chainsForSlot, newTokenMessage, pickCandidates, scanNewTokens } from '../src/alerts/newTokens';
import { DEFAULT_SETTINGS, applySettingsCallback, settingsKeyboard } from '../src/alerts/settings';
import { AlertStore } from '../src/alerts/store';
import { runAlerts } from '../src/alerts/cron';
import { geckoNewPools, type NewPool } from '../src/sources/gecko';
import type { KvLike } from '../src/env';
import type { CheckResponse } from '../src/types';

const NOW = Date.UTC(2026, 11, 3, 15, 0, 0);
const MIN = 60_000;
function fakeKv(): KvLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: async (k) => data.get(k) ?? null, put: async (k, v) => { data.set(k, v); }, delete: async (k) => { data.delete(k); },
    list: async ({ prefix = '' }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
}
const pool = (n: number, over: Partial<NewPool> = {}): NewPool => ({ chain: 'bsc', address: '0x' + String(n).padStart(40, '0'), name: `T${n} / WBNB`, liquidityUsd: 10_000, createdAt: NOW - 20 * MIN, ...over });
const resp = (level: any, flags: any[] = []): CheckResponse => ({ chain: 'bsc', address: '0x1', checkedAt: '', score: level === 'high' ? 95 : 10, level, flags, categories: [], confidence: { known: 12, total: 12 },
  details: { liquidityUsd: 1, buyTax: 0, sellTax: 0, pairAgeHours: 0, holders: 1, top10Percent: 1, ownerRenounced: null, verified: null, sources: { goplus: 'ok', dexscreener: 'ok', honeypot: 'ok' } } } as any);

describe('отбор кандидатов', () => {
  it('отсекает пустые, старые и уже виденные; сильнее всех — самые ликвидные', () => {
    const list = [pool(1, { liquidityUsd: 500 }), pool(2, { createdAt: NOW - 10 * 3600_000 }), pool(3, { liquidityUsd: 50_000 }), pool(4), pool(5)];
    const seen = new Set([`newseen:bsc:${pool(5).address}`]);
    expect(pickCandidates(list, NOW, seen).map((p) => p.address)).toEqual([pool(3).address, pool(4).address]);
  });
  it('сети чередуются по получасовым слотам', () => {
    expect(chainsForSlot(0).join() === chainsForSlot(30 * MIN).join()).toBe(false);
    expect(chainsForSlot(0)).toEqual(chainsForSlot(60 * MIN));
  });
});

describe('разбор ответа GeckoTerminal', () => {
  it('достаёт токен, ликвидность и время создания', async () => {
    (globalThis as any).fetch = async () => new Response(JSON.stringify({ data: [
      { attributes: { name: 'AAA / WBNB', reserve_in_usd: '12345.6', pool_created_at: '2026-12-03T14:40:00Z' }, relationships: { base_token: { data: { id: 'bsc_0xAbC0000000000000000000000000000000000001' } } } },
      { attributes: { pool_created_at: 'мусор' }, relationships: {} },
    ] }), { status: 200 });
    const r = await geckoNewPools('bsc');
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ chain: 'bsc', address: '0xAbC0000000000000000000000000000000000001', name: 'AAA / WBNB', liquidityUsd: 12345.6 });
  });
});

describe('сканирование новых токенов', () => {
  async function setup(levels: Record<string, any> = {}) {
    const store = new AlertStore(fakeKv());
    await store.setSettings('1', { ...DEFAULT_SETTINGS, newTokens: true });
    const delivered: { chat: string; text: string }[] = [];
    const checks: string[] = [];
    const deps = (pools: NewPool[], now = NOW) => ({
      store, now, pools: async () => pools,
      check: async (_c: any, a: string) => { checks.push(a); return resp(levels[a] ?? 'high', [{ id: 'honeypot', severity: 'critical', title: 'Токен нельзя продать' }]); },
      deliver: async (chat: string, text: string) => { delivered.push({ chat, text }); return 'ok' as const; },
    });
    return { store, delivered, checks, deps };
  }
  it('шлёт только токены с высоким риском и не повторяет их', async () => {
    const s = await setup({ [pool(2).address]: 'low' });
    const list = [pool(1, { liquidityUsd: 90_000 }), pool(1, { liquidityUsd: 5_000 }), pool(2, { liquidityUsd: 80_000 })];   // дубль пула тоже не страшен
    const r = await scanNewTokens(s.deps(list));
    expect(r).toEqual({ checked: 2, sent: 1 });
    expect(s.delivered[0].text).toContain('Свежий токен с высоким риском');
    expect(s.delivered[0].text).toContain('Токен нельзя продать');
    expect(s.delivered[0].text).toContain('Обходите стороной');
    const again = await scanNewTokens(s.deps(list));
    expect(again.checked).toBe(0);
    expect(s.delivered).toHaveLength(1);
  });
  it('за запуск проверяет не больше лимита', async () => {
    const s = await setup();
    const r = await scanNewTokens(s.deps([1, 2, 3, 4, 5].map((n) => pool(n))));
    expect(r.checked).toBe(MAX_CHECKS_PER_RUN);
  });
  it('без подписчиков ничего не делает и не ходит в сеть', async () => {
    const store = new AlertStore(fakeKv());
    let called = false;
    const r = await scanNewTokens({ store, now: NOW, pools: async () => { called = true; return []; }, check: async () => resp('high'), deliver: async () => 'ok' });
    expect(r).toEqual({ checked: 0, sent: 0 });
    expect(called).toBe(false);
  });
  it('не больше 5 оповещений в сутки на чат', async () => {
    const s = await setup();
    for (let i = 0; i < MAX_ALERTS_PER_DAY + 3; i++) await scanNewTokens(s.deps([pool(100 + i)]));
    expect(s.delivered).toHaveLength(MAX_ALERTS_PER_DAY);
  });
  it('сбой проверки не запоминает токен: попробуем снова', async () => {
    const store = new AlertStore(fakeKv());
    await store.setSettings('1', { ...DEFAULT_SETTINGS, newTokens: true });
    let fail = true;
    const mk = () => ({ store, now: NOW, pools: async () => [pool(7)], check: async () => { if (fail) throw new Error('x'); return resp('high'); }, deliver: async () => 'ok' as const });
    expect((await scanNewTokens(mk())).checked).toBe(0);
    fail = false;
    expect((await scanNewTokens(mk())).sent).toBe(1);
  });
  it('сбой одной сети не ломает запуск', async () => {
    const store = new AlertStore(fakeKv());
    await store.setSettings('1', { ...DEFAULT_SETTINGS, newTokens: true });
    const r = await scanNewTokens({ store, now: NOW, pools: async () => { throw new Error('HTTP 429'); }, check: async () => resp('high'), deliver: async () => 'ok' });
    expect(r).toEqual({ checked: 0, sent: 0 });
  });
  it('текст сообщения', () => {
    const t = newTokenMessage(pool(1), resp('high', [{ id: 'honeypot', severity: 'critical', title: 'Токен нельзя продать' }]), NOW, 'https://x.example/app');
    expect(t).toContain('T1 / WBNB');
    expect(t).toContain('20 мин');
    expect(t).toContain('$10,000');
    expect(t).toContain('https://x.example/app/#/check/bsc/');
  });
});

describe('настройка и cron', () => {
  it('кнопки включают и выключают, список подписанных ведётся отдельно', async () => {
    expect(applySettingsCallback(DEFAULT_SETTINGS, 's:n:on')!.newTokens).toBe(true);
    expect(settingsKeyboard({ ...DEFAULT_SETTINGS, newTokens: true }).inline_keyboard.flat().map((b) => b.text)).toContain('✓ Новые токены: вкл');
    const store = new AlertStore(fakeKv());
    await store.setSettings('5', { ...DEFAULT_SETTINGS, newTokens: true });
    expect(await store.listNewTokenChats()).toEqual(['5']);
    await store.setSettings('5', DEFAULT_SETTINGS);
    expect(await store.listNewTokenChats()).toEqual([]);
  });
  it('cron: в тихие часы и в режиме «только критичное» новые токены не шлются сразу', async () => {
    const store = new AlertStore(fakeKv());
    await store.setSettings('1', { mode: 'all', quiet: { from: 14, to: 18 }, tz: 0, digest: 'off', newTokens: true });
    await store.setSettings('2', { mode: 'critical', quiet: null, tz: 0, digest: 'off', newTokens: true });
    await store.setSettings('3', { ...DEFAULT_SETTINGS, newTokens: true });
    const sent: { chat: string; text: string }[] = [];
    await runAlerts({}, { respectInterval: false, now: NOW, store, pools: async () => [pool(9)], check: async () => resp('high'),
      send: async (chat: string, text: string) => { sent.push({ chat, text }); return 'ok' as const; } });
    expect(sent.map((x) => x.chat)).toEqual(['3']);
    expect(await store.getPending('1')).toHaveLength(1);
    expect(await store.getPending('2')).toHaveLength(0);
  });
});

describe('скам-радар в канал', () => {
  it('без подписчиков, но с каналом: публикует токены с высоким риском, не больше лимита в сутки', async () => {
    const store = new AlertStore(fakeKv());
    const posts: string[] = [];
    const checks: string[] = [];
    const deps = (pools: NewPool[], now = NOW) => ({
      store, now, pools: async () => pools,
      check: async (_c: any, a: string) => { checks.push(a); return resp(a === pool(2).address ? 'low' : 'high', [{ id: 'honeypot', severity: 'critical', title: 'Токен нельзя продать' }]); },
      deliver: async () => 'ok' as const,
      channel: async (t: string) => { posts.push(t); return 'ok' as const; },
      botLink: 'https://t.me/test_bot',
    });
    await scanNewTokens(deps([pool(1, { liquidityUsd: 90_000 }), pool(2, { liquidityUsd: 80_000 })]));
    expect(posts.length).toBe(1);
    expect(posts[0]).toContain('📡 Скам-радар');
    expect(posts[0]).toContain('Токен нельзя продать');
    expect(posts[0]).toContain('https://t.me/test_bot');
    // дневной лимит
    for (let i = 0; i < 6; i++) await scanNewTokens(deps([pool(10 + i * 2, { liquidityUsd: 50_000 })]));
    expect(posts.length).toBe(MAX_RADAR_PER_DAY);
  });
  it('без канала и без подписчиков ничего не проверяет', async () => {
    const store = new AlertStore(fakeKv());
    const r = await scanNewTokens({ store, now: NOW, pools: async () => [pool(1)], check: async () => resp('high'), deliver: async () => 'ok' });
    expect(r.checked).toBe(0);
  });
});
