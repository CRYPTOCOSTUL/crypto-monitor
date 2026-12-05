// demoApi.js — демо-счета на сервере (воркер, Durable Object). Браузер хранит только секретный ключ:
// по нему сервер узнаёт владельца. Тот же ключ на другом устройстве открывает те же счета.
// Вошедший в профиль ходит с ключом сессии: счета принадлежат профилю и открываются на любом устройстве после входа.
import { API_URL } from './config.js';
import { getSession, setSession } from './authApi.js';

const KEY = 'cm_demo_key';
export const KEY_RE = /^[A-Za-z0-9_-]{24,64}$/;

function genKey() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function getKey() {
  let k = null;
  try { k = localStorage.getItem(KEY); } catch { /* приватный режим */ }
  if (!k || !KEY_RE.test(k)) {
    k = genKey();
    try { localStorage.setItem(KEY, k); } catch { /* ключ проживёт до закрытия вкладки */ }
  }
  return k;
}
export function setKey(k) {
  const v = String(k || '').trim();
  if (!KEY_RE.test(v)) throw new Error('Ключ — 24–64 символа: латиница, цифры, «-» и «_»');
  localStorage.setItem(KEY, v);
  return v;
}

async function call(path, body) {
  if (!API_URL) throw new Error('Сервер демо-торговли не настроен');
  const session = getSession();
  const init = { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${session || getKey()}` } };
  if (body) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(`${API_URL}/demo/${path}`, init); } catch { throw new Error('Нет связи с сервером демо-торговли'); }
  let data = null;
  try { data = await r.json(); } catch { /* не JSON */ }
  if (!r.ok) {
    if (session && data?.error === 'session_expired') setSession('');
    throw new Error(data?.message || `Ошибка сервера (HTTP ${r.status})`);
  }
  return data;
}

export const demoApi = {
  state: () => call('state'),
  create: (settings) => call('create', { settings }),
  import: (accounts) => call('import', { accounts }),
  settings: (id, patch) => call('settings', { id, patch }),
  reset: (id) => call('reset', { id }),
  remove: (id) => call('remove', { id }),
  open: (id, order) => call('open', { id, order }),
  // px / pxs — цена, которую человек видит на экране: сервер закроет по ней, если она была на рынке
  close: (id, posId, px) => call('close', { id, posId, px }),
  closeAll: (id, pxs) => call('closeAll', { id, pxs }),
  stops: (id, posId, sl, tp) => call('stops', { id, posId, sl, tp }),
  place: (id, order) => call('place', { id, order }),
  cancel: (id, orderId) => call('cancel', { id, orderId }),
  leaderboard: () => call('leaderboard'),
};

// ---------- новости ----------
export async function fetchNews() {
  if (!API_URL) throw new Error('Сервер не настроен');
  const r = await fetch(`${API_URL}/news`);
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.message || `HTTP ${r.status}`);
  return d;
}

// Новости про монету: ищем её названия в заголовке (слева не должно быть другой буквы)
const NAMES = {
  BTC: 'биткоин|биткойн|bitcoin|btc', ETH: 'эфир|ethereum|eth(?!\\p{L})|ether', SOL: 'solana|солан|sol(?!\\p{L})',
  BNB: 'bnb|binance|бинанс', XRP: 'xrp|ripple|рипл', DOGE: 'doge|догикоин|дожкоин', ADA: 'cardano|кардано|ada(?!\\p{L})',
  TRX: 'tron(?!\\p{L})|трон(?!\\p{L})|trx', TON: 'toncoin|тонкоин|ton(?!\\p{L})|telegram|телеграм', AVAX: 'avalanche|avax|аваланч',
  LINK: 'chainlink|чейнлинк', DOT: 'polkadot|полкадот', LTC: 'litecoin|лайткоин|ltc', SUI: 'sui(?!\\p{L})',
};
export function newsAbout(sym, title) {
  const alt = NAMES[sym];
  return !!alt && new RegExp(`(?<!\\p{L})(${alt})`, 'iu').test(title);
}
