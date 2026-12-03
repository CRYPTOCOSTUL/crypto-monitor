// history.ts — история риска токена: одна точка в сутки (оценка и светофор), хранится 30 дней.
// Ключ в KV: hist:<сеть>:<адрес> → [{ d: 'YYYY-MM-DD', l: уровень, s: оценка }, …] (старые первыми)
import type { KvLike } from './env';
import type { Chain } from './types';

export interface HistPoint { d: string; l: string; s: number }
export const HIST_DAYS = 30;
const TTL = 40 * 24 * 3600;

export const histKey = (chain: Chain, address: string) =>
  `hist:${chain}:${chain === 'sol' ? address : address.toLowerCase()}`;
export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export async function readHistory(kv: KvLike, chain: Chain, address: string): Promise<HistPoint[]> {
  try {
    const raw = await kv.get(histKey(chain, address));
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

// Записывает точку за сегодня. Лишние записи в KV не делаем: если за сегодня уже есть точка
// с тем же уровнем, ничего не меняем. Неизвестный результат не записываем.
export async function recordHistory(
  kv: KvLike, chain: Chain, address: string, level: string, score: number, now = Date.now(),
): Promise<void> {
  if (level === 'unknown') return;
  try {
    const list = await readHistory(kv, chain, address);
    const day = dayOf(now);
    const last = list[list.length - 1];
    if (last && last.d === day && last.l === level) return;
    const next = last && last.d === day ? [...list.slice(0, -1), { d: day, l: level, s: score }] : [...list, { d: day, l: level, s: score }];
    await kv.put(histKey(chain, address), JSON.stringify(next.slice(-HIST_DAYS)), { expirationTtl: TTL });
  } catch { /* история не должна ломать проверку */ }
}

// Короткий вывод: когда уровень менялся в последний раз
export function lastChange(points: HistPoint[]): { from: string; to: string; since: string } | null {
  for (let i = points.length - 1; i > 0; i--) {
    if (points[i].l !== points[i - 1].l) return { from: points[i - 1].l, to: points[i].l, since: points[i].d };
  }
  return null;
}
