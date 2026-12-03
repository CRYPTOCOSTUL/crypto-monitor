// telegram.ts — отправка сообщений через Bot API.
import type { Chain } from '../types';
import { chainName } from './text';

export type SendResult = 'ok' | 'blocked' | 'fail';

export async function sendMessage(token: string, chatId: string, text: string): Promise<SendResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: ctl.signal,
    });
    if (r.ok) return 'ok';
    // 403 — пользователь заблокировал бота; 400 «chat not found» — чата больше нет
    if (r.status === 403 || r.status === 400) return 'blocked';
    console.warn(`[telegram] sendMessage HTTP ${r.status}`);
    return 'fail';
  } catch (e) {
    console.warn(`[telegram] ${e instanceof Error ? e.message : String(e)}`);
    return 'fail';
  } finally {
    clearTimeout(timer);
  }
}

export { chainName };
export type { Chain };
