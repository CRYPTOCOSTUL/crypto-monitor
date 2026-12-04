// useCoinRisk — светофоры для монет таблицы: по одной проверке за раз, результат помним 6 часов.
// Таблица обновляется раз в минуту, и очередь при этом прерывается. Непроверенные монеты из прерванной
// очереди (и те, где проверка не удалась) возвращаются в работу при следующем обновлении, а не висят «…».
import { useEffect, useRef, useState } from 'react';
import { checkToken } from '../lib/api.js';
import { contractFor, loadRiskCache, saveRiskCache } from '../lib/coinRisk.js';

export function useCoinRisk(list) {
  const [risk, setRisk] = useState(() => loadRiskCache());
  const riskRef = useRef(risk);
  riskRef.current = risk;
  const started = useRef(new Map()); // символ → сигнал очереди, которая его проверяет

  useEffect(() => {
    const ctl = new AbortController();
    const todo = [];
    for (const coin of list) {
      const c = contractFor(coin.symbol);
      const sym = coin.symbol.toUpperCase();
      const owner = started.current.get(sym);
      // монету из прерванной очереди забираем себе
      if (c && !riskRef.current[sym] && (!owner || owner.aborted)) { started.current.set(sym, ctl.signal); todo.push([sym, c]); }
    }
    (async () => {
      for (const [sym, c] of todo) {
        if (ctl.signal.aborted) break;
        try {
          const r = await checkToken(c.chain, c.address, { signal: ctl.signal });
          setRisk((prev) => {
            const next = { ...prev, [sym]: { l: r.level, s: r.score, t: Date.now() } };
            saveRiskCache(next);
            return next;
          });
        } catch { /* светофор не критичен: остаётся «…», повторим при следующем обновлении таблицы */ }
        if (started.current.get(sym) === ctl.signal) started.current.delete(sym);
      }
    })();
    return () => ctl.abort();
  }, [list]);

  return risk;
}
