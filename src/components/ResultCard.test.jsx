import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ResultCard from './ResultCard.jsx';

const data = {
  chain: 'bsc', address: '0x55d398326f99059fF775485246999027B3197955', checkedAt: '2026-12-02T00:00:00Z',
  score: 95, level: 'high',
  flags: [
    { id: 'honeypot', severity: 'critical', title: 'Токен нельзя продать', explanation: 'Это ловушка.' },
    { id: 'verified', severity: 'positive', title: 'Код контракта открыт', explanation: 'Можно проверить.' },
  ],
  details: {
    liquidityUsd: 5000, buyTax: 0, sellTax: 99, pairAgeHours: 3, holders: 40, top10Percent: 80,
    ownerRenounced: false, verified: true,
    sources: { goplus: 'ok', dexscreener: 'fail', honeypot: 'ok' },
  },
};

describe('ResultCard', () => {
  it('показывает светофор, оценку и флаги', () => {
    render(<ResultCard data={data} isFav={false} onToggleFav={() => {}} />);
    expect(screen.getByText('🔴')).toBeTruthy();
    expect(screen.getByText(/оценка 95 из 100/)).toBeTruthy();
    expect(screen.getByText('Токен нельзя продать')).toBeTruthy();
  });
  it('показывает подробности и статусы источников', () => {
    render(<ResultCard data={data} isFav={false} onToggleFav={() => {}} />);
    expect(screen.getByText('Подробности')).toBeTruthy();
    expect(screen.getByText('не ответил')).toBeTruthy();
  });
  it('кнопка избранного вызывает обработчик', () => {
    const onToggle = vi.fn();
    render(<ResultCard data={data} isFav={false} onToggleFav={onToggle} />);
    fireEvent.click(screen.getByText('☆ В избранное'));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
  it('для unknown не показывает оценку', () => {
    render(<ResultCard data={{ ...data, level: 'unknown', score: 50 }} isFav onToggleFav={() => {}} />);
    expect(screen.queryByText(/оценка/)).toBeNull();
    expect(screen.getByText('★ Убрать из избранного')).toBeTruthy();
  });
  it('даёт ссылку на Telegram-бота с сетью и адресом токена', () => {
    render(<ResultCard data={data} isFav={false} onToggleFav={() => {}} />);
    const link = screen.getByText(/Следить в Telegram/).closest('a');
    expect(link.getAttribute('href')).toBe(`https://t.me/ourum_token_check_bot?start=bsc_${data.address}`);
  });
  it('показывает разбивку по категориям и число проверенных показателей', () => {
    const withCats = { ...data, categories: [
      { id: 'contract', title: 'Контракт', score: 9, level: 'low' },
      { id: 'liquidity', title: 'Ликвидность', score: 70, level: 'high' },
      { id: 'holders', title: 'Держатели', score: 0, level: 'unknown' },
    ], confidence: { known: 9, total: 12 } };
    render(<ResultCard data={withCats} isFav={false} onToggleFav={() => {}} />);
    expect(screen.getByText('Контракт')).toBeTruthy();
    expect(screen.getByText('опасно')).toBeTruthy();
    expect(screen.getByText('небольшие замечания')).toBeTruthy();
    expect(screen.getByText('нет данных')).toBeTruthy();
    expect(screen.getByText(/Проверено показателей: 9 из 12/)).toBeTruthy();
  });
  it('без категорий (старый ответ) карточка не ломается и блока нет', () => {
    render(<ResultCard data={data} isFav={false} onToggleFav={() => {}} />);
    expect(screen.queryByText(/Проверено показателей/)).toBeNull();
  });
  it('«Что это значит?» есть у тревожного флага с пояснением, у плюсов нет', () => {
    const withHelp = {
      ...data,
      flags: [
        { id: 'honeypot', severity: 'critical', title: 'Токен нельзя продать', explanation: 'Это ловушка.', help: 'Подробное объяснение для новичка.' },
        { id: 'verified', severity: 'positive', title: 'Код контракта открыт', explanation: 'Можно проверить.', help: 'Не должно показываться.' },
      ],
    };
    render(<ResultCard data={withHelp} isFav={false} onToggleFav={() => {}} />);
    expect(screen.getAllByText('Что это значит?')).toHaveLength(1);
    expect(screen.getByText('Подробное объяснение для новичка.')).toBeTruthy();
    expect(screen.queryByText('Не должно показываться.')).toBeNull();
  });
});
