// useTokenCheck(chain, address) — запускает проверку токена и следит за состоянием.
// Возвращает { status: 'idle'|'loading'|'success'|'error', data, error, retry }.
// При смене адреса предыдущий запрос отменяется (AbortController).
import { useCallback, useEffect, useState } from 'react';
import { checkToken, ApiError } from '../lib/api.js';

const IDLE = { status: 'idle', data: null, error: null };

export function useTokenCheck(chain, address) {
  const [state, setState] = useState(IDLE);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!chain || !address) {
      setState(IDLE);
      return undefined;
    }
    const ctl = new AbortController();
    setState({ status: 'loading', data: null, error: null });

    checkToken(chain, address, { signal: ctl.signal }).then(
      (data) => setState({ status: 'success', data, error: null }),
      (err) => {
        if (err && err.name === 'AbortError') return;
        const error = err instanceof ApiError ? err : new ApiError('server', 'Что-то пошло не так. Попробуйте ещё раз.');
        setState({ status: 'error', data: null, error });
      }
    );
    return () => ctl.abort();
  }, [chain, address, nonce]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, retry };
}
