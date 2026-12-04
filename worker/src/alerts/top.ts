// top.ts — рейтинг недели: самые проверяемые токены и «скам недели».
import type { Chain, CheckResponse, Level } from '../types';
import { chainName, shortAddr, siteLink } from './text';

export interface TopEntry { c: Chain; a: string; n: number; l: Level; s: number }
export type TopMap = Record<string, TopEntry>;

export const MAX_ENTRIES = 300;   // сколько токенов храним за неделю
export const SHOW = 5;            // сколько показываем в рейтинге
const DAY = 86400_000;

const key = (c: Chain, a: string) => `${c}:${c === 'sol' ? a : a.toLowerCase()}`;

// Начало недели (понедельник, UTC) в виде 2026-11-30
export function weekStart(now: number): string {
  const d = new Date(now);
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back)).toISOString().slice(0, 10);
}
export const prevWeekStart = (now: number) => weekStart(now - 7 * DAY);

const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
export function weekLabel(start: string): string {
  const a = new Date(`${start}T00:00:00Z`), b = new Date(a.getTime() + 6 * DAY);
  const f = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return `${f(a)} – ${f(b)}`;
}

// Добавляет одну проверку в таблицу недели (меняет map на месте)
export function recordInto(map: TopMap, r: Pick<CheckResponse, 'chain' | 'address' | 'level' | 'score'>): void {
  if (r.level === 'unknown') return;
  const k = key(r.chain, r.address);
  const e = map[k];
  if (e) { e.n++; e.l = r.level; e.s = r.score; return; }
  const ks = Object.keys(map);
  if (ks.length >= MAX_ENTRIES) {
    // таблица полна: вытесняем самый «редкий» токен (n = 1 или минимальный)
    let worst = ks[0];
    for (const x of ks) if (map[x].n < map[worst].n) worst = x;
    delete map[worst];
  }
  map[k] = { c: r.chain, a: r.address, n: 1, l: r.level, s: r.score };
}

export function sortedTop(map: TopMap): TopEntry[] {
  return Object.values(map).sort((x, y) => y.n - x.n || y.s - x.s);
}

// Скам недели: среди токенов с высоким риском самый проверяемый (при равенстве — с большей оценкой)
export function pickScam(entries: TopEntry[]): TopEntry | null {
  const bad = entries.filter((e) => e.l === 'high');
  return bad.length ? bad.sort((x, y) => y.n - x.n || y.s - x.s)[0] : null;
}

const DOT: Record<string, string> = { low: '🟢', medium: '🟡', high: '🔴' };
const times = (n: number) => {
  const m10 = n % 10, m100 = n % 100;
  const w = m10 === 1 && m100 !== 11 ? 'проверка' : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'проверки' : 'проверок';
  return `${n} ${w}`;
};

export function topMessage(map: TopMap, title: string, siteUrl?: string): string | null {
  const all = sortedTop(map);
  if (!all.length) return null;
  const out: string[] = [`📊 ${title}`, ''];
  all.slice(0, SHOW).forEach((e, i) => out.push(`${i + 1}. ${DOT[e.l] ?? '⚪'} ${shortAddr(e.a)} · ${chainName(e.c)} — ${times(e.n)}`));
  const scam = pickScam(all);
  out.push('');
  if (scam) {
    out.push(`🚨 Скам недели: ${shortAddr(scam.a)} · ${chainName(scam.c)}`, `Оценка риска ${scam.s} из 100, проверили ${times(scam.n)}.`);
    const link = siteLink(siteUrl, scam.c, scam.a);
    if (link) out.push(link);
  } else {
    out.push('🚨 Скама среди проверенных токенов на этой неделе не нашлось.');
  }
  out.push('', 'Проверить свой токен: просто пришлите адрес боту.');
  return out.join('\n');
}
