# token-check — воркер проверки токенов

Cloudflare Worker: принимает сеть и адрес контракта, опрашивает GoPlus, DexScreener и Honeypot.is,
считает риск и возвращает готовый JSON.

## Запросы

- `GET /health` → `{ "ok": true }`
- `GET /check?chain=<eth|bsc|base|sol>&address=<адрес>` → результат проверки

## Команды

```
npm install
npm test          # тесты
npm run typecheck # проверка типов
npm run dev       # локальный запуск на http://localhost:8787
npm run deploy    # публикация в Cloudflare
```

## Настройки (wrangler.toml)

- `ALLOWED_ORIGINS` — сайты, которым можно обращаться к воркеру
- `RATE_LIMIT_PER_MIN` — лимит запросов с одного IP

Секретные ключи в коде не хранятся. Ключи GoPlus (необязательно, но без них быстро упирается лимит):

```
npx wrangler secret put GOPLUS_APP_KEY
npx wrangler secret put GOPLUS_APP_SECRET
```

## Правила оценки

Пороги и веса лежат в `src/risk/rules.json`, логика в `src/risk/engine.ts`.


## Оповещения в Telegram

Как работает: на сайте у токена кнопка «Следить в Telegram» открывает бота со ссылкой `?start=<сеть>_<адрес>`.
Бот запоминает подписку (Cloudflare KV), а Cron Trigger раз в 30 минут перепроверяет токены
(по 8 за запуск, самые давно проверенные) и пишет в Telegram, если риск вырос,
ликвидность упала больше чем вдвое, налог вырос на 5+ пунктов или появился серьёзный признак.
Неполные данные (GoPlus или DexScreener не ответили) не сравниваются, чтобы не было ложных тревог.

Настройка (один раз):

```
npx wrangler kv namespace create ALERTS        # в wrangler.toml раскомментировать [[kv_namespaces]] и вставить id
npx wrangler secret put TELEGRAM_BOT_TOKEN     # токен от @BotFather
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET  # любая случайная строка, например из: openssl rand -hex 16
npx wrangler deploy
```

Затем один раз сообщить Telegram адрес вебхука (см. инструкцию в чате).


## Бот: проверка прямо в Telegram

Пришлите боту адрес токена (или ссылку, где он есть). Для EVM-адреса сеть определяется через DexScreener;
если токен есть в нескольких сетях, берётся самая ликвидная, остальные предлагаются кнопками.
Кнопка «Следить» подписывает на оповещения, «На сайте» открывает подробности.
Не больше 6 проверок в минуту на один чат — это защита лимита GoPlus.

Поддерживаемые сети: Ethereum, BNB Chain, Base, Arbitrum, Polygon, Optimism, Avalanche, Solana.
Симуляция продажи (Honeypot.is) работает только в Ethereum, BNB Chain и Base; в остальных сетях
данные берутся из GoPlus и DexScreener.
