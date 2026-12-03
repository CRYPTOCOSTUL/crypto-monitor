// ratelimit.ts — ограничение числа запросов с одного IP (скользящее окно в памяти).
// Работает в пределах одного экземпляра воркера. Для строгого лимита позже
// можно заменить на Cloudflare Rate Limiting или KV.

export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private limit: number, private windowMs = 60_000) {}

  check(key: string, now = Date.now()): { ok: boolean; retryAfterSec: number } {
    const fresh = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (fresh.length >= this.limit) {
      this.hits.set(key, fresh);
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((fresh[0] + this.windowMs - now) / 1000)) };
    }
    fresh.push(now);
    this.hits.set(key, fresh);
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits) if (v.every((t) => now - t >= this.windowMs)) this.hits.delete(k);
    }
    return { ok: true, retryAfterSec: 0 };
  }
}
