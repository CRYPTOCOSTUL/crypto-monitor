import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useCoinRisk } from './useCoinRisk.js';

vi.mock('../lib/api.js', async () => {
  const actual = await vi.importActual('../lib/api.js');
  return { ...actual, checkToken: vi.fn() };
});
import { checkToken } from '../lib/api.js';

const coins = (...syms) => syms.map((s) => ({ id: s.toLowerCase(), symbol: s }));

beforeEach(() => {
  checkToken.mockReset();
  const mem = new Map();
  vi.stubGlobal('localStorage', { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) });
});
afterEach(() => vi.unstubAllGlobals());

describe('useCoinRisk', () => {
  it('обновление таблицы посреди очереди не оставляет монеты без светофора', async () => {
    // первая проверка «висит», пока очередь не прервут
    checkToken.mockImplementation((chain, address, { signal }) => new Promise((resolve, reject) => {
      if (signal.aborted) return reject(new Error('aborted'));
      signal.addEventListener('abort', () => reject(new Error('aborted')));
      if (checkToken.mock.calls.length > 1) resolve({ level: 'low', score: 3 });
    }));
    const { result, rerender } = renderHook(({ list }) => useCoinRisk(list), { initialProps: { list: coins('USDT', 'LINK', 'BTC') } });
    rerender({ list: coins('USDT', 'LINK', 'BTC') }); // таблица обновилась: новая очередь
    await waitFor(() => expect(result.current.USDT?.l).toBe('low'));
    await waitFor(() => expect(result.current.LINK?.l).toBe('low'));
    expect(result.current.BTC).toBeUndefined(); // у основной монеты контракта нет
  });

  it('новые токены топа тоже получают светофор', async () => {
    checkToken.mockResolvedValue({ level: 'medium', score: 30 });
    const { result } = renderHook(() => useCoinRisk(coins('USDE', 'JUP')));
    await waitFor(() => expect(Object.keys(result.current).sort()).toEqual(['JUP', 'USDE']));
    expect(checkToken).toHaveBeenCalledWith('sol', 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', expect.anything());
  });
});
