import { describe, it, expect } from 'vitest';
import { AlertStore } from '../src/alerts/store';
import { handleMessage, handleUpdate, type BotDeps } from '../src/alerts/bot';
import { groupVerdict } from '../src/alerts/group';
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

function resp(level: 'low' | 'high' | 'unknown' = 'high', address = A): any {
  return {
    chain: 'bsc', address, checkedAt: '', score: level === 'high' ? 80 : 5, level,
    flags: level === 'high' ? [{ id: 'honeypot', severity: 'critical', title: 'Токен нельзя продать', explanation: '' }] : [],
    categories: [], confidence: { known: 1, total: 1 },
    details: { liquidityUsd: 5000, buyTax: 0, sellTax: 99, pairAgeHours: 1, holders: 1, top10Percent: 1, ownerRenounced: null, verified: null, sources: { goplus: 'ok', dexscreener: 'ok', honeypot: 'ok' } },
  };
}

function setup(over: Partial<BotDeps> = {}, admin = false) {
  const sent: { chat: string; text: string; markup?: any; replyTo?: number }[] = [];
  const deps: BotDeps = {
    store: new AlertStore(fakeKv()),
    send: async (chat, text, markup, opts) => { sent.push({ chat, text, markup, replyTo: opts?.replyTo }); },
    check: async (_c, a) => resp('high', a),
    detect: async () => [{ chain: 'bsc', liquidityUsd: 1 }] as any,
    botName: async () => 'test_bot',
    allow: () => true,
    isAdmin: async () => admin,
    siteUrl: 'https://example.com/app/',
    ...over,
  };
  return { sent, deps };
}

const upd = (text: string, extra: any = {}) => ({ message: { message_id: 7, text, chat: { id: -100, type: 'supergroup' }, from: { id: 5, is_bot: false }, ...extra } });

describe('группы', () => {
  it('адрес в чате: отвечает коротко, в ответ на сообщение, с кнопкой в личку', async () => {
    const { sent, deps } = setup();
    await handleUpdate(upd(`смотрите ${A}`), {} as any, deps);
    expect(sent.length).toBe(1);
    expect(sent[0].replyTo).toBe(7);
    expect(sent[0].text).toContain('Высокий риск');
    expect(sent[0].text).toContain('Токен нельзя продать');
    expect(JSON.stringify(sent[0].markup)).toContain('https://t.me/test_bot?start=v_bsc_' + A);
  });
  it('тот же адрес повторно: молчит (30 минут)', async () => {
    const { sent, deps } = setup();
    await handleUpdate(upd(A), {} as any, deps);
    await handleUpdate(upd(A.toLowerCase()), {} as any, deps);
    expect(sent.length).toBe(1);
    await handleUpdate(upd(B), {} as any, deps);
    expect(sent.length).toBe(2);
  });
  it('молчит: сеть не найдена, данных мало, ссылка, сообщение от бота, обычный текст', async () => {
    const a = setup({ detect: async () => [] });
    await handleUpdate(upd(A), {} as any, a.deps);
    expect(a.sent.length).toBe(0);
    const b = setup({ check: async () => resp('unknown') });
    await handleUpdate(upd(A), {} as any, b.deps);
    expect(b.sent.length).toBe(0);
    const c = setup();
    await handleUpdate(upd(`https://bscscan.com/token/${A}`), {} as any, c.deps);
    await handleUpdate(upd(A, { from: { id: 9, is_bot: true } }), {} as any, c.deps);
    await handleUpdate(upd('всем привет'), {} as any, c.deps);
    expect(c.sent.length).toBe(0);
  });
  it('/auto: админ выключает и включает, не админ не может', async () => {
    const no = setup();
    await handleUpdate(upd('/auto off'), {} as any, no.deps);
    expect(no.sent[0].text).toContain('только админы');
    await handleUpdate(upd(A), {} as any, no.deps);
    expect(no.sent.length).toBe(2);

    const yes = setup({}, true);
    await handleUpdate(upd('/auto off'), {} as any, yes.deps);
    await handleUpdate(upd(A), {} as any, yes.deps);
    expect(yes.sent.length).toBe(1);
    expect(yes.sent[0].text).toContain('выключены');
    await handleUpdate(upd('/auto on'), {} as any, yes.deps);
    await handleUpdate(upd(A), {} as any, yes.deps);
    expect(yes.sent.length).toBe(3);
  });
  it('команда другому боту игнорируется, личные команды отправляют в личку', async () => {
    const { sent, deps } = setup();
    await handleUpdate(upd('/auto@other_bot off'), {} as any, deps);
    expect(sent.length).toBe(0);
    await handleUpdate(upd('/list'), {} as any, deps);
    expect(sent[0].text).toContain('личных сообщениях');
    expect(await deps.store.getSubs('-100')).toHaveLength(0);
  });
  it('/help и /compare работают в группе', async () => {
    const { sent, deps } = setup();
    await handleUpdate(upd('/help@test_bot'), {} as any, deps);
    expect(sent[0].text).toContain('/auto');
    await handleUpdate(upd(`/compare@test_bot ${A} ${B}`), {} as any, deps);
    expect(sent.length).toBe(2);
    expect(sent[1].replyTo).toBe(7);
  });
  it('бота добавили в группу: приветствие', async () => {
    const { sent, deps } = setup();
    await handleUpdate({ my_chat_member: { chat: { id: -100, type: 'group' }, old_chat_member: { status: 'left' }, new_chat_member: { status: 'member' } } }, {} as any, deps);
    expect(sent[0].text).toContain('светофором');
  });
  it('личная ссылка v_ показывает вердикт без подписки', async () => {
    const { sent, deps } = setup();
    await handleMessage('1', `/start v_bsc_${A}`, deps);
    expect(sent[0].text).toContain('Высокий риск');
    expect(await deps.store.getSubs('1')).toHaveLength(0);
  });
  it('короткий вердикт: зелёный без замечаний', () => {
    expect(groupVerdict(resp('low'))).toContain('Явных проблем не нашёл');
  });
});
