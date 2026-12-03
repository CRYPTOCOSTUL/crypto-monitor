// index.ts — Cloudflare Worker: GET /check и GET /health.
import { validateInput } from './validate';
import { TtlCache } from './cache';
import { RateLimiter } from './ratelimit';
import { detectChains, type DetectedChain } from './sources/dexscreener';
import { runCheck } from './check';
import { handleUpdate } from './alerts/bot';
import { runAlerts } from './alerts/cron';
import type { Env, Ctx } from './env';
import type { CheckResponse } from './types';

export type { Env };

const cache = new TtlCache<CheckResponse>(5 * 60 * 1000, 500);
const detectCache = new TtlCache<DetectedChain[]>(5 * 60 * 1000, 500);
const EVM_ADDR = /^0x[0-9a-fA-F]{40}$/;
let limiter: RateLimiter | null = null;
let limiterSize = 0;

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

function errorJson(status: number, error: string, message: string, extra: Record<string, string> = {}) {
  return json({ error, message }, status, extra);
}

function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}


export default {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    const url = new URL(request.url);

    // Вебхук Telegram: приходит от серверов Telegram (без Origin), защищён секретным заголовком
    if (url.pathname === '/telegram/webhook' && request.method === 'POST') {
      if (!env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_BOT_TOKEN || !env.ALERTS) {
        return errorJson(503, 'alerts_not_configured', 'Оповещения не настроены.');
      }
      if (request.headers.get('x-telegram-bot-api-secret-token') !== env.TELEGRAM_WEBHOOK_SECRET) {
        return errorJson(403, 'forbidden', 'Нет доступа.');
      }
      let update: unknown = null;
      try { update = await request.json(); } catch { /* пустой или битый запрос */ }
      if (update) ctx.waitUntil(handleUpdate(update, env).catch((e) => console.warn(`[bot] ${e instanceof Error ? e.message : String(e)}`)));
      return json({ ok: true });
    }

    const origin = request.headers.get('origin');
    const allowed = allowedOrigins(env);

    let cors: Record<string, string> = {};
    if (origin) {
      if (!allowed.includes(origin)) {
        return errorJson(403, 'origin_not_allowed', 'Этот сайт не имеет доступа к сервису.');
      }
      cors = corsHeaders(origin);
    }

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET') return errorJson(405, 'method_not_allowed', 'Поддерживаются только GET-запросы.', cors);

    try {
      if (url.pathname === '/health') return json({ ok: true }, 200, cors);
      if (url.pathname !== '/check' && url.pathname !== '/detect') return errorJson(404, 'not_found', 'Такого адреса нет.', cors);

      // Лимит запросов
      const perMin = Math.max(1, Number(env.RATE_LIMIT_PER_MIN) || 30);
      if (!limiter || limiterSize !== perMin) { limiter = new RateLimiter(perMin); limiterSize = perMin; }
      const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
      const rl = limiter.check(ip);
      if (!rl.ok) {
        return errorJson(429, 'rate_limited', 'Слишком много запросов. Подождите немного и попробуйте снова.',
          { ...cors, 'retry-after': String(rl.retryAfterSec) });
      }

      // Определение сети по адресу (EVM)
      if (url.pathname === '/detect') {
        const a = (url.searchParams.get('address') ?? '').trim();
        if (!EVM_ADDR.test(a)) return errorJson(400, 'bad_request', 'Нужен EVM-адрес: 0x и 40 символов.', cors);
        const k = a.toLowerCase();
        let chains = detectCache.get(k);
        if (!chains) {
          try {
            chains = await detectChains(a);
          } catch (e) {
            console.warn(`[source-fail] detect: ${e instanceof Error ? e.message : String(e)}`);
            return errorJson(502, 'detect_failed', 'Не удалось определить сеть. Выберите её вручную.', cors);
          }
          detectCache.set(k, chains);
        }
        return json({ address: a, chains }, 200, cors);
      }

      // Проверка входа
      const v = validateInput(url.searchParams.get('chain'), url.searchParams.get('address'));
      if (!v.ok) return errorJson(400, 'bad_request', v.message, cors);

      // Кэш
      const key = `${v.chain}:${v.chain === 'sol' ? v.address : v.address.toLowerCase()}`;
      const hit = cache.get(key);
      if (hit) return json(hit, 200, { ...cors, 'x-cache': 'HIT' });

      const result = await runCheck(v.chain, v.address, env);
      const s = result.details.sources;
      if (s.goplus === 'ok' || s.dexscreener === 'ok' || s.honeypot === 'ok') cache.set(key, result);
      return json(result, 200, { ...cors, 'x-cache': 'MISS' });
    } catch {
      return errorJson(500, 'internal_error', 'Что-то пошло не так. Попробуйте ещё раз.', cors);
    }
  },

  // Запускается по расписанию (Cron Trigger): перепроверка токенов, за которыми следят
  async scheduled(_event: unknown, env: Env, ctx: Ctx): Promise<void> {
    ctx.waitUntil(runAlerts(env).catch((e) => console.warn(`[cron] ${e instanceof Error ? e.message : String(e)}`)));
  },
};
