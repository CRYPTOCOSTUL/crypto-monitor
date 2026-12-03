import { describe, it, expect } from 'vitest';
import { classifyInput } from './threats.js';
import { walletView, siteView, defang } from './threatFormat.js';
import { wrapText, tokenCardModel, threatCardModel } from './shareCard.js';

const EVM = '0x098B716B8Aaf21512996dC57EB0615e2383E2f96';
const SOL = 'So11111111111111111111111111111111111111112';

describe('classifyInput', () => {
  it('адрес кошелька EVM и Solana', () => {
    expect(classifyInput(EVM)).toEqual({ type: 'wallet', value: EVM });
    expect(classifyInput(` ${SOL} `)).toEqual({ type: 'wallet', value: SOL });
  });
  it('ссылки и домены', () => {
    expect(classifyInput('https://evil.example/x?a=1').type).toBe('site');
    expect(classifyInput('evil.example').type).toBe('site');
  });
  it('мусор не принимается', () => {
    for (const bad of ['', 'привет', 'два слова.com', 'localhost', '0x123', 'ftp://a.example', '0x' + '0'.repeat(40)]) {
      expect(classifyInput(bad)).toBeNull();
    }
  });
});

describe('тексты результата', () => {
  it('опасный кошелёк показывает причины и источник', () => {
    const v = walletView({ address: EVM, level: 'high', reasons: ['замечен в кражах средств'], source: 'SlowMist' });
    expect(v).toMatchObject({ level: 'high', emoji: '🔴', source: 'SlowMist' });
    expect(v.lines).toEqual(['замечен в кражах средств']);
  });
  it('чистый кошелёк и неизвестный результат', () => {
    expect(walletView({ address: EVM, level: 'low', reasons: [] }).emoji).toBe('🟢');
    expect(walletView({ address: EVM, level: 'unknown' }).emoji).toBe('⚪');
  });
  it('домен обезвреживается', () => {
    expect(defang('evil.example')).toBe('evil[.]example');
    const v = siteView({ host: 'evil.example', level: 'high', source: 'OpenPhish' });
    expect(v.subject).toBe('evil[.]example');
    expect(v.source).toBe('OpenPhish');
  });
});

describe('карточка-картинка', () => {
  it('перенос строк по ширине', () => {
    const measure = (t) => t.length * 10;
    expect(wrapText('один два три четыре', 80, measure)).toEqual(['один два', 'три', 'четыре']);
    expect(wrapText('', 80, measure)).toEqual([]);
  });
  it('модель токена: главные проблемы или оценки по категориям', () => {
    const base = { chain: 'bsc', address: '0x55d398326f99059fF775485246999027B3197955', level: 'high', score: 91,
      categories: [{ id: 'contract', title: 'Контракт', level: 'high', score: 80 }], flags: [] };
    const m1 = tokenCardModel({ ...base, flags: [{ id: 'a', title: 'Нельзя продать', severity: 'critical' }, { id: 'b', title: 'Мелочь', severity: 'info' }] });
    expect(m1.lines).toEqual(['• Нельзя продать']);
    expect(m1.badge).toBe('91 / 100');
    const m2 = tokenCardModel(base);
    expect(m2.lines).toEqual(['Контракт: опасно']);
    expect(tokenCardModel({ ...base, level: 'unknown' }).badge).toBe('');
  });
  it('модель кошелька или сайта', () => {
    const m = threatCardModel(walletView({ address: EVM, level: 'high', reasons: ['замечен в кражах средств'], source: 'SlowMist' }), 'Проверка кошелька');
    expect(m.lines).toEqual(['• замечен в кражах средств', 'Источник: SlowMist']);
    expect(m.kicker).toBe('Проверка кошелька');
  });
});
