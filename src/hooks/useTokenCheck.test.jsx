import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { useTokenCheck } from './useTokenCheck.js';
import { ApiError } from '../lib/api.js';

vi.mock('../lib/api.js', async () => {
  const actual = await vi.importActual('../lib/api.js');
  return { ...actual, checkToken: vi.fn() };
});
import { checkToken } from '../lib/api.js';

const ADDR1 = '0x55d398326f99059fF775485246999027B3197955';
const ADDR2 = '0x1111111111111111111111111111111111111111';
const OK = (address) => ({ chain: 'bsc', address, level: 'low', score: 5, flags: [], details: {} });

beforeEach(() => { checkToken.mockReset(); });

describe('useTokenCheck', () => {
  it('без адреса остаётся в idle', () => {
    const { result } = renderHook(() => useTokenCheck('bsc', ''));
    expect(result.current.status).toBe('idle');
    expect(checkToken).not.toHaveBeenCalled();
  });

  it('loading → success', async () => {
    checkToken.mockResolvedValue(OK(ADDR1));
    const { result } = renderHook(() => useTokenCheck('bsc', ADDR1));
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('success'));
    expect(result.current.data.address).toBe(ADDR1);
  });

  it('loading → error с типом ошибки', async () => {
    checkToken.mockRejectedValue(new ApiError('rate_limited', 'Слишком много запросов.'));
    const { result } = renderHook(() => useTokenCheck('bsc', ADDR1));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error.kind).toBe('rate_limited');
  });

  it('при смене адреса предыдущий запрос отменяется', async () => {
    const signals = [];
    checkToken.mockImplementation((chain, address, { signal }) => {
      signals.push(signal);
      return new Promise((resolve) => setTimeout(() => resolve(OK(address)), 10));
    });
    const { result, rerender } = renderHook(({ a }) => useTokenCheck('bsc', a), { initialProps: { a: ADDR1 } });
    rerender({ a: ADDR2 });
    expect(signals[0].aborted).toBe(true);
    await waitFor(() => expect(result.current.status).toBe('success'));
    expect(result.current.data.address).toBe(ADDR2);
  });

  it('retry запускает проверку заново', async () => {
    checkToken.mockRejectedValueOnce(new ApiError('unreachable', 'нет сети'));
    checkToken.mockResolvedValueOnce(OK(ADDR1));
    const { result } = renderHook(() => useTokenCheck('bsc', ADDR1));
    await waitFor(() => expect(result.current.status).toBe('error'));
    result.current.retry();
    await waitFor(() => expect(result.current.status).toBe('success'));
    expect(checkToken).toHaveBeenCalledTimes(2);
  });
});
