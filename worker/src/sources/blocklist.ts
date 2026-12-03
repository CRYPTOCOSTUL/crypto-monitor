// blocklist.ts — запасные списки фишинга (OpenPhish и Phishing.Database), если GoPlus сайт не знает.
// Списки скачиваются редко и лежат в KV; проверка — обычный поиск строки, без сетевых запросов.
import type { KvLike } from '../env';
import { hostOf } from './threats';

export const OPENPHISH_URL = 'https://openphish.com/feed.txt';
export const PHISHDB_URL = 'https://raw.githubusercontent.com/mitchellkrogza/Phishing.Database/master/phishing-domains-ACTIVE.txt';

const REFRESH_MS = 3 * 3600_000;     // как часто обновлять
const RETRY_MS = 30 * 60_000;        // после неудачи
const MAX_BYTES = 15 * 1024 * 1024;  // слишком большой список не берём (лимит KV 25 МБ, память воркера)
const TTL = 3 * 86400;

export const META_KEY = 'bl:meta';
const K = { opH: 'bl:op:h', opU: 'bl:op:u', pdH: 'bl:pd:h' };

type Fetcher = (url: string) => Promise<string>;
interface Meta { op?: number; pd?: number }

const defaultFetch: Fetcher = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'token-check-bot' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > MAX_BYTES) throw new Error(`список слишком большой (${len} байт)`);
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error('список слишком большой');
  return text;
};

const lines = (t: string) => t.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
const strip = (u: string) => u.toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^www\./, '').replace(/[/?#]*$/, '');

// OpenPhish: полные ссылки. Если путь пустой — запоминаем весь домен, иначе точную ссылку
// (чтобы общий хостинг вроде sites.google.com не попадал под подозрение целиком).
export function parseOpenPhish(text: string): { hosts: string[]; urls: string[] } {
  const hosts = new Set<string>(), urls = new Set<string>();
  for (const l of lines(text)) {
    const h = hostOf(l);
    if (!h) continue;
    const s = strip(l);
    if (s === h.replace(/^www\./, '')) hosts.add(h.replace(/^www\./, '')); else urls.add(s);
  }
  return { hosts: [...hosts], urls: [...urls] };
}

export function parseDomains(text: string): string[] {
  return lines(text).map((s) => s.toLowerCase().replace(/^www\./, '')).filter((s) => /^[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(s));
}

const pack = (a: string[]) => `\n${a.join('\n')}\n`;

export async function refreshBlocklists(kv: KvLike, now = Date.now(), fetcher: Fetcher = defaultFetch): Promise<void> {
  let meta: Meta = {};
  try { meta = JSON.parse((await kv.get(META_KEY)) ?? '{}'); } catch { /* пусто */ }
  const next: Meta = { ...meta };

  const job = async (name: 'op' | 'pd', url: string, save: (text: string) => Promise<void>) => {
    const last = meta[name] ?? 0;
    if (now - last < REFRESH_MS) return;
    next[name] = now - REFRESH_MS + RETRY_MS;   // если упадём, повторим через 30 минут
    try { await save(await fetcher(url)); next[name] = now; }
    catch (e) { console.warn(`[blocklist] ${name}: ${e instanceof Error ? e.message : String(e)}`); }
  };

  await job('op', OPENPHISH_URL, async (t) => {
    const p = parseOpenPhish(t);
    if (!p.hosts.length && !p.urls.length) throw new Error('пустой список');
    await kv.put(K.opH, pack(p.hosts), { expirationTtl: TTL });
    await kv.put(K.opU, pack(p.urls), { expirationTtl: TTL });
  });
  await job('pd', PHISHDB_URL, async (t) => {
    const d = parseDomains(t);
    if (!d.length) throw new Error('пустой список');
    await kv.put(K.pdH, pack(d), { expirationTtl: TTL });
  });
  await kv.put(META_KEY, JSON.stringify(next), { expirationTtl: TTL });
}

// Копия списков в памяти воркера, чтобы не читать большой KV на каждую проверку
let mem: { at: number; opH: string; opU: string; pdH: string } | null = null;
export function resetBlocklistMemory() { mem = null; }

async function load(kv: KvLike, now: number) {
  if (mem && now - mem.at < 20 * 60_000) return mem;
  const [opH, opU, pdH] = await Promise.all([kv.get(K.opH), kv.get(K.opU), kv.get(K.pdH)]);
  mem = { at: now, opH: opH ?? '', opU: opU ?? '', pdH: pdH ?? '' };
  return mem;
}

// Возвращает название списка, в котором найден сайт, или null
export async function checkBlocklists(kv: KvLike, url: string, now = Date.now()): Promise<string | null> {
  const host = hostOf(url);
  if (!host) return null;
  // Если списков ещё нет (первая проверка до первого запуска cron) — один раз скачиваем
  try { if (!(await kv.get(META_KEY))) await refreshBlocklists(kv, now); } catch { /* не страшно */ }
  const l = await load(kv, now);
  const bare = host.replace(/^www\./, '');
  // сам домен и его родительские (a.b.evil.com → b.evil.com → evil.com)
  const parts = bare.split('.');
  const candidates: string[] = [];
  for (let i = 0; i <= parts.length - 2; i++) candidates.push(parts.slice(i).join('.'));
  const full = strip(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`);
  for (const c of candidates) if (l.opH.includes(`\n${c}\n`)) return 'OpenPhish';
  if (l.opU && l.opU.includes(`\n${full}\n`)) return 'OpenPhish';
  for (const c of candidates) if (l.pdH.includes(`\n${c}\n`)) return 'Phishing.Database';
  return null;
}
