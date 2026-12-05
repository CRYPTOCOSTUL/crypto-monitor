// authApi.js — вход и профиль на сервере (воркер, Durable Object AuthHub).
// Браузер хранит только ключ сессии (90 дней). С ним же открываются демо-счета профиля на любом устройстве.
import { API_URL } from './config.js';

const SESSION = 'cm_session';
const WALLETS = 'cm_wallets'; // кошельки гостя (без входа) — только в этом браузере
export const AUTH_EVENT = 'cm-auth';

export function getSession() {
  try { return localStorage.getItem(SESSION) || ''; } catch { return ''; }
}
export function setSession(token) {
  try { if (token) localStorage.setItem(SESSION, token); else localStorage.removeItem(SESSION); } catch { /* приватный режим */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(AUTH_EVENT));
}

export class AuthFail extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

async function call(path, body, { method } = {}) {
  if (!API_URL) throw new AuthFail(0, 'unreachable', 'Сервер не настроен');
  const headers = {};
  const s = getSession();
  if (s) headers.authorization = `Bearer ${s}`;
  const init = { method: method || (body ? 'POST' : 'GET'), headers };
  if (body) { headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(`${API_URL}/auth/${path}`, init); } catch { throw new AuthFail(0, 'unreachable', 'Нет связи с сервером. Проверьте интернет.'); }
  let data = null;
  try { data = await r.json(); } catch { /* не JSON */ }
  if (!r.ok) {
    if (r.status === 401 && s && data?.error === 'unauthorized') setSession('');
    throw new AuthFail(r.status, data?.error || 'server', data?.message || `Ошибка сервера (HTTP ${r.status})`);
  }
  return data;
}

// Ключ анонимных демо-счетов браузера: после входа они переходят в профиль
const demoKey = () => { try { return localStorage.getItem('cm_demo_key') || undefined; } catch { return undefined; } };

function signedIn(d) {
  if (d?.token) setSession(d.token);
  return d?.user ?? null;
}

let configP = null;
export const authApi = {
  config: () => (configP ||= call('config').catch((e) => { configP = null; throw e; })),
  me: () => call('me'),
  register: (email, password, name) => call('register', { email, password, name, demoKey: demoKey() }).then(signedIn),
  login: (email, password) => call('login', { email, password, demoKey: demoKey() }).then(signedIn),
  telegramStart: () => call('telegram', {}),
  telegramPoll: (code) => call('telegram/poll', { code, demoKey: demoKey() }),
  async logout() { try { await call('logout', {}); } catch { /* всё равно выходим */ } setSession(''); },
  profile: (patch) => call('profile', patch),
  password: (body) => call('password', body),
  unlink: (what) => call('unlink', { what }),
  addWallet: (w) => call('wallets/add', w),
  removeWallet: (id) => call('wallets/remove', { id }),
};

// ---------- кошельки гостя ----------
export function guestWallets() {
  try { const v = JSON.parse(localStorage.getItem(WALLETS) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
export function saveGuestWallets(list) {
  try { localStorage.setItem(WALLETS, JSON.stringify(list)); } catch { /* не страшно */ }
}

// ---------- балансы ----------
export async function fetchBalances(chain, address, { signal } = {}) {
  if (!API_URL) throw new Error('Сервер не настроен');
  let r;
  try { r = await fetch(`${API_URL}/balances?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}`, { signal }); } catch (e) {
    if (signal?.aborted) throw e;
    throw new Error('Нет связи с сервером');
  }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.message || `HTTP ${r.status}`);
  return d;
}
