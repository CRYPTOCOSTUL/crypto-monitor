import { describe, it, expect } from 'vitest';
import { ago, headline, plural, sortItems, summarize } from './portfolioFormat.js';

const it_ = (level, score) => ({ chain: 'bsc', address: '0x' + String(score).padStart(40, '0'), level, score, checkedAt: null, bad: [] });

describe('portfolioFormat', () => {
  it('склоняет «токен»', () => {
    expect(plural(1, 'токен', 'токена', 'токенов')).toBe('токен');
    expect(plural(2, 'токен', 'токена', 'токенов')).toBe('токена');
    expect(plural(5, 'токен', 'токена', 'токенов')).toBe('токенов');
    expect(plural(11, 'токен', 'токена', 'токенов')).toBe('токенов');
    expect(plural(21, 'токен', 'токена', 'токенов')).toBe('токен');
  });
  it('считает по уровням, неизвестное — в «ждут проверки»', () => {
    const s = summarize([it_('high', 90), it_('medium', 40), it_('low', 3), it_('unknown', null), it_('weird', 1)]);
    expect(s).toEqual({ total: 5, high: 1, medium: 1, low: 1, unknown: 2 });
  });
  it('сначала самые рискованные', () => {
    const r = sortItems([it_('low', 3), it_('unknown', null), it_('high', 80), it_('high', 95), it_('medium', 40)]);
    expect(r.map((i) => i.score)).toEqual([95, 80, 40, 3, null]);
  });
  it('заголовок', () => {
    expect(headline([])).toBe('Список пуст');
    expect(headline([it_('high', 90), it_('low', 1)])).toBe('В вашем списке 1 токен высокого риска из 2');
    expect(headline([it_('low', 1), it_('low', 2)])).toBe('В вашем списке 2 токена, высокого риска нет');
  });
  it('«сколько назад»', () => {
    const now = Date.parse('2026-12-03T12:00:00Z');
    expect(ago(null, now)).toBe('ещё не проверен');
    expect(ago('2026-12-03T11:30:00Z', now)).toBe('30 мин назад');
    expect(ago('2026-12-03T07:00:00Z', now)).toBe('5 ч назад');
    expect(ago('2026-11-29T12:00:00Z', now)).toBe('4 дн. назад');
  });
});
