import { describe, it, expect, vi, afterEach } from 'vitest';
import { checkToken, ApiError } from './api.js';

const ADDR = '0x55d398326f99059fF775485246999027B3197955';
afterEach(() => vi.unstubAllGlobals());

function stub(res) { vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res)); }
const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe('checkToken', () => {
  it('возвращает JSON при успехе', async () => {
    stub(resp(200, { level: 'low' }));
    expect((await checkToken('bsc', ADDR, { baseUrl: 'http://w' })).level).toBe('low');
  });
  it('429 → rate_limited', async () => {
    stub(resp(429, { error: 'rate_limited' }));
    await expect(checkToken('bsc', ADDR, { baseUrl: 'http://w' })).rejects.toMatchObject({ kind: 'rate_limited' });
  });
  it('400 → bad_request с сообщением воркера', async () => {
    stub(resp(400, { message: 'Плохой адрес' }));
    await expect(checkToken('bsc', ADDR, { baseUrl: 'http://w' })).rejects.toMatchObject({ kind: 'bad_request', message: 'Плохой адрес' });
  });
  it('500 → server', async () => {
    stub(resp(500, {}));
    await expect(checkToken('bsc', ADDR, { baseUrl: 'http://w' })).rejects.toBeInstanceOf(ApiError);
  });
  it('сетевая ошибка → unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(checkToken('bsc', ADDR, { baseUrl: 'http://w' })).rejects.toMatchObject({ kind: 'unreachable' });
  });
});
