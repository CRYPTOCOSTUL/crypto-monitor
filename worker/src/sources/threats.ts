// threats.ts — проверка кошелька (связан ли со скамом) и сайта (фишинг) через GoPlus.
// Формат ответов нестрогий, читаем осторожно. По сайтам поля ответа в документации не описаны,
// поэтому разбираем с запасом, а непонятный ответ пишем в журнал воркера.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { gpGet, type GoPlusCreds } from './goplus';
import { flag, num } from './util';

export type ThreatLevel = 'high' | 'medium' | 'low' | 'unknown';

export interface WalletRisk {
  level: ThreatLevel;
  reasons: string[];       // что именно замечено
  source: string | null;   // откуда сведения (GoPlus, SlowMist)
}
export interface SiteRisk { level: ThreatLevel; host: string; source?: string }

// Признаки, при которых адрес считаем опасным
const DANGER: [string, string][] = [
  ['honeypot_related_address', 'создавал или владеет токенами-ловушками'],
  ['phishing_activities', 'замечен в фишинге'],
  ['stealing_attack', 'замечен в кражах средств'],
  ['blackmail_activities', 'замечен в шантаже'],
  ['cybercrime', 'связан с киберпреступностью'],
  ['money_laundering', 'связан с отмыванием денег'],
  ['financial_crime', 'связан с финансовыми преступлениями'],
  ['darkweb_transactions', 'есть операции в даркнете'],
  ['fake_kyc', 'замечен в мошенничестве с KYC'],
  ['malicious_mining_activities', 'замечен во вредоносном майнинге'],
  ['gas_abuse', 'использует чужой газ для своих операций'],
  ['sanctioned', 'находится под санкциями'],
];
// Признаки «осторожно», но не приговор
const CAUTION: [string, string][] = [
  ['blacklist_doubt', 'есть подозрение на вредоносные действия'],
  ['mixer', 'это миксер: контакт с ним может навлечь подозрения на ваш адрес'],
];

export async function fetchWalletRisk(address: string, kind: 'evm' | 'sol', c: GoPlusCreds): Promise<WalletRisk> {
  // Для EVM адрес один и тот же во всех сетях, поэтому сначала без chain_id, потом с Ethereum
  const queries = kind === 'sol' ? ['?chain_id=solana'] : ['', '?chain_id=1'];
  let lastCode: unknown = null;
  for (const q of queries) {
    const d = await gpGet(`https://api.gopluslabs.io/api/v1/address_security/${address}${q}`, c);
    if (d?.code !== undefined && d.code !== 1) { lastCode = d.code; continue; }
    const r = d?.result ?? {};
    const reasons: string[] = [];
    let level: ThreatLevel = 'low';
    for (const [k, text] of DANGER) if (flag(r[k]) === true) { reasons.push(text); level = 'high'; }
    const bad = num(r.number_of_malicious_contracts_created);
    if (bad !== null && bad > 0) { reasons.push(`создал вредоносных контрактов: ${bad}`); level = 'high'; }
    for (const [k, text] of CAUTION) if (flag(r[k]) === true) { reasons.push(text); if (level === 'low') level = 'medium'; }
    return { level, reasons, source: typeof r.data_source === 'string' && r.data_source ? r.data_source : null };
  }
  throw new Error(`GoPlus address_security code ${String(lastCode)}`);
}

// ---- Сайты ----
// Достаёт первое поле с нужным именем из ответа, где бы оно ни лежало
function deepFind(o: any, key: string, depth = 0): unknown {
  if (!o || typeof o !== 'object' || depth > 4) return undefined;
  if (key in o) return o[key];
  for (const v of Object.values(o)) { const f = deepFind(v, key, depth + 1); if (f !== undefined) return f; }
  return undefined;
}

export function hostOf(url: string): string | null {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.toLowerCase() || null;
  } catch { return null; }
}

export async function fetchSiteRisk(url: string, c: GoPlusCreds): Promise<SiteRisk> {
  const host = hostOf(url) ?? url;
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`;
  const d = await gpGet(`https://api.gopluslabs.io/api/v1/phishing_site?url=${encodeURIComponent(full)}`, c);
  if (d?.code !== undefined && d.code !== 1) throw new Error(`GoPlus phishing_site code ${d.code}`);
  console.log(`[goplus-site] ${host} ответ: ${JSON.stringify(d).slice(0, 500)}`);
  const verdict = flag(deepFind(d?.result ?? d, 'phishing_site'));
  if (verdict === null) {
    // Формат ответа не распознан: не гадаем, а пишем в журнал, что пришло
    console.warn(`[goplus-site] ответ не распознан: ${JSON.stringify(d).slice(0, 400)}`);
    return { level: 'unknown', host };
  }
  return { level: verdict ? 'high' : 'low', host };
}
