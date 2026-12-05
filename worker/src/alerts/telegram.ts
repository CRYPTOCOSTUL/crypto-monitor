// telegram.ts — вызовы Bot API.
export type SendResult = 'ok' | 'blocked' | 'fail';

export interface Button { text: string; callback_data?: string; url?: string }
export type Markup = { inline_keyboard: Button[][] };
// Обычная клавиатура под полем ввода (кнопка «поделиться номером») и её скрытие
export type ReplyMarkup =
  | { keyboard: { text: string; request_contact?: boolean }[][]; resize_keyboard?: boolean; one_time_keyboard?: boolean }
  | { remove_keyboard: true };
export const replyMarkup = (m: ReplyMarkup) => m as unknown as Markup;

async function call(token: string, method: string, body: unknown): Promise<Response | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    return await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
  } catch (e) {
    console.warn(`[telegram] ${method}: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface SendOpts { replyTo?: number }

export async function sendMessage(token: string, chatId: string, text: string, markup?: Markup, opts?: SendOpts): Promise<SendResult> {
  const r = await call(token, 'sendMessage', {
    chat_id: chatId, text, disable_web_page_preview: true, ...(markup ? { reply_markup: markup } : {}),
    ...(opts?.replyTo ? { reply_parameters: { message_id: opts.replyTo, allow_sending_without_reply: true } } : {}),
  });
  if (!r) return 'fail';
  if (r.ok) return 'ok';
  // 403 — пользователь заблокировал бота; 400 «chat not found» — чата больше нет
  if (r.status === 403 || r.status === 400) return 'blocked';
  console.warn(`[telegram] sendMessage HTTP ${r.status}`);
  return 'fail';
}

// Убирает «часики» на нажатой кнопке
export async function answerCallback(token: string, callbackId: string, text?: string): Promise<void> {
  await call(token, 'answerCallbackQuery', { callback_query_id: callbackId, ...(text ? { text } : {}) });
}

// Показывает «печатает…», пока идёт проверка
export async function sendTyping(token: string, chatId: string): Promise<void> {
  await call(token, 'sendChatAction', { chat_id: chatId, action: 'typing' });
}

// Меняет текст и кнопки уже отправленного сообщения (чтобы меню настроек не плодило новые сообщения)
export async function editMessage(token: string, chatId: string, messageId: number, text: string, markup?: Markup): Promise<void> {
  await call(token, 'editMessageText', {
    chat_id: chatId, message_id: messageId, text, disable_web_page_preview: true, ...(markup ? { reply_markup: markup } : {}),
  });
}

// Имя бота (для ссылок t.me/<имя>?start=…). Кэшируется в памяти воркера.
let botNameCache: string | null = null;
export async function getBotName(token: string): Promise<string | null> {
  if (botNameCache) return botNameCache;
  const r = await call(token, 'getMe', {});
  if (!r || !r.ok) return null;
  try {
    const j = (await r.json()) as { result?: { username?: string } };
    if (j.result?.username) botNameCache = j.result.username;
  } catch { /* пусто */ }
  return botNameCache;
}

// Админ ли пользователь в группе. Анонимный админ приходит как служебный бот 1087968824.
export async function isChatAdmin(token: string, chatId: string, userId: number): Promise<boolean> {
  if (userId === 1087968824) return true;
  const r = await call(token, 'getChatMember', { chat_id: chatId, user_id: userId });
  if (!r || !r.ok) return false;
  try {
    const j = (await r.json()) as { result?: { status?: string } };
    return j.result?.status === 'creator' || j.result?.status === 'administrator';
  } catch { return false; }
}

// Ответ на inline-запрос («@бот адрес»)
export async function answerInlineQuery(token: string, id: string, results: unknown[], cacheTime = 60): Promise<void> {
  await call(token, 'answerInlineQuery', { inline_query_id: id, results, cache_time: cacheTime, is_personal: false });
}

// Подписка Pro в Telegram Stars: ссылка на оплату (продление раз в 30 дней делает сам Telegram)
export const PRO_PERIOD_SEC = 2592000;
export async function createSubscriptionLink(token: string, stars: number, title: string, description: string): Promise<string | null> {
  const r = await call(token, 'createInvoiceLink', {
    title, description, payload: 'pro', currency: 'XTR', provider_token: '',
    prices: [{ label: 'Pro, 30 дней', amount: stars }], subscription_period: PRO_PERIOD_SEC,
  });
  if (!r || !r.ok) { console.warn(`[telegram] createInvoiceLink HTTP ${r?.status}`); return null; }
  try { const j = (await r.json()) as { result?: string }; return j.result ?? null; } catch { return null; }
}
// Telegram ждёт ответ на предоплатный запрос не дольше 10 секунд
export async function answerPreCheckout(token: string, id: string, ok: boolean, error?: string): Promise<void> {
  await call(token, 'answerPreCheckoutQuery', { pre_checkout_query_id: id, ok, ...(ok ? {} : { error_message: error ?? 'Оплата недоступна' }) });
}
