// useCoinRisk — светофоры для монет таблицы: по одной проверке за раз, результат помним час.
import { useEffect, useRef, useState } from 'react';
import { checkToken } from '../lib/api.js';
import { contractFor, loadRiskCache, saveRiskCache } from '../lib/coinRisk.js';

export function useCoinRisk(list) {
  const [risk, setRisk] = useState(() => loadRiskCache());
  const started = useRef(new Set());

  useEffect(() => {
    const ctl = new AbortController();
    const todo = [];
    for (const coin of list) {
      const c = contractFor(coin.symbol);
      const sym = coin.symbol.toUpperCase();
      if (c && !risk[sym] && !started.current.has(sym)) { started.current.add(sym); todo.push([sym, c]); }
    }
    (async () => {
      for (const [sym, c] of todo) {
        if (ctl.signal.aborted) return;
        try {
          const r = await checkToken(c.chain, c.address, { signal: ctl.signal });
          setRisk((prev) => {
            const next = { ...prev, [sym]: { l: r.level, s: r.score, t: Date.now() } };
            saveRiskCache(next);
            return next;
          });
        } catch { /* светофор не критичен: остаётся «…» до следующего обновления */ }
      }
    })();
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  return risk;
}
