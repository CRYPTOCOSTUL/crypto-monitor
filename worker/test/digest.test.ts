import { describe, it, expect } from 'vitest';
import { compareDigest, digestDue, digestMessage, localDate, snapshotBase } from '../src/alerts/digest';
import { DEFAULT_SETTINGS, applySettingsCallback, settingsKeyboard, settingsText } from '../src/alerts/settings';
import { AlertStore } from '../src/alerts/store';
import { runAlerts } from '../src/alerts/cron';
import type { PortfolioItem } from '../src/alerts/link';
import type { KvLike } from '../src/env';
import type { CheckResponse } from '../src/types';

const A = '0x55d398326f99059fF775485246999027B3197955';
const B = '0x2170Ed0880ac9A755fd29B2688956BD959F933F8';
const C = '0x0000000000000000000000000000000000000c0c';
const item = (address: string, level: any, score: number | null): PortfolioItem => ({ chain: 'bsc', address, level, score, checkedAt: null, bad: [] });

function fakeKv(): KvLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: async (k) => data.get(k) ?? null, put: async (k, v) => { data.set(k, v); }, delete: async (k) => { data.delete(k); },
    list: async ({ prefix = '' }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
}

describe('когда слать сводку', () => {
  const daily = { ...DEFAULT_SETTINGS, digest: 'daily' as const };
  const weekly = { ...DEFAULT_SETTINGS, digest: 'weekly' as const };
  it('выключена — никогда; до 09:00 — рано', () => {
    expect(digestDue(DEFAULT_SETTINGS, null, Date.UTC(2026, 11, 3, 12))).toBe(false);
    expect(digestDue(daily, null, Date.UTC(2026, 11, 3, 8, 59))).toBe(false);
    expect(digestDue(daily, null, Date.UTC(2026, 11, 3, 9, 0))).toBe(true);
  });
  it('ежедневная: раз в календарный день', () => {
    expect(digestDue(daily, '2026-12-03', Date.UTC(2026, 11, 3, 15))).toBe(false);
    expect(digestDue(daily, '2026-12-03', Date.UTC(2026, 11, 4, 9))).toBe(true);
  });
  it('еженедельная: через семь дней', () => {
    expect(digestDue(weekly, '2026-12-03', Date.UTC(2026, 11, 9, 12))).toBe(false);
    expect(digestDue(weekly, '2026-12-03', Date.UTC(2026, 11, 10, 9))).toBe(true);
  });
  it('учитывает часовой пояс: 09:00 в Бразилии — это 12:00 UTC', () => {
    const br = { ...daily, tz: -3 };
    expect(digestDue(br, null, Date.UTC(2026, 11, 3, 11, 59))).toBe(false);
    expect(digestDue(br, null, Date.UTC(2026, 11, 3, 12, 0))).toBe(true);
    expect(localDate(-3, Date.UTC(2026, 11, 4, 1, 0))).toBe('2026-12-03');
  });
});

describe('сравнение со вчера', () => {
  it('хуже, лучше, без изменений, новые', () => {
    const base = snapshotBase([item(A, 'low', 5), item(B, 'high', 90)], '2026-12-02');
    const now = [item(A, 'high', 92), item(B, 'medium', 40), item(C, 'low', 3)];
    const p = compareDigest(now, base);
    expect(p.worse).toHaveLength(1);
    expect(p.better).toHaveLength(1);
    expect(p.newTokens).toBe(1);
    expect(p.same).toBe(0);
  });
  it('заметное изменение оценки внутри уровня тоже считается', () => {
    const base = snapshotBase([item(A, 'low', 5), item(B, 'low', 5)], 'x');
    const p = compareDigest([item(A, 'low', 20), item(B, 'low', 8)], base);
    expect(p.worse).toHaveLength(1);
    expect(p.same).toBe(1);
  });
  it('текст: первая сводка без сравнения; потом сравнение', () => {
    const first = digestMessage([item(A, 'low', 5)], null, 'daily');
    expect(first).toContain('Дайджест за день');
    expect(first).toContain('первая сводка');
    const base = snapshotBase([item(A, 'low', 5), item(B, 'low', 5)], 'x');
    const t = digestMessage([item(A, 'high', 90), item(B, 'low', 5)], base, 'weekly');
    expect(t).toContain('Дайджест за неделю');
    expect(t).toContain('1 стал хуже, 1 без изменений');
    expect(t).toContain('Хуже:');
    expect(t).toContain('низкий → высокий');
    expect(t).toContain('Сейчас: 🟢 1 · 🔴 1');
  });
});

describe('настройки дайджеста', () => {
  it('кнопки', () => {
    expect(applySettingsCallback(DEFAULT_SETTINGS, 's:d:day')!.digest).toBe('daily');
    expect(applySettingsCallback(DEFAULT_SETTINGS, 's:d:week')!.digest).toBe('weekly');
    expect(applySettingsCallback({ ...DEFAULT_SETTINGS, digest: 'daily' }, 's:d:off')!.digest).toBe('off');
    expect(applySettingsCallback(DEFAULT_SETTINGS, 's:d:zzz')).toBeNull();
    const flat = settingsKeyboard({ ...DEFAULT_SETTINGS, digest: 'weekly' }).inline_keyboard.flat().map((b) => b.text);
    expect(flat).toContain('✓ Раз в неделю');
    expect(settingsText({ ...DEFAULT_SETTINGS, digest: 'daily' })).toContain('каждый день в 09:00');
  });
});

describe('cron: сводка', () => {
  const resp = (level: any, score: number): CheckResponse => ({ chain: 'bsc', address: A, checkedAt: new Date(0).toISOString(), score, level, flags: [], categories: [], confidence: { known: 12, total: 12 },
    details: { liquidityUsd: 100_000, buyTax: 0, sellTax: 0, pairAgeHours: 1000, holders: 100, top10Percent: 20, ownerRenounced: true, verified: true,
      sources: { goplus: 'ok', dexscreener: 'ok', honeypot: 'ok' } } } as any);
  it('шлёт один раз в день и запоминает состояние', async () => {
    const kv = fakeKv(); const store = new AlertStore(kv);
    await store.addSub('1', 'bsc', A);
    await store.setSettings('1', { ...DEFAULT_SETTINGS, digest: 'daily' });
    const sent: string[] = [];
    const mk = (now: number) => ({ respectInterval: false, now, store, check: async () => resp('low', 5), send: async (_c: string, t: string) => { sent.push(t); return 'ok' as const; } });
    await runAlerts({}, mk(Date.UTC(2026, 11, 3, 8, 0)));     // рано
    expect(sent.filter((t) => t.includes('Дайджест'))).toHaveLength(0);
    await runAlerts({}, mk(Date.UTC(2026, 11, 3, 9, 30)));
    expect(sent.filter((t) => t.includes('Дайджест'))).toHaveLength(1);
    await runAlerts({}, mk(Date.UTC(2026, 11, 3, 15, 0)));     // в тот же день повторно нет
    expect(sent.filter((t) => t.includes('Дайджест'))).toHaveLength(1);
    expect((await store.getDigestBase('1'))!.at).toBe('2026-12-03');
    await runAlerts({}, mk(Date.UTC(2026, 11, 4, 9, 0)));
    expect(sent.filter((t) => t.includes('Дайджест'))).toHaveLength(2);
  });
  it('без подписок и в тихие часы не шлёт', async () => {
    const kv = fakeKv(); const store = new AlertStore(kv);
    await store.setSettings('2', { ...DEFAULT_SETTINGS, digest: 'daily' });
    await store.addSub('1', 'bsc', A);
    await store.setSettings('1', { mode: 'all', quiet: { from: 8, to: 12 }, tz: 0, digest: 'daily', newTokens: false });
    const sent: string[] = [];
    await runAlerts({}, { respectInterval: false, now: Date.UTC(2026, 11, 3, 10), store, check: async () => resp('low', 5), send: async (_c: string, t: string) => { sent.push(t); return 'ok' as const; } });
    expect(sent.filter((t) => t.includes('Дайджест'))).toHaveLength(0);
  });
});
