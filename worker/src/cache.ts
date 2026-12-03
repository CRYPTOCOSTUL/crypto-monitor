// cache.ts — простой кэш в памяти с временем жизни.
// Работает в пределах одного экземпляра воркера, для MVP этого достаточно.
// Позже можно заменить на KV, не меняя остальной код.

export class TtlCache<T> {
  private map = new Map<string, { value: T; expires: number }>();
  constructor(private ttlMs: number, private maxEntries = 500) {}

  get(key: string, now = Date.now()): T | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.expires <= now) { this.map.delete(key); return undefined; }
    return e.value;
  }

  set(key: string, value: T, now = Date.now()): void {
    if (this.map.size >= this.maxEntries) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, { value, expires: now + this.ttlMs });
  }
}
