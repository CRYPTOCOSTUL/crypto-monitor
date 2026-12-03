// check.ts — полная проверка токена: три источника + оценка риска.
import { fetchGoPlus } from './sources/goplus';
import { fetchDex } from './sources/dexscreener';
import { fetchHoneypot } from './sources/honeypot';
import { buildInput } from './risk/collect';
import { assess } from './risk/engine';
import type { Env } from './env';
import type { Chain, CheckResponse, SourceSignals, SourceStatus } from './types';

export async function runCheck(chain: Chain, address: string, env: Env): Promise<CheckResponse> {
  const [gp, dx, hp] = await Promise.allSettled([
    fetchGoPlus(chain, address, { appKey: env.GOPLUS_APP_KEY, appSecret: env.GOPLUS_APP_SECRET }),
    fetchDex(chain, address),
    chain === 'sol' ? Promise.resolve(null) : fetchHoneypot(chain, address),
  ]);

  // Причины сбоев пишем в журнал воркера (смотреть: npx wrangler tail)
  const logFail = (name: string, r: PromiseSettledResult<unknown>) => {
    if (r.status === 'rejected') console.warn(`[source-fail] ${name}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`);
  };
  logFail('goplus', gp); logFail('dexscreener', dx); if (chain !== 'sol') logFail('honeypot', hp);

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
