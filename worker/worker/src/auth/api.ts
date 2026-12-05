// auth/api.ts — адреса входа и профиля для сайта.
//   GET  /auth/config                    — { bot: имя бота | null }
//   POST /auth/register {email,password,name,demoKey?} → { token, user }
//   POST /auth/login    {email,password,demoKey?}      → { token, user }
//   POST /auth/telegram {}                             → { code, exp, bot }; с сессией — привязать Telegram
//   POST /auth/telegram/poll {code,demoKey?}           → { status: wait | expired | ok (+token,user) | linked (+user) }
//   GET  /auth/me · POST /auth/logout · /auth/profile {name} · /auth/password {email?,password,old?} · /auth/unlink {what}
//   POST /auth/wallets/add {chain,address,label} · /auth/wallets/remove {id}
// Сессия — Authorization: Bearer s_…; demoKey — ключ анонимных демо-счетов браузера: после входа они переходят в профиль.
import type { Env } from '../env';
import { callAuth, type AuthOp } from './hub';
import { callDemo } from '../demo/hub';
import { ownerOf, userOwner } from '../demo/api';
import { getBotName } from '../alerts/telegram';

type Res = { status: number; body: any };
const bad = (status: number, error: string, message: string): Res => ({ status, body: { error, message } });

async function botName(env: Env): Promise<string | null> {
  if (env.BOT_USERNAME) return env.BOT_USERNAME.replace(/^@/, '');
  return env.TELEGRAM_BOT_TOKEN ? getBotName(env.TELEGRAM_BOT_TOKEN) : null;
}

// Анонимные демо-счета браузера → в профиль (ошибки не мешают входу)
async function adopt(env: Env, r: Res, demoKey: unknown) {
  if (r.status !== 200 || !env.DEMO || typeof demoKey !== 'string' || !r.body?.user?.id) return;
  try {
    const from = await ownerOf(demoKey);
    if (from) await callDemo(env.DEMO, 'adopt', [from, await userOwner(r.body.user.id)]);
  } catch (e) {
    console.warn(`[auth] adopt: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export async function handleAuth(request: Request, path: string, env: Env, session: string): Promise<Res> {
  const ns = env.AUTH!;
  const op = path.replace(/^\/auth\/?/, '');
  if (op === 'config' && request.method === 'GET') {
    return { status: 200, body: { bot: await botName(env).catch(() => null) } };
  }
  if (op === 'me' && request.method === 'GET') return callAuth(ns, 'me', [session]);
  if (request.method !== 'POST') return bad(405, 'method_not_allowed', 'Нужен POST.');
  let b: Record<string, any> = {};
  try { b = ((await request.json()) as Record<string, any>) ?? {}; } catch { /* пустое тело */ }
  if (typeof b !== 'object') b = {};

  const simple: Record<string, [AuthOp, unknown[]]> = {
    logout: ['logout', [session]],
    profile: ['profile', [session, { name: b.name }]],
    password: ['setPassword', [session, { email: b.email, password: b.password, old: b.old }]],
    unlink: ['unlink', [session, b.what]],
    'wallets/add': ['addWallet', [session, { chain: b.chain, address: b.address, label: b.label }]],
    'wallets/remove': ['removeWallet', [session, b.id]],
  };
  if (simple[op]) return callAuth(ns, simple[op][0], simple[op][1]);

  if (op === 'register' || op === 'login') {
    const r = await callAuth(ns, op, [{ email: b.email, password: b.password, name: b.name }]);
    await adopt(env, r, b.demoKey);
    return r;
  }
  if (op === 'telegram') {
    const bot = await botName(env).catch(() => null);
    if (!bot) return bad(503, 'telegram_off', 'Вход через Telegram пока не настроен.');
    const r = await callAuth(ns, 'tgStart', session ? [session] : []);
    return r.status === 200 ? { status: 200, body: { ...r.body, bot } } : r;
  }
  if (op === 'telegram/poll') {
    const r = await callAuth(ns, 'tgPoll', [b.code]);
    if (r.body?.status === 'ok') await adopt(env, r, b.demoKey);
    return r;
  }
  return bad(404, 'not_found', 'Такого действия нет.');
}
