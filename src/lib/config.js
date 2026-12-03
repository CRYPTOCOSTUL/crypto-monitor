// Адрес воркера берётся из переменной окружения (.env.development и .env.production).
export const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
// Telegram-бот для оповещений (без @)
export const BOT_USERNAME = import.meta.env.VITE_BOT_USERNAME || 'ourum_token_check_bot';
