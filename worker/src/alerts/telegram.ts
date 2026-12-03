// telegram.ts — вызовы Bot API.
export type SendResult = 'ok' | 'blocked' | 'fail';

export interface Button { text: string; callback_data?: string; url?: string }
export type Markup = { inline_keyboard: Button[][] };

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

export async function sendMessage(token: string, chatId: string, text: string, markup?: Markup): Promise<SendResult> {
  const r = await call(token, 'sendMessage', {
    chat_id: chatId, text, disable_web_page_preview: true, ...(markup ? { reply_markup: markup } : {}),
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
