// cron.ts — перепроверка токенов по расписанию и рассылка оповещений.
import { runCheck } from '../check';
import type { Env } from '../env';
import type { Chain, CheckResponse } from '../types';
import { AlertStore, tokenKey, type Sub } from './store';
import { diffSnapshots, isReliable, toSnapshot, type Snapshot } from './diff';
import { sendMessage, type SendResult } from './telegram';
import { alertMessage } from './text';

// На бесплатном тарифе у воркера лимит ~50 внешних запросов за запуск.
// Одна проверка тратит 3–5, поэтому за раз берём не больше 8 токенов (самые давно проверенные).
export const MAX_PER_RUN = 8;

export interface CronDeps {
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

  let checked = 0, alerts = 0;
  const blocked = new Set<string>();
  for (const t of withSnap.slice(0, MAX_PER_RUN)) {
    let r: CheckResponse;
    try { r = await check(t.sub.chain, t.sub.address); } catch { continue; }
    checked++;
    if (!isReliable(r)) continue; // неполные данные не сравниваем и не сохраняем

    const next = toSnapshot(r);
    if (t.snap) {
      const changes = diffSnapshots(t.snap, next);
      if (changes.length) {
        const text = alertMessage(t.sub.chain, t.sub.address, changes, env.SITE_URL);
        for (const chatId of t.chats) {
          if (blocked.has(chatId)) continue;
          const res = await send(chatId, text);
          if (res === 'ok') alerts++;
          if (res === 'blocked') blocked.add(chatId);
        }
      }
    }
    await store.putSnap(t.sub.chain, t.sub.address, next);
  }

  // Чаты, которые заблокировали бота, удаляем
  for (const chatId of blocked) await store.clearSubs(chatId);
  return { checked, alerts };
}
