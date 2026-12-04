import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { DemoLogic } from '../../worker/src/demo/logic.ts';
import { volatility } from '../lib/volatility.js';
import { newsAbout } from '../lib/demoApi.js';

vi.mock('../lib/config.js', () => ({ API_URL: 'http://api.test' }));
const { default: TradePage } = await import('./TradePage.jsx');
const { default: AccountPage } = await import('./AccountPage.jsx');
const { default: LeadersPage } = await import('./LeadersPage.jsx');

const H = 3600_000;
let btc = 100000;
let logic, server;

// Сервер демо-торговли в памяти: та же логика, что в воркере
function memStore() {
  const map = new Map();
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    map,
    async get(k) { return clone(map.get(k)); },
    async put(k, v) { map.set(k, clone(v)); },
    async delete(k) { return map.delete(k); },
    async list({ prefix }) { return new Map([...map].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, clone(v)])); },
  };
}

const res = (status, body) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
const json = (body) => res(200, body);

async function demoRoute(url, init) {
  const op = url.split('/demo/')[1];
  const key = (init?.headers?.authorization || '').replace('Bearer ', '');
  const owner = `own-${key}`;
  const b = init?.body ? JSON.parse(init.body) : {};
  try {
    const d = op === 'state' ? await logic.state(owner)
      : op === 'leaderboard' ? await logic.leaderboard(owner)
      : op === 'create' ? await logic.create(owner, b.settings)
      : op === 'import' ? await logic.import(owner, b.accounts)
      : op === 'settings' ? await logic.settings(owner, b.id, b.patch)
      : op === 'reset' || op === 'remove' ? await logic[op](owner, b.id)
      : op === 'closeAll' ? await logic.closeAll(owner, b.id, b.pxs)
      : op === 'open' || op === 'place' ? await logic[op](owner, b.id, b.order)
      : op === 'close' ? await logic.close(owner, b.id, b.posId, b.px)
      : op === 'stops' ? await logic.stops(owner, b.id, b.posId, b.sl, b.tp)
      : op === 'cancel' ? await logic.cancel(owner, b.id, b.orderId)
      : null;
    return d ? json(d) : res(404, { message: 'нет такого' });
  } catch (e) {
    return res(e.status || 500, { message: e.message });
  }
}

// часовые свечи за неделю: спокойная пила ±0,3%
const klines = (n, step) => Array.from({ length: n }, (_, i) => {
  const t = Date.now() - (n - i) * step;
  const c = btc * (1 + 0.003 * Math.sin(i));
  return [t, String(c), String(c * 1.002), String(c * 0.998), String(c), '1', t + step - 1, String(1e6)];
});

beforeEach(() => {
  const mem = new Map();
  vi.stubGlobal('localStorage', { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) });
  vi.stubGlobal('WebSocket', undefined); // живой поток не открываем: цены идут опросом
  btc = 100000;
  server = memStore();
  logic = new DemoLogic(server, {
    async tickers() { return { BTC: btc, ETH: 4000 }; },
    async bars() { return []; },
  });
  vi.stubGlobal('fetch', vi.fn((url, init) => {
    const u = decodeURIComponent(String(url));
    if (u.startsWith('http://api.test/demo/')) return demoRoute(u, init);
    if (u === 'http://api.test/news') {
      return json({ src: 'Investing.com', items: [
        { title: 'Биткоин обновил максимум', link: 'https://ru.investing.com/news/1', t: Date.now() - 5 * 60000 },
        { title: 'SEC отложила решение по ETF', link: 'https://ru.investing.com/news/2', t: Date.now() - 3 * H },
      ] });
    }
    if (u.includes('/ticker/24hr')) {
      return json([{ symbol: 'BTCUSDT', lastPrice: String(btc), openPrice: '98000' }, { symbol: 'ETHUSDT', lastPrice: '4000', openPrice: '4100' }]);
    }
    if (u.includes('/klines')) {
      const iv = u.match(/interval=(\w+)/)[1];
      const step = { '1m': 60000, '5m': 300000, '15m': 900000, '1h': H, '4h': 4 * H, '1d': 24 * H, '1w': 168 * H, '1M': 720 * H }[iv];
      return json(klines(Number(u.match(/limit=(\d+)/)[1]), step));
    }
    return res(404, {});
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/trade" element={<TradePage />} />
      <Route path="/trade/:sym" element={<TradePage />} />
      <Route path="/account" element={<AccountPage />} />
      <Route path="/leaders" element={<LeadersPage />} />
    </Routes>
  </MemoryRouter>,
);
const serverAccounts = async () => (await logic.state(`own-${localStorage.getItem('cm_demo_key')}`)).accounts;

describe('торговая платформа', () => {
  it('без счёта предлагает открыть демо-счёт, затем торгует на сервере: покупка и закрытие', async () => {
    renderAt('/trade/BTC');
    fireEvent.click(await screen.findByRole('button', { name: /^\$1\s000$/ }));
    fireEvent.change(screen.getByLabelText('Кредитное плечо (наибольшее для сделок)'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: /Как у брокера/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Открыть счёт' }));

    const form = await screen.findByRole('form', { name: 'Новая сделка' });
    await waitFor(() => expect(within(form).getByRole('button', { name: /Купить BTC по 100\s050/ })).toBeTruthy());
    fireEvent.change(within(form).getByLabelText('Залог в долларах'), { target: { value: '200' } });
    fireEvent.change(within(form).getByLabelText(/Плечо/), { target: { value: '10' } });
    expect(within(form).getByText(/\$2\s000,00 · /)).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: /Купить BTC по/ }));
    expect(await within(form).findByText(/Куплено: BTC/)).toBeTruthy();

    const acc = (await serverAccounts())[0];
    expect(acc).toMatchObject({ start: 1000, leverage: 20, spread: 0.1 });
    expect(acc.positions[0]).toMatchObject({ sym: 'BTC', side: 'buy', margin: 200, leverage: 10, entry: 100050 });
    expect(screen.getByRole('tab', { name: 'Открытые позиции (1)' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть позицию BTC' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'История (1)' })).toBeTruthy());
    expect((await serverAccounts())[0].balance).toBeCloseTo(998, 1); // минус спред: 2000 × 0,1%
  });

  it('сделка на графике: «+ SL» и «+ TP», убрать стоп, закрыть с подтверждением; закрыть под формой', async () => {
    const own = `own-${(await import('../lib/demoApi.js')).getKey()}`;
    await logic.create(own, { name: 'A', start: 10000, leverage: 10, spread: 0 });
    renderAt('/trade/BTC');
    const form = await screen.findByRole('form', { name: 'Новая сделка' });
    await waitFor(() => expect(within(form).getByRole('button', { name: /Купить BTC по/ })).toBeTruthy());
    fireEvent.click(within(form).getByRole('button', { name: /Купить BTC по/ }));
    expect(await within(form).findByText(/Куплено: BTC/)).toBeTruthy();
    await screen.findByRole('region', { name: 'Открытые позиции BTC' });

    fireEvent.click(await screen.findByRole('button', { name: 'Поставить стоп-лосс' }));
    await waitFor(async () => expect((await serverAccounts())[0].positions[0].sl).toBeLessThan(100000));
    fireEvent.click(await screen.findByRole('button', { name: 'Поставить тейк-профит' }));
    await waitFor(async () => expect((await serverAccounts())[0].positions[0].tp).toBeGreaterThan(100000));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Поставить тейк-профит' })).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Убрать стоп-лосс' }));
    await waitFor(async () => expect((await serverAccounts())[0].positions[0].sl).toBeNull());

    fireEvent.click(screen.getByRole('button', { name: /^Закрыть позицию BTC \(покупка/ }));
    expect((await serverAccounts())[0].positions).toHaveLength(1); // сначала спрашивает
    fireEvent.click(screen.getByRole('button', { name: /^Закрыть позицию BTC \(покупка.*подтвердить$/ }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'История (1)' })).toBeTruthy());

    // вторая сделка — закрываем из блока под формой
    fireEvent.click(within(form).getByRole('button', { name: /Купить BTC по/ }));
    const box = await screen.findByRole('region', { name: 'Открытые позиции BTC' });
    fireEvent.click(within(box).getByRole('button', { name: /^Закрыть покупка BTC/ }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'История (2)' })).toBeTruthy());
  });

  it('таймфрейм и вид графика запоминаются; свечи по умолчанию', async () => {
    await logic.create(`own-${(await import('../lib/demoApi.js')).getKey()}`, { name: 'A', start: 10000, leverage: 10, spread: 0 });
    const { container, unmount } = renderAt('/trade/BTC');
    await waitFor(() => expect(container.querySelector('.pc-candles')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '1 мес' }));
    await waitFor(() => expect(fetch.mock.calls.some(([u]) => String(u).includes('interval=1M&limit=96'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Линия' }));
    unmount();
    renderAt('/trade/BTC');
    await waitFor(() => expect(screen.getByRole('button', { name: '1 мес' }).getAttribute('aria-pressed')).toBe('true'));
    expect(screen.getByRole('button', { name: 'Линия' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('кнопки «Купить» и «Продать» сразу открывают сделку; «По цене» — заявку в нужную сторону', async () => {
    await logic.create(`own-${(await import('../lib/demoApi.js')).getKey()}`, { name: 'A', start: 10000, leverage: 10, spread: 0 });
    renderAt('/trade/BTC');
    const form = await screen.findByRole('form', { name: 'Новая сделка' });
    await waitFor(() => expect(within(form).getByRole('button', { name: /Продать BTC по 100\s000/ }).disabled).toBe(false));
    fireEvent.click(within(form).getByRole('button', { name: /Продать BTC по/ }));
    expect(await within(form).findByText(/Продано: BTC/)).toBeTruthy();
    expect((await serverAccounts())[0].positions[0]).toMatchObject({ side: 'sell', margin: 100, leverage: 10 });

    fireEvent.click(within(form).getByRole('button', { name: /Купить BTC по/ }));
    expect(await within(form).findByText(/Куплено: BTC/)).toBeTruthy();
    expect((await serverAccounts())[0].positions.map((p) => p.side)).toEqual(['sell', 'buy']);

    fireEvent.click(within(form).getByRole('button', { name: 'По цене' }));
    fireEvent.change(within(form).getByLabelText('Цена заявки'), { target: { value: '105000' } });
    expect(within(form).getByText(/Продажа по лимиту: откроется, когда цена поднимется/)).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: /Поставить заявку: продать BTC по 105\s000/ }));
    expect(await within(form).findByText(/Заявка поставлена/)).toBeTruthy();
    expect((await serverAccounts())[0].orders[0]).toMatchObject({ side: 'sell', type: 'limit', price: 105000 });
  });

  it('ошибку сервера показывает у формы: неправильный стоп-лосс', async () => {
    await logic.create(`own-${(await import('../lib/demoApi.js')).getKey()}`, { name: 'A', start: 10000, leverage: 5, spread: 0.1 });
    renderAt('/trade/BTC');
    const form = await screen.findByRole('form', { name: 'Новая сделка' });
    expect([...within(form).getByLabelText(/Плечо/).querySelectorAll('option')].map((o) => o.value)).toEqual(['1', '2', '3', '5']);
    await waitFor(() => expect(within(form).getByRole('button', { name: /Купить BTC по/ })).toBeTruthy());
    fireEvent.change(within(form).getByLabelText('Стоп-лосс, цена'), { target: { value: '120000' } });
    fireEvent.click(within(form).getByRole('button', { name: /Купить BTC по/ }));
    expect((await within(form).findByRole('alert')).textContent).toMatch(/стоп-лосс ставят ниже/);
    expect((await serverAccounts())[0].positions).toEqual([]);
  });

  it('заявка по цене: тип по цене, вкладка «Заявки», снятие', async () => {
    await logic.create(`own-${(await import('../lib/demoApi.js')).getKey()}`, { name: 'A', start: 10000, leverage: 10, spread: 0 });
    renderAt('/trade/BTC');
    const form = await screen.findByRole('form', { name: 'Новая сделка' });
    fireEvent.click(within(form).getByRole('button', { name: 'По цене' }));
    await waitFor(() => expect(within(form).getByLabelText('Цена заявки').value).not.toBe(''));
    fireEvent.change(within(form).getByLabelText('Цена заявки'), { target: { value: '95000' } });
    expect(within(form).getByText(/Покупка по лимиту: откроется, когда цена опустится/)).toBeTruthy();
    fireEvent.click(within(form).getByRole('button', { name: /Поставить заявку: купить/ }));
    expect(await within(form).findByText(/Заявка поставлена/)).toBeTruthy();
    expect((await serverAccounts())[0].orders[0]).toMatchObject({ sym: 'BTC', side: 'buy', type: 'limit', price: 95000 });

    fireEvent.click(screen.getByRole('tab', { name: 'Заявки (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Снять' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Заявки (0)' })).toBeTruthy());
  });

  it('плашка волатильности, разбор за 7 дней и новости', async () => {
    await logic.create(`own-${(await import('../lib/demoApi.js')).getKey()}`, { name: 'A', start: 10000, leverage: 10, spread: 0 });
    renderAt('/trade/BTC');
    const badge = await screen.findByRole('status', { name: 'Волатильность' });
    expect(badge.textContent).toMatch(/Волатильность BTC: (низкая|обычная)/);
    expect(badge.textContent).toMatch(/Торговать можно/);
    expect(await screen.findByRole('region', { name: 'Движение цены за 7 дней' })).toBeTruthy();
    const news = await screen.findByRole('region', { name: 'Новости' });
    expect(await within(news).findByText('Про Bitcoin')).toBeTruthy();
    const link = within(news).getByRole('link', { name: 'Биткоин обновил максимум' });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(within(news).getByText('5 мин назад')).toBeTruthy();
  });
});

describe('личный кабинет и рейтинг', () => {
  it('открывает счёт, меняет плечо и спред, включает рейтинг', async () => {
    renderAt('/account');
    fireEvent.change(await screen.findByLabelText('Название'), { target: { value: 'Мой счёт' } });
    fireEvent.click(screen.getByRole('button', { name: 'Открыть счёт' }));
    const card = await screen.findByRole('region', { name: 'Мой счёт' });
    expect(within(card).getByText('до 10×')).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: 'Настройки и рейтинг' }));
    fireEvent.change(within(card).getByLabelText('Кредитное плечо (наибольшее для сделок)'), { target: { value: '50' } });
    fireEvent.change(within(card).getByLabelText('Спред в процентах'), { target: { value: '0,3' } });
    fireEvent.change(within(card).getByLabelText('Ник в рейтинге'), { target: { value: 'Тестер' } });
    fireEvent.click(within(card).getByLabelText('Участвовать в рейтинге недели'));
    fireEvent.click(within(card).getByRole('button', { name: 'Сохранить' }));
    expect(await within(card).findByText('до 50×')).toBeTruthy();
    expect(within(card).getByText('0,3%')).toBeTruthy();
    expect(within(card).getByText(/в рейтинге как «Тестер»/)).toBeTruthy();
    expect((await serverAccounts())[0]).toMatchObject({ name: 'Мой счёт', leverage: 50, spread: 0.3, balance: 10000, nick: 'Тестер', public: true });
    expect(screen.getByRole('region', { name: 'Доступ с других устройств' })).toBeTruthy();
  });

  it('счета из браузера один раз переносятся на сервер', async () => {
    localStorage.setItem('cm_demo', JSON.stringify({ active: 'x', accounts: [{ id: 'x', name: 'Старый', start: 5000, balance: 5200, leverage: 10, spread: 0.1, positions: [], history: [], createdAt: Date.now() }] }));
    renderAt('/account');
    expect(await screen.findByRole('region', { name: 'Старый' })).toBeTruthy();
    expect(localStorage.getItem('cm_demo')).toBeNull();
    expect((await serverAccounts())[0]).toMatchObject({ name: 'Старый', balance: 5200 });
  });

  it('рейтинг недели: свой счёт отмечен', async () => {
    const own = `own-${(await import('../lib/demoApi.js')).getKey()}`;
    const s = await logic.create(own, { name: 'A', start: 1000, leverage: 10, spread: 0 });
    const id = s.accounts[0].id;
    await logic.settings(own, id, { nick: 'Волк', public: true });
    await logic.open(own, id, { sym: 'BTC', side: 'buy', margin: 100, leverage: 10 });
    renderAt('/leaders');
    const table = await screen.findByRole('table', { name: 'Рейтинг текущей недели' });
    expect(within(table).getByText('Волк')).toBeTruthy();
    expect(within(table).getByText('вы')).toBeTruthy();
  });
});

describe('волатильность и новости', () => {
  const candles = (pcts) => {
    let c = 100;
    return pcts.map((p, i) => { const k = { t: i * H, o: c, h: c * (1 + p / 200), l: c * (1 - p / 200), c }; return k; });
  };
  it('уровни по сравнению с обычным часом недели', () => {
    expect(volatility(candles(Array(10).fill(1)))).toBeNull();
    const calm = volatility(candles(Array(168).fill(1)));
    expect(calm).toMatchObject({ level: 'normal', verdict: 'Торговать можно' });
    const storm = volatility(candles([...Array(164).fill(1), 4, 4, 4, 4]));
    expect(storm.level).toBe('extreme');
    expect(storm.maxLev).toBeLessThan(calm.maxLev);
    const quiet = volatility(candles([...Array(164).fill(1), 0.3, 0.3, 0.3, 0.3]));
    expect(quiet.level).toBe('low');
  });
  it('новость про монету — по названию, а не по части слова', () => {
    expect(newsAbout('BTC', 'Биткоин подорожал')).toBe(true);
    expect(newsAbout('ETH', 'Цена Ethereum')).toBe(true);
    expect(newsAbout('SOL', 'Консолидация рынка')).toBe(false);
    expect(newsAbout('TON', 'Тонкоин растёт')).toBe(true);
    expect(newsAbout('SUI', 'Suite of tools')).toBe(false);
  });
});
