// threatCheck.ts — проверка кошелька и сайта с общим кэшем (для бота и для сайта).
import type { Env } from './env';
import { AlertStore } from './alerts/store';
import { checkBlocklists } from './sources/blocklist';
import { fetchSiteRisk, fetchWalletRisk, hostOf, type SiteRisk, type WalletRisk } from './sources/threats';

const HOURS6 = 6 * 3600;
const creds = (env: Env) => ({ appKey: env.GOPLUS_APP_KEY, appSecret: env.GOPLUS_APP_SECRET });

async function fromCache<T>(store: AlertStore | null, key: string): Promise<T | null> {
  if (!store) return null;
  try { const hit = await store.getTemp(key); return hit ? (JSON.parse(hit) as T) : null; } catch { return null; }
}
async function toCache(store: AlertStore | null, key: string, v: unknown) {
  if (!store) return;
  try { await store.setTemp(key, JSON.stringify(v), HOURS6); } catch { /* не страшно */ }
}

export async function cachedWalletRisk(env: Env, address: string, kind: 'evm' | 'sol'): Promise<WalletRisk> {
  const store = env.ALERTS ? new AlertStore(env.ALERTS) : null;
  const key = `adr:${kind === 'sol' ? address : address.toLowerCase()}`;
  const hit = await fromCache<WalletRisk>(store, key);
  if (hit) return hit;
  const r = await fetchWalletRisk(address, kind, creds(env));
  await toCache(store, key, r);
  return r;
}

export async function cachedSiteRisk(env: Env, url: string): Promise<SiteRisk> {
  const store = env.ALERTS ? new AlertStore(env.ALERTS) : null;
  const key = `site:${hostOf(url) ?? url.toLowerCase()}`;
  const hit = await fromCache<SiteRisk>(store, key);
  if (hit) return hit;
  let r: SiteRisk;
  try {
    r = await fetchSiteRisk(url, creds(env));
    if (r.level === 'high') r.source = 'GoPlus';
  } catch (e) {
    r = { level: 'unknown', host: hostOf(url) ?? url };
    console.warn(`[site] GoPlus: ${e instanceof Error ? e.message : String(e)}`);
  }
  // GoPlus не нашёл — смотрим запасные списки
  if (r.level !== 'high' && env.ALERTS) {
    try { const found = await checkBlocklists(env.ALERTS, url); if (found) r = { level: 'high', host: r.host, source: found }; }
    catch (e) { console.warn(`[blocklist] ${e instanceof Error ? e.message : String(e)}`); }
  }
  // Нераспознанный ответ не запоминаем
  if (r.level !== 'unknown') await toCache(store, key, r);
  return r;
}
