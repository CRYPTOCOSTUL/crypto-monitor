// useDemo — демо-счета в localStorage и котировки для них.
//   useDemoStore() → { store: { active, accounts }, update(fn), setActive(id) }
//     update получает свежее состояние из localStorage (на случай второй вкладки) и возвращает новое.
//   useLivePrices(syms) → { prices: { BTC: { price, open } }, mids: { BTC: число }, src, error, updatedAt }
//     Обновляет раз в 3 секунды, пока вкладка видна.
//   useDemoTicker(store, update, mids, onEvents) — стопы, цели и стоп-аут на каждом обновлении цены.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchTickers } from '../lib/livePrices.js';
import { tick } from '../lib/demoTrading.js';

const KEY = 'cm_demo';
const EMPTY = { active: null, accounts: [] };

export function loadDemo() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (v && Array.isArray(v.accounts)) return { active: v.active ?? null, accounts: v.accounts };
  } catch { /* испорченная запись — начинаем с нуля */ }
  return EMPTY;
}
function saveDemo(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* переполнено — состояние останется в памяти */ }
}

export function useDemoStore() {
  const [store, setStore] = useState(loadDemo);

  useEffect(() => {
    const onStorage = (e) => { if (e.key === KEY) setStore(loadDemo()); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const update = useCallback((fn) => {
    const next = fn(loadDemo());
    if (!next) return;
    saveDemo(next);
    setStore(next);
  }, []);

  const setActive = useCallback((id) => update((s) => ({ ...s, active: id })), [update]);
  return { store, update, setActive };
}

export const activeAccount = (store) => store.accounts.find((a) => a.id === store.active) || store.accounts[0] || null;

const REFRESH_MS = 3000;

export function useLivePrices(syms) {
  const key = syms.join(',');
  const [state, setState] = useState({ prices: {}, src: '', error: null, updatedAt: null });

  useEffect(() => {
    const list = key.split(',').filter(Boolean);
    if (!list.length) return undefined;
    let ctl = null, timer = null, alive = true;
    async function load() {
      if (typeof document !== 'undefined' && document.hidden) { timer = setTimeout(load, REFRESH_MS); return; }
      ctl = new AbortController();
      try {
        const { src, prices } = await fetchTickers(list, { signal: ctl.signal });
        if (alive) setState((s) => ({ prices: { ...s.prices, ...prices }, src, error: null, updatedAt: Date.now() }));
      } catch (e) {
        if (alive && !ctl.signal.aborted) setState((s) => ({ ...s, error: e.message || 'нет котировок' }));
      }
      if (alive) timer = setTimeout(load, REFRESH_MS);
    }
    load();
    return () => { alive = false; ctl?.abort(); clearTimeout(timer); };
  }, [key]);

  const mids = useMemo(() => Object.fromEntries(Object.entries(state.prices).map(([k, v]) => [k, v.price])), [state.prices]);
  return { ...state, mids };
}

export function useDemoTicker(update, mids, onEvents) {
  const cb = useRef(onEvents);
  cb.current = onEvents;
  useEffect(() => {
    if (!Object.keys(mids).length) return;
    const all = [];
    update((s) => {
      let changed = false;
      const accounts = s.accounts.map((a) => {
        if (!a.positions.length) return a;
        const r = tick(a, mids);
        if (!r.events.length) return a;
        changed = true;
        all.push(...r.events.map((t) => ({ ...t, account: a.name })));
        return r.acc;
      });
      return changed ? { ...s, accounts } : null;
    });
    if (all.length) cb.current?.(all);
  }, [mids, update]);
}
