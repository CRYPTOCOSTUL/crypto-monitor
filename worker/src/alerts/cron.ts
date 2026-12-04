// cron.ts — перепроверка токенов по расписанию и рассылка оповещений.
import { runCheck } from '../check';
import type { Env } from '../env';
import type { Chain, CheckResponse } from '../types';
import { AlertStore, storeFor, tokenKey, type Sub } from './store';
import { SNAP_VERSION, confirmLiquidityDrop, diffSnapshots, isCriticalChange, isReliable, toSnapshot, type Snapshot } from './diff';
import { getBotName, sendMessage, type SendResult } from './telegram';
import { alertMessage } from './text';
import { inQuiet } from './settings';
import { digestDue, digestMessage, localDate, snapshotBase } from './digest';
import { prevWeekStart, topMessage, weekLabel } from './top';
import { portfolioFor } from './link';
import { scanNewTokens } from './newTokens';
import { geckoNewPools, type NewPool } from '../sources/gecko';

// На бесплатном тарифе у воркера лимит ~50 внешних запросов за запуск.
// Одна проверка тратит 3–5, поэтому за раз берём не больше 8 токенов (самые давно проверенные).
export const MAX_PER_RUN = 8;

// Как часто перепроверять токен в зависимости от риска: спокойные — реже, рискованные — чаще.
// Это экономит лимиты источников и квоту GoPlus. Запас 5 минут — на неточность расписания.
const MIN = 60_000;
export const RECHECK_AFTER: Record<string, number> = { low: 180 * MIN, medium: 60 * MIN, high: 30 * MIN, unknown: 30 * MIN };
export const SLACK = 5 * MIN;
export const ALERT_REPEAT_MS = 24 * 3600_000; // одно и то же оповещение не шлём чаще раза в сутки

export function isDue(snap: Snapshot | null, now: number): boolean {
  if (!snap || snap.v !== SNAP_VERSION) return true;
  const age = now - Date.parse(snap.checkedAt);
  return !(age < (RECHECK_AFTER[snap.level] ?? 30 * MIN) - SLACK);
}

export interface CronDeps {
  now?: number;              // только для тестов
  respectInterval?: boolean; // по умолчанию true; false — только для тестов
  store?: AlertStore;
  check?: (chain: Chain, address: string) => Promise<CheckResponse>;
  send?: (chatId: string, text: string) => Promise<SendResult>;
  pools?: (chain: Chain) => Promise<NewPool[]>;   // свежие пулы (для тестов)
}

export async function runAlerts(env: Env, deps: CronDeps = {}): Promise<{ checked: number; alerts: number }> {
  if (!env.ALERTS && !deps.store) return { checked: 0, alerts: 0 };
  const store = deps.store ?? storeFor(env);
  const check = deps.check ?? ((c, a) => runCheck(c, a, env));
  const send = deps.send ?? ((id, t) => sendMessage(env.TELEGRAM_BOT_TOKEN ?? '', id, t));

  // Кто за чем следит
  const tokens = new Map<string, { sub: Sub; chats: string[] }>();
  const nowMs = deps.now ?? Date.now();
  const pro = new Set(await store.listProChats(nowMs));
  const chats = await store.listChats();
  await store.preloadRefCounts(chats);
  for (const chatId of chats) {
    // Если подписка Pro закончилась, следим только за токенами в пределах обычного лимита
    const limit = await store.subLimit(chatId, nowMs);
    for (const s of (await store.getSubs(chatId)).slice(0, limit)) {
      const k = tokenKey(s.chain, s.address);
      const e = tokens.get(k);
      if (e) e.chats.push(chatId); else tokens.set(k, { sub: s, chats: [chatId] });
    }
  }

  // Сначала те, что проверялись давно (или ещё ни разу)
  const withSnap: { key: string; sub: Sub; chats: string[]; snap: Snapshot | null }[] = [];
  for (const [key, v] of tokens) withSnap.push({ key, ...v, snap: await store.getSnap(v.sub.chain, v.sub.address) });
  // Токены Pro-пользователей проверяются первыми, внутри группы — те, что проверялись давно
  const isProTok = (t: { chats: string[] }) => (t.chats.some((c) => pro.has(c)) ? 0 : 1);
  withSnap.sort((a, b) => isProTok(a) - isProTok(b) || (a.snap ? Date.parse(a.snap.checkedAt) : 0) - (b.snap ? Date.parse(b.snap.checkedAt) : 0));

  const now = deps.now ?? Date.now();
  const due = deps.respectInterval === false ? withSnap : withSnap.filter((t) => isDue(t.snap, now));

  let checked = 0, alerts = 0;
  const blocked = new Set<string>();
  for (const t of due.slice(0, MAX_PER_RUN)) {
    let r: CheckResponse;
    try { r = await check(t.sub.chain, t.sub.address); } catch { continue; }
    checked++;
    if (!isReliable(r)) continue; // неполные данные не сравниваем и не сохраняем

    const next = toSnapshot(r);
    const prevAlert = t.snap?.alert && now - t.snap.alert.at < ALERT_REPEAT_MS ? t.snap.alert : undefined;
    if (prevAlert) next.alert = prevAlert;
    if (t.snap && t.snap.v === SNAP_VERSION) {
      confirmLiquidityDrop(t.snap, next);
      const changes = diffSnapshots(t.snap, next);
      const sig = changes.join('|');
      if (changes.length && !(prevAlert && prevAlert.sig === sig)) {
        const text = alertMessage(t.sub.chain, t.sub.address, changes, env.SITE_URL);
        const critical = isCriticalChange(t.snap, next);
        for (const chatId of t.chats) {
          if (blocked.has(chatId)) continue;
          const cfg = await store.getSettings(chatId);
          if (!critical && cfg.mode === 'critical') continue;              // этот чат хочет только критичное
          if (!critical && inQuiet(cfg, now)) { await store.addPending(chatId, text); continue; } // тихие часы
          const res = await send(chatId, text);
          if (res === 'ok') alerts++;
          if (res === 'blocked') blocked.add(chatId);
        }
        next.alert = { sig, at: now };
      }
    }
    await store.putSnap(t.sub.chain, t.sub.address, next);
  }

  // Свежие токены с высоким риском. Запускаем, только если основной проверке не пришлось взять много токенов (лимит запросов воркера)
  if (checked <= 5) {
    try {
      const botName = env.TOP_CHANNEL ? (env.BOT_USERNAME?.replace(/^@/, '') || await getBotName(env.TELEGRAM_BOT_TOKEN ?? '')) : null;
      await scanNewTokens({
        store, now, siteUrl: env.SITE_URL,
        isPro: async (c) => pro.has(c),
        channel: env.TOP_CHANNEL ? (text) => send(env.TOP_CHANNEL!, text) : undefined,
        botLink: botName ? `https://t.me/${botName}` : undefined,
        pools: deps.pools ?? geckoNewPools,
        check,
        deliver: async (chatId, text) => {
          if (blocked.has(chatId)) return 'skipped';
          const cfg = await store.getSettings(chatId);
          if (cfg.mode === 'critical') return 'skipped';                                   // этот чат хочет только критичное
          if (inQuiet(cfg, now)) { await store.addPending(chatId, text); return 'skipped'; }  // тихие часы
          const res = await send(chatId, text);
          if (res === 'ok') alerts++;
          if (res === 'blocked') blocked.add(chatId);
          return res;
        },
      });
    } catch (e) { console.warn(`[new-tokens] ${e instanceof Error ? e.message : String(e)}`); }
  }

  // Отложенные на тихие часы оповещения: когда они закончились, отправляем одним сообщением
  for (const chatId of await store.listPendingChats()) {
    if (blocked.has(chatId) || inQuiet(await store.getSettings(chatId), now)) continue;
    const items = await store.takePending(chatId);
    if (!items.length) continue;
    const head = items.length === 1 ? '🌅 Пока шли тихие часы, случилось вот что:' : `🌅 Пока шли тихие часы, накопилось оповещений: ${items.length}`;
    const text = [head, '', ...items.flatMap((x, i) => (i ? ['———', x] : [x]))].join('\n\n').slice(0, 3900);
    const res = await send(chatId, text);
    if (res === 'ok') alerts++;
    if (res === 'blocked') blocked.add(chatId);
  }

  // Сводки по списку слежения (раз в день или в неделю, в 09:00 по времени чата)
  for (const chatId of await store.listChats()) {
    if (blocked.has(chatId)) continue;
    const cfg = await store.getSettings(chatId);
    if (cfg.digest === 'off' || inQuiet(cfg, now)) continue;
    const base = await store.getDigestBase(chatId);
    if (!digestDue(cfg, base?.at ?? null, now)) continue;
    const items = await portfolioFor(store, chatId);
    if (!items.length) continue;
    const res = await send(chatId, digestMessage(items, base, cfg.digest));
    if (res === 'ok') { alerts++; await store.setDigestBase(chatId, snapshotBase(items, localDate(cfg.tz, now))); }
    if (res === 'blocked') blocked.add(chatId);
  }

  // Рейтинг прошлой недели — в канал: по понедельникам после 12:00 UTC, один раз
  if (env.TOP_CHANNEL) {
    try {
      const d = new Date(now);
      if (d.getUTCDay() === 1 && d.getUTCHours() >= 12) {
        const week = prevWeekStart(now);
        if (!(await store.topPosted(week))) {
          const text = topMessage(await store.getTop(week), `Рейтинг недели ${weekLabel(week)}`, env.SITE_URL);
          if (text && (await send(env.TOP_CHANNEL, text)) === 'ok') await store.markTopPosted(week);
        }
      }
    } catch (e) { console.warn(`[top] ${e instanceof Error ? e.message : String(e)}`); }
  }

  // Чаты, которые заблокировали бота, удаляем
  for (const chatId of blocked) await store.clearSubs(chatId);
  return { checked, alerts };
}
