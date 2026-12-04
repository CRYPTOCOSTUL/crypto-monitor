// useDemo — демо-счета с сервера и котировки для них.
//   useDemo({ poll }) → { status, error, accounts, active, setActive, act, refresh, notes, dismiss }
//     Счета живут на сервере: стопы и заявки срабатывают, даже когда сайт закрыт.
//     act(fn) — действие (fn получает demoApi, возвращает промис состояния). Ошибку пробрасывает вызвавшему.
//     Счета из прошлой версии (localStorage) один раз переносятся на сервер.
//     notes — события, которых человек ещё не видел (сработал стоп, исполнилась заявка).
//   useLivePrices(syms) → { prices: { BTC: { price, open } }, mids: { BTC: число }, src, error, updatedAt }
//   useTriggerWatch(acc, mids, refresh) — если по живой цене сработал бы стоп или заявка, сразу спрашивает сервер.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchTickers } from '../lib/livePrices.js';
import { tick } from '../lib/demoTrading.js';
import { demoApi } from '../lib/demoApi.js';

const LEGACY = 'cm_demo';
const ACTIVE = 'cm_demo_active';
const SEEN = 'cm_demo_seen';

const read = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v ?? def; } catch { return def; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* не страшно */ } };

// Счета из версии, где всё хранилось в браузере
export function legacyAccounts() {
  const v = read(LEGACY, null);
  return v && Array.isArray(v.accounts) ? v.accounts : [];
}

export function useDemo({ poll = 15000 } = {}) {
  const [state, setState] = useState({ status: 'loading', error: null, accounts: [] });
  const [activeId, setActiveId] = useState(() => read(ACTIVE, null));
  const [seen, setSeen] = useState(() => read(SEEN, {}));
  const busy = useRef(false);
  const alive = useRef(true);

  const apply = useCallback((d) => {
    if (alive.current && d && Array.isArray(d.accounts)) setState({ status: 'ok', error: null, accounts: d.accounts });
    return d;
  }, []);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      let d = await demoApi.state();
      // перенос счетов из браузера — один раз, в пустой профиль
      const old = legacyAccounts();
      if (!d.accounts.length && old.length) {
        d = await demoApi.import(old);
        try { localStorage.setItem(`${LEGACY}_backup`, localStorage.getItem(LEGACY)); localStorage.removeItem(LEGACY); } catch { /* пусть останется */ }
      }
      apply(d);
    } catch (e) {
      if (alive.current) setState((s) => ({ ...s, status: s.accounts.length ? 'ok' : 'error', error: e.message }));
    } finally {
      busy.current = false;
    }
  }, [apply]);

  useEffect(() => {
    alive.current = true;
    refresh();
    if (!poll) return () => { alive.current = false; };
    const id = setInterval(() => { if (!document.hidden) refresh(); }, poll);
    const onVis = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { alive.current = false; clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [refresh, poll]);

  const act = useCallback(async (fn) => apply(await fn(demoApi)), [apply]);

  const setActive = useCallback((id) => { setActiveId(id); write(ACTIVE, id); }, []);
  const { accounts } = state;
  const active = accounts.find((a) => a.id === activeId) || accounts[0] || null;

  // Непросмотренные события всех счетов
  const notes = useMemo(() => accounts.flatMap((a) => (a.events || [])
    .filter((e) => e.t > (seen[a.id] || 0))
    .map((e) => ({ ...e, account: a.name, accountId: a.id, key: `${a.id}:${e.id}:${e.t}` })))
    .sort((x, y) => y.t - x.t)
    .slice(0, 6), [accounts, seen]);
  const dismiss = useCallback((note) => {
    setSeen((s) => {
      const next = { ...s };
      const list = note ? [note] : notes;
      for (const n of list) next[n.accountId] = Math.max(next[n.accountId] || 0, n.t);
      write(SEEN, next);
      return next;
    });
  }, [notes]);

  return { ...state, active, setActive, act, refresh, notes, dismiss };
}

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

// Сервер проверяет счета раз в минуту; если по живой цене уже сработал бы стоп, заявка или стоп-аут — спрашиваем сразу
export function useTriggerWatch(acc, mids, refresh) {
  const last = useRef(0);
  useEffect(() => {
    if (!acc || (!acc.positions?.length && !acc.orders?.length) || !Object.keys(mids).length) return;
    if (Date.now() - last.current < 4000) return;
    let hit = false;
    try { hit = tick(acc, mids).events.length > 0; } catch { /* не мешаем торговле */ }
    if (hit) { last.current = Date.now(); refresh(); }
  }, [acc, mids, refresh]);
}
