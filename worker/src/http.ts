// http.ts — запросы JSON с таймаутом.
async function request<T>(url: string, init: RequestInit & { cf?: unknown }, timeoutMs: number): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return (await r.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

// cacheSec > 0 — просим Cloudflare закэшировать ответ в сети (общий кэш для всех экземпляров воркера)
export function getJson<T = unknown>(url: string, timeoutMs = 6000, headers: Record<string, string> = {}, cacheSec = 0): Promise<T> {
  const init: RequestInit & { cf?: unknown } = { headers: { accept: 'application/json', ...headers } };
  if (cacheSec > 0) init.cf = { cacheEverything: true, cacheTtl: cacheSec };
  return request<T>(url, init, timeoutMs);
}

export function postJson<T = unknown>(url: string, body: unknown, timeoutMs = 6000): Promise<T> {
  return request<T>(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  }, timeoutMs);
}
