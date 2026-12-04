// useLoad(load, deps) — загрузка данных с отменой при смене параметров.
// load получает { signal } и возвращает Promise. Возвращает { status: 'loading'|'ok'|'error', data, error, retry }.
import { useCallback, useEffect, useState } from 'react';

export function useLoad(load, deps) {
  const [state, setState] = useState({ status: 'loading', data: null, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    setState((s) => ({ status: 'loading', data: s.data, error: null }));
    load({ signal: ctl.signal }).then(
      (data) => { if (!ctl.signal.aborted) setState({ status: 'ok', data, error: null }); },
      (e) => { if (!ctl.signal.aborted) setState({ status: 'error', data: null, error: (e && e.message) || 'ошибка' }); },
    );
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}
