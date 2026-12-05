// demo/api.ts — адреса демо-торговли для сайта.
//   GET  /demo/state                     — счета владельца (Authorization: Bearer <ключ>)
//   POST /demo/<действие> { id, ... }    — create, import, settings, reset, remove, open, close, closeAll, stops, place, cancel
//     open: order.px, close: px, closeAll: pxs { BTC: цена } — цена с экрана (сервер проверяет, была ли она на рынке)
//   GET  /demo/leaderboard               — рейтинг недели (ключ необязателен: с ним помечаем свои строки)
// Ключ — случайная строка, которую создаёт браузер; на сервере хранится только её SHA-256.
// Вошедший в профиль приходит с ключом сессии (s_…): владелец счетов — сам пользователь, на любом устройстве.
import { callDemo, type DemoOp } from './hub';
import type { DoNamespaceLike } from '../counters';

const KEY_RE = /^[A-Za-z0-9_-]{24,64}$/;

export async function ownerOf(key: string): Promise<string | null> {
  if (!KEY_RE.test(key)) return null;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`demo:${key}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Тело POST → аргументы операции хаба после владельца
function argsFor(op: string, b: Record<string, any>): unknown[] | null {
  switch (op) {
    case 'create': return [b.settings ?? {}];
    case 'import': return [Array.isArray(b.accounts) ? b.accounts : []];
    case 'settings': return [String(b.id ?? ''), b.patch ?? {}];
    case 'reset': case 'remove': return [String(b.id ?? '')];
    case 'closeAll': return [String(b.id ?? ''), b.pxs && typeof b.pxs === 'object' ? b.pxs : {}];
    case 'open': case 'place': return [String(b.id ?? ''), b.order ?? {}];
    case 'close': return [String(b.id ?? ''), String(b.posId ?? ''), b.px ?? null];
    case 'stops': return [String(b.id ?? ''), String(b.posId ?? ''), b.sl ?? '', b.tp ?? ''];
    case 'cancel': return [String(b.id ?? ''), String(b.orderId ?? '')];
    default: return null;
  }
}

// Владелец счетов пользователя профиля
export async function userOwner(uid: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`user:${uid}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function handleDemo(
  request: Request, path: string, ns: DoNamespaceLike, key: string,
  resolveUser: (token: string) => Promise<string | null> = async () => null,
): Promise<{ status: number; body: unknown }> {
  const op = path.replace(/^\/demo\/?/, '') || 'state';
  let owner: string | null = null;
  if (key.startsWith('s_')) {
    const uid = await resolveUser(key);
    if (!uid) return { status: 401, body: { error: 'session_expired', message: 'Сессия закончилась. Войдите в профиль снова.' } };
    owner = await userOwner(uid);
  } else if (key) owner = await ownerOf(key);
  if (op === 'leaderboard' && request.method === 'GET') return callDemo(ns, 'leaderboard', [owner]);
  if (!owner) return { status: 401, body: { error: 'unauthorized', message: 'Нет ключа демо-счёта. Обновите страницу.' } };
  if (op === 'state' && request.method === 'GET') return callDemo(ns, 'state', [owner]);
  if (request.method !== 'POST') return { status: 405, body: { error: 'method_not_allowed', message: 'Нужен POST.' } };
  let body: Record<string, any> = {};
  try { body = (await request.json()) as Record<string, any>; } catch { /* пустое тело */ }
  const args = argsFor(op, body && typeof body === 'object' ? body : {});
  if (!args) return { status: 404, body: { error: 'not_found', message: 'Такого действия нет.' } };
  return callDemo(ns, op as DemoOp, [owner, ...args]);
}
