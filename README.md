# Крипто-монитор

Два раздела: монитор цен (CoinGecko, CoinPaprika, Binance) и проверка токена по адресу контракта (через воркер в папке `worker/`).

## Запуск

```
npm install
npm run dev     # сайт на http://localhost:5173/crypto-monitor/
npm test        # тесты
```

Для проверки токена нужен запущенный воркер: `cd worker && npm run dev`.
Адрес воркера задаётся в `.env.development` (локально) и `.env.production` (на сайте).
