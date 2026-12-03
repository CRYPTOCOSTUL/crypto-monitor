// api.js — запрос к воркеру проверки токенов.
import { API_URL } from './config.js';

export class ApiError extends Error {
  // kind: 'rate_limited' | 'bad_request' | 'unreachable' | 'server'
  constructor(kind, message) {
    super(message);
    this.name = 'ApiError';
    this.kind = kind;
  }
}

export async function checkToken(chain, address, { signal, baseUrl = API_URL } = {}) {
  if (!baseUrl) throw new ApiError('unreachable', 'Адрес сервиса проверки не настроен.');
  const url = `${baseUrl}/check?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(address)}`;

  let res;
  try {
    res = await fetch(url, { signal });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new ApiError('unreachable', 'Сервис проверки сейчас недоступен. Проверьте интернет или попробуйте позже.');
  }

  if (res.ok) return res.json();

  let body = null;
  try { body = await res.json(); } catch { /* ответ не JSON */ }
  if (res.status === 429) throw new ApiError('rate_limited', 'Слишком много запросов. Подождите минуту и попробуйте снова.');
  if (res.status === 400) throw new ApiError('bad_request', (body && body.message) || 'Проверьте адрес и сеть.');
  throw new ApiError('server', 'Сервис проверки работает с перебоями. Попробуйте позже.');
}

// Определяет сети, где торгуется EVM-токен: [{ chain, liquidityUsd }], самая ликвидная первая.
// При любой ошибке возвращает null — тогда пользователь выбирает сеть сам.
export async function detectChains(address, { signal, baseUrl = API_URL } = {}) {
  if (!baseUrl) return null;
  try {
    const res = await fetch(`${baseUrl}/detect?address=${encodeURIComponent(address)}`, { signal });
    if (!res.ok) return null;
    const body = await res.json();
    return Array.isArray(body.chains) ? body.chains : null;
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    return null;
  }
}
