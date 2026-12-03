// portfolio.js — привязка сайта к Telegram-боту и загрузка списка слежения («Мои токены»).
// Ключ привязки хранится только в этом браузере; его можно отозвать кнопкой «Отвязать».
import { API_URL } from './config.js';

const KEY = 'check.portfolioToken';

export function getToken() {
  try { return localStorage.getItem(KEY) || ''; } catch { return ''; }
}
export function saveToken(token) {
  try { localStorage.setItem(KEY, token); } catch { /* хранилище недоступно: привязка будет до закрытия вкладки */ }
}
export function clearToken() {
  try { localStorage.removeItem(KEY); } catch { /* ничего */ }
}

export class PortfolioError extends Error {
  // kind: 'bad_code' | 'unauthorized' | 'rate_limited' | 'unreachable' | 'server'
  constructor(kind, message) { super(message); this.name = 'PortfolioError'; this.kind = kind; }
}

async function call(path, { method = 'GET', token, body, baseUrl = API_URL } = {}) {
  if (!baseUrl) throw new PortfolioError('unreachable', 'Адрес сервиса не настроен.');
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res;
  try {
    res = await fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new PortfolioError('unreachable', 'Сервис сейчас недоступен. Проверьте интернет или попробуйте позже.');
  }
  if (res.ok) return res.json();
  let err = null;
  try { err = await res.json(); } catch { /* не JSON */ }
  if (res.status === 429) throw new PortfolioError('rate_limited', 'Слишком много попыток. Подождите минуту.');
  if (res.status === 401) throw new PortfolioError('unauthorized', (err && err.message) || 'Привязка устарела. Привяжите сайт заново.');
  if (res.status === 400 && err && err.error === 'bad_code') throw new PortfolioError('bad_code', err.message || 'Код неверный или устарел.');
  throw new PortfolioError('server', 'Сервис работает с перебоями. Попробуйте позже.');
}

export async function linkWithCode(code, opts) {
  const r = await call('/portfolio/link', { ...opts, method: 'POST', body: { code } });
  saveToken(r.token);
  return r.token;
}

export async function fetchPortfolio(token, opts) {
  const r = await call('/portfolio', { ...opts, token });
  return Array.isArray(r.items) ? r.items : [];
}

export async function unlink(token, opts) {
  try { await call('/portfolio/unlink', { ...opts, method: 'POST', token }); } catch { /* всё равно забываем ключ у себя */ }
  clearToken();
}
