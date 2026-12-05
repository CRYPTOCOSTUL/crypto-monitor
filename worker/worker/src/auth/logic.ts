// auth/logic.ts — пользователи и вход: почта и пароль, Telegram (с номером телефона).
// Работает внутри Durable Object AuthHub (одна копия на весь воркер), поэтому почта и входы уникальны без гонок.
//
// Хранилище (ключ → значение):
//   user:<uid>           — пользователь (пароль — только PBKDF2-хэш)
//   idx:email:<почта>     — uid по почте
//   idx:tg:<id>           — uid по аккаунту Telegram
//   sess:<sha256(ключ)>   — сессия { uid, exp }; сам ключ знает только браузер
//   tg:<код>              — вход через бота: ждём подтверждения в Telegram (10 минут)
//   fail:<почта>          — неудачные попытки входа (после 10 — пауза 15 минут)
import { MAX_WALLETS, isWalletAddress } from '../../../src/lib/wallets.js';

export interface AuthStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
}

export class AuthError extends Error {
  constructor(public status: number, message: string, public code = 'auth_error') { super(message); }
}

export interface Wallet { id: string; chain: string; address: string; label: string; addedAt: number }
export interface User {
  id: string;
  name: string;
  email?: string;
  pass?: { salt: string; hash: string; iter: number };
  phone?: string;
  tg?: { id: string; username?: string; name?: string };
  wallets: Wallet[];
  createdAt: number;
}
export interface TgUser { id: string; username?: string; name?: string; phone?: string }

export const SESSION_TTL = 90 * 24 * 3600_000;
export const TG_CODE_TTL = 10 * 60_000;
const PBKDF2_ITER = 100_000; // больше Cloudflare Workers не разрешает
const FAIL_MAX = 10, FAIL_LOCK = 15 * 60_000;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((h) => parseInt(h, 16)));
function rand(n: number) { const a = new Uint8Array(n); crypto.getRandomValues(a); return a; }
const b64url = (a: Uint8Array) => btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export async function sha256(s: string) { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))); }

async function pbkdf2(password: string, salt: Uint8Array, iter: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
// Сравнение без утечки по времени: сравниваем хэши хэшей
async function sameSecret(a: string, b: string) { return (await sha256(`cmp:${a}`)) === (await sha256(`cmp:${b}`)); }

export const normEmail = (e: unknown) => String(e ?? '').trim().toLowerCase();
const cleanName = (n: unknown, fallback = '') => String(n ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || fallback;
export const SESSION_RE = /^s_[A-Za-z0-9_-]{43}$/;
export const TG_CODE_RE = /^[A-Za-z0-9_-]{22}$/;

function checkPassword(p: unknown): string {
  const s = String(p ?? '');
  if (s.length < 8) throw new AuthError(400, 'Пароль — не короче 8 символов.', 'weak_password');
  if (s.length > 128) throw new AuthError(400, 'Пароль слишком длинный.', 'weak_password');
  if (!/\p{L}/u.test(s) || !/\d/.test(s)) throw new AuthError(400, 'В пароле нужны и буквы, и цифры.', 'weak_password');
  return s;
}

// Что видит сайт: без хэша пароля и служебных полей
export function publicUser(u: User) {
  return {
    id: u.id, name: u.name, email: u.email ?? null, phone: u.phone ?? null,
    hasPassword: !!u.pass,
    telegram: u.tg ? { username: u.tg.username ?? null, name: u.tg.name ?? null } : null,
    wallets: u.wallets, createdAt: u.createdAt,
  };
}
export type PublicUser = ReturnType<typeof publicUser>;
type Session = { token: string; user: PublicUser };

export class AuthLogic {
  constructor(private store: AuthStorage, private now: () => number = Date.now) {}

  // ---------- сессии ----------
  // via — чем вошли: 'email' | 'telegram' (вошедший не паролем может задать новый пароль без старого)
  private async newSession(uid: string, via: string): Promise<string> {
    const token = `s_${b64url(rand(32))}`;
    await this.store.put(`sess:${await sha256(token)}`, { uid, via, exp: this.now() + SESSION_TTL });
    return token;
  }
  private async signedIn(u: User, via: string): Promise<Session> {
    return { token: await this.newSession(u.id, via), user: publicUser(u) };
  }

  // uid по ключу сессии или null
  async resolve(token: unknown): Promise<string | null> {
    return (await this.session(token))?.uid ?? null;
  }
  private async session(token: unknown): Promise<{ uid: string; via?: string } | null> {
    if (typeof token !== 'string' || !SESSION_RE.test(token)) return null;
    const k = `sess:${await sha256(token)}`;
    const s = await this.store.get<{ uid: string; via?: string; exp: number }>(k);
    if (!s) return null;
    if (s.exp < this.now()) { await this.store.delete(k); return null; }
    return s;
  }

  private async userBy(token: unknown): Promise<User> {
    const uid = await this.resolve(token);
    const u = uid ? await this.store.get<User>(`user:${uid}`) : undefined;
    if (!u) throw new AuthError(401, 'Сессия закончилась. Войдите снова.', 'unauthorized');
    if (!Array.isArray(u.wallets)) u.wallets = [];
    return u;
  }
  private save(u: User) { return this.store.put(`user:${u.id}`, u); }

  private async createUser(fields: Partial<User>): Promise<User> {
    const u: User = { id: hex(rand(12)), name: 'Трейдер', wallets: [], createdAt: this.now(), ...fields };
    await this.save(u);
    return u;
  }

  async me(token: unknown) { return publicUser(await this.userBy(token)); }

  async logout(token: unknown) {
    if (typeof token === 'string' && SESSION_RE.test(token)) await this.store.delete(`sess:${await sha256(token)}`);
    return { ok: true };
  }

  // ---------- почта и пароль ----------
  async register(body: { email?: unknown; password?: unknown; name?: unknown }): Promise<Session> {
    const email = normEmail(body.email);
    if (!EMAIL_RE.test(email)) throw new AuthError(400, 'Проверьте адрес почты.', 'bad_email');
    const password = checkPassword(body.password);
    if (await this.store.get(`idx:email:${email}`)) throw new AuthError(409, 'Эта почта уже зарегистрирована. Войдите или восстановите доступ через Telegram.', 'email_taken');
    const salt = rand(16);
    const u = await this.createUser({
      name: cleanName(body.name, email.split('@')[0].slice(0, 40)), email,
      pass: { salt: hex(salt), hash: await pbkdf2(password, salt, PBKDF2_ITER), iter: PBKDF2_ITER },
    });
    await this.store.put(`idx:email:${email}`, u.id);
    return this.signedIn(u, 'email');
  }

  async login(body: { email?: unknown; password?: unknown }): Promise<Session> {
    const email = normEmail(body.email);
    const fk = `fail:${email}`;
    const fail = (await this.store.get<{ n: number; until: number }>(fk)) ?? { n: 0, until: 0 };
    if (fail.until > this.now()) {
      throw new AuthError(429, `Слишком много неудачных попыток. Попробуйте через ${Math.ceil((fail.until - this.now()) / 60_000)} мин.`, 'locked');
    }
    const uid = EMAIL_RE.test(email) ? await this.store.get<string>(`idx:email:${email}`) : undefined;
    const u = uid ? await this.store.get<User>(`user:${uid}`) : undefined;
    const ok = !!u?.pass && await sameSecret(await pbkdf2(String(body.password ?? ''), unhex(u.pass.salt), u.pass.iter), u.pass.hash);
    if (!ok || !u) {
      const n = fail.n + 1;
      await this.store.put(fk, n >= FAIL_MAX ? { n: 0, until: this.now() + FAIL_LOCK } : { n, until: 0 });
      throw new AuthError(401, 'Неверная почта или пароль.', 'bad_credentials');
    }
    if (fail.n) await this.store.delete(fk);
    return this.signedIn(u, 'email');
  }

  // Добавить почту и пароль к аккаунту (вошли через Telegram) или сменить пароль
  async setPassword(token: unknown, body: { email?: unknown; password?: unknown; old?: unknown }) {
    const u = await this.userBy(token);
    const password = checkPassword(body.password);
    // Забыли пароль: вошли через Telegram — новый пароль можно задать без старого
    const via = (await this.session(token))?.via;
    if (u.pass && via === 'email') {
      const ok = await sameSecret(await pbkdf2(String(body.old ?? ''), unhex(u.pass.salt), u.pass.iter), u.pass.hash);
      if (!ok) throw new AuthError(400, 'Текущий пароль неверный.', 'bad_credentials');
    }
    if (!u.email) {
      const email = normEmail(body.email);
      if (!EMAIL_RE.test(email)) throw new AuthError(400, 'Укажите почту для входа.', 'bad_email');
      const other = await this.store.get<string>(`idx:email:${email}`);
      if (other && other !== u.id) throw new AuthError(409, 'Эта почта уже занята другим аккаунтом.', 'email_taken');
      u.email = email;
      await this.store.put(`idx:email:${email}`, u.id);
    }
    const salt = rand(16);
    u.pass = { salt: hex(salt), hash: await pbkdf2(password, salt, PBKDF2_ITER), iter: PBKDF2_ITER };
    await this.save(u);
    return publicUser(u);
  }

  // ---------- Telegram: сайт → бот → номер телефона → сайт ----------
  // Сайт получает код и открывает t.me/<бот>?start=lg_<код>; бот просит поделиться номером и подтверждает вход.
  async tgStart(linkToken?: unknown): Promise<{ code: string; exp: number }> {
    const link = linkToken ? (await this.userBy(linkToken)).id : undefined;
    const code = b64url(rand(16));
    const exp = this.now() + TG_CODE_TTL;
    await this.store.put(`tg:${code}`, { exp, link, uid: null });
    return { code, exp };
  }

  // Вызывает бот, когда человек поделился номером. Возвращает текст для ответа в Telegram.
  async tgConfirm(code: unknown, tg: TgUser): Promise<{ ok: boolean; message: string }> {
    if (typeof code !== 'string' || !TG_CODE_RE.test(code) || !tg?.id) return { ok: false, message: 'Ссылка для входа неверная. Начните вход на сайте заново.' };
    const k = `tg:${code}`;
    const w = await this.store.get<{ exp: number; link?: string; uid: string | null }>(k);
    if (!w || w.exp < this.now()) return { ok: false, message: 'Ссылка для входа устарела. Нажмите «Войти через Telegram» на сайте ещё раз.' };
    if (w.uid) return { ok: true, message: 'Вход уже подтверждён — вернитесь на сайт.' };
    const idx = `idx:tg:${tg.id}`;
    const owner = await this.store.get<string>(idx);
    const tgInfo = { id: tg.id, username: tg.username, name: tg.name };
    let u: User | undefined;
    if (w.link) {
      if (owner && owner !== w.link) return { ok: false, message: 'Этот Telegram уже привязан к другому профилю на сайте.' };
      u = await this.store.get<User>(`user:${w.link}`);
      if (!u) return { ok: false, message: 'Профиль не найден. Войдите на сайте заново.' };
    } else if (owner) {
      u = await this.store.get<User>(`user:${owner}`);
    }
    if (!u) {
      u = await this.createUser({ name: cleanName(tg.name, tg.username ? `@${tg.username}` : 'Трейдер') });
    }
    u.tg = tgInfo;
    if (tg.phone) u.phone = tg.phone.startsWith('+') ? tg.phone : `+${tg.phone}`;
    await this.save(u);
    await this.store.put(idx, u.id);
    await this.store.put(k, { ...w, uid: u.id });
    return { ok: true, message: w.link ? '✅ Telegram привязан к профилю. Вернитесь на сайт.' : '✅ Вход подтверждён. Вернитесь на сайт — он откроется сам.' };
  }

  // Сайт спрашивает раз в пару секунд: подтвердили ли вход в боте
  async tgPoll(code: unknown): Promise<{ status: 'wait' } | { status: 'expired' } | { status: 'linked'; user: PublicUser } | ({ status: 'ok' } & Session)> {
    if (typeof code !== 'string' || !TG_CODE_RE.test(code)) return { status: 'expired' };
    const k = `tg:${code}`;
    const w = await this.store.get<{ exp: number; link?: string; uid: string | null }>(k);
    if (!w || (!w.uid && w.exp < this.now())) { if (w) await this.store.delete(k); return { status: 'expired' }; }
    if (!w.uid) return { status: 'wait' };
    await this.store.delete(k); // код одноразовый
    const u = await this.store.get<User>(`user:${w.uid}`);
    if (!u) return { status: 'expired' };
    if (w.link) return { status: 'linked', user: publicUser(u) };
    return { status: 'ok', ...(await this.signedIn(u, 'telegram')) };
  }

  // ---------- профиль ----------
  async profile(token: unknown, patch: { name?: unknown }) {
    const u = await this.userBy(token);
    if (patch?.name !== undefined) u.name = cleanName(patch.name, u.name);
    await this.save(u);
    return publicUser(u);
  }

  // Отвязать способ входа; хотя бы один должен остаться
  async unlink(token: unknown, what: unknown) {
    const u = await this.userBy(token);
    const ways = [u.pass && u.email ? 'email' : null, u.tg ? 'telegram' : null].filter(Boolean);
    if (!ways.includes(String(what))) throw new AuthError(400, 'Такой способ входа не привязан.', 'bad_request');
    if (ways.length < 2) throw new AuthError(400, 'Это последний способ входа — сначала добавьте другой.', 'last_login');
    if (what === 'telegram' && u.tg) { await this.store.delete(`idx:tg:${u.tg.id}`); delete u.tg; delete u.phone; }
    if (what === 'email' && u.email) { await this.store.delete(`idx:email:${u.email}`); delete u.email; delete u.pass; }
    await this.save(u);
    return publicUser(u);
  }

  // ---------- кошельки ----------
  async addWallet(token: unknown, body: { chain?: unknown; address?: unknown; label?: unknown }) {
    const u = await this.userBy(token);
    const chain = String(body?.chain ?? '');
    const address = String(body?.address ?? '').trim();
    if (!isWalletAddress(chain, address)) throw new AuthError(400, 'Адрес не подходит к выбранной сети.', 'bad_address');
    const same = (w: Wallet) => w.chain === chain && (chain === 'evm' ? w.address.toLowerCase() === address.toLowerCase() : w.address === address);
    if (u.wallets.some(same)) throw new AuthError(409, 'Этот кошелёк уже добавлен.', 'exists');
    if (u.wallets.length >= MAX_WALLETS) throw new AuthError(400, `Можно добавить до ${MAX_WALLETS} кошельков.`, 'limit');
    u.wallets.push({ id: hex(rand(6)), chain, address, label: cleanName(body?.label).slice(0, 30), addedAt: this.now() });
    await this.save(u);
    return publicUser(u);
  }

  async removeWallet(token: unknown, id: unknown) {
    const u = await this.userBy(token);
    u.wallets = u.wallets.filter((w) => w.id !== id);
    await this.save(u);
    return publicUser(u);
  }
}
