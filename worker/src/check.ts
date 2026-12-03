// check.ts — полная проверка токена: три источника + оценка риска.
import { fetchGoPlus } from './sources/goplus';
import { fetchDex } from './sources/dexscreener';
import { fetchHoneypot, supportsHoneypot } from './sources/honeypot';
import { TtlCache } from './cache';
import { buildInput } from './risk/collect';
import { assess } from './risk/engine';
import type { Env } from './env';
import type { Chain, CheckResponse, SourceSignals, SourceStatus } from './types';

export async function runCheck(chain: Chain, address: string, env: Env): Promise<CheckResponse> {
  const [gp, dx, hp] = await Promise.allSettled([
    fetchGoPlus(chain, address, { appKey: env.GOPLUS_APP_KEY, appSecret: env.GOPLUS_APP_SECRET }),
    fetchDex(chain, address),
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

  const input = buildInput({
    goplus: take(gp),
    dex: take(dx),
    honeypot: supportsHoneypot(chain) ? take(hp) : null,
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
      sources: { goplus: status(gp), dexscreener: status(dx), honeypot: status(hp, !supportsHoneypot(chain)) },
    },
  };
}

// Проверка с кэшем на 5 минут: общая для сайта и бота, чтобы не тратить лимиты источников зря.
const cache = new TtlCache<CheckResponse>(5 * 60 * 1000, 500);

export async function cachedCheck(chain: Chain, address: string, env: Env): Promise<{ result: CheckResponse; hit: boolean }> {
  const key = `${chain}:${chain === 'sol' ? address : address.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit) return { result: hit, hit: true };
  const result = await runCheck(chain, address, env);
  const s = result.details.sources;
  if (s.goplus === 'ok' || s.dexscreener === 'ok' || s.honeypot === 'ok') cache.set(key, result);
  return { result, hit: false };
}
