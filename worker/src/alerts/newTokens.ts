// newTokens.ts — оповещения о свежих токенах с высоким риском: чтобы знать, что обходить стороной.
// Источник: свежие пулы GeckoTerminal. Это выборка самых заметных новых запусков, а не все запуски подряд.
import type { Chain, CheckResponse } from '../types';
import type { NewPool } from '../sources/gecko';
import type { AlertStore } from './store';
import { chainName, shortAddr, siteLink } from './text';

export const SCAN_CHAINS: Chain[][] = [['bsc', 'eth'], ['base', 'sol']];   // по паре сетей за запуск, чередуются
export const MIN_LIQUIDITY_USD = 3000;      // пулы без денег — это мусор, их не проверяем
export const MAX_AGE_MS = 6 * 3600_000;     // «свежий» — не старше 6 часов
export const MAX_CHECKS_PER_RUN = 2;        // защита квоты GoPlus и лимита запросов воркера
export const MAX_ALERTS_PER_DAY = 3;
export const MAX_PRO_ALERTS_PER_DAY = 20;
export const MAX_RADAR_PER_DAY = 4;        // сколько «скам-радаров» в сутки уходит в публичный канал
const SEEN_TTL = 3 * 86400;

export const chainsForSlot = (now: number): Chain[] => SCAN_CHAINS[Math.floor(now / (30 * 60_000)) % SCAN_CHAINS.length];

const seenKey = (c: Chain, a: string) => `newseen:${c}:${c === 'sol' ? a : a.toLowerCase()}`;

export function pickCandidates(pools: NewPool[], now: number, seen: Set<string>): NewPool[] {
  const unique = new Map<string, NewPool>();   // один токен может быть в нескольких пулах: берём самый ликвидный
  for (const p of pools) {
    const k = seenKey(p.chain, p.address);
    if (seen.has(k) || p.liquidityUsd < MIN_LIQUIDITY_USD || now - p.createdAt > MAX_AGE_MS || now < p.createdAt - 60_000) continue;
    const prev = unique.get(k);
    if (!prev || p.liquidityUsd > prev.liquidityUsd) unique.set(k, p);
  }
  return [...unique.values()].sort((a, b) => b.liquidityUsd - a.liquidityUsd);
}

const money = (v: number) => '$' + Math.round(v).toLocaleString('en-US');
function ageText(ms: number): string {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 90 ? `${m} мин` : `${Math.round(m / 60)} ч`;
}

export function newTokenMessage(pool: NewPool, r: CheckResponse, now: number, siteUrl?: string): string {
  const bad = r.flags.filter((f) => f.severity === 'critical' || f.severity === 'serious').slice(0, 3);
  const link = siteLink(siteUrl, pool.chain, pool.address);
  return [
    `🆕🔴 Свежий токен с высоким риском${pool.name ? `: ${pool.name}` : ''}`,
    `${shortAddr(pool.address)} · ${chainName(pool.chain)} · вышел ${ageText(now - pool.createdAt)} назад · пул ${money(pool.liquidityUsd)}`,
    '',
    ...(bad.length ? bad.map((f) => `• ${f.title}`) : [`• Оценка риска ${r.score} из 100`]),
    '',
    'Обходите стороной.',
    link ? `Подробности: ${link}` : '',
    'Автоматическая проверка, а не гарантия.',
  ].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n').trim();
}

export interface ScanDeps {
  store: AlertStore;
  now: number;
  pools: (chain: Chain) => Promise<NewPool[]>;
  check: (chain: Chain, address: string) => Promise<CheckResponse>;
  deliver: (chatId: string, text: string) => Promise<'ok' | 'blocked' | 'fail' | 'skipped'>;
  siteUrl?: string;
  channel?: (text: string) => Promise<'ok' | 'blocked' | 'fail' | 'skipped'>; // публичный канал («скам-радар»)
  isPro?: (chatId: string) => Promise<boolean>;                               // у Pro-пользователей лимит оповещений выше
  botLink?: string;                                                         // https://t.me/<бот> для подписи в канале
}

// Возвращает, сколько токенов проверили и сколько сообщений отправили
export async function scanNewTokens(d: ScanDeps): Promise<{ checked: number; sent: number }> {
  const chats = await d.store.listNewTokenChats();
  if (!chats.length && !d.channel) return { checked: 0, sent: 0 };

  // Свежие пулы выбранных сетей (сбой одной сети не мешает другой)
  const all: NewPool[] = [];
  for (const chain of chainsForSlot(d.now)) {
    try { all.push(...(await d.pools(chain))); }
    catch (e) { console.warn(`[new-tokens] ${chain}: ${e instanceof Error ? e.message : String(e)}`); }
  }
  const seen = new Set<string>();
  for (const p of all) if (await d.store.getTemp(seenKey(p.chain, p.address))) seen.add(seenKey(p.chain, p.address));

  let checked = 0, sent = 0;
  for (const pool of pickCandidates(all, d.now, seen).slice(0, MAX_CHECKS_PER_RUN)) {
    let r: CheckResponse;
    try { r = await d.check(pool.chain, pool.address); } catch { continue; }   // не запомнили — проверим в следующий раз
    checked++;
    await d.store.setTemp(seenKey(pool.chain, pool.address), '1', SEEN_TTL);
    if (r.level !== 'high') continue;

    const text = newTokenMessage(pool, r, d.now, d.siteUrl);
    const day = new Date(d.now).toISOString().slice(0, 10);
    if (d.channel) {
      const capKey = `radarcnt:${day}`;
      const used = Number(await d.store.getTemp(capKey)) || 0;
      if (used < MAX_RADAR_PER_DAY) {
        const post = text + (d.botLink ? `\n\nПроверить любой токен: ${d.botLink}` : '');
        if ((await d.channel(`📡 Скам-радар\n\n${post}`)) === 'ok') { sent++; await d.store.setTemp(capKey, String(used + 1), 86400); }
      }
    }
    for (const chatId of chats) {
      const capKey = `newcnt:${chatId}:${day}`;
      const used = Number(await d.store.getTemp(capKey)) || 0;
      const cap = d.isPro && (await d.isPro(chatId)) ? MAX_PRO_ALERTS_PER_DAY : MAX_ALERTS_PER_DAY;
      if (used >= cap) continue;
      const res = await d.deliver(chatId, text);
      if (res === 'ok') { sent++; await d.store.setTemp(capKey, String(used + 1), 86400); }
    }
  }
  return { checked, sent };
}
