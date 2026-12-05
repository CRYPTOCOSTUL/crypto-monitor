// useDemo — демо-счета с сервера и котировки для них.
//   useDemo({ poll }) → { status, error, accounts, active, setActive, act, refresh, notes, dismiss }
//     Счета живут на сервере: стопы и заявки срабатывают, даже когда сайт закрыт.
//     act(fn) — действие (fn получает demoApi, возвращает промис состояния). Ошибку пробрасывает вызвавшему.
//     Счета из прошлой версии (localStorage) один раз переносятся на сервер.
//     notes — события, которых человек ещё не видел (сработал стоп, исполнилась заявка).
//   useLivePrices(syms, focus) → { prices: { BTC: { price, open } }, mids: { BTC: число }, src, error, updatedAt, live }
//     live — цены идут живым потоком (WebSocket), иначе опрос раз в 3 секунды
//   useTriggerWatch(acc, mids, refresh) — если по живой цене сработал бы стоп или заявка, сразу спрашивает сервер.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchTickers } from '../lib/livePrices.js';
import { openStream } from '../lib/liveStream.js';
import { tick } from '../lib/demoTrading.js';
import { demoApi } from '../lib/demoApi.js';
import { AUTH_EVENT } from '../lib/authApi.js';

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
    if (!poll) {
      const onAuth0 = () => refresh();
      window.addEventListener(AUTH_EVENT, onAuth0);
      return () => { alive.current = false; window.removeEventListener(AUTH_EVENT, onAuth0); };
    }
    const id = setInterval(() => { if (!document.hidden) refresh(); }, poll);
    const onVis = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', onVis);
    // вошли или вышли — счета теперь другого владельца
    const onAuth = () => { const go = () => (busy.current ? setTimeout(go, 200) : refresh()); go(); };
    window.addEventListener(AUTH_EVENT, onAuth);
    return () => { alive.current = false; clearInterval(id); document.removeEventListener('visibilitychange', onVis); window.removeEventListener(AUTH_EVENT, onAuth); };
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

const REFRESH_MS = 3000;   // опрос, когда живого потока нет
const FLUSH_MS = 200;      // как часто перерисовываем живые цены
const WS_STALE = 4000;     // поток молчит дольше — подстраховываемся опросом

// Цены: снимок по REST сразу, дальше живой поток Binance (WebSocket). Пока поток молчит — опрос раз в 3 секунды.
// focus — монета на экране: её цена приходит с каждой сделкой на бирже.
export function useLivePrices(syms, focus = null) {
  const key = syms.join(',');
  const [state, setState] = useState({ prices: {}, src: '', error: null, updatedAt: null, live: false });

  useEffect(() => {
    const list = key.split(',').filter(Boolean);
    if (!list.length) return undefined;
    let ctl = null, timer = null, alive = true, stop = null, wsAt = 0, wsOpen = false;
    const pending = {};
    const hidden = () => typeof document !== 'undefined' && document.hidden;

    async function poll() {
      timer = null;
      const wsFresh = wsOpen && Date.now() - wsAt < WS_STALE;
      if (!hidden() && !wsFresh) {
        ctl = new AbortController();
        try {
          const { src, prices } = await fetchTickers(list, { signal: ctl.signal });
          // живой поток мог успеть прислать цену свежее — её не перетираем
          if (alive && !(wsOpen && Date.now() - wsAt < WS_STALE)) {
            setState((s) => ({ prices: { ...s.prices, ...prices }, src, error: null, updatedAt: Date.now(), live: false }));
          }
        } catch (e) {
          if (alive && !ctl.signal.aborted) setState((s) => ({ ...s, error: e.message || 'нет котировок' }));
        }
      }
      if (alive) timer = setTimeout(poll, REFRESH_MS);
    }

    let tradeAt = 0; // когда пришла последняя сделка по монете на экране
    function onPrice(p) {
      wsAt = Date.now();
      const cur = pending[p.sym] || {};
      if (p.kind === 'trade') tradeAt = wsAt;
      // у монеты на экране цену берём из сделок: мини-тикер раз в секунду может отставать
      const skipPrice = p.kind === 'mini' && p.sym === focus && wsAt - tradeAt < 3000;
      pending[p.sym] = {
        price: skipPrice ? cur.price : p.price,
        open: p.open ?? cur.open,
      };
    }
    const flush = setInterval(() => {
      const upd = Object.entries(pending).filter(([, v]) => v.price > 0 || v.open > 0);
      for (const k of Object.keys(pending)) delete pending[k];
      if (!upd.length || !alive) return;
      setState((st) => {
        const prices = { ...st.prices };
        for (const [s, v] of upd) {
          const price = v.price > 0 ? v.price : st.prices[s]?.price;
          if (!(price > 0)) continue;
          prices[s] = { price, open: v.open ?? st.prices[s]?.open ?? null };
        }
        return { prices, src: 'Binance', error: null, updatedAt: Date.now(), live: true };
      });
    }, FLUSH_MS);

    const startWs = () => {
      if (stop) return;
      stop = openStream({
        syms: list, focus, onPrice,
        onState: (st) => { wsOpen = st === 'open'; if (!wsOpen && alive) setState((s) => ({ ...s, live: false })); },
      });
    };
    const stopWs = () => { stop?.(); stop = null; wsOpen = false; };
    const onVis = () => { if (hidden()) stopWs(); else { startWs(); if (!timer) poll(); } };

    poll();
    if (!hidden()) startWs();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      ctl?.abort();
      clearTimeout(timer);
      clearInterval(flush);
      stopWs();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [key, focus]);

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
