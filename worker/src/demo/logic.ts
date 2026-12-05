// demo/logic.ts — демо-счета на сервере: те же правила, что на сайте (src/lib/demoTrading.js), но цены берёт
// воркер, и стопы с заявками проверяются раз в минуту по минутным свечам, даже когда сайт закрыт.
//
// Владелец счёта — SHA-256 от секретного ключа, который хранит браузер. Ключ можно перенести на другое устройство.
// Хранилище (ключ → значение):
//   acc:<id>   — счёт (с полем owner)
//   own:<хэш>  — список id счетов владельца
//   active     — id счетов с открытыми позициями или заявками (их проверяет будильник)
//   chk        — время последней проверки будильником
import * as E from '../../../src/lib/demoTrading.js';
import type { Bar, PriceSource } from './prices';

export interface DemoStorage {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
  list<T>(opts: { prefix: string }): Promise<Map<string, T>>;
}

type Acc = Record<string, any> & { id: string; owner?: string };
export class DemoError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const MAX_BACK = 16 * 3600_000; // минутных свечей за раз — до 1000
const PRICE_TTL = 2000;
// Цена с экрана: принимаем, если она была на рынке за последние 2 минуты (минутные свечи)
// и не дальше 0,5% от текущей; без свечей — не дальше 0,2%. Иначе сделка идёт по цене сервера.
const SCREEN_WINDOW = 120_000;
const SCREEN_MAX = 0.005;
const SCREEN_NO_BARS = 0.002;

export interface LeaderRow { nick: string; ret: number; trades: number; leverage: number; me?: boolean }

export class DemoLogic {
  private px: { t: number; prices: Record<string, number> } = { t: 0, prices: {} };
  private board: { t: number; rows: (LeaderRow & { owner: string })[]; last: (LeaderRow & { owner: string })[] } | null = null;

  constructor(private store: DemoStorage, private src: PriceSource, private now: () => number = Date.now) {}

  // ---------- цены ----------
  async prices(syms: string[]): Promise<Record<string, number>> {
    const want = [...new Set(syms)].filter((s) => E.instrumentFor(s));
    const fresh = this.now() - this.px.t < PRICE_TTL;
    if (fresh && want.every((s) => this.px.prices[s])) return this.px.prices;
    if (!want.length) return this.px.prices;
    // запрашиваем сразу все инструменты: следующий запрос другого счёта возьмёт из памяти
    const all = E.INSTRUMENTS.map((i: { sym: string }) => i.sym);
    const got = await this.src.tickers(all);
    this.px = { t: this.now(), prices: { ...this.px.prices, ...got } };
    return this.px.prices;
  }

  // Цена, которую человек видел на экране, если она честная; иначе null
  async screenPrice(sym: string, want: unknown): Promise<number | null> {
    const w = Number(want);
    if (!E.instrumentFor(sym) || !(w > 0) || !Number.isFinite(w)) return null;
    const [px, bars] = await Promise.all([
      this.prices([sym]),
      this.src.bars(sym, this.now() - SCREEN_WINDOW).catch(() => [] as Bar[]),
    ]);
    const cur = px[sym];
    if (!(cur > 0) || Math.abs(w / cur - 1) > SCREEN_MAX) return null;
    const recent = bars.filter((b) => b.t >= this.now() - SCREEN_WINDOW - 60_000);
    if (!recent.length) return Math.abs(w / cur - 1) <= SCREEN_NO_BARS ? w : null;
    const lo = Math.min(cur, ...recent.map((b) => b.l)), hi = Math.max(cur, ...recent.map((b) => b.h));
    return w >= lo * (1 - 1e-4) && w <= hi * (1 + 1e-4) ? w : null;
  }

  private symsOf(a: Acc): string[] {
    return [...new Set([...a.positions.map((p: any) => p.sym), ...a.orders.map((o: any) => o.sym)])] as string[];
  }

  // Догоняем счёт: свечи с последней проверки (если пропущено больше полутора минут), затем текущая цена
  private async advance(acc: Acc, need: string[] = [], bars?: Record<string, Bar[]>): Promise<{ acc: Acc; prices: Record<string, number> }> {
    let a = E.normalizeAccount(acc, this.now()) as Acc;
    const now = this.now();
    const syms = [...new Set([...this.symsOf(a), ...need])];
    const prices = syms.length ? await this.prices(syms) : this.px.prices;
    if (this.symsOf(a).length) {
      const since = Math.max(a.checkedAt ?? now, (await this.store.get<number>('chk')) ?? 0, now - MAX_BACK);
      if (bars || now - since > 90_000) {
        const got: Record<string, Bar[]> = {};
        for (const s of this.symsOf(a)) {
          try {
            const list = bars?.[s] ?? await this.src.bars(s, since - 60_000);
            got[s] = list.filter((b) => b.t >= since - 60_000);
          } catch { /* свечи не пришли — проверим по текущей цене */ }
        }
        a = E.processBars(a, got, now).acc as Acc;
      }
      a = E.tick(a, prices, now).acc as Acc;
    }
    a = E.rollWeek(a, prices, now) as Acc;
    a.checkedAt = now;
    return { acc: a, prices };
  }

  private async ids(owner: string): Promise<string[]> {
    return (await this.store.get<string[]>(`own:${owner}`)) ?? [];
  }

  private async load(owner: string, id: string): Promise<Acc> {
    const a = await this.store.get<Acc>(`acc:${id}`);
    if (!a || a.owner !== owner) throw new DemoError(404, 'Счёт не найден');
    return a;
  }

  private async save(a: Acc): Promise<void> {
    await this.store.put(`acc:${a.id}`, a);
    const active = new Set((await this.store.get<string[]>('active')) ?? []);
    const busy = a.positions.length > 0 || a.orders.length > 0;
    if (busy !== active.has(a.id)) {
      if (busy) active.add(a.id); else active.delete(a.id);
      await this.store.put('active', [...active]);
    }
    this.board = null;
  }

  // Публичный вид счёта: без владельца
  private view(a: Acc): Record<string, any> {
    const { owner: _o, ...rest } = a;
    return rest;
  }

  // ---------- запросы владельца ----------
  async state(owner: string): Promise<{ accounts: Record<string, any>[]; prices: Record<string, number>; t: number }> {
    const out: Record<string, any>[] = [];
    for (const id of await this.ids(owner)) {
      const raw = await this.store.get<Acc>(`acc:${id}`);
      if (!raw) continue;
      const { acc, prices } = await this.advance(raw);
      if (JSON.stringify(acc.positions) !== JSON.stringify(raw.positions) || JSON.stringify(acc.orders) !== JSON.stringify(raw.orders)
        || acc.week?.id !== raw.week?.id || acc.balance !== raw.balance) await this.save(acc);
      out.push({ ...this.view(acc), equity: E.accountState(acc, prices).equity });
    }
    return { accounts: out, prices: this.px.prices, t: this.now() };
  }

  async create(owner: string, settings: Record<string, unknown>) {
    const ids = await this.ids(owner);
    if (ids.length >= E.MAX_ACCOUNTS) throw new DemoError(400, `Можно открыть до ${E.MAX_ACCOUNTS} демо-счетов`);
    const s = settings ?? {};
    const a = { ...E.createAccount({ name: s.name, start: s.start, leverage: s.leverage, spread: s.spread }, this.now()), owner } as Acc;
    await this.save(a);
    await this.store.put(`own:${owner}`, [...ids, a.id]);
    return this.state(owner);
  }

  // Перенос счетов из браузера (только в пустой профиль)
  // После входа в профиль: счета анонимного ключа браузера переходят к пользователю (сколько поместится)
  async adopt(from: string, to: string) {
    if (!from || !to || from === to) return this.state(to);
    const src = await this.ids(from);
    const dst = await this.ids(to);
    const room = Math.max(0, E.MAX_ACCOUNTS - dst.length);
    const move = src.slice(0, room);
    for (const id of move) {
      const a = await this.store.get<Acc>(`acc:${id}`);
      if (a) await this.store.put(`acc:${id}`, { ...a, owner: to });
    }
    if (move.length) {
      await this.store.put(`own:${to}`, [...dst, ...move]);
      await this.store.put(`own:${from}`, src.slice(move.length));
      this.board = null;
    }
    return this.state(to);
  }

  async import(owner: string, accounts: unknown[]) {
    const ids = await this.ids(owner);
    if (ids.length) return this.state(owner);
    const list = (Array.isArray(accounts) ? accounts : []).slice(0, E.MAX_ACCOUNTS);
    const added: string[] = [];
    for (const raw of list) {
      const r = raw as Acc;
      try {
        const base = E.createAccount({ name: r.name, start: r.start, leverage: r.leverage, spread: r.spread }, Number(r.createdAt) || this.now());
        const okNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
        const positions = (Array.isArray(r.positions) ? r.positions : []).filter((p: any) =>
          E.instrumentFor(p?.sym) && (p.side === 'buy' || p.side === 'sell') && [p.qty, p.entry, p.margin, p.leverage].every(okNum) && p.qty > 0 && p.entry > 0 && p.margin > 0
          && E.LEVERAGES.includes(p.leverage) && p.leverage <= base.leverage).slice(0, 50);
        const history = (Array.isArray(r.history) ? r.history : []).filter((t: any) => E.instrumentFor(t?.sym) && okNum(t.pnl) && okNum(t.closedAt)).slice(0, 200);
        const balance = okNum(r.balance) && r.balance >= 0 && r.balance <= base.start * 1000 ? r.balance : base.start;
        const a = { ...base, balance, positions, history, owner } as Acc;
        a.week = { id: E.weekStart(this.now()), equity: balance };
        await this.save(a);
        added.push(a.id);
      } catch { /* испорченный счёт пропускаем */ }
    }
    if (added.length) await this.store.put(`own:${owner}`, added);
    return this.state(owner);
  }

  // Действие со счётом: сначала догоняем его до текущей цены, потом меняем
  private async act(owner: string, id: string, need: string[], fn: (a: Acc, prices: Record<string, number>) => Acc) {
    const { acc, prices } = await this.advance(await this.load(owner, id), need);
    let next: Acc;
    try { next = fn(acc, prices); } catch (e) {
      if (e instanceof DemoError) throw e;
      throw new DemoError(400, e instanceof Error ? e.message : String(e));
    }
    await this.save({ ...next, owner });
    return this.state(owner);
  }

  settings(owner: string, id: string, patch: Record<string, unknown>) {
    const p = patch ?? {};
    return this.act(owner, id, [], (a) => E.updateSettings(a, { name: p.name, leverage: p.leverage, spread: p.spread, nick: p.nick, public: p.public }));
  }
  reset(owner: string, id: string) { return this.act(owner, id, [], (a) => E.resetAccount(a, this.now())); }
  // Открытие и закрытие — по цене с экрана (order.px / px), если она честная: человек видит одну цену и получает её
  async open(owner: string, id: string, order: Record<string, any>) {
    const sym = String(order?.sym);
    const seen = await this.screenPrice(sym, order?.px);
    return this.act(owner, id, [sym], (a, px) => E.openPosition(a, order, seen ? { ...px, [sym]: seen } : px, this.now()).acc);
  }
  async close(owner: string, id: string, posId: string, want?: unknown) {
    const pos = (await this.load(owner, id)).positions.find((p: any) => p.id === posId);
    const seen = pos ? await this.screenPrice(pos.sym, want) : null;
    return this.act(owner, id, [], (a, px) => E.closePosition(a, posId, seen ? { ...px, [pos.sym]: seen } : px, 'manual', this.now()).acc);
  }
  async closeAll(owner: string, id: string, wants?: Record<string, unknown>) {
    const seen: Record<string, number> = {};
    const syms: string[] = [...new Set<string>((await this.load(owner, id)).positions.map((p: any) => String(p.sym)))];
    await Promise.all(syms.map(async (s) => { const v = await this.screenPrice(s, wants?.[s]); if (v) seen[s] = v; }));
    return this.act(owner, id, [], (a0, px0) => {
      const px = { ...px0, ...seen };
      let a = a0;
      for (const p of a0.positions) if (px[p.sym]) a = E.closePosition(a, p.id, px, 'manual', this.now()).acc;
      return a;
    });
  }
  stops(owner: string, id: string, posId: string, sl: unknown, tp: unknown) {
    return this.act(owner, id, [], (a, px) => E.setStops(a, posId, { sl, tp }, px));
  }
  place(owner: string, id: string, order: Record<string, any>) {
    return this.act(owner, id, [String(order?.sym)], (a, px) => E.placeOrder(a, order, px, this.now()).acc);
  }
  cancel(owner: string, id: string, orderId: string) { return this.act(owner, id, [], (a) => E.cancelOrder(a, orderId)); }

  async remove(owner: string, id: string) {
    await this.load(owner, id);
    await this.store.delete(`acc:${id}`);
    await this.store.put(`own:${owner}`, (await this.ids(owner)).filter((x) => x !== id));
    const active = ((await this.store.get<string[]>('active')) ?? []).filter((x) => x !== id);
    await this.store.put('active', active);
    this.board = null;
    return this.state(owner);
  }

  // ---------- будильник: раз в минуту проверяет счета с позициями и заявками ----------
  async alarm(): Promise<{ checked: number; events: number; active: number }> {
    const now = this.now();
    const ids = (await this.store.get<string[]>('active')) ?? [];
    const accs: Acc[] = [];
    for (const id of ids) { const a = await this.store.get<Acc>(`acc:${id}`); if (a) accs.push(E.normalizeAccount(a, now) as Acc); }
    const chk = (await this.store.get<number>('chk')) ?? now - 120_000;
    const since = Math.max(now - MAX_BACK, Math.min(chk, ...accs.map((a) => a.checkedAt ?? chk)));
    const syms = [...new Set(accs.flatMap((a) => this.symsOf(a)))];
    const bars: Record<string, Bar[]> = {};
    await Promise.all(syms.map(async (s) => { try { bars[s] = await this.src.bars(s, since - 60_000); } catch { bars[s] = []; } }));
    let events = 0;
    for (const a of accs) {
      const before = JSON.stringify([a.positions, a.orders, a.balance]);
      const { acc } = await this.advance(a, [], bars);
      if (JSON.stringify([acc.positions, acc.orders, acc.balance]) !== before || acc.week?.id !== a.week?.id) {
        events++;
        await this.save(acc);
      }
    }
    await this.store.put('chk', now);
    // удалённые счета из списка убираем
    const active = (await this.store.get<string[]>('active')) ?? [];
    const exists: string[] = [];
    for (const id of active) if (await this.store.get(`acc:${id}`)) exists.push(id);
    if (exists.length !== active.length) await this.store.put('active', exists);
    return { checked: accs.length, events, active: exists.length };
  }

  async hasActive(): Promise<boolean> {
    return ((await this.store.get<string[]>('active')) ?? []).length > 0;
  }

  // ---------- рейтинг недели ----------
  async leaderboard(owner: string | null) {
    const now = this.now();
    if (!this.board || now - this.board.t > 60_000) {
      const all = await this.store.list<Acc>({ prefix: 'acc:' });
      const accs = [...all.values()].map((a) => E.normalizeAccount(a, now) as Acc).filter((a) => a.public && a.nick);
      const syms = [...new Set(accs.flatMap((a) => a.positions.map((p: any) => p.sym)))] as string[];
      let prices: Record<string, number> = {};
      try { prices = syms.length ? await this.prices(syms) : {}; } catch { /* без цен считаем по балансу */ }
      const wk = E.weekStart(now);
      const rows: (LeaderRow & { owner: string })[] = [];
      const last: (LeaderRow & { owner: string })[] = [];
      for (const a0 of accs) {
        const a = E.rollWeek(a0, prices, now) as Acc;
        const trades = E.weekTrades(a, wk);
        if (trades > 0 || a.positions.length) {
          const eq = E.accountState(a, prices).equity;
          rows.push({ nick: a.nick, ret: a.week.equity > 0 ? eq / a.week.equity - 1 : 0, trades, leverage: a.leverage, owner: a.owner ?? '' });
        }
        if (a.lastWeek && a.lastWeek.id === wk - 7 * 86400_000 && a.lastWeek.trades > 0) {
          last.push({ nick: a.nick, ret: a.lastWeek.ret, trades: a.lastWeek.trades, leverage: a.leverage, owner: a.owner ?? '' });
        }
      }
      rows.sort((x, y) => y.ret - x.ret);
      last.sort((x, y) => y.ret - x.ret);
      this.board = { t: now, rows, last };
    }
    const strip = (list: (LeaderRow & { owner: string })[], n: number) => {
      const top = list.slice(0, n).map(({ owner: o, ...r }, i) => ({ ...r, place: i + 1, ...(owner && o === owner ? { me: true } : {}) }));
      const mine = owner ? list.findIndex((r) => r.owner === owner) : -1;
      if (mine >= n) { const { owner: _o, ...r } = list[mine]; top.push({ ...r, place: mine + 1, me: true }); }
      return top;
    };
    const wk = E.weekStart(now);
    return {
      week: { start: wk, total: this.board.rows.length, rows: strip(this.board.rows, 20) },
      last: { start: wk - 7 * 86400_000, rows: strip(this.board.last, 10) },
    };
  }
}
