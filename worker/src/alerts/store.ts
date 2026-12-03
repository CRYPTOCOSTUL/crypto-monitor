// store.ts — подписки и снимки проверок в Cloudflare KV.
//   sub:<chatId>        → массив токенов, за которыми следит этот чат
//   snap:<сеть>:<адрес> → результат прошлой проверки токена
import { recordInto, type TopMap } from './top';
import type { KvLike } from '../env';
import type { Chain } from '../types';
import type { Snapshot } from './diff';
import { DEFAULT_SETTINGS, normalizeSettings, type Settings } from './settings';

export interface Sub { chain: Chain; address: string; addedAt: string }
export const MAX_REF_BONUS = 5;
export const PRO_SUBS = 25;
export const MAX_SUBS = 5;

export const tokenKey = (chain: Chain, address: string) =>
  `${chain}:${chain === 'sol' ? address : address.toLowerCase()}`;

export class AlertStore {
  constructor(private kv: KvLike) {}

  async getSubs(chatId: string): Promise<Sub[]> {
    const raw = await this.kv.get(`sub:${chatId}`);
    if (!raw) return [];
    try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
  }

  private save(chatId: string, subs: Sub[]) {
    return subs.length ? this.kv.put(`sub:${chatId}`, JSON.stringify(subs)) : this.kv.delete(`sub:${chatId}`);
  }

  async addSub(chatId: string, chain: Chain, address: string, max: number = MAX_SUBS): Promise<'added' | 'exists' | 'limit'> {
    const subs = await this.getSubs(chatId);
    const key = tokenKey(chain, address);
    if (subs.some((s) => tokenKey(s.chain, s.address) === key)) return 'exists';
    if (subs.length >= max) return 'limit';
    subs.push({ chain, address, addedAt: new Date().toISOString() });
    await this.save(chatId, subs);
    return 'added';
  }

  // number — порядковый номер из списка (с 1)
  async removeSub(chatId: string, number: number): Promise<Sub | null> {
    const subs = await this.getSubs(chatId);
    if (!Number.isInteger(number) || number < 1 || number > subs.length) return null;
    const [removed] = subs.splice(number - 1, 1);
    await this.save(chatId, subs);
    return removed;
  }

  async clearSubs(chatId: string): Promise<void> {
    await this.kv.delete(`sub:${chatId}`);
  }

  async listChats(): Promise<string[]> {
    const chats: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.kv.list({ prefix: 'sub:', cursor });
      for (const k of page.keys) chats.push(k.name.slice(4));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return chats;
  }

  // Настройки оповещений чата
  async getSettings(chatId: string): Promise<Settings> {
    const raw = await this.kv.get(`cfg:${chatId}`);
    if (!raw) return { ...DEFAULT_SETTINGS };
    try { return normalizeSettings(JSON.parse(raw)); } catch { return { ...DEFAULT_SETTINGS }; }
  }
  async setSettings(chatId: string, s: Settings): Promise<void> {
    await this.kv.put(`cfg:${chatId}`, JSON.stringify(s));
    // Отдельный список подписанных на новые токены: у них может не быть слежения за конкретными токенами
    if (s.newTokens) await this.kv.put(`nt:${chatId}`, '1'); else await this.kv.delete(`nt:${chatId}`);
  }
  async listNewTokenChats(): Promise<string[]> {
    const chats: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.kv.list({ prefix: 'nt:', cursor });
      for (const k of page.keys) chats.push(k.name.slice(3));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return chats;
  }

  // Прошлая сводка: дата отправки и состояние токенов на тот момент
  async getDigestBase(chatId: string): Promise<import('./digest').DigestBase | null> {
    const raw = await this.kv.get(`dg:${chatId}`);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return null; }
  }
  setDigestBase(chatId: string, b: import('./digest').DigestBase): Promise<void> {
    return this.kv.put(`dg:${chatId}`, JSON.stringify(b));
  }

  // Оповещения, которые ждут конца тихих часов (не больше 10 на чат, хранятся двое суток)
  async addPending(chatId: string, text: string): Promise<void> {
    const list = await this.getPending(chatId);
    if (list.includes(text)) return;
    list.push(text);
    await this.kv.put(`pend:${chatId}`, JSON.stringify(list.slice(-10)), { expirationTtl: 2 * 86400 });
  }
  async getPending(chatId: string): Promise<string[]> {
    const raw = await this.kv.get(`pend:${chatId}`);
    if (!raw) return [];
    try { const v = JSON.parse(raw); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
  }
  async takePending(chatId: string): Promise<string[]> {
    const list = await this.getPending(chatId);
    await this.kv.delete(`pend:${chatId}`);
    return list;
  }
  async listPendingChats(): Promise<string[]> {
    const chats: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.kv.list({ prefix: 'pend:', cursor });
      for (const k of page.keys) chats.push(k.name.slice(5));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return chats;
  }

  async getSnap(chain: Chain, address: string): Promise<Snapshot | null> {
    const raw = await this.kv.get(`snap:${tokenKey(chain, address)}`);
    if (!raw) return null;
    try { return JSON.parse(raw) as Snapshot; } catch { return null; }
  }

  // Группы: автопроверка включена по умолчанию
  async getGroupAuto(chatId: string): Promise<boolean> {
    return (await this.kv.get(`grp:${chatId}`)) !== 'off';
  }
  async setGroupAuto(chatId: string, on: boolean): Promise<void> {
    if (on) await this.kv.delete(`grp:${chatId}`); else await this.kv.put(`grp:${chatId}`, 'off');
  }
  // Один и тот же адрес в одном чате не проверяем чаще, чем раз в 30 минут
  async groupCooling(chatId: string, key: string): Promise<boolean> {
    return (await this.kv.get(`gc:${chatId}:${key}`)) !== null;
  }
  markGroupChecked(chatId: string, key: string): Promise<void> {
    return this.kv.put(`gc:${chatId}:${key}`, '1', { expirationTtl: 30 * 60 });
  }

  // Рефералы: за каждого приглашённого друга лимит слежения растёт на 1 (не больше MAX_REF_BONUS)
  async refCount(chatId: string): Promise<number> { return Number(await this.kv.get(`ref:n:${chatId}`)) || 0; }
  async subLimit(chatId: string, now = Date.now()): Promise<number> {
    const free = MAX_SUBS + Math.min(await this.refCount(chatId), MAX_REF_BONUS);
    return (await this.isPro(chatId, now)) ? Math.max(PRO_SUBS, free) : free;
  }

  // Pro: дата окончания подписки (мс)
  async proUntil(chatId: string): Promise<number> { return Number(await this.kv.get(`pro:${chatId}`)) || 0; }
  async isPro(chatId: string, now = Date.now()): Promise<boolean> { return (await this.proUntil(chatId)) > now; }
  setProUntil(chatId: string, until: number): Promise<void> { return this.kv.put(`pro:${chatId}`, String(until)); }
  async listProChats(now = Date.now()): Promise<string[]> {
    const out: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.kv.list({ prefix: 'pro:', cursor });
      for (const k of page.keys) { const id = k.name.slice(4); if (await this.isPro(id, now)) out.push(id); }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return out;
  }
  markKnown(chatId: string): Promise<void> { return this.kv.put(`known:${chatId}`, '1'); }
  // Засчитываем приглашение, только если человек действительно новый и пришёл не по своей ссылке
  async registerReferral(invitee: string, inviter: string): Promise<'ok' | 'self' | 'known'> {
    if (invitee === inviter) return 'self';
    if ((await this.kv.get(`ref:by:${invitee}`)) || (await this.kv.get(`known:${invitee}`))
        || (await this.kv.get(`sub:${invitee}`)) || (await this.kv.get(`cfg:${invitee}`))) return 'known';
    await this.kv.put(`ref:by:${invitee}`, inviter);
    await this.kv.put(`ref:n:${inviter}`, String((await this.refCount(inviter)) + 1));
    return 'ok';
  }

  // Жалобы на скам: счётчик по токену, один человек — одна жалоба
  async addReport(chain: Chain | 'any', address: string, chatId: string): Promise<{ result: 'added' | 'dup'; total: number }> {
    const key = `rep:${tokenKey(chain as Chain, address)}`;
    let rep: { n: number; u: string[] } = { n: 0, u: [] };
    const raw = await this.kv.get(key);
    if (raw) { try { const v = JSON.parse(raw); if (v && Array.isArray(v.u)) rep = { n: Number(v.n) || v.u.length, u: v.u }; } catch { /* пусто */ } }
    if (rep.u.includes(chatId)) return { result: 'dup', total: rep.n };
    rep.u = [...rep.u, chatId].slice(-200);
    rep.n++;
    await this.kv.put(key, JSON.stringify(rep));
    return { result: 'added', total: rep.n };
  }
  async reportCount(chain: Chain, address: string): Promise<number> {
    // жалобы на конкретную сеть + жалобы, где сеть не удалось определить (по адресу)
    const read = async (c: string) => {
      const raw = await this.kv.get(`rep:${tokenKey(c as Chain, address)}`);
      if (!raw) return 0;
      try { return Number(JSON.parse(raw).n) || 0; } catch { return 0; }
    };
    return (await read(chain)) + (await read('any'));
  }

  // Рейтинг недели: одна запись на неделю (таблица токенов со счётчиками)
  async getTop(week: string): Promise<TopMap> {
    const raw = await this.kv.get(`top:${week}`);
    if (!raw) return {};
    try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
  }
  async recordCheck(week: string, r: import('../types').CheckResponse): Promise<void> {
    const map = await this.getTop(week);
    recordInto(map, r);
    await this.kv.put(`top:${week}`, JSON.stringify(map), { expirationTtl: 28 * 86400 });
  }
  async topPosted(week: string): Promise<boolean> { return (await this.kv.get(`topposted:${week}`)) !== null; }
  markTopPosted(week: string): Promise<void> { return this.kv.put(`topposted:${week}`, '1', { expirationTtl: 28 * 86400 }); }

  // Временные записи (коды привязки сайта, сессии): ключ → значение с временем жизни
  setTemp(key: string, value: string, ttlSec: number): Promise<void> {
    return this.kv.put(key, value, { expirationTtl: ttlSec });
  }
  getTemp(key: string): Promise<string | null> { return this.kv.get(key); }
  delTemp(key: string): Promise<void> { return this.kv.delete(key); }

  putSnap(chain: Chain, address: string, snap: Snapshot): Promise<void> {
    return this.kv.put(`snap:${tokenKey(chain, address)}`, JSON.stringify(snap));
  }
}
