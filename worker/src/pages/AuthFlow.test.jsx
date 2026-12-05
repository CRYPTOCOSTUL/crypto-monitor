import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { DemoLogic } from '../../worker/src/demo/logic.ts';
import { AuthLogic } from '../../worker/src/auth/logic.ts';

vi.mock('../lib/config.js', () => ({ API_URL: 'http://api.test', BOT_USERNAME: 'bot' }));
const { default: AccountPage } = await import('./AccountPage.jsx');
const { default: LoginPage } = await import('./LoginPage.jsx');
const { default: NavBar } = await import('../components/NavBar.jsx');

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
let demo, auth, balanceCalls;

async function ownerFor(key) {
  if (key.startsWith('s_')) { const uid = await auth.resolve(key); return uid ? `user-${uid}` : null; }
  return `own-${key}`;
}

async function route(url, init) {
  const key = (init?.headers?.authorization || '').replace('Bearer ', '');
  const b = init?.body ? JSON.parse(init.body) : {};
  try {
    if (url.startsWith('http://api.test/demo/')) {
      const op = url.split('/demo/')[1];
      const owner = await ownerFor(key);
      if (!owner) return res(401, { error: 'session_expired', message: 'Сессия закончилась' });
      const d = op === 'state' ? await demo.state(owner) : op === 'create' ? await demo.create(owner, b.settings) : null;
      return d ? res(200, d) : res(404, {});
    }
    if (url.startsWith('http://api.test/auth/')) {
      const op = url.split('/auth/')[1];
      const adopt = async (r) => { if (b.demoKey && r?.user) await demo.adopt(`own-${b.demoKey}`, `user-${r.user.id}`); return r; };
      const d = op === 'config' ? { bot: 'bot' }
        : op === 'register' ? await adopt(await auth.register(b))
        : op === 'login' ? await adopt(await auth.login(b))
        : op === 'me' ? await auth.me(key)
        : op === 'logout' ? await auth.logout(key)
        : op === 'profile' ? await auth.profile(key, b)
        : op === 'wallets/add' ? await auth.addWallet(key, b)
        : op === 'wallets/remove' ? await auth.removeWallet(key, b.id)
        : null;
      return d ? res(200, d) : res(404, {});
    }
    if (url.startsWith('http://api.test/balances')) {
      balanceCalls.push(url);
      return res(200, { chain: 'evm', total: 1250, hidden: 3, failed: [], items: [
        { sym: 'ETH', name: 'Ethereum', net: 'Ethereum', amount: 0.25, price: 3000, value: 750 },
        { sym: 'USDT', name: 'Tether USD', net: 'BNB Chain', amount: 500, price: 1, value: 500 },
      ] });
    }
  } catch (e) {
    return res(e.status || 500, { error: e.code, message: e.message });
  }
  return res(404, {});
}

beforeEach(() => {
  const mem = new Map();
  vi.stubGlobal('localStorage', { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) });
  vi.stubGlobal('WebSocket', undefined);
  demo = new DemoLogic(memStore(), { async tickers() { return { BTC: 100000, ETH: 4000 }; }, async bars() { return []; } });
  auth = new AuthLogic(memStore());
  balanceCalls = [];
  vi.stubGlobal('fetch', vi.fn((url, init) => route(decodeURIComponent(String(url)), init)));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const renderAt = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <NavBar />
    <Routes>
      <Route path="/account" element={<AccountPage />} />
      <Route path="/login" element={<LoginPage />} />
    </Routes>
  </MemoryRouter>,
);

describe('профиль и вход', () => {
  it('гость открыл счёт → регистрация → счёт в профиле, в шапке имя', async () => {
    renderAt('/account');
    expect(await screen.findByRole('region', { name: 'Вход в профиль' })).toBeTruthy();
    fireEvent.change(await screen.findByLabelText('Название'), { target: { value: 'Гостевой' } });
    fireEvent.click(screen.getByRole('button', { name: 'Открыть счёт' }));
    expect(await screen.findByRole('region', { name: 'Гостевой' })).toBeTruthy();

    fireEvent.click(within(screen.getByRole('region', { name: 'Вход в профиль' })).getByRole('link', { name: 'Регистрация' }));
    const form = await screen.findByRole('region', { name: 'Почта и пароль' });
    fireEvent.change(within(form).getByLabelText('Имя'), { target: { value: 'Мария Иванова' } });
    fireEvent.change(within(form).getByLabelText('Почта'), { target: { value: 'maria@example.com' } });
    fireEvent.change(within(form).getByLabelText('Пароль'), { target: { value: 'short' } });
    fireEvent.submit(within(form).getByRole('button', { name: 'Зарегистрироваться' }).closest('form'));
    expect(await within(form).findByRole('alert')).toHaveProperty('textContent', 'Пароль — не короче 8 символов.');
    fireEvent.change(within(form).getByLabelText('Пароль'), { target: { value: 'maria2026' } });
    fireEvent.submit(within(form).getByRole('button', { name: 'Зарегистрироваться' }).closest('form'));

    expect(await screen.findByText(', Мария Иванова')).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Гостевой' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Доступ с других устройств' })).toBeNull();
    expect(screen.getByRole('link', { name: '👤 Мария' })).toBeTruthy();
    const uid = await auth.resolve(localStorage.getItem('cm_session'));
    expect((await demo.state(`user-${uid}`)).accounts.map((a) => a.name)).toEqual(['Гостевой']);

    // профиль: имя и выход
    fireEvent.click(screen.getByRole('tab', { name: 'Профиль' }));
    const prof = await screen.findByRole('region', { name: 'Профиль' });
    expect(within(prof).getByText('maria@example.com')).toBeTruthy();
    fireEvent.change(within(prof).getByLabelText('Имя в профиле'), { target: { value: 'Маша' } });
    fireEvent.click(within(prof).getByRole('button', { name: 'Сохранить имя' }));
    expect(await screen.findByRole('link', { name: '👤 Маша' })).toBeTruthy();
    fireEvent.click(within(prof).getByRole('button', { name: 'Выйти из профиля' }));
    expect((await screen.findAllByRole('link', { name: 'Войти' })).length).toBeGreaterThan(0);
    expect(localStorage.getItem('cm_session')).toBeNull();
  });

  it('вход по паролю: неверный пароль, затем верный', async () => {
    await auth.register({ email: 'a@b.co', password: 'pass1234', name: 'Аня' });
    renderAt('/login');
    const form = await screen.findByRole('region', { name: 'Почта и пароль' });
    fireEvent.change(within(form).getByLabelText('Почта'), { target: { value: 'a@b.co' } });
    fireEvent.change(within(form).getByLabelText('Пароль'), { target: { value: 'wrong123' } });
    fireEvent.submit(within(form).getByRole('button', { name: 'Войти' }).closest('form'));
    expect(await within(form).findByText('Неверная почта или пароль.')).toBeTruthy();
    fireEvent.change(within(form).getByLabelText('Пароль'), { target: { value: 'pass1234' } });
    fireEvent.submit(within(form).getByRole('button', { name: 'Войти' }).closest('form'));
    expect(await screen.findByText(', Аня')).toBeTruthy();
  });
});

describe('портфель кошельков', () => {
  it('гость добавляет кошелёк: сеть определяется по адресу, видны монеты и итог', async () => {
    renderAt('/account?tab=wallets');
    const panel = await screen.findByRole('region', { name: 'Портфель' });
    fireEvent.change(within(panel).getByLabelText('Адрес кошелька'), { target: { value: 'bc1qgdjqv0av3q56jvd82tkdjpy7gdp9ut8tlqmgrpmv24sq90ecnvqqjwvw97' } });
    expect(within(panel).getByLabelText('Сеть кошелька').value).toBe('btc');
    fireEvent.change(within(panel).getByLabelText('Адрес кошелька'), { target: { value: '0x55d398326f99059fF775485246999027B3197955' } });
    expect(within(panel).getByLabelText('Сеть кошелька').value).toBe('evm');
    fireEvent.change(within(panel).getByLabelText('Название кошелька'), { target: { value: 'Основной' } });
    fireEvent.submit(within(panel).getByRole('form', { name: 'Добавить кошелёк' }));
    const card = await within(panel).findByRole('region', { name: 'Кошелёк Основной' });
    expect(await within(card).findByText('ETH')).toBeTruthy();
    expect(within(card).getByText('BNB Chain')).toBeTruthy();
    expect(within(card).getByText(/Скрыто 3 токенов/)).toBeTruthy();
    expect(within(panel).getByRole('region', { name: 'Итого по портфелю' }).textContent).toMatch(/1\s?250/);
    expect(JSON.parse(localStorage.getItem('cm_wallets'))).toHaveLength(1);
    expect(balanceCalls[0]).toContain('chain=evm');
  });

  it('вошедший: кошелёк сохраняется в профиле', async () => {
    const { token } = await auth.register({ email: 'w@w.io', password: 'wall1234' });
    localStorage.setItem('cm_session', token);
    renderAt('/account?tab=wallets');
    const panel = await screen.findByRole('region', { name: 'Портфель' });
    expect(within(panel).getByText(/сохранены в профиле/)).toBeTruthy();
    fireEvent.change(within(panel).getByLabelText('Адрес кошелька'), { target: { value: 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G' } });
    expect(within(panel).getByLabelText('Сеть кошелька').value).toBe('tron');
    fireEvent.submit(within(panel).getByRole('form', { name: 'Добавить кошелёк' }));
    await waitFor(async () => expect((await auth.me(token)).wallets).toHaveLength(1));
    expect(localStorage.getItem('cm_wallets')).toBeNull();
  });
});
