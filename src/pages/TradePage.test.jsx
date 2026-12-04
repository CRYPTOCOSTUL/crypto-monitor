import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import TradePage from './TradePage.jsx';
import AccountPage from './AccountPage.jsx';
import { loadDemo } from '../hooks/useDemo.js';

const json = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
let btc = 100000;

beforeEach(() => {
  const mem = new Map();
  vi.stubGlobal('localStorage', { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) });
  btc = 100000;
  vi.stubGlobal('fetch', vi.fn((url) => {
    const u = decodeURIComponent(String(url));
    if (u.includes('/ticker/24hr')) {
      return json([{ symbol: 'BTCUSDT', lastPrice: String(btc), openPrice: '98000' }, { symbol: 'ETHUSDT', lastPrice: '4000', openPrice: '4100' }]);
    }
    if (u.includes('/klines')) return json(Array.from({ length: 60 }, (_, i) => [Date.now() - (60 - i) * 60000, '0', '0', '0', String(btc - 60 + i)]));
    return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve({}) });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/trade" element={<TradePage />} />
      <Route path="/trade/:sym" element={<TradePage />} />
      <Route path="/account" element={<AccountPage />} />
    </Routes>
  </MemoryRouter>,
);

describe('торговая платформа', () => {
  it('без счёта предлагает открыть демо-счёт, затем торгует: покупка и закрытие', async () => {
    renderAt('/trade/BTC');
    fireEvent.click(screen.getByRole('button', { name: /^\$1\s000$/ }));
    fireEvent.change(screen.getByLabelText('Кредитное плечо (наибольшее для сделок)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: /Как у брокера/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Открыть счёт' }));

    expect(await screen.findByText(/Торговая платформа/)).toBeTruthy();
    const form = screen.getByRole('form', { name: 'Новая сделка' });
    // цена пришла: покупка по ask = 100 000 + 0,05%
    await waitFor(() => expect(within(form).getByRole('button', { name: /Купить BTC по 100\s050/ })).toBeTruthy());
    fireEvent.change(within(form).getByLabelText('Залог в долларах'), { target: { value: '200' } });
    fireEvent.change(within(form).getByLabelText(/Плечо/), { target: { value: '10' } });
    expect(within(form).getByText(/\$2\s000,00 · /)).toBeTruthy(); // размер позиции
    fireEvent.click(within(form).getByRole('button', { name: /Купить BTC по/ }));
    expect(await within(form).findByText(/Куплено: BTC/)).toBeTruthy();

    const acc = loadDemo().accounts[0];
    expect(acc).toMatchObject({ start: 1000, leverage: 20, spread: 0.1 });
    expect(acc.positions[0]).toMatchObject({ sym: 'BTC', side: 'buy', margin: 200, leverage: 10, entry: 100050 });
    expect(screen.getByRole('tab', { name: 'Открытые позиции (1)' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть' }));
    await waitFor(() => expect(loadDemo().accounts[0].positions).toEqual([]));
    // закрыли сразу: минус на спред — 2000 × 0,1% = $2
    expect(loadDemo().accounts[0].balance).toBeCloseTo(998, 1);
    expect(screen.getByRole('tab', { name: 'История (1)' })).toBeTruthy();
  });

  it('не открывает сделку с неправильным стоп-лоссом и с плечом выше счёта не даёт выбрать', async () => {
    renderAt('/trade/BTC');
    fireEvent.change(screen.getByLabelText('Кредитное плечо (наибольшее для сделок)'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Открыть счёт' }));
    const form = await screen.findByRole('form', { name: 'Новая сделка' });
    const lev = within(form).getByLabelText(/Плечо/);
    expect([...lev.querySelectorAll('option')].map((o) => o.value)).toEqual(['1', '2', '3', '5']);
    await waitFor(() => expect(within(form).getByRole('button', { name: /Купить BTC по/ })).toBeTruthy());
    fireEvent.change(within(form).getByLabelText('Стоп-лосс, цена'), { target: { value: '120000' } });
    fireEvent.click(within(form).getByRole('button', { name: /Купить BTC по/ }));
    expect(await within(form).findByRole('alert')).toHaveProperty('textContent', 'При покупке стоп-лосс ставят ниже текущей цены');
    expect(loadDemo().accounts[0].positions).toEqual([]);
  });
});

describe('личный кабинет', () => {
  it('открывает счёт и меняет плечо и спред', async () => {
    renderAt('/account');
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Мой счёт' } });
    fireEvent.click(screen.getByRole('button', { name: 'Открыть счёт' }));
    const card = await screen.findByRole('region', { name: 'Мой счёт' });
    expect(within(card).getByText('до 10×')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Плечо и спред' }));
    fireEvent.change(within(card).getByLabelText('Кредитное плечо (наибольшее для сделок)'), { target: { value: '50' } });
    fireEvent.change(within(card).getByLabelText('Спред в процентах'), { target: { value: '0,3' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Сохранить' }));
    expect(within(card).getByText('до 50×')).toBeTruthy();
    expect(within(card).getByText('0,3%')).toBeTruthy();
    expect(loadDemo().accounts[0]).toMatchObject({ name: 'Мой счёт', leverage: 50, spread: 0.3, balance: 10000 });
  });
});
