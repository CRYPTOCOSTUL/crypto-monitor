import { describe, expect, it } from 'vitest';
import { AuthLogic, AuthError, type AuthStorage } from '../src/auth/logic';
import { DemoLogic } from '../src/demo/logic';
import { handleDemo, ownerOf, userOwner } from '../src/demo/api';
import { loginFlow, type BotDeps } from '../src/alerts/bot';
import { AlertStore } from '../src/alerts/store';
import { parseEthplorer, parseTonJettons, walletBalances, type Fetchers } from '../src/wallets/balances';
import type { KvLike } from '../src/env';

function mem(): AuthStorage & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    map,
    async get<T>(k: string) { return clone(map.get(k)) as T | undefined; },
    async put(k: string, v: unknown) { map.set(k, clone(v)); },
    async delete(k: string) { return map.delete(k); },
    list: async <T>({ prefix }: { prefix: string }) => new Map([...map].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, clone(v) as T])),
  } as any;
}

describe('вход по почте и паролю', () => {
  it('регистрация, вход, неверный пароль, блокировка после 10 ошибок', async () => {
    let now = 1_000_000;
    const store = mem();
    const auth = new AuthLogic(store, () => now);
    await expect(auth.register({ email: 'bad', password: 'abcdefg1' })).rejects.toThrow(/почты/);
    await expect(auth.register({ email: 'a@b.co', password: 'short1' })).rejects.toThrow(/8 символов/);
    await expect(auth.register({ email: 'a@b.co', password: 'onlyletters' })).rejects.toThrow(/цифры/);
    const r = await auth.register({ email: ' Anna@Mail.RU ', password: 'secret123', name: 'Анна' });
    expect(r.token).toMatch(/^s_/);
    expect(r.user).toMatchObject({ name: 'Анна', email: 'anna@mail.ru', hasPassword: true });
    expect(JSON.stringify(store.map.get(`user:${r.user.id}`))).not.toContain('secret123');
    expect(r.user).not.toHaveProperty('pass');
    await expect(auth.register({ email: 'anna@mail.ru', password: 'other1234' })).rejects.toMatchObject({ status: 409 });

    const l = await auth.login({ email: 'ANNA@mail.ru', password: 'secret123' });
    expect(await auth.resolve(l.token)).toBe(r.user.id);
    expect((await auth.me(l.token)).email).toBe('anna@mail.ru');
    for (let i = 0; i < 10; i++) await expect(auth.login({ email: 'anna@mail.ru', password: 'wrong' })).rejects.toBeInstanceOf(AuthError);
    await expect(auth.login({ email: 'anna@mail.ru', password: 'secret123' })).rejects.toMatchObject({ status: 429 });
    now += 16 * 60_000;
    await expect(auth.login({ email: 'anna@mail.ru', password: 'secret123' })).resolves.toHaveProperty('token');

    await auth.logout(l.token);
    expect(await auth.resolve(l.token)).toBeNull();
    await expect(auth.me(l.token)).rejects.toMatchObject({ status: 401 });
    now += 91 * 24 * 3600_000; // сессия живёт 90 дней
    expect(await auth.resolve(r.token)).toBeNull();
  });

  it('профиль, смена пароля, кошельки, отвязка способов входа', async () => {
    const auth = new AuthLogic(mem());
    const { token, user } = await auth.register({ email: 'x@y.io', password: 'pass1234' });
    expect((await auth.profile(token, { name: '  Иван <b>' })).name).toBe('Иван b');
    await expect(auth.setPassword(token, { password: 'newpass12', old: 'nope' })).rejects.toThrow(/Текущий/);
    await auth.setPassword(token, { password: 'newpass12', old: 'pass1234' });
    await expect(auth.login({ email: 'x@y.io', password: 'newpass12' })).resolves.toHaveProperty('token');

    await expect(auth.addWallet(token, { chain: 'evm', address: 'hello' })).rejects.toThrow(/не подходит/);
    let u = await auth.addWallet(token, { chain: 'evm', address: '0x55d398326f99059fF775485246999027B3197955', label: 'Основной' });
    await expect(auth.addWallet(token, { chain: 'evm', address: '0x55D398326F99059FF775485246999027B3197955' })).rejects.toMatchObject({ status: 409 });
    u = await auth.addWallet(token, { chain: 'btc', address: 'bc1qgdjqv0av3q56jvd82tkdjpy7gdp9ut8tlqmgrpmv24sq90ecnvqqjwvw97' });
    expect(u.wallets.map((w) => [w.chain, w.label])).toEqual([['evm', 'Основной'], ['btc', '']]);
    u = await auth.removeWallet(token, u.wallets[0].id);
    expect(u.wallets).toHaveLength(1);

    await expect(auth.unlink(token, 'email')).rejects.toThrow(/последний/);
    expect(user.telegram).toBeNull();
  });
});

describe('вход через Telegram', () => {
  it('сайт → бот → номер → сайт; повторный вход тем же Telegram — тот же профиль', async () => {
    const auth = new AuthLogic(mem());
    const { code } = await auth.tgStart();
    expect(await auth.tgPoll(code)).toEqual({ status: 'wait' });
    expect((await auth.tgConfirm(code, { id: '777', username: 'ivan', name: 'Иван', phone: '79001234567' })).ok).toBe(true);
    const r = await auth.tgPoll(code) as any;
    expect(r.status).toBe('ok');
    expect(r.user).toMatchObject({ name: 'Иван', phone: '+79001234567', telegram: { username: 'ivan' } });
    expect((await auth.tgPoll(code)).status).toBe('expired'); // код одноразовый

    const again = await auth.tgStart();
    await auth.tgConfirm(again.code, { id: '777' });
    expect(((await auth.tgPoll(again.code)) as any).user.id).toBe(r.user.id);

    // Забыли пароль: вошли через Telegram — задаём почту и пароль без старого
    const u = await auth.setPassword(r.token, { email: 'ivan@ya.ru', password: 'qwerty123' });
    expect(u).toMatchObject({ email: 'ivan@ya.ru', hasPassword: true });
    const viaTg = (await auth.tgPoll((await (async () => { const c = await auth.tgStart(); await auth.tgConfirm(c.code, { id: '777' }); return c; })()).code)) as any;
    await expect(auth.setPassword(viaTg.token, { password: 'another12' })).resolves.toHaveProperty('hasPassword', true);
    expect((await auth.unlink(r.token, 'telegram')).phone).toBeNull();
  });

  it('привязка Telegram к профилю, занятый Telegram и устаревший код', async () => {
    let now = 0;
    const auth = new AuthLogic(mem(), () => now);
    const a = await auth.register({ email: 'a@a.aa', password: 'aaaa1111' });
    const link = await auth.tgStart(a.token);
    await auth.tgConfirm(link.code, { id: '1' });
    const p = await auth.tgPoll(link.code) as any;
    expect(p.status).toBe('linked');
    expect(p.user.telegram).toBeTruthy();
    const b = await auth.register({ email: 'b@b.bb', password: 'bbbb1111' });
    const link2 = await auth.tgStart(b.token);
    expect((await auth.tgConfirm(link2.code, { id: '1' })).ok).toBe(false);
    const old = await auth.tgStart();
    now += 11 * 60_000;
    expect((await auth.tgConfirm(old.code, { id: '2' })).message).toMatch(/устарела/);
    expect((await auth.tgPoll(old.code)).status).toBe('expired');
  });

  it('бот: /start lg_ просит номер, чужой номер не принимает, свой — подтверждает вход', async () => {
    const data = new Map<string, string>();
    const kv: KvLike = { get: async (k) => data.get(k) ?? null, put: async (k, v) => { data.set(k, v); }, delete: async (k) => { data.delete(k); }, list: async () => ({ keys: [], list_complete: true }) };
    const sent: [string, any][] = [];
    const calls: any[] = [];
    const d = {
      store: new AlertStore(kv), send: async (_c: string, t: string, m?: any) => { sent.push([t, m]); },
      login: async (code: string, tg: any) => { calls.push([code, tg]); return { ok: true, message: 'ok!' }; },
    } as unknown as BotDeps;
    const code = 'A'.repeat(22);
    expect(await loginFlow({ chat: { id: 5, type: 'private' }, text: `/start lg_${code}` }, d)).toBe(true);
    expect(sent[0][1].keyboard[0][0].request_contact).toBe(true);
    expect(await loginFlow({ chat: { id: 5, type: 'private' }, from: { id: 5 }, contact: { user_id: 9, phone_number: '1' } }, d)).toBe(true);
    expect(calls).toHaveLength(0);
    await loginFlow({ chat: { id: 5, type: 'private' }, from: { id: 5, first_name: 'Ivan', username: 'iv' }, contact: { user_id: 5, phone_number: '+7900' } }, d);
    expect(calls[0]).toEqual([code, { id: '5', username: 'iv', name: 'Ivan', phone: '+7900' }]);
    expect(sent.at(-1)).toEqual(['ok!', { remove_keyboard: true }]);
    expect(await loginFlow({ chat: { id: 5, type: 'private' }, text: '/help' }, d)).toBe(false);
  });
});

describe('демо-счета в профиле', () => {
  it('счета браузера переходят в профиль, сессия открывает их на любом устройстве', async () => {
    const store = mem();
    const demo = new DemoLogic(store as any, { async tickers() { return { BTC: 100 }; }, async bars() { return []; } });
    const anon = (await ownerOf('k'.repeat(32)))!;
    await demo.create(anon, { name: 'Браузер', start: 1000, leverage: 10, spread: 0 });
    const uid = 'u1';
    const me = await userOwner(uid);
    await demo.create(me, { name: 'Профиль', start: 500, leverage: 5, spread: 0 });
    const s = await demo.adopt(anon, me);
    expect(s.accounts.map((a: any) => a.name)).toEqual(['Профиль', 'Браузер']);
    expect((await demo.state(anon)).accounts).toEqual([]);

    const ns = { idFromName: () => 1, get: () => ({ fetch: async (url: string, init?: RequestInit) => {
      const op = url.split('/').pop()!;
      const args = JSON.parse(String(init?.body));
      return Response.json(await (demo as any)[op](...args));
    } }) };
    const req = new Request('https://x/demo/state');
    const r = await handleDemo(req, '/demo/state', ns, 's_' + 'a'.repeat(43), async (t) => (t.startsWith('s_') ? uid : null));
    expect((r.body as any).accounts).toHaveLength(2);
    const expired = await handleDemo(req, '/demo/state', ns, 's_' + 'b'.repeat(43), async () => null);
    expect(expired.status).toBe(401);
  });
});

describe('балансы кошельков', () => {
  it('ethplorer: ETH и токены с торгами, спам скрыт', () => {
    const r = parseEthplorer({
      ETH: { balance: 2, price: { rate: 3000 } },
      tokens: [
        { tokenInfo: { symbol: 'USDT', name: 'Tether', decimals: '6', price: { rate: 1, volume24h: 1e9 } }, rawBalance: '5000000' },
        { tokenInfo: { symbol: 'SCAM', name: 'Free', decimals: '18', price: { rate: 0.5, volume24h: 0 } }, rawBalance: '1000000000000000000000' },
        { tokenInfo: { symbol: 'NOP', decimals: '18', price: false }, rawBalance: '1' },
      ],
    });
    expect(r.items.map((i) => [i.sym, i.amount, i.value])).toEqual([['ETH', 2, 6000], ['USDT', 5, 5]]);
    expect(r.hidden).toBe(2);
  });

  it('TON-жетоны и пары DexScreener', () => {
    const t = parseTonJettons({ balances: [
      { balance: '2500000', price: { prices: { USD: 1 } }, jetton: { symbol: 'USD₮', name: 'Tether', decimals: 6, verification: 'whitelist' } },
      { balance: '100', price: { prices: { USD: 9 } }, jetton: { symbol: 'BAD', decimals: 0, verification: 'blacklist' } },
    ] });
    expect(t.items.map((i) => [i.sym, i.amount])).toEqual([['USD₮', 2.5]]);
    expect(t.hidden).toBe(1);
  });

  it('EVM: ethplorer + RPC сетей, цены родных монет с Binance, сортировка по стоимости', async () => {
    const addr = '0x55d398326f99059fF775485246999027B3197955';
    const f: Fetchers = {
      get: async (url: string) => { if (url.includes('ethplorer')) return { ETH: { balance: 1, price: { rate: 3000 } }, tokens: [] } as any; throw new Error('?'); },
      post: async (url: string, body: any) => body.map((c: any) => ({ id: c.id, result: url.includes('bsc') && c.id === 0 ? '0x' + (2n * 10n ** 18n).toString(16) : url.includes('polygon') && c.id === 1 ? '0x' + (7n * 10n ** 6n).toString(16) : '0x0' })) as any,
      prices: async () => ({ BNB: 600 }),
    };
    const r = await walletBalances('evm', addr, f, 1);
    expect(r.items.map((i) => [i.sym, i.net, i.value])).toEqual([['ETH', 'Ethereum', 3000], ['BNB', 'BNB Chain', 1200], ['USDT', 'Polygon', 7]]);
    expect(r.total).toBe(4207);
    expect(r.failed).toEqual([]);
  });

  it('Solana: остатки и цены Jupiter, приманки и стейблкоины', async () => {
    const f: Fetchers = {
      get: async (url: string) => (url.includes('/ultra/') ? {
        SOL: { uiAmount: 2 }, EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { uiAmount: 10 },
        JUP: { uiAmount: 100 }, BAIT: { uiAmount: 1e9 }, NOPE: { uiAmount: 5 },
      } : [
        { id: 'JUP', symbol: 'JUP', name: 'Jupiter', usdPrice: 0.5, isVerified: true, liquidity: 3e6 },
        { id: 'BAIT', symbol: 'BAIT', name: 'Free', usdPrice: 0.01, isVerified: false, liquidity: 20_000 },
      ]) as any,
      post: async () => { throw new Error('RPC не нужен'); },
      prices: async () => ({ SOL: 150 }),
    };
    const r = await walletBalances('sol', '86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY', f);
    expect(r.items.map((i) => [i.sym, i.value])).toEqual([['SOL', 300], ['JUP', 50], ['USDC', 10]]);
    expect(r.hidden).toBe(2);
  });

  it('Bitcoin и TRON', async () => {
    const f: Fetchers = {
      get: async (url: string) => (url.includes('mempool')
        ? { chain_stats: { funded_txo_sum: 300_000_000, spent_txo_sum: 100_000_000 }, mempool_stats: {} }
        : { data: [{ balance: 5_000_000, trc20: [{ TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t: '12500000' }, { TXXX: '1' }] }] }) as any,
      post: async () => { throw new Error('нет'); },
      prices: async () => ({ BTC: 50_000, TRX: 0.2 }),
    };
    const b = await walletBalances('btc', 'bc1qgdjqv0av3q56jvd82tkdjpy7gdp9ut8tlqmgrpmv24sq90ecnvqqjwvw97', f);
    expect(b.total).toBe(100_000);
    const t = await walletBalances('tron', 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G', f);
    expect(t.items.map((i) => [i.sym, i.value])).toEqual([['USDT', 12.5], ['TRX', 1]]);
    expect(t.hidden).toBe(1);
  });
});
