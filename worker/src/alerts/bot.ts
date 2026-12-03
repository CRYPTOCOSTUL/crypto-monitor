// bot.ts — обработка сообщений Telegram: адрес токена → проверка, /start, /list, /portfolio, /stop, /help, кнопки.
import { SPECIAL_ADDRESS_MESSAGE, isSpecialEvm, validateInput } from '../validate';
import { cachedCheck } from '../check';
import { detectChains, type DetectedChain } from '../sources/dexscreener';
import { RateLimiter } from '../ratelimit';
import type { Env } from '../env';
import type { Chain, CheckResponse } from '../types';
import { AlertStore, MAX_SUBS } from './store';
import { isReliable, toSnapshot } from './diff';
import { createLinkCode, prettyCode } from './link';
import { answerCallback, sendMessage, sendTyping, type Markup } from './telegram';
import { EVM_CHAINS, HELP, chainName, compareMessage, explainMessage, extractAddress, extractUrl, isKnownHost, portfolioMessage, shortAddr, siteLink, siteMessage, verdictMessage, walletMessage } from './text';
import { DEFAULT_AMOUNT, MAX_AMOUNT, MIN_AMOUNT, parseAmount, simulate, whatifMessage } from './whatif';
import { cachedSiteRisk, cachedWalletRisk } from '../threatCheck';
import { hostOf, type SiteRisk, type WalletRisk } from '../sources/threats';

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
  send: (chatId: string, text: string, markup?: Markup) => Promise<unknown>;
  check: (chain: Chain, address: string) => Promise<CheckResponse>;
  detect?: (address: string) => Promise<DetectedChain[] | null>; // null — определить не удалось
  answer?: (callbackId: string, text?: string) => Promise<unknown>;
  typing?: (chatId: string) => Promise<unknown>;
  allow?: (chatId: string) => boolean; // защита от слишком частых проверок
  wallet?: (address: string, kind: 'evm' | 'sol') => Promise<WalletRisk>;
  site?: (url: string) => Promise<SiteRisk>;
  siteUrl?: string;
}

// ---- Подписка на токен ----
async function subscribe(chatId: string, chain: Chain, address: string, d: BotDeps): Promise<string> {
  const res = await d.store.addSub(chatId, chain, address);
  const name = `${shortAddr(address)} (${chainName(chain)})`;
  if (res === 'limit') return `Можно следить максимум за ${MAX_SUBS} токенами. Освободите место командой /stop.`;
  if (res === 'exists') return `Я уже слежу за токеном ${name}.`;

  // Первая проверка сразу: покажем текущий вердикт и запомним его как точку отсчёта
  let line = 'Исходное состояние запомню при ближайшей проверке (раз в 30 минут).';
  try {
    const r = await d.check(chain, address);
    if (isReliable(r)) {
      await d.store.putSnap(chain, address, toSnapshot(r));
      line = `Сейчас: ${LEVEL_LINE[r.level]}${r.level !== 'unknown' ? `, оценка ${r.score} из 100` : ''}.`;
    }
  } catch { /* ничего, проверит cron */ }
  const link = siteLink(d.siteUrl, chain, address);
  return [`✅ Слежу за токеном ${name}.`, line, 'Напишу, если риск вырастет.', link].filter(Boolean).join('\n');
}

// ---- Проверка токена в известной сети ----
function chainButtons(address: string, chains: Chain[]): Markup['inline_keyboard'] {
  const rows: Markup['inline_keyboard'] = [];
  for (let i = 0; i < chains.length; i += 2) {
    rows.push(chains.slice(i, i + 2).map((c) => ({ text: chainName(c), callback_data: `c:${c}:${address}` })));
  }
  return rows;
}

async function checkOnChain(chatId: string, chain: Chain, address: string, others: Chain[], d: BotDeps): Promise<void> {
  if (d.allow && !d.allow(chatId)) {
    await d.send(chatId, 'Слишком много проверок подряд. Подождите минуту и попробуйте снова.');
    return;
  }
  await d.typing?.(chatId);
  let r: CheckResponse;
  try {
    r = await d.check(chain, address);
  } catch {
    await d.send(chatId, 'Не получилось выполнить проверку. Попробуйте ещё раз чуть позже.');
    return;
  }
  const row = [{ text: '🔔 Следить', callback_data: `w:${chain}:${address}` }];
  const link = siteLink(d.siteUrl, chain, address);
  const keyboard: Markup['inline_keyboard'] = [link ? [...row, { text: '🌐 На сайте', url: link }] : row];
  if (r.flags.some((f) => f.severity !== 'positive' && f.help)) keyboard.push([{ text: '❓ Что это значит?', callback_data: `x:${chain}:${address}` }]);
  if (others.length) keyboard.push(...chainButtons(address, others));
  await d.send(chatId, verdictMessage(r, others), { inline_keyboard: keyboard });
}

// ---- Проверка кошелька и сайта ----
async function checkWallet(chatId: string, found: { kind: 'evm' | 'sol'; address: string }, d: BotDeps): Promise<void> {
  if (!d.wallet) { await d.send(chatId, 'Проверка кошельков сейчас недоступна.'); return; }
  if (d.allow && !d.allow(chatId)) { await d.send(chatId, 'Слишком много проверок подряд. Подождите минуту и попробуйте снова.'); return; }
  await d.typing?.(chatId);
  try {
    await d.send(chatId, walletMessage(found.address, await d.wallet(found.address, found.kind)));
  } catch {
    await d.send(chatId, 'Не получилось проверить адрес. Попробуйте ещё раз чуть позже.');
  }
}

async function checkSite(chatId: string, url: string, d: BotDeps): Promise<void> {
  if (!d.site) { await d.send(chatId, 'Проверка сайтов сейчас недоступна.'); return; }
  if (d.allow && !d.allow(chatId)) { await d.send(chatId, 'Слишком много проверок подряд. Подождите минуту и попробуйте снова.'); return; }
  await d.typing?.(chatId);
  try {
    await d.send(chatId, siteMessage(await d.site(url)));
  } catch {
    await d.send(chatId, 'Не получилось проверить сайт. Попробуйте ещё раз чуть позже.');
  }
}

// ---- Сравнение двух токенов ----
async function resolveToken(found: { kind: 'evm' | 'sol'; address: string }, d: BotDeps): Promise<{ chain: Chain; address: string } | null> {
  if (found.kind === 'sol') return { chain: 'sol', address: found.address };
  if (isSpecialEvm(found.address)) return null;
  const chains = d.detect ? await d.detect(found.address) : null;
  return chains && chains.length ? { chain: chains[0].chain, address: found.address } : null;
}

async function compareTokens(chatId: string, arg: string, d: BotDeps): Promise<void> {
  const found = arg.split(/[\s,;]+/).map((t) => extractAddress(t)).filter((x): x is NonNullable<typeof x> => x !== null);
  if (found.length < 2) { await d.send(chatId, 'Пришлите два адреса токенов: /compare 0x… 0x…'); return; }
  if (found[0].address.toLowerCase() === found[1].address.toLowerCase()) { await d.send(chatId, 'Это один и тот же токен. Пришлите два разных адреса.'); return; }
  if (d.allow && (!d.allow(chatId) || !d.allow(chatId))) { await d.send(chatId, 'Слишком много проверок подряд. Подождите минуту и попробуйте снова.'); return; }
  await d.typing?.(chatId);
  try {
    const [ta, tb] = await Promise.all([resolveToken(found[0], d), resolveToken(found[1], d)]);
    if (!ta || !tb) {
      await d.send(chatId, `Не удалось определить сеть ${!ta ? 'первого' : 'второго'} токена. Проверьте его отдельно, выбрав сеть, и сравните снова.`);
      return;
    }
    const [ra, rb] = await Promise.all([d.check(ta.chain, ta.address), d.check(tb.chain, tb.address)]);
    await d.send(chatId, compareMessage(ra, rb));
  } catch {
    await d.send(chatId, 'Не получилось сравнить. Попробуйте ещё раз чуть позже.');
  }
}

// ---- «Что если вложить $N» ----
async function whatIf(chatId: string, arg: string, d: BotDeps): Promise<void> {
  const parts = arg.split(/[\s;]+/).filter(Boolean);
  let amount = DEFAULT_AMOUNT;
  let found: { kind: 'evm' | 'sol'; address: string } | null = null;
  for (const t of parts) {
    const n = parseAmount(t);
    if (n !== null) { amount = n; continue; }
    found = found ?? extractAddress(t);
  }
  if (!found) { await d.send(chatId, 'Пришлите сумму в долларах и адрес токена: /whatif 100 0x…'); return; }
  if (amount < MIN_AMOUNT || amount > MAX_AMOUNT) { await d.send(chatId, `Сумма должна быть от $${MIN_AMOUNT} до $${MAX_AMOUNT.toLocaleString('en-US')}.`); return; }
  if (d.allow && !d.allow(chatId)) { await d.send(chatId, 'Слишком много проверок подряд. Подождите минуту и попробуйте снова.'); return; }
  await d.typing?.(chatId);
  try {
    const t = await resolveToken(found, d);
    if (!t) { await d.send(chatId, 'Не удалось определить сеть токена. Сначала проверьте его обычным сообщением и выберите сеть.'); return; }
    const r = await d.check(t.chain, t.address);
    if (r.level === 'unknown') { await d.send(chatId, 'По этому токену данных пока мало, посчитать честно не получится.'); return; }
    await d.send(chatId, whatifMessage(r, simulate(amount, r), `${shortAddr(t.address)} · ${chainName(t.chain)}`));
  } catch {
    await d.send(chatId, 'Не получилось посчитать. Попробуйте ещё раз чуть позже.');
  }
}

// ---- Сообщение с адресом ----
async function checkAddress(chatId: string, found: { kind: 'evm' | 'sol'; address: string }, d: BotDeps): Promise<void> {
  if (found.kind === 'sol') { await checkOnChain(chatId, 'sol', found.address, [], d); return; }

  if (isSpecialEvm(found.address)) { await d.send(chatId, SPECIAL_ADDRESS_MESSAGE); return; }
  await d.typing?.(chatId);
  const chains = d.detect ? await d.detect(found.address) : null;
  if (chains && chains.length > 0) {
    await checkOnChain(chatId, chains[0].chain, found.address, chains.slice(1).map((c) => c.chain), d);
    return;
  }
  const text = chains === null
    ? 'Не удалось определить сеть токена. Выберите её сами:'
    : 'Я не нашёл этот токен на биржах ни в одной из сетей. Если он совсем новый, данных ещё нет. Можно проверить в конкретной сети:';
  await d.send(chatId, text, { inline_keyboard: chainButtons(found.address, EVM_CHAINS) });
}

// ---- Текстовые сообщения и команды ----
export async function handleMessage(chatId: string, text: string, d: BotDeps): Promise<void> {
  const m = /^\/(\w+)(?:@\w+)?\s*(.*)$/s.exec(text.trim());

  if (!m) {
    // Ссылка на сторонний сайт — проверяем на фишинг; ссылки на эксплореры и DEX просто разбираем на адрес токена
    const url = extractUrl(text);
    const host = url ? hostOf(url) : null;
    if (url && host && !isKnownHost(host)) { await checkSite(chatId, url, d); return; }
    const found = extractAddress(text);
    if (found) await checkAddress(chatId, found, d); else await d.send(chatId, HELP);
    return;
  }
  const cmd = m[1].toLowerCase();
  const arg = m[2].trim();

  if (cmd === 'start') {
    if (!arg) { await d.send(chatId, HELP); return; }
    const t = parseStartPayload(arg);
    if (!t) { await d.send(chatId, 'Не получилось разобрать токен из ссылки. Пришлите мне адрес токена, и я его проверю.'); return; }
    await d.send(chatId, await subscribe(chatId, t.chain, t.address, d));
    return;
  }

  if (cmd === 'list') {
    const subs = await d.store.getSubs(chatId);
    if (!subs.length) { await d.send(chatId, 'Вы пока ни за чем не следите. Пришлите адрес токена и нажмите «Следить».'); return; }
    await d.send(chatId, ['Слежу за:', ...subs.map((s, i) => `${i + 1}. ${shortAddr(s.address)} (${chainName(s.chain)})`), '', 'Отписаться: /stop 1 или /stop all'].join('\n'));
    return;
  }

  if (cmd === 'whatif' || cmd === 'if') { await whatIf(chatId, arg, d); return; }

  if (cmd === 'compare' || cmd === 'cmp') { await compareTokens(chatId, arg, d); return; }

  if (cmd === 'wallet' || cmd === 'w') {
    const found = extractAddress(arg);
    if (found) await checkWallet(chatId, found, d); else await d.send(chatId, 'Пришлите адрес кошелька: /wallet 0x…');
    return;
  }

  if (cmd === 'site' || cmd === 'url') {
    const url = extractUrl(arg);
    if (url) await checkSite(chatId, url, d); else await d.send(chatId, 'Пришлите ссылку: /site https://…');
    return;
  }

  if (cmd === 'link') {
    const code = await createLinkCode(d.store, chatId);
    await d.send(chatId, [
      `Код для сайта: ${prettyCode(code)}`,
      '',
      'Откройте на сайте раздел «Мои токены» и введите этот код. Он действует 10 минут и подходит один раз.',
      'Никому его не показывайте: по нему сайт получит доступ к вашему списку слежения.',
    ].join('\n'));
    return;
  }

  if (cmd === 'portfolio' || cmd === 'p') {
    const subs = await d.store.getSubs(chatId);
    const items = await Promise.all(subs.map(async (sub) => ({ sub, snap: await d.store.getSnap(sub.chain, sub.address) })));
    await d.send(chatId, portfolioMessage(items));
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

  // /check <адрес> — то же, что просто прислать адрес
  if (cmd === 'check') {
    const found = extractAddress(arg);
    if (found) await checkAddress(chatId, found, d); else await d.send(chatId, 'Пришлите адрес токена: /check 0x…');
    return;
  }

  await d.send(chatId, HELP);
}

// ---- Нажатия на кнопки ----
export async function handleCallback(chatId: string, callbackId: string, data: string, d: BotDeps): Promise<void> {
  await d.answer?.(callbackId);
  const m = /^([wcx]):(\w+):(\S+)$/.exec(data);
  const v = m ? validateInput(m[2], m[3]) : null;
  if (!m || !v || !v.ok) return;
  if (m[1] === 'x') {
    if (d.allow && !d.allow(chatId)) { await d.send(chatId, 'Слишком много запросов подряд. Подождите минуту.'); return; }
    try { await d.send(chatId, explainMessage(await d.check(v.chain, v.address))); }
    catch { await d.send(chatId, 'Не получилось получить объяснение. Попробуйте ещё раз чуть позже.'); }
    return;
  }
  if (m[1] === 'w') await d.send(chatId, await subscribe(chatId, v.chain, v.address, d));
  else await checkOnChain(chatId, v.chain, v.address, [], d);
}

const checkLimiter = new RateLimiter(6); // не больше 6 проверок в минуту на один чат

// Разбирает обновление Telegram и отвечает. Только личные чаты.
export async function handleUpdate(update: unknown, env: Env, overrides: Partial<BotDeps> = {}): Promise<void> {
  const u = update as any;
  const token = env.TELEGRAM_BOT_TOKEN ?? '';
  const deps: BotDeps = {
    store: overrides.store ?? new AlertStore(env.ALERTS!),
    send: overrides.send ?? ((id, t, mk) => sendMessage(token, id, t, mk)),
    check: overrides.check ?? (async (c, a) => (await cachedCheck(c, a, env)).result),
    detect: overrides.detect ?? (async (a) => {
      try { return await detectChains(a, env.ALERTS); } catch (e) {
        console.warn(`[source-fail] detect: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      }
    }),
    answer: overrides.answer ?? ((id, t) => answerCallback(token, id, t)),
    typing: overrides.typing ?? ((id) => sendTyping(token, id)),
    allow: overrides.allow ?? ((id) => checkLimiter.check(id).ok),
    wallet: overrides.wallet ?? ((a, kind) => cachedWalletRisk(env, a, kind)),
    site: overrides.site ?? ((u) => cachedSiteRisk(env, u)),
    siteUrl: env.SITE_URL,
  };

  const cb = u?.callback_query;
  if (cb && typeof cb.data === 'string' && cb.message?.chat?.type === 'private') {
    await handleCallback(String(cb.message.chat.id), String(cb.id), cb.data, deps);
    return;
  }

  const msg = u?.message;
  if (typeof msg?.text !== 'string' || msg?.chat?.type !== 'private') return;
  await handleMessage(String(msg.chat.id), msg.text, deps);
}
