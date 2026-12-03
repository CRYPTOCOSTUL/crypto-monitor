import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, applySettingsCallback, inQuiet, normalizeSettings, parseTz, settingsKeyboard, settingsText } from '../src/alerts/settings';
import { isCriticalChange, type Snapshot } from '../src/alerts/diff';
import { AlertStore } from '../src/alerts/store';
import { runAlerts } from '../src/alerts/cron';
import { handleCallback, handleMessage, type BotDeps } from '../src/alerts/bot';
import type { KvLike } from '../src/env';
import type { CheckResponse } from '../src/types';

const ADDR = '0x55d398326f99059fF775485246999027B3197955';
const H = 3600_000;
// 12:00 UTC 2026-12-03
const NOON = Date.UTC(2026, 11, 3, 12, 0, 0);

function fakeKv(): KvLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: async (k) => data.get(k) ?? null, put: async (k, v) => { data.set(k, v); }, delete: async (k) => { data.delete(k); },
    list: async ({ prefix = '' }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
}
function resp(over: any = {}, level: any = 'low'): CheckResponse {
  return { chain: 'bsc', address: ADDR, checkedAt: new Date(NOON).toISOString(), score: 5, level, flags: [], categories: [], confidence: { known: 12, total: 12 },
    details: { liquidityUsd: 100_000, buyTax: 0, sellTax: 0, pairAgeHours: 1000, holders: 100, top10Percent: 20, ownerRenounced: true, verified: true,
      sources: { goplus: 'ok', dexscreener: 'ok', honeypot: 'ok' }, ...over } } as any;
}
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({ level: 'low', score: 5, liquidityUsd: 100_000, buyTax: 0, sellTax: 0, bad: [], checkedAt: '', ...over });

describe('тихие часы', () => {
  it('окно через полночь и обычное окно', () => {
    const night = { ...DEFAULT_SETTINGS, quiet: { from: 23, to: 8 } };
    expect(inQuiet(night, Date.UTC(2026, 11, 3, 23, 30))).toBe(true);
    expect(inQuiet(night, Date.UTC(2026, 11, 3, 3, 0))).toBe(true);
    expect(inQuiet(night, Date.UTC(2026, 11, 3, 8, 0))).toBe(false);
    expect(inQuiet(night, NOON)).toBe(false);
    const day = { ...DEFAULT_SETTINGS, quiet: { from: 1, to: 6 } };
    expect(inQuiet(day, Date.UTC(2026, 11, 3, 2, 0))).toBe(true);
    expect(inQuiet(day, Date.UTC(2026, 11, 3, 6, 0))).toBe(false);
    expect(inQuiet(DEFAULT_SETTINGS, NOON)).toBe(false);
  });
  it('часовой пояс сдвигает окно', () => {
    // 23:00 в Бразилии (UTC−3) = 02:00 UTC
    const br = { ...DEFAULT_SETTINGS, tz: -3, quiet: { from: 23, to: 8 } };
    expect(inQuiet(br, Date.UTC(2026, 11, 3, 2, 0))).toBe(true);
    expect(inQuiet(br, Date.UTC(2026, 11, 3, 12, 0))).toBe(false);   // 09:00 в Бразилии
    expect(inQuiet(br, Date.UTC(2026, 11, 3, 10, 59))).toBe(true);   // 07:59
  });
});

describe('настройки: разбор и кнопки', () => {
  it('мусор из хранилища превращается в настройки по умолчанию', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ mode: 'x', quiet: { from: 99, to: 1 }, tz: 99 })).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ mode: 'critical', quiet: { from: 22, to: 7 }, tz: -3, digest: 'weekly', newTokens: true })).toEqual({ mode: 'critical', quiet: { from: 22, to: 7 }, tz: -3, digest: 'weekly', newTokens: true });
  });
  it('кнопки применяются', () => {
    let s = DEFAULT_SETTINGS;
    s = applySettingsCallback(s, 's:m:crit')!; expect(s.mode).toBe('critical');
    s = applySettingsCallback(s, 's:q:23-8')!; expect(s.quiet).toEqual({ from: 23, to: 8 });
    s = applySettingsCallback(s, 's:z:-3')!; expect(s.tz).toBe(-3);
    s = applySettingsCallback(s, 's:q:off')!; expect(s.quiet).toBeNull();
    expect(applySettingsCallback(s, 's:q:zzz')).toBeNull();
    expect(applySettingsCallback(s, 's:z:99')).toBeNull();
    expect(applySettingsCallback(s, 'w:bsc:x')).toBeNull();
  });
  it('/tz понимает разные записи', () => {
    expect(parseTz('3')).toBe(3);
    expect(parseTz('-3')).toBe(-3);
    expect(parseTz('UTC+5')).toBe(5);
    expect(parseTz('−4')).toBe(-4);
    expect(parseTz('abc')).toBeNull();
    expect(parseTz('40')).toBeNull();
  });
  it('текст и клавиатура отмечают выбранное', () => {
    const s = { mode: 'critical' as const, quiet: { from: 23, to: 8 }, tz: -3, digest: 'off' as const, newTokens: false };
    expect(settingsText(s)).toContain('только критичное');
    expect(settingsText(s)).toContain('с 23:00 до 08:00');
    expect(settingsText(s)).toContain('UTC−3');
    const flat = settingsKeyboard(s).inline_keyboard.flat().map((b) => b.text);
    expect(flat).toContain('✓ Только критичное');
    expect(flat).toContain('✓ 23–08');
    expect(flat).toContain('✓ UTC−3 Бразилия');
    for (const b of settingsKeyboard(s).inline_keyboard.flat()) expect((b.callback_data ?? '').length <= 64).toBe(true);
  });
});

describe('что считать критичным', () => {
  it('высокий риск, пул вдвое меньше, налог 30%+', () => {
    expect(isCriticalChange(snap(), snap({ level: 'high' }))).toBe(true);
    expect(isCriticalChange(snap({ level: 'high' }), snap({ level: 'high' }))).toBe(false);
    expect(isCriticalChange(snap(), snap({ liquidityUsd: 40_000 }))).toBe(true);
    expect(isCriticalChange(snap(), snap({ liquidityUsd: 60_000 }))).toBe(false);   // −40%: тревожно, но не критично
    expect(isCriticalChange(snap(), snap({ sellTax: 35 }))).toBe(true);
    expect(isCriticalChange(snap({ sellTax: 35 }), snap({ sellTax: 40 }))).toBe(false);
    expect(isCriticalChange(snap(), snap({ level: 'medium', sellTax: 10 }))).toBe(false);
  });
});

describe('рассылка с настройками', () => {
  async function setup(now: number) {
    const kv = fakeKv(); const store = new AlertStore(kv);
    await store.addSub('1', 'bsc', ADDR);
    const sent: { chat: string; text: string }[] = [];
    let current = resp();
    const mk = (n: number) => ({ respectInterval: false, now: n, store, check: async () => current,
      send: async (chat: string, text: string) => { sent.push({ chat, text }); return 'ok' as const; } });
    await runAlerts({}, mk(now));              // первая проверка запоминает состояние
    return { store, sent, mk, set: (r: CheckResponse) => { current = r; } };
  }
  const medium = () => resp({ sellTax: 12 }, 'medium');       // налог +12 пунктов: тревожно, но не критично
  const high = () => resp({ sellTax: 5 }, 'high');            // риск стал высоким: критично

  it('по умолчанию шлёт всё сразу', async () => {
    const s = await setup(NOON);
    s.set(medium());
    await runAlerts({}, s.mk(NOON + H));
    expect(s.sent).toHaveLength(1);
  });
  it('режим «только критичное» пропускает мелочи, но не критичное', async () => {
    const s = await setup(NOON);
    await s.store.setSettings('1', { ...DEFAULT_SETTINGS, mode: 'critical' });
    s.set(medium());
    await runAlerts({}, s.mk(NOON + H));
    expect(s.sent).toHaveLength(0);
    s.set(high());
    await runAlerts({}, s.mk(NOON + 2 * H));
    expect(s.sent).toHaveLength(1);
  });
  it('в тихие часы мелочь копится и приходит одним сообщением после их окончания', async () => {
    const s = await setup(NOON);
    await s.store.setSettings('1', { mode: 'all', quiet: { from: 20, to: 8 }, tz: 0, digest: 'off', newTokens: false });
    const night = Date.UTC(2026, 11, 3, 23, 0);
    s.set(medium());
    await runAlerts({}, s.mk(night));
    expect(s.sent).toHaveLength(0);
    expect(await s.store.getPending('1')).toHaveLength(1);
    await runAlerts({}, s.mk(Date.UTC(2026, 11, 4, 3, 0)));            // ещё ночь
    expect(s.sent).toHaveLength(0);
    await runAlerts({}, s.mk(Date.UTC(2026, 11, 4, 8, 30)));           // утро
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0].text).toContain('тихие часы');
    expect(s.sent[0].text).toContain('Налог на продажу вырос');
    expect(await s.store.getPending('1')).toHaveLength(0);
    await runAlerts({}, s.mk(Date.UTC(2026, 11, 4, 9, 0)));
    expect(s.sent).toHaveLength(1);                                    // повторно не шлёт
  });
  it('критичное пробивает тихие часы', async () => {
    const s = await setup(NOON);
    await s.store.setSettings('1', { mode: 'all', quiet: { from: 20, to: 8 }, tz: 0, digest: 'off', newTokens: false });
    s.set(high());
    await runAlerts({}, s.mk(Date.UTC(2026, 11, 3, 23, 0)));
    expect(s.sent).toHaveLength(1);
  });
});

describe('бот: /settings', () => {
  function deps() {
    const kv = fakeKv(); const sent: { text: string; markup?: any }[] = []; const edits: string[] = [];
    const d: BotDeps = { store: new AlertStore(kv), send: async (_c, t, m) => { sent.push({ text: t, markup: m }); },
      edit: async (_c, _id, t) => { edits.push(t); }, answer: async () => {}, check: async () => resp() };
    return { d, sent, edits };
  }
  it('показывает меню, кнопка сохраняет выбор и правит то же сообщение', async () => {
    const { d, sent, edits } = deps();
    await handleMessage('1', '/settings', d);
    expect(sent[0].text).toContain('Настройки оповещений');
    await handleCallback('1', 'cb', 's:m:crit', d, 77);
    expect((await d.store.getSettings('1')).mode).toBe('critical');
    expect(edits[0]).toContain('только критичное');
    expect(sent).toHaveLength(1);
  });
  it('/tz сохраняет пояс, мусор отклоняется', async () => {
    const { d, sent } = deps();
    await handleMessage('1', '/tz -3', d);
    expect((await d.store.getSettings('1')).tz).toBe(-3);
    await handleMessage('1', '/tz привет', d);
    expect(sent[sent.length - 1].text).toContain('сдвиг от UTC');
  });
});
