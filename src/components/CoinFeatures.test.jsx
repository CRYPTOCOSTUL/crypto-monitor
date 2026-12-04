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

describe('график: Kraken для монет без пары на Binance', () => {
  it('USDT: Binance не спрашиваем (пары USDTUSDT нет), берём Kraken', async () => {
    const { fetchPriceSeries } = await import('../lib/coinApi.js');
    const rows = Array.from({ length: 200 }, (_, i) => [1_796_000_000 + i * 3600, '1', '1', '1', String(0.999 + i * 1e-6), '1', '1000', 5]);
    const f = mockFetch([
      ['coingecko.com', () => json(429, {})],
      ['api.kraken.com/0/public/OHLC?pair=USDTUSD&interval=60', () => json(200, { error: [], result: { USDTZUSD: rows, last: 1 } })],
    ]);
    const s = await fetchPriceSeries('tether', 'USDT', 'usd', 7);
    expect(s.src).toBe('Kraken');
    expect(s.points).toHaveLength(168);
    expect(s.points[0][0]).toBe((1_796_000_000 + 32 * 3600) * 1000);
    expect(f.mock.calls.some(([u]) => String(u).includes('binance'))).toBe(false);
  });

  it('BTC у Kraken называется XBT; реала нет — график в долларах', async () => {
    const { fetchPriceSeries } = await import('../lib/coinApi.js');
    const rows = Array.from({ length: 120 }, (_, i) => [1_796_000_000 + i * 86400, '1', '1', '1', '50000', '50000', '2', 5]);
    const f = mockFetch([['api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=1440', () => json(200, { error: [], result: { XXBTZUSD: rows } })]]);
    const s = await fetchPriceSeries('bitcoin', 'BTC', 'brl', 90);
    expect(s).toMatchObject({ src: 'Kraken', cur: 'usd' });
    expect(s.points).toHaveLength(90);
    expect(f.mock.calls.some(([u]) => String(u).includes('XBTBRL'))).toBe(false);
  });
});

describe('основные монеты сетей', () => {
  it('по id CoinGecko, CoinPaprika и Binance — с обёрнутыми токенами', async () => {
    const { nativeFor } = await import('../lib/nativeCoins.js');
    expect(nativeFor('bitcoin').wrapped.map((w) => w.symbol)).toEqual(['WBTC', 'BTCB', 'cbBTC']);
    expect(nativeFor('eth-ethereum').symbol).toBe('ETH');
    expect(nativeFor('BNB').wrapped[0].chain).toBe('bsc');
    expect(nativeFor('batcat')).toBeNull();
    expect(nativeFor('tether')).toBeNull();
  });

  it('«Что если» показывает обёрнутый токен в выборе сети', () => {
    render(<WhatIfCalc tokens={[
      { chain: 'eth', address: LINK, symbol: 'WBTC' },
      { chain: 'bsc', address: '0xf8a0bf9cf54bb92f17374d9e9a321e6a111a51bd', symbol: 'BTCB' },
    ]} />);
    expect(screen.getByRole('option', { name: /^WBTC · Ethereum/ })).toBeTruthy();
  });
});
