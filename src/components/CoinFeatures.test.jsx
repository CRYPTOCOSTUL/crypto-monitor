import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { clearCoinCache, findCoinByContract } from '../lib/coinApi.js';
import * as extra from '../lib/extra.js';
import CoinInfoButton from './CoinInfoButton.jsx';
import WhatIfCalc from './WhatIfCalc.jsx';

const LINK = '0x514910771af9ca656af840dff83e8264ecf986ca';
const json = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

// fetch по адресу: правило → ответ
function mockFetch(rules) {
  const fn = vi.fn((url) => {
    for (const [part, reply] of rules) if (String(url).includes(part)) return reply();
    return json(404, {});
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => clearCoinCache());
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('findCoinByContract', () => {
  it('находит монету в CoinGecko по сети и адресу', async () => {
    const f = mockFetch([['coingecko.com/api/v3/coins/ethereum/contract/', () => json(200, { id: 'chainlink', symbol: 'link' })]]);
    expect(await findCoinByContract('eth', LINK.toUpperCase().replace('0X', '0x'))).toEqual({ id: 'chainlink', symbol: 'LINK' });
    expect(f.mock.calls[0][0]).toContain(`/coins/ethereum/contract/${LINK}`);
  });

  it('CoinGecko в лимите — берёт CoinPaprika', async () => {
    mockFetch([
      ['coingecko.com', () => json(429, {})],
      ['coinpaprika.com/v1/contracts/bnb-bnb/', () => json(200, { id: 'link-chainlink', symbol: 'LINK' })],
    ]);
    expect(await findCoinByContract('bsc', '0xf8a0bf9cf54bb92f17374d9e9a321e6a111a51bd')).toEqual({ id: 'link-chainlink', symbol: 'LINK' });
  });

  it('нигде нет — null, а не ошибка', async () => {
    mockFetch([]);
    expect(await findCoinByContract('eth', LINK)).toBeNull();
  });

  it('оба источника не ответили — ошибка (это не «не найдено»)', async () => {
    mockFetch([['coingecko.com', () => json(429, {})], ['coinpaprika.com', () => json(500, {})]]);
    await expect(findCoinByContract('eth', LINK)).rejects.toThrow(/CoinGecko.*CoinPaprika/);
  });
});

describe('CoinInfoButton', () => {
  function renderButton() {
    render(
      <MemoryRouter initialEntries={['/check/eth/x']}>
        <Routes>
          <Route path="/check/:chain/:address" element={<CoinInfoButton chain="eth" address={LINK} />} />
          <Route path="/coin/:id" element={<p>страница монеты</p>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('открывает страницу найденной монеты', async () => {
    mockFetch([['coingecko.com', () => json(200, { id: 'chainlink', symbol: 'link' })]]);
    renderButton();
    fireEvent.click(screen.getByText(/Информация о монете/));
    expect(await screen.findByText('страница монеты')).toBeTruthy();
  });

  it('монеты нет — объясняет и выключает кнопку', async () => {
    mockFetch([]);
    renderButton();
    fireEvent.click(screen.getByText(/Информация о монете/));
    expect(await screen.findByText(/нет в CoinGecko и CoinPaprika/)).toBeTruthy();
    expect(screen.getByRole('button').disabled).toBe(true);
  });
});

describe('WhatIfCalc на странице монеты', () => {
  const tokens = [
    { chain: 'eth', address: LINK },
    { chain: 'bsc', address: '0xf8a0bf9cf54bb92f17374d9e9a321e6a111a51bd' },
  ];

  it('без поля адреса: выбор сети из токенов монеты и расчёт по выбранной', async () => {
    const spy = vi.spyOn(extra, 'getWhatIf').mockResolvedValue({
      chain: 'bsc', address: tokens[1].address, level: 'low', score: 5,
      sim: { amount: 250, buyTax: 0, sellTax: 0, impactPct: 0.1, holdingUsd: 249.7, backUsd: 249.5, lossPct: 0.2, cannotSell: false, ownerCanBlock: false, bigTrade: false, liquidityUsd: 1e6, safeAmountUsd: 5000 },
    });
    render(<WhatIfCalc tokens={tokens} />);
    expect(screen.queryByPlaceholderText('0x…')).toBeNull();
    fireEvent.change(screen.getByLabelText('Сеть, в которой покупаете'), { target: { value: 'bsc' } });
    fireEvent.change(screen.getByLabelText('Сумма, $'), { target: { value: '250' } });
    fireEvent.click(screen.getByText('Посчитать'));
    await waitFor(() => expect(spy).toHaveBeenCalledWith('bsc', tokens[1].address, 250));
    expect(await screen.findByText(/Вернётся при продаже/)).toBeTruthy();
  });

  it('один токен — без выбора сети', () => {
    render(<WhatIfCalc tokens={tokens.slice(0, 1)} />);
    expect(screen.queryByLabelText('Сеть, в которой покупаете')).toBeNull();
  });
});
