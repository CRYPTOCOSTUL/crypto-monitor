// alerts.js — ссылка на Telegram-бота для подписки на оповещения по токену.
import { BOT_USERNAME } from './config.js';

// Telegram передаёт боту часть после ?start= как текст «/start <сеть>_<адрес>» (до 64 символов).
export function botLink(chain, address, bot = BOT_USERNAME) {
  return `https://t.me/${bot}?start=${chain}_${address}`;
}
