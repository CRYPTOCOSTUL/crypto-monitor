import { describe, it, expect } from 'vitest';
import { describeHistory, daysAgoText } from './riskHistory.js';
import { contractFor } from './coinRisk.js';

const D = (s) => Math.floor(Date.parse(`${s}T00:00:00Z`) / 86400000);
describe('история риска', () => {
  it('пусто — ничего не показываем', () => { expect(describeHistory([])).toBe(null); });
  it('склонение дней', () => {
    expect(daysAgoText(0)).toBe('сегодня'); expect(daysAgoText(1)).toBe('вчера');
    expect(daysAgoText(3)).toBe('3 дня назад'); expect(daysAgoText(5)).toBe('5 дней назад'); expect(daysAgoText(21)).toBe('21 день назад');
  });
  it('смена уровня: «2 дня назад было 🟢, … 🔴»', () => {
    const t = describeHistory([{ d: '2026-01-01', l: 'low', s: 5 }, { d: '2026-01-02', l: 'low', s: 5 }, { d: '2026-01-04', l: 'high', s: 80 }], D('2026-01-04'));
    expect(t).toContain('🟢'); expect(t).toContain('🔴'); expect(t).toContain('2 дня назад');
  });
  it('уровень не менялся и одна точка', () => {
    expect(describeHistory([{ d: '2026-01-01', l: 'low', s: 5 }, { d: '2026-01-03', l: 'low', s: 6 }], D('2026-01-03'))).toContain('не менялся уже 2 дн.');
    expect(describeHistory([{ d: '2026-01-03', l: 'low', s: 5 }], D('2026-01-03'))).toContain('Мы начали следить');
  });
});
describe('монеты с контрактом', () => {
  it('USDT есть, BTC нет', () => { expect(contractFor('usdt').chain).toBe('eth'); expect(contractFor('btc')).toBe(null); });
});
