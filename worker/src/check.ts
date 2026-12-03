// check.ts — полная проверка токена: три источника + оценка риска.
import { helpFor } from './risk/help';
import { fetchGoPlus } from './sources/goplus';
import { fetchDex } from './sources/dexscreener';
import { fetchHoneypot, supportsHoneypot } from './sources/honeypot';
import { TtlCache } from './cache';
import { recordHistory } from './history';
import { buildInput } from './risk/collect';
import { assess } from './risk/engine';
import type { Env } from './env';
import type { Chain, CheckResponse, SourceSignals, SourceStatus } from './types';

// Рыночные данные (пул, возраст, оценка) запоминаем на сутки: если DexScreener и GeckoTerminal в лимите (429),
// берём сохранённое, а не остаёмся без данных.
const MARKET_TTL = 24 * 3600;
async function fetchMarket(chain: Chain, address: string, kv?: Env['ALERTS']): Promise<SourceSignals> {
  const key = `mkt:${chain}:${address.toLowerCase()}`;
  try {
    const live = await fetchDex(chain, address);
    if (kv && live.found && live.liquidityUsd != null) {
      try { await kv.put(key, JSON.stringify(live), { expirationTtl: MARKET_TTL }); } catch { /* не страшно */ }
    }
    return live;
  } catch (e) {
    if (kv) {
      try {
        const raw = await kv.get(key);
        const old = raw ? (JSON.parse(raw) as SourceSignals) : null;
        if (old && old.found) {
          console.warn('[market] источники в лимите, используем сохранённые данные');
          return old;
        }
      } catch { /* нет сохранённого */ }
    }
    throw e;
  }
}

export async function runCheck(chain: Chain, address: string, env: Env): Promise<CheckResponse> {
  const [gp, dx, hp] = await Promise.allSettled([
    fetchGoPlus(chain, address, { appKey: env.GOPLUS_APP_KEY, appSecret: env.GOPLUS_APP_SECRET }),
    fetchMarket(chain, address, env.ALERTS),
    supportsHoneypot(chain) ? fetchHoneypot(chain, address) : Promise.resolve(null),
  ]);

  // Причины сбоев пишем в журнал воркера (смотреть: npx wrangler tail)
  const logFail = (name: string, r: PromiseSettledResult<unknown>) => {
    if (r.status === 'rejected') console.warn(`[source-fail] ${name}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
  };
  logFail('goplus', gp); logFail('dexscreener', dx); if (supportsHoneypot(chain)) logFail('honeypot', hp);

  const take = (r: PromiseSettledResult<SourceSignals | null>): SourceSignals | null =>
    r.status === 'fulfilled' ? r.value : null;
  const status = (r: PromiseSettledResult<unknown>, skipped = false): SourceStatus =>
    skipped ? 'n/a' : r.status === 'fulfilled' ? 'ok' : 'fail';

  const input = buildInput(
    {
      goplus: take(gp),
      dex: take(dx),
      honeypot: supportsHoneypot(chain) ? take(hp) : null,
    },
    { tradeSimulated: chain !== 'sol' },
  );
  const risk = assess(input);

  return {
    chain,
    address,
    checkedAt: new Date().toISOString(),
    score: risk.score,
    level: risk.level,
    flags: risk.flags.map((f) => ({ ...f, help: helpFor(f.id) })),
    categories: risk.categories,
    confidence: risk.confidence,
    details: {
      liquidityUsd: input.liquidityUsd,
      buyTax: input.buyTax,
      sellTax: input.sellTax,
      pairAgeHours: input.pairAgeHours,
      holders: input.holders,
      top10Percent: input.top10Percent,
      ownerRenounced: input.ownerRenounced,
      verified: input.verified,
      sources: { goplus: status(gp), dexscreener: status(dx), honeypot: status(hp, !supportsHoneypot(chain)) },
    },
  };
}

// Проверка с кэшем на 5 минут: общая для сайта и бота, чтобы не тратить лимиты источников зря.
const cache = new TtlCache<CheckResponse>(5 * 60 * 1000, 500);

// Второй уровень кэша — в KV: общий для всех экземпляров воркера, 15 минут.
const SHARED_TTL = 15 * 60;
// Версия модели оценки: при её смене старые ответы из общего кэша не отдаются (увеличивать вместе с SNAP_VERSION)
const MODEL_VERSION = 3;
export async function cachedCheck(chain: Chain, address: string, env: Env): Promise<{ result: CheckResponse; hit: boolean }> {
  const key = `${chain}:${chain === 'sol' ? address : address.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit) return { result: hit, hit: true };
  const kvKey = `chk:v${MODEL_VERSION}:${key}`;
  if (env.ALERTS) {
    try {
      const raw = await env.ALERTS.get(kvKey);
      const saved = raw ? (JSON.parse(raw) as CheckResponse) : null;
      if (saved && Date.now() - Date.parse(saved.checkedAt) < SHARED_TTL * 1000) {
        cache.set(key, saved);
        return { result: saved, hit: true };
      }
    } catch { /* нет общего кэша — проверяем заново */ }
  }
  const result = await runCheck(chain, address, env);
  const s = result.details.sources;
  if (s.goplus === 'ok' || s.dexscreener === 'ok' || s.honeypot === 'ok') {
    cache.set(key, result);
    if (env.ALERTS) await recordHistory(env.ALERTS, chain, address, result.level, result.score);
    // Кладём в общий кэш только полный результат, чтобы неполный не прилипал на 15 минут
    if (env.ALERTS && s.goplus === 'ok' && s.dexscreener === 'ok') {
      try { await env.ALERTS.put(kvKey, JSON.stringify(result), { expirationTtl: SHARED_TTL }); } catch { /* не страшно */ }
    }
  }
  return { result, hit: false };
}
