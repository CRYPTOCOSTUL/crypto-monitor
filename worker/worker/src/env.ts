// env.ts — переменные окружения воркера и минимальные типы Cloudflare.

// Минимум от Cloudflare KV, который нам нужен (настоящий KVNamespace ему соответствует).
export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts: { prefix?: string; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

export interface Ctx { waitUntil(p: Promise<unknown>): void }

export interface Env {
  ALLOWED_ORIGINS?: string;
  RATE_LIMIT_PER_MIN?: string;
  GOPLUS_APP_KEY?: string;          // секрет
  GOPLUS_APP_SECRET?: string;       // секрет
  COINGECKO_API_KEY?: string;       // секрет (бесплатный Demo-ключ CoinGecko; снимает лимиты GeckoTerminal)
  TELEGRAM_BOT_TOKEN?: string;      // секрет (от @BotFather)
  TELEGRAM_WEBHOOK_SECRET?: string; // секрет (любая случайная строка)
  BOT_USERNAME?: string;            // имя бота без @ (необязательно: иначе узнаю сам через getMe)
  TOP_CHANNEL?: string;             // канал для рейтинга недели: @имя или числовой id (бот должен быть админом канала)
  ADMIN_CHAT?: string;              // ваш числовой id в Telegram: туда приходят жалобы на скам
  PRO_STARS?: string;               // цена Pro в Stars за 30 дней (по умолчанию 150; для теста поставьте 1)
  SITE_URL?: string;                // адрес сайта для ссылок в уведомлениях
  ALERTS?: KvLike;                  // хранилище подписок (KV)
  COUNTERS?: import('./counters').DoNamespaceLike; // Durable Object со счётчиками (рейтинг, жалобы, рефералы)
  DEMO?: import('./counters').DoNamespaceLike;     // Durable Object с демо-счетами
  AUTH?: import('./counters').DoNamespaceLike;     // Durable Object с пользователями (вход и профиль)
}
