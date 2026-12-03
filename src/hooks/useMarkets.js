// useMarkets(cur) — загружает список монет и обновляет его раз в минуту.
// Возвращает { list, src, updatedAt, error, loading }.
import { useEffect, useState } from 'react';
import { fetchMarkets } from '../lib/marketsApi.js';

const REFRESH_MS = 60000;
const EMPTY = { list: [], src: '', updatedAt: null, error: null, loading: true };

export function useMarkets(cur) {
  const [state, setState] = useState(EMPTY);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const { src, list } = await fetchMarkets(cur);
        if (!cancelled) setState({ list, src, updatedAt: new Date(), error: null, loading: false });
      } catch (e) {
        if (!cancelled) setState((s) => ({ ...s, error: e.message, loading: false }));
      }
    }

    setState(EMPTY); // при смене валюты не показываем старые цены
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; clearInterval(id); };
  }, [cur]);

  return state;
}
