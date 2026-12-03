// extra.js — запросы к воркеру для страниц «Рейтинг», «Что если» и счётчика жалоб.
import { API_URL } from './config.js';
import { get } from './threats.js';

export const getTop = (opts) => get('/top', {}, opts);
export const getWhatIf = (chain, address, amount, opts) => get('/whatif', { chain, address, amount: String(amount) }, opts);

// Сколько пользователей пожаловалось на токен. Любая ошибка = 0: счётчик не должен ломать результат проверки.
export async function getReportCount(chain, address, opts = {}) {
  if (!(opts.baseUrl ?? API_URL)) return 0;
  try {
    const r = await get('/reports', { chain, address }, opts);
    return Number(r && r.count) || 0;
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    return 0;
  }
}

// История риска токена: [{ d: 'YYYY-MM-DD', l: уровень, s: оценка }], старые первыми. Ошибка = пустой список.
export async function getHistory(chain, address, opts = {}) {
  if (!(opts.baseUrl ?? API_URL)) return [];
  try {
    const r = await get('/history', { chain, address }, opts);
    return Array.isArray(r && r.points) ? r.points : [];
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    return [];
  }
}
