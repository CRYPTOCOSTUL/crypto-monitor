// bot.ts — обработка сообщений Telegram: /start, /list, /stop, /help.
import { validateInput } from '../validate';
import { runCheck } from '../check';
import type { Env } from '../env';
import type { Chain, CheckResponse } from '../types';
import { AlertStore, MAX_SUBS } from './store';
import { isReliable, toSnapshot } from './diff';
import { sendMessage } from './telegram';
import { HELP, chainName, shortAddr, siteLink } from './text';

const LEVEL_LINE: Record<string, string> = {
  low: '🟢 низкий риск', medium: '🟡 средний риск', high: '🔴 высокий риск', unknown: '⚪ данных мало',
};

// "bsc_0x55d3…" → { chain: 'bsc', address: '0x55d3…' }
export function parseStartPayload(payload: string): { chain: Chain; address: string } | null {
  const i = payload.indexOf('_');
  if (i < 1) return null;
  const v = validateInput(payload.slice(0, i), payload.slice(i + 1));
  return v.ok ? { chain: v.chain, address: v.address } : null;
}

export interface BotDeps {
  store: AlertStore;
  send: (chatId: string, text: string) => Promise<unknown>;
  check: (chain: Chain, address: string) => Promise<CheckResponse>;
  siteUrl?: string;
}

export async function handleMessage(chatId: string, text: string, d: BotDeps): Promise<void> {
  const m = /^\/(\w+)(?:@\w+)?\s*(.*)$/s.exec(text.trim());
  if (!m) { await d.send(chatId, HELP); return; }
  const cmd = m[1].toLowerCase();
  const arg = m[2].trim();

  if (cmd === 'start') {
    if (!arg) { await d.send(chatId, HELP); return; }
    const t = parseStartPayload(arg);
    if (!t) { await d.send(chatId, 'Не получилось разобрать токен из ссылки. Откройте сайт, проверьте токен и нажмите «Следить в Telegram» ещё раз.'); return; }
    const res = await d.store.addSub(chatId, t.chain, t.address);
    const name = `${shortAddr(t.address)} (${chainName(t.chain)})`;
    if (res === 'limit') { await d.send(chatId, `Можно следить максимум за ${MAX_SUBS} токенами. Освободите место командой /stop.`); return; }
    if (res === 'exists') { await d.send(chatId, `Я уже слежу за токеном ${name}.`); return; }

    // Первая проверка сразу: покажем текущий вердикт и запомним его как точку отсчёта
    let line = 'Исходное состояние запомню при ближайшей проверке (раз в 30 минут).';
    try {
      const r = await d.check(t.chain, t.address);
      if (isReliable(r)) {
        await d.store.putSnap(t.chain, t.address, toSnapshot(r));
        line = `Сейчас: ${LEVEL_LINE[r.level]}${r.level !== 'unknown' ? `, оценка ${r.score} из 100` : ''}.`;
      } else {
        line = 'Исходное состояние запомню при ближайшей проверке (раз в 30 минут).';
      }
    } catch { /* ничего, проверит cron */ }
    const link = siteLink(d.siteUrl, t.chain, t.address);
    await d.send(chatId, [`✅ Слежу за токеном ${name}.`, line, 'Напишу, если риск вырастет.', link].filter(Boolean).join('\n'));
    return;
  }

  if (cmd === 'list') {
    const subs = await d.store.getSubs(chatId);
    if (!subs.length) { await d.send(chatId, 'Вы пока ни за чем не следите. Проверьте токен на сайте и нажмите «Следить в Telegram».'); return; }
    await d.send(chatId, ['Слежу за:', ...subs.map((s, i) => `${i + 1}. ${shortAddr(s.address)} (${chainName(s.chain)})`), '', 'Отписаться: /stop 1 или /stop all'].join('\n'));
    return;
  }

  if (cmd === 'stop') {
    if (arg.toLowerCase() === 'all') {
      await d.store.clearSubs(chatId);
      await d.send(chatId, 'Готово, больше ни за чем не слежу.');
      return;
    }
    const removed = await d.store.removeSub(chatId, Number(arg));
    await d.send(chatId, removed
      ? `Больше не слежу за ${shortAddr(removed.address)} (${chainName(removed.chain)}).`
      : 'Укажите номер из списка (/list) или напишите /stop all.');
    return;
  }

  await d.send(chatId, HELP);
}

// Разбирает обновление Telegram и отвечает. Только личные чаты.
export async function handleUpdate(update: unknown, env: Env, overrides: Partial<BotDeps> = {}): Promise<void> {
  const msg = (update as any)?.message;
  const text = msg?.text;
  if (typeof text !== 'string' || msg?.chat?.type !== 'private') return;
  const chatId = String(msg.chat.id);
  const token = env.TELEGRAM_BOT_TOKEN ?? '';
  const deps: BotDeps = {
    store: overrides.store ?? new AlertStore(env.ALERTS!),
    send: overrides.send ?? ((id, t) => sendMessage(token, id, t)),
    check: overrides.check ?? ((c, a) => runCheck(c, a, env)),
    siteUrl: env.SITE_URL,
  };
  await handleMessage(chatId, text, deps);
}
