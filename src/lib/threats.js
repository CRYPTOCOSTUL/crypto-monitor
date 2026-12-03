// threats.js — проверка кошелька и сайта через воркер (GoPlus + запасные списки фишинга).
import { API_URL } from './config.js';
import { ApiError } from './api.js';
import { addressKind, isSpecialAddress } from './chains.js';

// Определяет, что ввёл пользователь: адрес кошелька, ссылку на сайт или непонятно что.
// → { type: 'wallet', value } | { type: 'site', value } | null
export function classifyInput(text) {
  const t = (text || '').trim();
  if (!t || /\s/.test(t) || t.length > 500) return null;
  if (addressKind(t) && !isSpecialAddress(t)) return { type: 'wallet', value: t };
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?([^/?#:]+)(?::\d+)?(?:[/?#]|$)/i.exec(t);
  if (!m || (m[1] && !/^https?$/i.test(m[1]))) return null;
  // домен вида name.tld: последняя часть с буквами (так отсеиваются «0x123» и числа вроде 1.2.3.4)
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(m[2]) || !/[a-z]/i.test(m[2].split('.').pop())) return null;
  return { type: 'site', value: t };
}

export async function get(path, params, { signal, baseUrl = API_URL } = {}) {
  if (!baseUrl) throw new ApiError('unreachable', 'Адрес сервиса проверки не настроен.');
  let res;
  try {
    res = await fetch(`${baseUrl}${path}?${new URLSearchParams(params)}`, { signal });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new ApiError('unreachable', 'Сервис проверки сейчас недоступен. Проверьте интернет или попробуйте позже.');
  }
  if (res.ok) return res.json();
  let body = null;
  try { body = await res.json(); } catch { /* не JSON */ }
  if (res.status === 429) throw new ApiError('rate_limited', 'Слишком много запросов. Подождите минуту и попробуйте снова.');
  if (res.status === 400) throw new ApiError('bad_request', (body && body.message) || 'Проверьте, что вставлено.');
  if (res.status === 502) throw new ApiError('server', 'Источник данных сейчас не отвечает. Попробуйте чуть позже.');
  throw new ApiError('server', 'Сервис проверки работает с перебоями. Попробуйте позже.');
}

export const checkWallet = (address, opts) => get('/wallet', { address }, opts);
export const checkSite = (url, opts) => get('/site', { url }, opts);
