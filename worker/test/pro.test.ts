import { describe, it, expect } from 'vitest';
import { AlertStore, MAX_SUBS, PRO_SUBS } from '../src/alerts/store';
import { handleMessage, handleUpdate, type BotDeps } from '../src/alerts/bot';
import { runAlerts } from '../src/alerts/cron';
import { scanNewTokens, MAX_ALERTS_PER_DAY, MAX_PRO_ALERTS_PER_DAY } from '../src/alerts/newTokens';
import type { KvLike } from '../src/env';

const NOW = Date.UTC(2026, 11, 3, 15);
const DAY = 86400_000;

function fakeKv(): KvLike {
  const data = new Map<string, string>();
  return {
    get: async (k) => data.get(k) ?? null,
    put: async (k, v) => { data.set(k, v); },
    delete: async (k) => { data.delete(k); },
    list: async ({ prefix = '' }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  };
}
function setup(over: Partial<BotDeps> = {}) {
  const sent: { chat: string; text: string; markup?: any }[] = [];
  const answers: { id: string; ok: boolean }[] = [];
  const deps: BotDeps = {
    store: new AlertStore(fakeKv()),
    send: async (chat, text, markup) => { sent.push({ chat, text, markup }); },
    check: async () => ({}) as any,
    now: () => NOW,
    proStars: 150,
    adminChat: '999',
    payLink: async () => 'https://t.me/$abc',
    precheckout: async (id, ok) => { answers.push({ id, ok }); },
    ...over,
  };
  return { sent, answers, deps };
}
const pay = (chat: number, exp: number, extra: any = {}) => ({ message: { message_id: 1, chat: { id: chat, type: 'private' }, successful_payment: { currency: 'XTR', total_amount: 150, invoice_payload: 'pro', subscription_expiration_date: Math.floor(exp / 1000), ...extra } } });

describe('Pro-подписка', () => {
  it('/pro без подписки: цена, преимущества и кнопка оплаты', async () => {
    const { sent, deps } = setup();
    await handleMessage('1', '/pro', deps);
    expect(sent[0].text).toContain('150 Stars');
    expect(sent[0].text).toContain(`${PRO_SUBS} токенами`);
    expect(JSON.stringify(sent[0].markup)).toContain('https://t.me/$abc');
  });
  it('предоплатный запрос: свой товар подтверждаем, чужой отклоняем', async () => {
    const { answers, deps } = setup();
    await handleUpdate({ pre_checkout_query: { id: 'q1', invoice_payload: 'pro', currency: 'XTR' } }, {} as any, deps);
    await handleUpdate({ pre_checkout_query: { id: 'q2', invoice_payload: 'other', currency: 'XTR' } }, {} as any, deps);
    expect(answers).toEqual([{ id: 'q1', ok: true }, { id: 'q2', ok: false }]);
  });
  it('оплата включает Pro до даты Telegram и повышает лимит; владельцу уходит уведомление', async () => {
    const { sent, deps } = setup();
    expect(await deps.store.subLimit('1', NOW)).toBe(MAX_SUBS);
    await handleUpdate(pay(1, NOW + 30 * DAY), {} as any, deps);
    expect(await deps.store.isPro('1', NOW)).toBe(true);
    expect(await deps.store.subLimit('1', NOW)).toBe(PRO_SUBS);
    expect(sent.some((x) => x.chat === '1' && x.text.includes('Pro активна'))).toBe(true);
    expect(sent.some((x) => x.chat === '999' && x.text.includes('Оплата Pro'))).toBe(true);
    await handleMessage('1', '/pro', deps);
    expect(sent[sent.length - 1].text).toContain('Продлевается автоматически');
  });
  it('чужой товар или не Stars не активирует Pro', async () => {
    const { deps } = setup();
    await handleUpdate(pay(1, NOW + DAY, { invoice_payload: 'x' }), {} as any, deps);
    await handleUpdate(pay(2, NOW + DAY, { currency: 'USD' }), {} as any, deps);
    expect(await deps.store.isPro('1', NOW)).toBe(false);
    expect(await deps.store.isPro('2', NOW)).toBe(false);
  });
  it('после окончания подписки лимит возвращается', async () => {
    const { deps } = setup();
    await deps.store.setProUntil('1', NOW - 1);
    expect(await deps.store.isPro('1', NOW)).toBe(false);
    expect(await deps.store.subLimit('1', NOW)).toBe(MAX_SUBS);
  });
  it('/paysupport передаёт сообщение владельцу', async () => {
    const { sent, deps } = setup();
    await handleMessage('1', '/paysupport не пришла подписка', deps);
    expect(sent.find((x) => x.chat === '999')!.text).toContain('не пришла подписка');
  });
  it('cron: после окончания Pro следим только в пределах обычного лимита', async () => {
    const store = new AlertStore(fakeKv());
    const checked: string[] = [];
    const n = MAX_SUBS + 3;
    for (let i = 0; i < n; i++) await store.addSub('1', 'bsc', '0x' + String(i + 1).padStart(40, '0'), 100);
    await runAlerts({} as any, { store, now: NOW, respectInterval: false, check: async (_c, a) => { checked.push(a); return { level: 'unknown', flags: [], details: { sources: {} } } as any; }, send: async () => 'ok', pools: async () => [] });
    expect(checked.length).toBe(MAX_SUBS);
    checked.length = 0;
    await store.setProUntil('1', NOW + DAY);
    await runAlerts({} as any, { store, now: NOW, respectInterval: false, check: async (_c, a) => { checked.push(a); return { level: 'unknown', flags: [], details: { sources: {} } } as any; }, send: async () => 'ok', pools: async () => [] });
    expect(checked.length).toBe(n > 8 ? 8 : n); // за запуск не больше MAX_PER_RUN
  });
  it('дневной лимит скам-радара в личку выше у Pro', async () => {
    const store = new AlertStore(fakeKv());
    await store.setSettings('1', { mode: 'all', quiet: null, tz: 0, digest: 'off', newTokens: true });
    await store.setSettings('2', { mode: 'all', quiet: null, tz: 0, digest: 'off', newTokens: true });
    const got: Record<string, number> = { '1': 0, '2': 0 };
    for (let i = 0; i < 6; i++) {
      await scanNewTokens({
        store, now: NOW, isPro: async (c) => c === '2',
        pools: async () => [{ chain: 'bsc', address: '0x' + String(i + 1).padStart(40, '0'), name: 'T', liquidityUsd: 50_000, createdAt: NOW - 20 * 60_000 }],
        check: async () => ({ level: 'high', score: 90, flags: [], details: {} }) as any,
        deliver: async (c) => { got[c]++; return 'ok'; },
      });
    }
    expect(got['1']).toBe(MAX_ALERTS_PER_DAY);
    expect(got['2']).toBe(6);
    expect(MAX_PRO_ALERTS_PER_DAY > 6).toBe(true);
  });
});
