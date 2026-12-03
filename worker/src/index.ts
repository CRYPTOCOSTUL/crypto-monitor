// index.ts — Cloudflare Worker: GET /check и GET /health.
import { validateInput } from './validate';
import { TtlCache } from './cache';
import { RateLimiter } from './ratelimit';
import { fetchGoPlus } from './sources/goplus';
import { fetchDex } from './sources/dexscreener';
import { fetchHoneypot } from './sources/honeypot';
import { buildInput } from './risk/collect';
import { assess } from './risk/engine';
import type { Chain, CheckResponse, SourceSignals, SourceStatus } from './types';

export interface Env {
  ALLOWED_ORIGINS?: string;
  RATE_LIMIT_PER_MIN?: string;
}

const cache = new TtlCache<CheckResponse>(5 * 60 * 1000, 500);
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

async function runCheck(chain: Chain, address: string): Promise<CheckResponse> {
  const [gp, dx, hp] = await Promise.allSettled([
    fetchGoPlus(chain, address),
    fetchDex(chain, address),
    chain === 'sol' ? Promise.resolve(null) : fetchHoneypot(chain, address),
  ]);

  const take = (r: PromiseSettledResult<SourceSignals | null>): SourceSignals | null =>
    r.status === 'fulfilled' ? r.value : null;
  const status = (r: PromiseSettledResult<unknown>, skipped = false): SourceStatus =>
    skipped ? 'n/a' : r.status === 'fulfilled' ? 'ok' : 'fail';

  const input = buildInput({
    goplus: take(gp),
    dex: take(dx),
    honeypot: chain === 'sol' ? null : take(hp),
  });
  const risk = assess(input);

  return {
    chain,
    address,
    checkedAt: new Date().toISOString(),
    score: risk.score,
    level: risk.level,
    flags: risk.flags,
    details: {
      liquidityUsd: input.liquidityUsd,
      buyTax: input.buyTax,
      sellTax: input.sellTax,
      pairAgeHours: input.pairAgeHours,
      holders: input.holders,
      top10Percent: input.top10Percent,
      ownerRenounced: input.ownerRenounced,
      verified: input.verified,
      sources: { goplus: status(gp), dexscreener: status(dx), honeypot: status(hp, chain === 'sol') },
    },
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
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
      if (url.pathname !== '/check') return errorJson(404, 'not_found', 'Такого адреса нет.', cors);

      // Лимит запросов
      const perMin = Math.max(1, Number(env.RATE_LIMIT_PER_MIN) || 30);
      if (!limiter || limiterSize !== perMin) { limiter = new RateLimiter(perMin); limiterSize = perMin; }
      const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
      const rl = limiter.check(ip);
      if (!rl.ok) {
        return errorJson(429, 'rate_limited', 'Слишком много запросов. Подождите немного и попробуйте снова.',
          { ...cors, 'retry-after': String(rl.retryAfterSec) });
      }

      // Проверка входа
      const v = validateInput(url.searchParams.get('chain'), url.searchParams.get('address'));
      if (!v.ok) return errorJson(400, 'bad_request', v.message, cors);

      // Кэш
      const key = `${v.chain}:${v.chain === 'sol' ? v.address : v.address.toLowerCase()}`;
      const hit = cache.get(key);
      if (hit) return json(hit, 200, { ...cors, 'x-cache': 'HIT' });

      const result = await runCheck(v.chain, v.address);
      const s = result.details.sources;
      if (s.goplus === 'ok' || s.dexscreener === 'ok' || s.honeypot === 'ok') cache.set(key, result);
      return json(result, 200, { ...cors, 'x-cache': 'MISS' });
    } catch {
      return errorJson(500, 'internal_error', 'Что-то пошло не так. Попробуйте ещё раз.', cors);
    }
  },
};
