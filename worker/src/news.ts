// news.ts — новости криптовалют Investing.com (RSS). Отдаём заголовок, ссылку, время и картинку; тексты статей не берём.
import { TtlCache } from './cache';

export interface NewsItem { title: string; link: string; t: number | null; image: string | null }
const FEED = 'https://ru.investing.com/rss/news_301.rss';
const cache = new TtlCache<NewsItem[]>(10 * 60 * 1000, 4);

const decode = (s: string) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&amp;/g, '&')
  .trim();

// pubDate у Investing — «2026-12-04 14:21:48» по Гринвичу
function parseDate(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s.trim());
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

export function parseRss(xml: string): NewsItem[] {
  const out: NewsItem[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const body = m[1];
    const tag = (name: string) => { const x = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(body); return x ? decode(x[1]) : ''; };
    const title = tag('title');
    const link = tag('link');
    if (!title || !/^https:\/\/([a-z]+\.)?investing\.com\//.test(link)) continue;
    const img = /<enclosure[^>]*url="([^"]+)"/.exec(body)?.[1] ?? null;
    out.push({ title, link, t: parseDate(tag('pubDate')), image: img && /^https:\/\//.test(img) ? decode(img) : null });
  }
  return out;
}

export async function fetchNews(): Promise<NewsItem[]> {
  const hit = cache.get('feed');
  if (hit) return hit;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(FEED, {
      signal: ctl.signal,
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; crypto-monitor)', accept: 'application/rss+xml, application/xml' },
      cf: { cacheEverything: true, cacheTtl: 600 },
    } as RequestInit);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const items = parseRss(await r.text()).slice(0, 30);
    if (!items.length) throw new Error('пустая лента');
    cache.set('feed', items);
    return items;
  } finally {
    clearTimeout(timer);
  }
}
