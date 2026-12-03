import { describe, it, expect } from 'vitest';
import { AlertStore, MAX_REF_BONUS, MAX_SUBS } from '../src/alerts/store';
import { handleMessage, type BotDeps } from '../src/alerts/bot';
import type { KvLike } from '../src/env';

const A = '0x55d398326f99059fF775485246999027B3197955';
const B = '0x2170Ed0880ac9A755fd29B2688956BD959F933F8';

function fakeKv(): KvLike {
  const data = new Map<string, string>();
  return {
    get: async (k) => data.get(k) ?? null,
    put: async (k, v) => { data.set(k, v); },
    delete: async (k) => { data.delete(k); },
    list: async ({ prefix = '' }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
  };
}
const resp = (): any => ({ chain: 'bsc', address: A, checkedAt: '', score: 9, level: 'low', flags: [], categories: [], confidence: { known: 1, total: 1 },
  details: { liquidityUsd: 1, buyTax: 0, sellTax: 0, pairAgeHours: 1, holders: 1, top10Percent: 1, ownerRenounced: null, verified: null, sources: { goplus: 'ok', dexscreener: 'ok', honeypot: 'ok' } } });

function setup(over: Partial<BotDeps> = {}) {
  const sent: { chat: string; text: string }[] = [];
  const deps: BotDeps = {
    store: new AlertStore(fakeKv()),
    send: async (chat, text) => { sent.push({ chat, text }); },
    check: async () => resp(),
    detect: async () => [{ chain: 'bsc', liquidityUsd: 1 }] as any,
    botName: async () => 'test_bot',
    adminChat: '999',
    ...over,
  };
  return { sent, deps };
}
const last = (s: { text: string }[]) => s[s.length - 1].text;

describe('рефералы', () => {
  it('/ref даёт ссылку со своим id', async () => {
    const { sent, deps } = setup();
    await handleMessage('111', '/ref', deps);
    expect(last(sent)).toContain('https://t.me/test_bot?start=r_111');
    expect(last(sent)).toContain(`${MAX_SUBS} токенами`);
  });
  it('новый друг: засчитывается один раз, пригласившему приходит уведомление и растёт лимит', async () => {
    const { sent, deps } = setup();
    await handleMessage('222', '/start r_111', deps);
    expect(await deps.store.refCount('111')).toBe(1);
    expect(await deps.store.subLimit('111')).toBe(MAX_SUBS + 1);
    expect(sent.some((x) => x.chat === '111' && x.text.includes('новый пользователь'))).toBe(true);
    await handleMessage('222', '/start r_111', deps);
    expect(await deps.store.refCount('111')).toBe(1);
  });
  it('не засчитывается: самому себе, и тем, кто уже пользуется ботом', async () => {
    const { deps } = setup();
    await handleMessage('111', '/start r_111', deps);
    await deps.store.addSub('333', 'bsc', A);
    await handleMessage('333', '/start r_111', deps);
    await handleMessage('444', '/start', deps);         // уже заходил
    await handleMessage('444', '/start r_111', deps);
    expect(await deps.store.refCount('111')).toBe(0);
  });
  it('бонус ограничен, а лимит слежения реально растёт', async () => {
    const { deps } = setup();
    for (let i = 0; i < 12; i++) await handleMessage(String(1000 + i), '/start r_111', deps);
    expect(await deps.store.subLimit('111')).toBe(MAX_SUBS + MAX_REF_BONUS);
    for (let i = 0; i < MAX_SUBS; i++) await deps.store.addSub('111', 'bsc', '0x' + String(i).padStart(40, '0'));
    await handleMessage('111', `/start bsc_${B}`, deps);
    expect((await deps.store.getSubs('111')).length).toBe(MAX_SUBS + 1);
  });
});

describe('жалобы на скам', () => {
  it('жалоба принимается, считается один раз от человека, владельцу уходит уведомление', async () => {
    const { sent, deps } = setup();
    await handleMessage('1', `/report ${A} честно говоря, скам`, deps);
    expect(last(sent.filter((x) => x.chat === '1'))).toContain('Всего жалоб');
    const adm = sent.find((x) => x.chat === '999')!;
    expect(adm.text).toContain('честно говоря, скам');
    await handleMessage('1', `/report ${A}`, deps);
    expect(last(sent.filter((x) => x.chat === '1'))).toContain('уже жаловались');
    await handleMessage('2', `/report ${A}`, deps);
    expect(await deps.store.reportCount('bsc', A)).toBe(2);
  });
  it('счётчик показывается в проверке токена', async () => {
    const { sent, deps } = setup();
    await handleMessage('1', `/report ${A}`, deps);
    sent.length = 0;
    await handleMessage('5', A, deps);
    expect(sent[0].text).toContain('Жалоб от пользователей: 1');
  });
  it('сеть не определилась: жалоба сохраняется по адресу и видна в проверке', async () => {
    const { sent, deps } = setup({ detect: async () => [] });
    await handleMessage('1', `/report ${B} похоже на скам`, deps);
    expect(last(sent.filter((x) => x.chat === '1'))).toContain('сеть не определена');
    expect(await deps.store.reportCount('bsc', B)).toBe(1);
    expect(await deps.store.reportCount('eth', B)).toBe(1);
  });
  it('без адреса — подсказка, не более 5 жалоб в сутки', async () => {
    const { sent, deps } = setup();
    await handleMessage('1', '/report', deps);
    expect(last(sent)).toContain('Пришлите адрес');
    for (let i = 0; i < 6; i++) await handleMessage('1', `/report 0x${String(i + 1).padStart(40, '0')}`, deps);
    expect(last(sent.filter((x) => x.chat === '1'))).toContain('до 5 жалоб');
  });
});

describe('справка', () => {
  it('/guide отправляет ссылку на страницу справки', async () => {
    const { sent, deps } = setup({ siteUrl: 'https://example.com/app/' });
    await handleMessage('1', '/guide', deps);
    expect(last(sent)).toContain('https://example.com/app/#/guide');
  });
});

describe('переходы с сайта', () => {
  it('/start rp_… принимает жалобу на токен сразу, без угадывания сети', async () => {
    const { sent, deps } = setup({ detect: async () => [] });
    await handleMessage('1', `/start rp_bsc_${A}`, deps);
    expect(last(sent.filter((x) => x.chat === '1'))).toContain('жалоба принята');
    expect(await deps.store.reportCount('bsc', A)).toBe(1);
  });
  it('/start pro показывает страницу Pro', async () => {
    const { sent, deps } = setup({ proStars: 150, payLink: async () => 'https://t.me/$x' });
    await handleMessage('1', '/start pro', deps);
    expect(last(sent)).toContain('150 Stars');
  });
});
