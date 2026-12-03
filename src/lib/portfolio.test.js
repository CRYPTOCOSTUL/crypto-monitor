import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { clearToken, fetchPortfolio, getToken, linkWithCode, PortfolioError, unlink } from './portfolio.js';

const BASE = 'https://w.example';
const ok = (v) => ({ ok: true, status: 200, json: async () => v });
const fail = (status, v = {}) => ({ ok: false, status, json: async () => v });

// В тестовом окружении localStorage бывает недоступен (зависит от версии Node), поэтому подставляем свой
function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}

describe('portfolio api', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', memoryStorage()); clearToken(); });
  afterEach(() => vi.unstubAllGlobals());

  it('привязка по коду сохраняет ключ', async () => {
    const f = vi.fn(async () => ok({ token: 'abc' }));
    vi.stubGlobal('fetch', f);
    expect(await linkWithCode('ABCD-2345', { baseUrl: BASE })).toBe('abc');
    expect(getToken()).toBe('abc');
    expect(f.mock.calls[0][0]).toBe(`${BASE}/portfolio/link`);
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ code: 'ABCD-2345' });
  });
  it('неверный код и лимит попыток дают понятные ошибки', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => fail(400, { error: 'bad_code', message: 'Код неверный' })));
    await expect(linkWithCode('x', { baseUrl: BASE })).rejects.toMatchObject({ kind: 'bad_code' });
    vi.stubGlobal('fetch', vi.fn(async () => fail(429)));
    await expect(linkWithCode('x', { baseUrl: BASE })).rejects.toMatchObject({ kind: 'rate_limited' });
  });
  it('список грузится с ключом в заголовке; 401 — unauthorized', async () => {
    const f = vi.fn(async () => ok({ items: [{ chain: 'bsc', address: '0x1', level: 'low', score: 3 }] }));
    vi.stubGlobal('fetch', f);
    expect(await fetchPortfolio('tok', { baseUrl: BASE })).toHaveLength(1);
    expect(f.mock.calls[0][1].headers.authorization).toBe('Bearer tok');
    vi.stubGlobal('fetch', vi.fn(async () => fail(401, { message: 'нет' })));
    await expect(fetchPortfolio('tok', { baseUrl: BASE })).rejects.toBeInstanceOf(PortfolioError);
  });
  it('нет сети — unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(fetchPortfolio('t', { baseUrl: BASE })).rejects.toMatchObject({ kind: 'unreachable' });
  });
  it('отвязка забывает ключ, даже если сервер не ответил', async () => {
    localStorage.setItem('check.portfolioToken', 'abc');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await unlink('abc', { baseUrl: BASE });
    expect(getToken()).toBe('');
  });
});
