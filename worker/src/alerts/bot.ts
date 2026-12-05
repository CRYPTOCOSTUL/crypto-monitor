// bot.ts — обработка сообщений Telegram: адрес токена → проверка, /start, /list, /portfolio, /stop, /help, кнопки.
import { callAuth } from '../auth/hub';
import { SPECIAL_ADDRESS_MESSAGE, isSpecialEvm, validateInput } from '../validate';
import { cachedCheck } from '../check';
import { detectChains, type DetectedChain } from '../sources/dexscreener';
import { RateLimiter } from '../ratelimit';
import type { Env } from '../env';
import type { Chain, CheckResponse } from '../types';
import { AlertStore, MAX_REF_BONUS, MAX_SUBS, PRO_SUBS, storeFor } from './store';
import { MAX_ALERTS_PER_DAY, MAX_PRO_ALERTS_PER_DAY } from './newTokens';
import { isReliable, toSnapshot } from './diff';
import { createLinkCode, prettyCode } from './link';
import { answerInlineQuery, answerPreCheckout, createSubscriptionLink, answerCallback, sendMessage, sendTyping, editMessage, getBotName, isChatAdmin, replyMarkup, type Markup, type SendOpts } from './telegram';
import { prevWeekStart, topMessage, weekLabel, weekStart } from './top';
import { groupHelp, handleGroupMessage } from './group';
import { inlineResults } from './inline';
import { EVM_CHAINS, HELP, chainName, compareMessage, explainMessage, extractAddress, extractUrl, isKnownHost, portfolioMessage, shortAddr, siteLink, siteMessage, verdictMessage, walletMessage } from './text';
import { DEFAULT_AMOUNT, MAX_AMOUNT, MIN_AMOUNT, parseAmount, simulate, whatifMessage } from './whatif';
import { applySettingsCallback, parseTz, settingsKeyboard, settingsText } from './settings';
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
  send: (chatId: string, text: string, markup?: Markup, opts?: SendOpts) => Promise<unknown>;
  check: (chain: Chain, address: string) => Promise<CheckResponse>;
  detect?: (address: string) => Promise<DetectedChain[] | null>; // null — определить не удалось
  answer?: (callbackId: string, text?: string) => Promise<unknown>;
  edit?: (chatId: string, messageId: number, text: string, markup?: Markup) => Promise<unknown>;
  typing?: (chatId: string) => Promise<unknown>;
  allow?: (chatId: string) => boolean; // защита от слишком частых проверок
  wallet?: (address: string, kind: 'evm' | 'sol') => Promise<WalletRisk>;
  site?: (url: string) => Promise<SiteRisk>;
  siteUrl?: string;
  botName?: () => Promise<string | null>;                       // имя бота для ссылок (группы)
  adminChat?: string;
  proStars?: number;
  payLink?: () => Promise<string | null>; // ссылка на оплату Pro
  answerInline?: (id: string, results: unknown[]) => Promise<unknown>;
  precheckout?: (id: string, ok: boolean, error?: string) => Promise<unknown>;
  record?: (r: CheckResponse) => Promise<unknown>;               // учесть проверку в рейтинге недели
  now?: () => number;
  isAdmin?: (chatId: string, userId: number) => Promise<boolean>; // админ ли в группе
  login?: (code: string, tg: { id: string; username?: string; name?: string; phone?: string }) => Promise<{ ok: boolean; message: string }>; // вход на сайт
}

// ---- Вход на сайт через бота: /start lg_<код> → поделиться номером → сайт входит сам ----
const LOGIN_NO_PHONE = 'Войти без номера';
const LOGIN_TTL_SEC = 600;
export async function loginFlow(msg: any, d: BotDeps): Promise<boolean> {
  if (msg?.chat?.type !== 'private' || !d.login) return false;
  const chatId = String(msg.chat.id);
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  const start = /^\/start(?:@\w+)?\s+lg_([A-Za-z0-9_-]{22})$/.exec(text);
  if (start) {
    await d.store.setTemp(`lgw:${chatId}`, start[1], LOGIN_TTL_SEC);
    await d.send(chatId, '🔐 Вход на сайт Crypto Monitor.\n\nНажмите «📱 Поделиться номером» — номер телефона сохранится в профиле, и по этому Telegram вы будете входить на сайт с любого устройства.\n\nНомер видит только сайт, никому его не передаём.', replyMarkup({
      keyboard: [[{ text: '📱 Поделиться номером', request_contact: true }], [{ text: LOGIN_NO_PHONE }]], resize_keyboard: true, one_time_keyboard: true,
    }));
    return true;
  }
  const contact = msg.contact;
  if (!contact && text !== LOGIN_NO_PHONE) return false;
  const code = await d.store.getTemp(`lgw:${chatId}`);
  if (!code) {
    if (contact) { await d.send(chatId, 'Чтобы войти на сайт, нажмите там «Войти через Telegram».', replyMarkup({ remove_keyboard: true })); return true; }
    return false;
  }
  const from = msg.from ?? {};
  if (contact && String(contact.user_id) !== String(from.id)) {
    await d.send(chatId, 'Нужен ваш собственный номер — нажмите кнопку «📱 Поделиться номером».');
    return true;
  }
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ') || undefined;
  const r = await d.login(code, { id: String(from.id ?? chatId), username: from.username, name, phone: contact ? String(contact.phone_number ?? '') || undefined : undefined });
  await d.store.delTemp(`lgw:${chatId}`);
  await d.send(chatId, r.message, replyMarkup({ remove_keyboard: true }));
  return true;
}

// ---- Подписка на токен ----
async function subscribe(chatId: string, chain: Chain, address: string, d: BotDeps): Promise<string> {
  const limit = await d.store.subLimit(chatId);
  const res = await d.store.addSub(chatId, chain, address, limit);
  const name = `${shortAddr(address)} (${chainName(chain)})`;
  if (res === 'limit') return `Можно следить максимум за ${limit} токенами. Освободите место командой /stop или пригласите друзей (/ref): за каждого лимит растёт.`;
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
  try { await d.record?.(r); } catch { /* рейтинг не важнее ответа */ }
  const row = [{ text: '🔔 Следить', callback_data: `w:${chain}:${address}` }];
  const link = siteLink(d.siteUrl, chain, address);
  const keyboard: Markup['inline_keyboard'] = [link ? [...row, { text: '🌐 На сайте', url: link }] : row];
  if (r.flags.some((f) => f.severity !== 'positive' && f.help)) keyboard.push([{ text: '❓ Что это значит?', callback_data: `x:${chain}:${address}` }]);
  if (others.length) keyboard.push(...chainButtons(address, others));
  let reps = 0;
  try { reps = await d.store.reportCount(chain, address); } catch { /* жалобы не важнее проверки */ }
  const note = reps > 0 ? `\n\n🚩 Жалоб от пользователей: ${reps}${reps >= 3 ? '. Будьте осторожны.' : ''}` : '';
  await d.send(chatId, verdictMessage(r, others) + note, { inline_keyboard: keyboard });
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

// ---- Приглашения и жалобы ----
async function refCommand(chatId: string, d: BotDeps): Promise<void> {
  const name = d.botName ? await d.botName() : null;
  const n = await d.store.refCount(chatId);
  const limit = await d.store.subLimit(chatId);
  await d.send(chatId, [
    '🎁 Пригласите друзей: за каждого нового пользователя лимит слежения растёт на 1 (максимум +' + MAX_REF_BONUS + ').',
    name ? `Ваша ссылка: https://t.me/${name}?start=r_${chatId}` : 'Ссылка пока недоступна.',
    '',
    `Приглашено: ${n}. Сейчас можно следить за ${limit} токенами.`,
  ].join('\n'));
}

async function reportCommand(chatId: string, arg: string, d: BotDeps): Promise<void> {
  const parts = arg.split(/\s+/).filter(Boolean);
  const idx = parts.findIndex((t) => extractAddress(t) !== null);
  const found = idx >= 0 ? extractAddress(parts[idx]) : null;
  if (!found) { await d.send(chatId, 'Пришлите адрес токена и, если хотите, пару слов: /report 0x… что именно не так'); return; }
  await fileReport(chatId, found, undefined, parts.filter((_, i) => i !== idx).join(' ').slice(0, 200), d);
}

// Принимает жалобу. known — сеть, если она уже известна (например, из ссылки на сайте)
async function fileReport(chatId: string, found: { kind: 'evm' | 'sol'; address: string }, known: Chain | undefined, comment: string, d: BotDeps): Promise<void> {
  const day = new Date((d.now ?? Date.now)()).toISOString().slice(0, 10);
  const capKey = `repcnt:${chatId}:${day}`;
  const used = await d.store.countOf(capKey);
  if (used >= 5) { await d.send(chatId, 'На сегодня достаточно: можно отправить до 5 жалоб в сутки.'); return; }
  if (found.kind === 'evm' && isSpecialEvm(found.address)) { await d.send(chatId, 'Это служебный адрес, а не токен. Пришлите адрес скам-токена.'); return; }
  // Сеть определить не всегда удаётся (скам часто удаляют с бирж): тогда жалоба привязывается к адресу
  const t = known ? { chain: known, address: found.address } : await resolveToken(found, d).catch(() => null);
  const chain = t?.chain ?? 'any';
  const where = t ? chainName(t.chain) : 'сеть не определена';
  const r = await d.store.addReport(chain, found.address, chatId);
  if (r.result === 'dup') { await d.send(chatId, `Вы уже жаловались на этот токен. Всего жалоб: ${r.total}.`); return; }
  await d.store.bump(capKey, 86400);
  await d.send(chatId, `🚩 Спасибо, жалоба принята. Всего жалоб на ${shortAddr(found.address)} (${where}): ${r.total}. Пользователи увидят это в проверке токена.`);
  if (d.adminChat) await d.send(d.adminChat, `🚩 Жалоба на скам: ${chain}:${found.address}\nВсего жалоб: ${r.total}${comment ? `\nКомментарий: ${comment}` : ''}`);
}

// ---- Pro-подписка ----
export const DEFAULT_PRO_STARS = 150;
const dateRu = (ms: number) => new Date(ms).toLocaleDateString('ru-RU', { timeZone: 'UTC' });

async function proCommand(chatId: string, d: BotDeps): Promise<void> {
  const now = (d.now ?? Date.now)();
  const until = await d.store.proUntil(chatId);
  const active = until > now;
  const stars = d.proStars ?? DEFAULT_PRO_STARS;
  const perks = [`• слежение за ${PRO_SUBS} токенами вместо ${MAX_SUBS}`, `• личный скам-радар без жёсткого лимита (${MAX_PRO_ALERTS_PER_DAY} в сутки вместо ${MAX_ALERTS_PER_DAY})`, '• ваши токены проверяются в первую очередь'];
  if (active) {
    await d.send(chatId, [`⭐ Pro активна до ${dateRu(until)}.`, 'Продлевается автоматически, отменить можно в Telegram: Настройки → Подписки.', '', ...perks].join('\n'));
    return;
  }
  const link = d.payLink ? await d.payLink() : null;
  const text = [`⭐ Pro: ${stars} Stars в месяц (около $3).`, ...perks, '', until ? `Прошлая подписка закончилась ${dateRu(until)}.` : '', 'Оплата внутри Telegram, продлевается раз в 30 дней, отменить можно в любой момент. Вопросы по оплате: /paysupport.'].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
  if (!link) { await d.send(chatId, `${text}\n\nОплата сейчас недоступна, попробуйте позже.`); return; }
  await d.send(chatId, text, { inline_keyboard: [[{ text: `⭐ Оформить за ${stars} Stars`, url: link }]] });
}

async function paySupport(chatId: string, arg: string, d: BotDeps): Promise<void> {
  if (!arg) { await d.send(chatId, 'Опишите проблему с оплатой одним сообщением: /paysupport что случилось. Я передам владельцу бота. Отменить подписку можно в Telegram: Настройки → Подписки.'); return; }
  if (d.adminChat) await d.send(d.adminChat, `💬 Вопрос по оплате от ${chatId} (Pro до ${dateRu(await d.store.proUntil(chatId)) }):\n${arg.slice(0, 500)}`);
  await d.send(chatId, 'Передал владельцу бота, он ответит в Telegram.');
}

// Платёж прошёл: Telegram присылает это при первой оплате и при каждом продлении
export async function handlePayment(chatId: string, p: any, d: BotDeps): Promise<void> {
  if (p?.invoice_payload !== 'pro' || p?.currency !== 'XTR') return;
  const now = (d.now ?? Date.now)();
  const exp = typeof p.subscription_expiration_date === 'number' ? p.subscription_expiration_date * 1000 : now + 30 * 86400_000;
  await d.store.setProUntil(chatId, Math.max(exp, now));
  await d.send(chatId, `⭐ Спасибо! Pro активна до ${dateRu(exp)}. Лимит слежения теперь ${await d.store.subLimit(chatId, now)} токенов.`);
  if (d.adminChat) await d.send(d.adminChat, `💰 Оплата Pro: ${chatId}, ${p.total_amount} Stars${p.is_recurring && !p.is_first_recurring ? ' (продление)' : ''}.`);
}

// ---- Рейтинг недели ----
export async function topCommand(chatId: string, d: BotDeps): Promise<void> {
  const now = (d.now ?? Date.now)();
  const last = prevWeekStart(now);
  let text = topMessage(await d.store.getTop(last), `Рейтинг недели ${weekLabel(last)}`, d.siteUrl);
  if (!text) {
    const cur = weekStart(now);
    text = topMessage(await d.store.getTop(cur), `Рейтинг пока за эту неделю (с ${weekLabel(cur).split(' –')[0]})`, d.siteUrl);
  }
  await d.send(chatId, text ?? 'Пока нечего показывать: рейтинг появится, когда пользователи проверят несколько токенов.');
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
    // Приглашение друга: /start r_<id>
    const ref = /^r_(\d{1,15})$/.exec(arg);
    if (ref) {
      const res = await d.store.registerReferral(chatId, ref[1]);
      await d.store.markKnown(chatId);
      if (res === 'ok') {
        const limit = await d.store.subLimit(ref[1]);
        await d.send(ref[1], `🎉 По вашей ссылке пришёл новый пользователь. Лимит слежения теперь ${limit} токенов.`);
      }
      await d.send(chatId, HELP);
      return;
    }
    if (!arg) { await d.store.markKnown(chatId); await d.send(chatId, HELP); return; }
    // Переходы с сайта: жалоба на токен в один клик и страница Pro
    if (arg.startsWith('rp_')) {
      const v = parseStartPayload(arg.slice(3));
      if (!v) { await d.send(chatId, 'Не получилось разобрать токен из ссылки.'); return; }
      await fileReport(chatId, { kind: v.chain === 'sol' ? 'sol' : 'evm', address: v.address }, v.chain, '', d);
      return;
    }
    if (arg === 'pro') { await proCommand(chatId, d); return; }
    // Ссылка из группы: только показать вердикт, без подписки
    if (arg.startsWith('v_')) {
      const v = parseStartPayload(arg.slice(2));
      if (!v) { await d.send(chatId, 'Не получилось разобрать токен из ссылки. Пришлите мне адрес токена, и я его проверю.'); return; }
      await checkOnChain(chatId, v.chain, v.address, [], d);
      return;
    }
    const t = parseStartPayload(arg);
    if (!t) { await d.send(chatId, 'Не получилось разобрать токен из ссылки. Пришлите мне адрес токена, и я его проверю.'); return; }
    await d.send(chatId, await subscribe(chatId, t.chain, t.address, d));
    return;
  }

  if (cmd === 'guide' || cmd === 'faq') {
    const base = d.siteUrl?.replace(/\/+$/, '');
    await d.send(chatId, base ? `📖 Справка: что умеет бот и как им пользоваться\n${base}/#/guide` : 'Справка пока недоступна. Список команд: /help');
    return;
  }
  if (cmd === 'pro') { await proCommand(chatId, d); return; }
  if (cmd === 'paysupport') { await paySupport(chatId, arg, d); return; }
  if (cmd === 'ref' || cmd === 'invite') { await refCommand(chatId, d); return; }
  if (cmd === 'report' || cmd === 'scam') { await reportCommand(chatId, arg, d); return; }
  if (cmd === 'top') { await topCommand(chatId, d); return; }

  if (cmd === 'list') {
    const subs = await d.store.getSubs(chatId);
    if (!subs.length) { await d.send(chatId, 'Вы пока ни за чем не следите. Пришлите адрес токена и нажмите «Следить».'); return; }
    await d.send(chatId, ['Слежу за:', ...subs.map((s, i) => `${i + 1}. ${shortAddr(s.address)} (${chainName(s.chain)})`), '', 'Отписаться: /stop 1 или /stop all'].join('\n'));
    return;
  }

  if (cmd === 'settings' || cmd === 'config') {
    const cfg = await d.store.getSettings(chatId);
    await d.send(chatId, settingsText(cfg), settingsKeyboard(cfg));
    return;
  }

  if (cmd === 'tz') {
    const tz = parseTz(arg);
    if (tz === null) { await d.send(chatId, 'Пришлите сдвиг от UTC в часах, например /tz 3 или /tz -4. Бразилия: -3, Москва: 3.'); return; }
    const cfg = { ...(await d.store.getSettings(chatId)), tz };
    await d.store.setSettings(chatId, cfg);
    await d.send(chatId, settingsText(cfg), settingsKeyboard(cfg));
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
export async function handleCallback(chatId: string, callbackId: string, data: string, d: BotDeps, messageId?: number): Promise<void> {
  await d.answer?.(callbackId);
  if (data.startsWith('s:')) {
    const next = applySettingsCallback(await d.store.getSettings(chatId), data);
    if (!next) return;
    await d.store.setSettings(chatId, next);
    if (d.edit && messageId !== undefined) await d.edit(chatId, messageId, settingsText(next), settingsKeyboard(next));
    else await d.send(chatId, settingsText(next), settingsKeyboard(next));
    return;
  }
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

// Разбирает обновление Telegram и отвечает: личные чаты полностью, группы — автопроверка адресов и несколько команд.
export async function handleUpdate(update: unknown, env: Env, overrides: Partial<BotDeps> = {}): Promise<void> {
  const u = update as any;
  const token = env.TELEGRAM_BOT_TOKEN ?? '';
  const deps: BotDeps = {
    store: overrides.store ?? storeFor(env),
    send: overrides.send ?? ((id, t, mk, o) => sendMessage(token, id, t, mk, o)),
    check: overrides.check ?? (async (c, a) => (await cachedCheck(c, a, env)).result),
    detect: overrides.detect ?? (async (a) => {
      try { return await detectChains(a, env.ALERTS); } catch (e) {
        console.warn(`[source-fail] detect: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      }
    }),
    edit: overrides.edit ?? ((id, mid, t, mk) => editMessage(token, id, mid, t, mk)),
    answer: overrides.answer ?? ((id, t) => answerCallback(token, id, t)),
    typing: overrides.typing ?? ((id) => sendTyping(token, id)),
    allow: overrides.allow ?? ((id) => checkLimiter.check(id).ok),
    wallet: overrides.wallet ?? ((a, kind) => cachedWalletRisk(env, a, kind)),
    site: overrides.site ?? ((u) => cachedSiteRisk(env, u)),
    siteUrl: env.SITE_URL,
    botName: overrides.botName ?? (async () => env.BOT_USERNAME?.replace(/^@/, '') || (await getBotName(token))),
    adminChat: overrides.adminChat ?? env.ADMIN_CHAT,
    now: overrides.now,
    proStars: overrides.proStars ?? (Number(env.PRO_STARS) > 0 ? Math.floor(Number(env.PRO_STARS)) : DEFAULT_PRO_STARS),
    payLink: overrides.payLink ?? (() => createSubscriptionLink(token, Number(env.PRO_STARS) > 0 ? Math.floor(Number(env.PRO_STARS)) : DEFAULT_PRO_STARS, 'Token Check Pro', 'Слежение за 25 токенами, личный скам-радар без жёсткого лимита, приоритет проверок. 30 дней, продлевается автоматически.')),
    answerInline: overrides.answerInline ?? ((id, res) => answerInlineQuery(token, id, res)),
    precheckout: overrides.precheckout ?? ((id, ok, err) => answerPreCheckout(token, id, ok, err)),
    record: overrides.record ?? ((r) => storeFor(env).recordCheck(weekStart(Date.now()), r)),
    isAdmin: overrides.isAdmin ?? ((chat, uid) => isChatAdmin(token, chat, uid)),
    login: overrides.login ?? (env.AUTH ? (async (code, tg) => {
      const r = await callAuth(env.AUTH!, 'tgConfirm', [code, tg]);
      return r.status === 200 ? r.body : { ok: false, message: 'Не получилось подтвердить вход. Попробуйте ещё раз.' };
    }) : undefined),
  };

  const cb = u?.callback_query;
  if (cb && typeof cb.data === 'string' && cb.message?.chat?.type === 'private') {
    await handleCallback(String(cb.message.chat.id), String(cb.id), cb.data, deps, typeof cb.message.message_id === 'number' ? cb.message.message_id : undefined);
    return;
  }

  // Бота добавили в группу — коротко представляемся
  const mcm = u?.my_chat_member;
  if (mcm && (mcm.chat?.type === 'group' || mcm.chat?.type === 'supergroup')) {
    const was = mcm.old_chat_member?.status, now = mcm.new_chat_member?.status;
    if ((was === 'left' || was === 'kicked') && (now === 'member' || now === 'administrator')) await deps.send(String(mcm.chat.id), groupHelp());
    return;
  }

  // Inline-режим: «@бот адрес» в любом чате
  const iq = u?.inline_query;
  if (iq && typeof iq.id === 'string') {
    const fromId = typeof iq.from?.id === 'number' ? iq.from.id : 0;
    await deps.answerInline?.(iq.id, await inlineResults(typeof iq.query === 'string' ? iq.query : '', fromId, deps));
    return;
  }

  // Оплата: сначала подтверждаем предоплатный запрос (у Telegram 10 секунд), потом зачисляем Pro
  const pcq = u?.pre_checkout_query;
  if (pcq && typeof pcq.id === 'string') {
    const ok = pcq.invoice_payload === 'pro' && pcq.currency === 'XTR';
    await deps.precheckout?.(pcq.id, ok, ok ? undefined : 'Неизвестный товар');
    return;
  }
  const paid = u?.message?.successful_payment;
  if (paid && u.message.chat?.type === 'private') { await handlePayment(String(u.message.chat.id), paid, deps); return; }

  const msg = u?.message;
  if (await loginFlow(msg, deps)) return;
  if (typeof msg?.text !== 'string') return;
  const type = msg?.chat?.type;
  if (type === 'private') { await handleMessage(String(msg.chat.id), msg.text, deps); return; }
  if ((type === 'group' || type === 'supergroup') && typeof msg.message_id === 'number') {
    await handleGroupMessage({
      chatId: String(msg.chat.id), messageId: msg.message_id, text: msg.text,
      fromId: typeof msg.from?.id === 'number' ? msg.from.id : 0, fromIsBot: msg.from?.is_bot === true,
    }, deps, handleMessage);
  }
}
