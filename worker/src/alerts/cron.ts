// cron.ts — перепроверка токенов по расписанию и рассылка оповещений.
import { runCheck } from '../check';
import type { Env } from '../env';
import type { Chain, CheckResponse } from '../types';
import { AlertStore, tokenKey, type Sub } from './store';
import { SNAP_VERSION, diffSnapshots, isReliable, toSnapshot, type Snapshot } from './diff';
import { sendMessage, type SendResult } from './telegram';
import { alertMessage } from './text';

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
  respectInterval?: boolean; // по умолчанию true; false — только для тестов
  store?: AlertStore;
  check?: (chain: Chain, address: string) => Promise<CheckResponse>;
  send?: (chatId: string, text: string) => Promise<SendResult>;
}

export async function runAlerts(env: Env, deps: CronDeps = {}): Promise<{ checked: number; alerts: number }> {
  if (!env.ALERTS && !deps.store) return { checked: 0, alerts: 0 };
  const store = deps.store ?? new AlertStore(env.ALERTS!);
  const check = deps.check ?? ((c, a) => runCheck(c, a, env));
  const send = deps.send ?? ((id, t) => sendMessage(env.TELEGRAM_BOT_TOKEN ?? '', id, t));

  // Кто за чем следит
  const tokens = new Map<string, { sub: Sub; chats: string[] }>();
  for (const chatId of await store.listChats()) {
    for (const s of await store.getSubs(chatId)) {
      const k = tokenKey(s.chain, s.address);
      const e = tokens.get(k);
      if (e) e.chats.push(chatId); else tokens.set(k, { sub: s, chats: [chatId] });
    }
  }

  // Сначала те, что проверялись давно (или ещё ни разу)
  const withSnap: { key: string; sub: Sub; chats: string[]; snap: Snapshot | null }[] = [];
  for (const [key, v] of tokens) withSnap.push({ key, ...v, snap: await store.getSnap(v.sub.chain, v.sub.address) });
  withSnap.sort((a, b) => (a.snap ? Date.parse(a.snap.checkedAt) : 0) - (b.snap ? Date.parse(b.snap.checkedAt) : 0));

  const now = Date.now();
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
      const changes = diffSnapshots(t.snap, next);
      const sig = changes.join('|');
      if (changes.length && !(prevAlert && prevAlert.sig === sig)) {
        const text = alertMessage(t.sub.chain, t.sub.address, changes, env.SITE_URL);
        for (const chatId of t.chats) {
          if (blocked.has(chatId)) continue;
          const res = await send(chatId, text);
          if (res === 'ok') alerts++;
          if (res === 'blocked') blocked.add(chatId);
        }
        next.alert = { sig, at: now };
      }
    }
    await store.putSnap(t.sub.chain, t.sub.address, next);
  }

  // Чаты, которые заблокировали бота, удаляем
  for (const chatId of blocked) await store.clearSubs(chatId);
  return { checked, alerts };
}
