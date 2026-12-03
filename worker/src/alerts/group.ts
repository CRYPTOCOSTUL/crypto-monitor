// group.ts — бот в групповых чатах: сам отвечает светофором на адрес контракта + несколько команд.
import { isSpecialEvm } from '../validate';
import type { Chain, CheckResponse } from '../types';
import type { BotDeps } from './bot';
import type { Markup } from './telegram';
import { chainName, extractAddress, extractUrl, shortAddr, siteLink } from './text';

export interface GroupMsg {
  chatId: string;
  messageId: number;
  text: string;
  fromId: number;
  fromIsBot: boolean;
}

const LEVEL: Record<string, string> = { low: '🟢 Низкий риск', medium: '🟡 Средний риск', high: '🔴 Высокий риск' };
const SEV: Record<string, string> = { critical: '🔴', serious: '🟠', medium: '🟡', info: 'ℹ️', positive: '🟢' };
const money = (v: number) => '$' + Math.round(v).toLocaleString('en-US');
const pct = (v: number) => `${Math.round(v * 10) / 10}%`;

export const GROUP_COMMANDS = new Set(['compare', 'cmp', 'whatif', 'if', 'wallet', 'w', 'site', 'url', 'top', 'guide']);

export function groupHelp(): string {
  return [
    'Я проверяю токены на безопасность. Кинете в чат адрес контракта, и я отвечу светофором: 🟢 🟡 🔴.',
    '',
    'Команды в группе:',
    '/compare A B — сравнить два токена',
    '/whatif 100 0x… — что будет, если вложить $100',
    '/wallet 0x… — проверить кошелёк',
    '/site ссылка — проверить сайт на фишинг',
    '/top — рейтинг недели и скам недели',
    '/auto on|off — автоответы на адреса (только админы)',
    '',
    'Следить за токеном и получать уведомления можно в личных сообщениях со мной.',
  ].join('\n');
}

// Короткий вердикт для чата: без длинных списков, с кнопкой «Подробнее»
export function groupVerdict(r: CheckResponse, reports = 0): string {
  const d = r.details;
  const out: string[] = [`${LEVEL[r.level]} · оценка ${r.score} из 100`, `${shortAddr(r.address)} · ${chainName(r.chain)}`];
  const bad = r.flags.filter((f) => f.severity !== 'positive' && f.severity !== 'info').slice(0, 3);
  if (bad.length) { out.push(''); for (const f of bad) out.push(`${SEV[f.severity] ?? '•'} ${f.title}`); }
  else if (r.level === 'low') out.push('', 'Явных проблем не нашёл.');
  const facts: string[] = [];
  if (d.liquidityUsd !== null) facts.push(`пул ${money(d.liquidityUsd)}`);
  if (d.buyTax !== null || d.sellTax !== null) facts.push(`налог ${d.buyTax !== null ? pct(d.buyTax) : '?'} / ${d.sellTax !== null ? pct(d.sellTax) : '?'}`);
  if (facts.length) out.push('', facts.join(' · '));
  if (reports > 0) out.push('', `🚩 Жалоб от пользователей: ${reports}`);
  out.push('', 'Автопроверка, не гарантия.');
  return out.join('\n');
}

export function groupKeyboard(chain: Chain, address: string, botName: string | null, siteUrl?: string): Markup | undefined {
  const row: Markup['inline_keyboard'][number] = [];
  if (botName) row.push({ text: '🔍 Подробнее и слежение', url: `https://t.me/${botName}?start=v_${chain}_${address}` });
  const link = siteLink(siteUrl, chain, address);
  if (link) row.push({ text: '🌐 На сайте', url: link });
  return row.length ? { inline_keyboard: [row] } : undefined;
}

type Handler = (chatId: string, text: string, d: BotDeps) => Promise<void>;

export async function handleGroupMessage(m: GroupMsg, d: BotDeps, privateHandler: Handler): Promise<void> {
  if (m.fromIsBot) return;
  const botName = d.botName ? await d.botName() : null;
  const reply = (text: string, markup?: Markup) => d.send(m.chatId, text, markup, { replyTo: m.messageId });
  const gd: BotDeps = { ...d, send: (c, t, mk) => d.send(c, t, mk, { replyTo: m.messageId }) };

  const cmd = /^\/(\w+)(?:@(\w+))?\s*(.*)$/s.exec(m.text.trim());
  if (cmd) {
    const name = cmd[1].toLowerCase();
    const target = cmd[2];
    // Команда адресована другому боту
    if (target && botName && target.toLowerCase() !== botName.toLowerCase()) return;
    const arg = cmd[3].trim();

    if (name === 'help' || name === 'start') { await reply(groupHelp()); return; }
    if (name === 'auto') {
      if (!arg) { await reply(`Автоответы на адреса сейчас: ${(await d.store.getGroupAuto(m.chatId)) ? 'включены' : 'выключены'}. Менять могут админы: /auto on или /auto off.`); return; }
      const on = /^(on|вкл|включить|да)$/i.test(arg);
      const off = /^(off|выкл|выключить|нет)$/i.test(arg);
      if (!on && !off) { await reply('Напишите /auto on или /auto off.'); return; }
      if (!d.isAdmin || !(await d.isAdmin(m.chatId, m.fromId))) { await reply('Менять это могут только админы чата.'); return; }
      await d.store.setGroupAuto(m.chatId, on);
      await reply(on ? '✅ Автоответы включены: отвечу на адрес контракта в чате.' : '🔕 Автоответы выключены. Проверить токен можно командами и в личных сообщениях со мной.');
      return;
    }
    if (GROUP_COMMANDS.has(name)) { await privateHandler(m.chatId, m.text.replace(/^\/(\w+)@\w+/, '/$1'), gd); return; }
    // Остальные команды (список, настройки, слежение) работают только в личке
    if (botName) await reply(`Эта команда работает в личных сообщениях: https://t.me/${botName}`);
    return;
  }

  // Обычное сообщение: реагируем только на «голый» адрес контракта, ссылки не трогаем
  if (extractUrl(m.text)) return;
  const found = extractAddress(m.text);
  if (!found) return;
  if (found.kind === 'evm' && isSpecialEvm(found.address)) return;
  if (!(await d.store.getGroupAuto(m.chatId))) return;
  const key = found.address.toLowerCase();
  if (await d.store.groupCooling(m.chatId, key)) return;
  if (d.allow && !d.allow(m.chatId)) return;

  try {
    let chain: Chain;
    if (found.kind === 'sol') chain = 'sol';
    else {
      const chains = d.detect ? await d.detect(found.address) : null;
      if (!chains || chains.length === 0) return; // не нашли — молчим, чтобы не шуметь
      chain = chains[0].chain;
    }
    const r = await d.check(chain, found.address);
    if (r.level === 'unknown') return;
    try { await d.record?.(r); } catch { /* рейтинг не важнее ответа */ }
    let reps = 0;
    try { reps = await d.store.reportCount(chain, found.address); } catch { /* пусто */ }
    await reply(groupVerdict(r, reps), groupKeyboard(chain, found.address, botName, d.siteUrl));
    await d.store.markGroupChecked(m.chatId, key);
  } catch { /* в группе при сбое молчим */ }
}
