// Адрес воркера берётся из переменной окружения (.env.development и .env.production).
export const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
