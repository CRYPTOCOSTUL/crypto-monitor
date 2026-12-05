// useAuth — кто вошёл. Один запрос /auth/me на все компоненты страницы; меняется при входе и выходе.
//   useAuth() → { status: 'loading' | 'guest' | 'user', user, setUser, refresh, logout }
import { useCallback, useEffect, useState } from 'react';
import { AUTH_EVENT, authApi, getSession } from '../lib/authApi.js';

let shared = { token: null, user: null, p: null };
const USER_EVENT = 'cm-auth-user';

function load(force = false) {
  const token = getSession();
  if (!token) { shared = { token: '', user: null, p: Promise.resolve(null) }; return shared.p; }
  if (!force && shared.token === token && shared.p) return shared.p;
  shared = { token, user: null, p: null };
  shared.p = authApi.me().then((u) => { if (shared.token === token) shared.user = u; return u; }).catch((e) => {
    // нет связи — не выкидываем из профиля, попробуем позже
    if (e.status !== 401) { shared.p = null; throw e; }
    return null;
  });
  return shared.p;
}

export function useAuth() {
  const initial = getSession() ? (shared.token === getSession() && shared.user ? 'user' : 'loading') : 'guest';
  const [state, setState] = useState({ status: initial, user: initial === 'user' ? shared.user : null, error: null });

  const sync = useCallback((force) => {
    if (!getSession()) { setState({ status: 'guest', user: null, error: null }); return; }
    load(force).then(
      (u) => setState(u ? { status: 'user', user: u, error: null } : { status: 'guest', user: null, error: null }),
      (e) => setState((s) => ({ ...s, status: s.user ? 'user' : 'loading', error: e.message })),
    );
  }, []);

  useEffect(() => {
    sync(false);
    const onAuth = () => sync(true);
    const onUser = () => { if (shared.user) setState({ status: 'user', user: shared.user, error: null }); };
    window.addEventListener(AUTH_EVENT, onAuth);
    window.addEventListener(USER_EVENT, onUser);
    return () => { window.removeEventListener(AUTH_EVENT, onAuth); window.removeEventListener(USER_EVENT, onUser); };
  }, [sync]);

  // Профиль изменился (имя, кошельки, способы входа) — обновляем у всех
  const setUser = useCallback((u) => {
    if (!u) return;
    shared.user = u;
    shared.token = getSession();
    shared.p = Promise.resolve(u);
    window.dispatchEvent(new Event(USER_EVENT));
  }, []);

  const logout = useCallback(() => authApi.logout(), []);
  return { ...state, setUser, refresh: () => sync(true), logout };
}
