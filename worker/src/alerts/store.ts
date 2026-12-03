// store.ts — подписки и снимки проверок в Cloudflare KV.
//   sub:<chatId>        → массив токенов, за которыми следит этот чат
//   snap:<сеть>:<адрес> → результат прошлой проверки токена
import type { KvLike } from '../env';
import type { Chain } from '../types';
import type { Snapshot } from './diff';

export interface Sub { chain: Chain; address: string; addedAt: string }
export const MAX_SUBS = 20;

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

  async addSub(chatId: string, chain: Chain, address: string): Promise<'added' | 'exists' | 'limit'> {
    const subs = await this.getSubs(chatId);
    const key = tokenKey(chain, address);
    if (subs.some((s) => tokenKey(s.chain, s.address) === key)) return 'exists';
    if (subs.length >= MAX_SUBS) return 'limit';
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

  async getSnap(chain: Chain, address: string): Promise<Snapshot | null> {
    const raw = await this.kv.get(`snap:${tokenKey(chain, address)}`);
    if (!raw) return null;
    try { return JSON.parse(raw) as Snapshot; } catch { return null; }
  }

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
