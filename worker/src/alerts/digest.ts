// digest.ts — сводка по списку слежения раз в день или в неделю: что ухудшилось, что улучшилось.
import type { PortfolioItem } from './link';
import { localHour, type Settings } from './settings';
import { chainName, shortAddr } from './text';

export const DIGEST_HOUR = 9;          // во сколько присылать, по местному времени чата
export const SCORE_STEP = 10;          // на сколько баллов должна измениться оценка, чтобы это считалось заметным

export interface DigestBase { at: string; tokens: Record<string, { level: string; score: number | null }> }

const key = (i: { chain: string; address: string }) => `${i.chain}:${i.chain === 'sol' ? i.address : i.address.toLowerCase()}`;
const RANK: Record<string, number> = { low: 0, medium: 1, high: 2 };
const DOT: Record<string, string> = { low: '🟢', medium: '🟡', high: '🔴', unknown: '⚪' };
const WORD: Record<string, string> = { low: 'низкий', medium: 'средний', high: 'высокий', unknown: 'нет данных' };

// Местная дата чата в виде 2026-12-03
export function localDate(tz: number, now: number): string {
  return new Date(now + tz * 3600_000).toISOString().slice(0, 10);
}
const dayNumber = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400_000);

// Пора ли слать сводку: после DIGEST_HOUR и прошло достаточно дней с прошлой
export function digestDue(s: Settings, lastDate: string | null, now: number): boolean {
  if (s.digest === 'off') return false;
  if (localHour(s.tz, now) < DIGEST_HOUR) return false;
  if (!lastDate) return true;
  return dayNumber(localDate(s.tz, now)) - dayNumber(lastDate) >= (s.digest === 'weekly' ? 7 : 1);
}

export function snapshotBase(items: PortfolioItem[], date: string): DigestBase {
  const tokens: DigestBase['tokens'] = {};
  for (const i of items) tokens[key(i)] = { level: i.level, score: i.score };
  return { at: date, tokens };
}

export interface DigestParts { worse: string[]; better: string[]; same: number; counts: Record<string, number>; total: number; newTokens: number }

export function compareDigest(items: PortfolioItem[], base: DigestBase | null): DigestParts {
  const parts: DigestParts = { worse: [], better: [], same: 0, counts: { low: 0, medium: 0, high: 0, unknown: 0 }, total: items.length, newTokens: 0 };
  for (const i of items) {
    parts.counts[i.level] = (parts.counts[i.level] ?? 0) + 1;
    const prev = base?.tokens[key(i)];
    if (!prev) { parts.newTokens++; continue; }
    const name = `${DOT[i.level]} ${shortAddr(i.address)} (${chainName(i.chain as any)})`;
    const pr = RANK[prev.level], nr = RANK[i.level];
    const line = `${name}: ${WORD[prev.level] ?? prev.level} → ${WORD[i.level]}${i.score !== null && prev.score !== null ? ` (оценка ${prev.score} → ${i.score})` : ''}`;
    const diff = i.score !== null && prev.score !== null ? i.score - prev.score : 0;
    if ((pr !== undefined && nr !== undefined && nr > pr) || (nr === pr && diff >= SCORE_STEP)) parts.worse.push(line);
    else if ((pr !== undefined && nr !== undefined && nr < pr) || (nr === pr && diff <= -SCORE_STEP)) parts.better.push(line);
    else parts.same++;
  }
  return parts;
}

const plural = (n: number, one: string, few: string, many: string) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};

export function digestMessage(items: PortfolioItem[], base: DigestBase | null, period: 'daily' | 'weekly'): string {
  const p = compareDigest(items, base);
  const title = period === 'weekly' ? '📊 Дайджест за неделю' : '📊 Дайджест за день';
  const now = `Сейчас: ${[['low', '🟢'], ['medium', '🟡'], ['high', '🔴'], ['unknown', '⚪']]
    .filter(([k]) => p.counts[k]).map(([k, e]) => `${e} ${p.counts[k]}`).join(' · ')}`;
  const head = `Вы следите за ${p.total} ${plural(p.total, 'токеном', 'токенами', 'токенами')}.`;
  if (!base) return [title, '', head, now, '', 'Это первая сводка. Изменения покажу в следующей.'].join('\n');
  const summary = [
    p.worse.length ? `${p.worse.length} ${plural(p.worse.length, 'стал', 'стали', 'стало')} хуже` : '',
    p.better.length ? `${p.better.length} ${plural(p.better.length, 'стал', 'стали', 'стало')} лучше` : '',
    p.same ? `${p.same} без изменений` : '',
    p.newTokens ? `${p.newTokens} новых в списке` : '',
  ].filter(Boolean).join(', ');
  const out = [title, '', head, summary || 'Изменений нет.', ''];
  if (p.worse.length) out.push('Хуже:', ...p.worse.map((l) => `• ${l}`), '');
  if (p.better.length) out.push('Лучше:', ...p.better.map((l) => `• ${l}`), '');
  out.push(now);
  return out.join('\n').trim();
}
