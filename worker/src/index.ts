// index.ts — Cloudflare Worker: проверка токенов, оповещения, демо-торговля (/demo) и новости (/news).
import { cachedSiteRisk, cachedWalletRisk } from './threatCheck';
import { hostOf } from './sources/threats';
import { refreshBlocklists } from './sources/blocklist';
import { validateInput } from './validate';
import { configureGecko } from './sources/gecko';
import { TtlCache } from './cache';
import { RateLimiter } from './ratelimit';
import { detectChains, type DetectedChain } from './sources/dexscreener';
import { cachedCheck } from './check';
import { readHistory } from './history';
import { handleUpdate } from './alerts/bot';
import { runAlerts } from './alerts/cron';
import { storeFor } from './alerts/store';
import { pickScam, prevWeekStart, sortedTop, weekLabel, weekStart } from './alerts/top';
import { DEFAULT_AMOUNT, MAX_AMOUNT, MIN_AMOUNT, parseAmount, simulate } from './alerts/whatif';
import { endSession, portfolioFor, redeemLinkCode, sessionChat } from './alerts/link';
import { handleDemo } from './demo/api';
import { handleAuth } from './auth/api';
import { callAuth } from './auth/hub';
import { walletBalances, type WalletBalances } from './wallets/balances';
import { isWalletAddress } from '../../src/lib/wallets.js';
import { fetchNews } from './news';
import type { Env, Ctx } from './env';

export type { Env };
// Durable Object со счётчиками (привязка COUNTERS в wrangler.toml)
export { Counters } from './counters';
// Durable Object с демо-счетами (привязка DEMO)
export { DemoHub } from './demo/hub';
// Durable Object с пользователями (привязка AUTH)
export { AuthHub } from './auth/hub';

const detectCache = new TtlCache<DetectedChain[]>(5 * 60 * 1000, 500);
const EVM_ADDR = /^0x[0-9a-fA-F]{40}$/;
let limiter: RateLimiter | null = null;
const linkLimiter = new RateLimiter(8); // попыток ввода кода в минуту с одного адреса
const demoLimiter = new RateLimiter(120); // запросов демо-торговли в минуту с одного адреса
const authLimiter = new RateLimiter(40);  // запросов входа и профиля в минуту с одного адреса
const balanceLimiter = new RateLimiter(20); // запросов балансов кошельков в минуту
const balanceCache = new TtlCache<WalletBalances>(60_000, 300);
// Сессия → пользователь: чтобы не спрашивать хранилище на каждый запрос демо-торговли
const sessionCache = new TtlCache<string>(60_000, 2000);

async function resolveUser(env: Env, token: string): Promise<string | null> {
  if (!env.AUTH) return null;
  const hit = sessionCache.get(token);
  if (hit) return hit;
  const r = await callAuth(env.AUTH, 'resolve', [token]);
  const uid = r.status === 200 && typeof r.body === 'string' ? r.body : null;
  if (uid) sessionCache.set(token, uid);
  return uid;
}
let limiterSize = 0;

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

function errorJson(status: number, error: string, message: string, extra: Record<string, string> = {}) {
  return json({ error, message }, status, extra);
}

function allowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type, authorization',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
}


const bearer = (req: Request) => (/^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1] ?? '');

async function handlePortfolio(request: Request, url: URL, env: Env, cors: Record<string, string>): Promise<Response> {
  if (!env.ALERTS) return errorJson(503, 'alerts_not_configured', 'Оповещения не настроены.', cors);
  const store = storeFor(env);

  // POST /portfolio/link  {code} → {token}
  if (url.pathname === '/portfolio/link' && request.method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
    const rl = linkLimiter.check(ip);
    if (!rl.ok) return errorJson(429, 'rate_limited', 'Слишком много попыток. Подождите минуту.', { ...cors, 'retry-after': String(rl.retryAfterSec) });
    let code = '';
    try { const b = (await request.json()) as { code?: unknown }; code = typeof b?.code === 'string' ? b.code : ''; } catch { /* пустое тело */ }
    const token = await redeemLinkCode(store, code);
    if (!token) return errorJson(400, 'bad_code', 'Код неверный или устарел. Отправьте боту /link и введите новый.', cors);
    return json({ token }, 200, cors);
  }

  // GET /portfolio  (Authorization: Bearer <ключ>) → {items}
  if (url.pathname === '/portfolio' && request.method === 'GET') {
    const chatId = await sessionChat(store, bearer(request));
    if (!chatId) return errorJson(401, 'unauthorized', 'Сайт не привязан к Telegram. Привяжите его заново.', cors);
    return json({ items: await portfolioFor(store, chatId) }, 200, cors);
  }

  // POST /portfolio/unlink  (Authorization: Bearer <ключ>) — отозвать ключ
  if (url.pathname === '/portfolio/unlink' && request.method === 'POST') {
    await endSession(store, bearer(request));
    return json({ ok: true }, 200, cors);
  }

  return errorJson(404, 'not_found', 'Такого адреса нет.', cors);
}

export default {
  async fetch(request: Request, env: Env, ctx: Ctx): Promise<Response> {
    configureGecko(env.COINGECKO_API_KEY);
    const url = new URL(request.url);

    // Вебхук Telegram: приходит от серверов Telegram (без Origin), защищён секретным заголовком
    if (url.pathname === '/telegram/webhook' && request.method === 'POST') {
      if (!env.TELEGRAM_WEBHOOK_SECRET || !env.TELEGRAM_BOT_TOKEN || !env.ALERTS) {
        return errorJson(503, 'alerts_not_configured', 'Оповещения не настроены.');
      }
      if (request.headers.get('x-telegram-bot-api-secret-token') !== env.TELEGRAM_WEBHOOK_SECRET) {
        return errorJson(403, 'forbidden', 'Нет доступа.');
      }
      let update: unknown = null;
      try { update = await request.json(); } catch { /* пустой или битый запрос */ }
      if (update) ctx.waitUntil(handleUpdate(update, env).catch((e) => console.warn(`[bot] ${e instanceof Error ? e.message : String(e)}`)));
      return json({ ok: true });
    }

    const origin = request.headers.get('origin');
    const allowed = allowedOrigins(env);

    let cors: Record<string, string> = {};
    if (origin) {
      if (!allowed.includes(origin)) {
        return errorJson(403, 'origin_not_allowed', 'Этот сайт не имеет доступа к сервису.');
      }
      cors = corsHeaders(origin);
    }

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    // Сайт ↔ Telegram: привязка по коду и список слежения («Мои токены»)
    if (url.pathname.startsWith('/portfolio')) {
      try {
        return await handlePortfolio(request, url, env, cors);
      } catch {
        return errorJson(500, 'internal_error', 'Что-то пошло не так. Попробуйте ещё раз.', cors);
      }
    }

    // Вход, профиль и кошельки пользователя
    if (url.pathname.startsWith('/auth/')) {
      if (!env.AUTH) return errorJson(503, 'auth_not_configured', 'Вход пока недоступен.', cors);
      const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
      // опрос входа через Telegram идёт раз в 2 секунды — его не считаем
      if (url.pathname !== '/auth/telegram/poll') {
        const rl = authLimiter.check(ip);
        if (!rl.ok) return errorJson(429, 'rate_limited', 'Слишком много попыток. Подождите минуту.', { ...cors, 'retry-after': String(rl.retryAfterSec) });
      }
      try {
        const token = bearer(request);
        if (url.pathname === '/auth/logout') sessionCache.set(token, '');
        const r = await handleAuth(request, url.pathname, env, token);
        return json(r.body, r.status, cors);
      } catch (e) {
        console.warn(`[auth] ${e instanceof Error ? e.message : String(e)}`);
        return errorJson(502, 'auth_failed', 'Сервис входа временно недоступен. Попробуйте ещё раз.', cors);
      }
    }

    // Монеты на кошельке: GET /balances?chain=evm|sol|btc|ton|tron&address=…
    if (url.pathname === '/balances' && request.method === 'GET') {
      const chain = url.searchParams.get('chain') ?? '';
      const address = (url.searchParams.get('address') ?? '').trim();
      if (!isWalletAddress(chain, address)) return errorJson(400, 'bad_request', 'Адрес не подходит к выбранной сети.', cors);
      const key = `${chain}:${chain === 'evm' ? address.toLowerCase() : address}`;
      const hit = balanceCache.get(key);
      if (hit) return json(hit, 200, cors);
      const rl = balanceLimiter.check(request.headers.get('cf-connecting-ip') ?? 'unknown');
      if (!rl.ok) return errorJson(429, 'rate_limited', 'Слишком много запросов. Подождите минуту.', { ...cors, 'retry-after': String(rl.retryAfterSec) });
      try {
        const r = await walletBalances(chain, address);
        balanceCache.set(key, r);
        return json(r, 200, cors);
      } catch (e) {
        console.warn(`[balances] ${chain}: ${e instanceof Error ? e.message : String(e)}`);
        return errorJson(502, 'balances_failed', 'Не удалось получить баланс кошелька. Попробуйте позже.', cors);
      }
    }

    // Демо-торговля: счета, сделки и рейтинг трейдеров
    if (url.pathname === '/demo' || url.pathname.startsWith('/demo/')) {
      if (!env.DEMO) return errorJson(503, 'demo_not_configured', 'Демо-торговля пока недоступна.', cors);
      const rl = demoLimiter.check(request.headers.get('cf-connecting-ip') ?? 'unknown');
      if (!rl.ok) return errorJson(429, 'rate_limited', 'Слишком много запросов. Подождите немного.', { ...cors, 'retry-after': String(rl.retryAfterSec) });
      try {
        const r = await handleDemo(request, url.pathname, env.DEMO, bearer(request), (t) => resolveUser(env, t));
        return json(r.body, r.status, cors);
      } catch (e) {
        console.warn(`[demo] ${e instanceof Error ? e.message : String(e)}`);
        return errorJson(502, 'demo_failed', 'Сервис демо-торговли временно недоступен. Попробуйте ещё раз.', cors);
      }
    }

    if (request.method !== 'GET') return errorJson(405, 'method_not_allowed', 'Поддерживаются только GET-запросы.', cors);

    // Новости криптовалют (Investing.com)
    if (url.pathname === '/news') {
      try {
        return json({ src: 'Investing.com', items: await fetchNews() }, 200, { ...cors, 'cache-control': 'public, max-age=300' });
      } catch (e) {
        console.warn(`[news] ${e instanceof Error ? e.message : String(e)}`);
        return errorJson(502, 'news_failed', 'Не удалось загрузить новости. Попробуйте позже.', cors);
      }
    }

    try {
      if (url.pathname === '/health') return json({ ok: true }, 200, cors);
      if (!['/check', '/detect', '/wallet', '/site', '/top', '/reports', '/whatif', '/history'].includes(url.pathname)) return errorJson(404, 'not_found', 'Такого адреса нет.', cors);

      // Лимит запросов
      const perMin = Math.max(1, Number(env.RATE_LIMIT_PER_MIN) || 30);
      if (!limiter || limiterSize !== perMin) { limiter = new RateLimiter(perMin); limiterSize = perMin; }
      const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
      const rl = limiter.check(ip);
      if (!rl.ok) {
        return errorJson(429, 'rate_limited', 'Слишком много запросов. Подождите немного и попробуйте снова.',
          { ...cors, 'retry-after': String(rl.retryAfterSec) });
      }

      // Рейтинг недели: прошлая неделя, а если её нет — текущая
      if (url.pathname === '/top') {
        if (!env.ALERTS) return errorJson(503, 'alerts_not_configured', 'Рейтинг пока недоступен.', cors);
        const store = storeFor(env);
        const now = Date.now();
        let week = prevWeekStart(now), current = false;
        let map = await store.getTop(week);
        if (!Object.keys(map).length) { week = weekStart(now); current = true; map = await store.getTop(week); }
        const all = sortedTop(map);
        return json({ week, label: weekLabel(week), current, entries: all.slice(0, 10), scam: pickScam(all) }, 200, cors);
      }

      // Сколько жалоб на токен
      if (url.pathname === '/reports') {
        const rv = validateInput(url.searchParams.get('chain'), url.searchParams.get('address'));
        if (!rv.ok) return errorJson(400, 'bad_request', rv.message, cors);
        if (!env.ALERTS) return json({ count: 0 }, 200, cors);
        return json({ count: await storeFor(env).reportCount(rv.chain, rv.address) }, 200, cors);
      }

      // История риска токена за 30 дней
      if (url.pathname === '/history') {
        const hv = validateInput(url.searchParams.get('chain'), url.searchParams.get('address'));
        if (!hv.ok) return errorJson(400, 'bad_request', hv.message, cors);
        if (!env.ALERTS) return json({ points: [] }, 200, cors);
        return json({ points: await readHistory(env.ALERTS, hv.chain, hv.address) }, 200, cors);
      }

      // «Что если вложить»: расчёт по результату проверки
      if (url.pathname === '/whatif') {
        const wv = validateInput(url.searchParams.get('chain'), url.searchParams.get('address'));
        if (!wv.ok) return errorJson(400, 'bad_request', wv.message, cors);
        const raw = url.searchParams.get('amount');
        const amount = raw === null || raw === '' ? DEFAULT_AMOUNT : parseAmount(raw);
        if (amount === null || amount < MIN_AMOUNT || amount > MAX_AMOUNT) {
          return errorJson(400, 'bad_request', `Сумма должна быть от $${MIN_AMOUNT} до $${MAX_AMOUNT.toLocaleString('en-US')}.`, cors);
        }
        const { result } = await cachedCheck(wv.chain, wv.address, env);
        if (result.level === 'unknown') return json({ chain: result.chain, address: result.address, level: 'unknown' }, 200, cors);
        return json({ chain: result.chain, address: result.address, level: result.level, score: result.score, sim: simulate(amount, result) }, 200, cors);
      }

      // Проверка кошелька (EVM или Solana)
      if (url.pathname === '/wallet') {
        const a = (url.searchParams.get('address') ?? '').trim();
        const kind = EVM_ADDR.test(a) ? 'evm' : validateInput('sol', a).ok ? 'sol' : null;
        if (!kind) return errorJson(400, 'bad_request', 'Нужен адрес кошелька: 0x… (EVM) или адрес Solana.', cors);
        try {
          return json({ kind, address: a, ...(await cachedWalletRisk(env, a, kind)) }, 200, cors);
        } catch (e) {
          console.warn(`[source-fail] wallet: ${e instanceof Error ? e.message : String(e)}`);
          return errorJson(502, 'check_failed', 'Не удалось проверить адрес. Попробуйте позже.', cors);
        }
      }

      // Проверка сайта на фишинг
      if (url.pathname === '/site') {
        const raw = (url.searchParams.get('url') ?? '').trim();
        if (!raw || raw.length > 500 || /\s/.test(raw) || !hostOf(raw) || !hostOf(raw)!.includes('.')) {
          return errorJson(400, 'bad_request', 'Нужна ссылка или домен сайта, например https://example.com.', cors);
        }
        return json(await cachedSiteRisk(env, raw), 200, cors);
      }

      // Определение сети по адресу (EVM)
      if (url.pathname === '/detect') {
        const a = (url.searchParams.get('address') ?? '').trim();
        if (!EVM_ADDR.test(a)) return errorJson(400, 'bad_request', 'Нужен EVM-адрес: 0x и 40 символов.', cors);
        const k = a.toLowerCase();
        let chains = detectCache.get(k);
        if (!chains) {
          try {
            chains = await detectChains(a, env.ALERTS);
          } catch (e) {
            console.warn(`[source-fail] detect: ${e instanceof Error ? e.message : String(e)}`);
            return errorJson(502, 'detect_failed', 'Не удалось определить сеть. Выберите её вручную.', cors);
          }
          detectCache.set(k, chains);
        }
        return json({ address: a, chains }, 200, cors);
      }

      // Проверка входа
      const v = validateInput(url.searchParams.get('chain'), url.searchParams.get('address'));
      if (!v.ok) return errorJson(400, 'bad_request', v.message, cors);

      const { result, hit } = await cachedCheck(v.chain, v.address, env);
      return json(result, 200, { ...cors, 'x-cache': hit ? 'HIT' : 'MISS' });
    } catch {
      return errorJson(500, 'internal_error', 'Что-то пошло не так. Попробуйте ещё раз.', cors);
    }
  },

  // Запускается по расписанию (Cron Trigger): перепроверка токенов, за которыми следят
  async scheduled(_event: unknown, env: Env, ctx: Ctx): Promise<void> {
    configureGecko(env.COINGECKO_API_KEY);
    if (env.ALERTS) ctx.waitUntil(refreshBlocklists(env.ALERTS).catch((e) => console.warn(`[blocklist] ${e instanceof Error ? e.message : String(e)}`)));
    ctx.waitUntil(runAlerts(env).catch((e) => console.warn(`[cron] ${e instanceof Error ? e.message : String(e)}`)));
  },
};
