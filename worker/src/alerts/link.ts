// link.ts — привязка сайта к Telegram-чату, чтобы на сайте показывать список слежения («Мои токены»).
// Как это работает:
//   1. В боте: /link → одноразовый код (8 знаков, 10 минут).
//   2. На сайте вводят код → получают длинный секретный ключ (сессия, 90 дней), который хранится в браузере.
//   3. Сайт приходит с этим ключом за списком токенов; ключ можно отозвать («Отвязать»).
import type { AlertStore } from './store';
import type { Level } from '../types';
import { tokenKey } from './store';

export const LINK_TTL_SEC = 10 * 60;
export const SESSION_TTL_SEC = 90 * 24 * 3600;
// Без похожих знаков (0/O, 1/I/L), чтобы код не путали при переписывании
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LEN = 8;

function randomInts(n: number): Uint8Array {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return a;
}

export const normalizeCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const prettyCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

export async function createLinkCode(store: AlertStore, chatId: string): Promise<string> {
  // Отбрасываем значения, дающие неравномерность выбора знака
  const limit = 256 - (256 % ALPHABET.length);
  let code = '';
  while (code.length < CODE_LEN) {
    for (const b of randomInts(16)) {
      if (b < limit && code.length < CODE_LEN) code += ALPHABET[b % ALPHABET.length];
    }
  }
  await store.setTemp(`link:${code}`, chatId, LINK_TTL_SEC);
  return code;
}

// Код одноразовый: после обмена он удаляется. Возвращает ключ сессии или null.
export async function redeemLinkCode(store: AlertStore, rawCode: string): Promise<string | null> {
  const code = normalizeCode(rawCode);
  if (code.length !== CODE_LEN) return null;
  const chatId = await store.getTemp(`link:${code}`);
  if (!chatId) return null;
  await store.delTemp(`link:${code}`);
  const token = [...randomInts(32)].map((b) => b.toString(16).padStart(2, '0')).join('');
  await store.setTemp(`sess:${token}`, chatId, SESSION_TTL_SEC);
  return token;
}

export const isTokenShape = (t: string) => /^[0-9a-f]{64}$/.test(t);

export async function sessionChat(store: AlertStore, token: string): Promise<string | null> {
  if (!isTokenShape(token)) return null;
  return store.getTemp(`sess:${token}`);
}

export async function endSession(store: AlertStore, token: string): Promise<void> {
  if (isTokenShape(token)) await store.delTemp(`sess:${token}`);
}

export interface PortfolioItem {
  chain: string;
  address: string;
  level: Level | 'unknown';
  score: number | null;
  checkedAt: string | null;
  bad: { id: string; title: string }[];
}

// Список слежения чата с последними сохранёнными оценками (новых проверок не делаем)
export async function portfolioFor(store: AlertStore, chatId: string): Promise<PortfolioItem[]> {
  const subs = await store.getSubs(chatId);
  return Promise.all(subs.map(async (s) => {
    const snap = await store.getSnap(s.chain, s.address);
    return {
      chain: s.chain, address: s.address,
      level: snap ? snap.level : 'unknown',
      score: snap ? snap.score : null,
      checkedAt: snap ? snap.checkedAt : null,
      bad: snap ? snap.bad : [],
    };
  }));
}
export { tokenKey };
