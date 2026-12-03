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
