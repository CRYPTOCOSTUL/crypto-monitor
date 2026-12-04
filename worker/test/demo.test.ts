import { describe, expect, it } from 'vitest';
import { DemoLogic, DemoError, type DemoStorage } from '../src/demo/logic';
import type { Bar, PriceSource } from '../src/demo/prices';
import { ownerOf } from '../src/demo/api';
import { parseRss } from '../src/news';

function memStore(): DemoStorage & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  return {
    map,
    async get<T>(k: string) { return clone(map.get(k)) as T | undefined; },
    async put(k: string, v: unknown) { map.set(k, clone(v)); },
    async delete(k: string) { return map.delete(k); },
    async list<T>({ prefix }: { prefix: string }) {
      return new Map([...map].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, clone(v) as T]));
    },
  };
}

function fakePrices(start: Record<string, number>) {
  const state = { prices: { ...start }, bars: {} as Record<string, Bar[]>, tickerCalls: 0 };
  const src: PriceSource = {
    async tickers() { state.tickerCalls++; return { ...state.prices }; },
    async bars(sym, since) { return (state.bars[sym] ?? []).filter((b) => b.t >= since); },
  };
  return { state, src };
}

const T0 = Date.UTC(2026, 11, 1, 12, 0); // вторник
function setup() {
  let now = T0;
  const store = memStore();
  const fp = fakePrices({ BTC: 100, ETH: 10 });
  const logic = new DemoLogic(store, fp.src, () => now);
  return { logic, store, fp, tick: (ms: number) => { now += ms; }, at: () => now };
}

describe('демо-счета на сервере', () => {
  it('создаёт счёт, торгует по серверной цене и не показывает владельца', async () => {
    const { logic, store } = setup();
    let s = await logic.create('o1', { name: 'Тест', start: 1000, leverage: 10, spread: 0 });
    const id = s.accounts[0].id;
    s = await logic.open('o1', id, { sym: 'BTC', side: 'buy', margin: 100, leverage: 10 });
    expect(s.accounts[0].positions[0]).toMatchObject({ entry: 100, qty: 10 });
    expect(s.accounts[0]).not.toHaveProperty('owner');
    expect(store.map.get('active')).toEqual([id]);
    await expect(logic.open('o2', id, { sym: 'BTC', side: 'buy', margin: 100, leverage: 10 })).rejects.toBeInstanceOf(DemoError);
    await expect(logic.open('o1', id, { sym: 'BTC', side: 'buy', margin: 5000, leverage: 10 })).rejects.toThrow(/Не хватает/);
    s = await logic.close('o1', id, s.accounts[0].positions[0].id);
    expect(s.accounts[0].positions).toEqual([]);
    expect(store.map.get('active')).toEqual([]);
  });

  it('сделка по цене с экрана: принимаем, если она была на рынке; иначе — по цене сервера', async () => {
    const { logic, fp, at } = setup();
    let s = await logic.create('o1', { name: 'A', start: 1000, leverage: 10, spread: 0 });
    const id = s.accounts[0].id;
    // за последние 2 минуты BTC ходил от 99,6 до 100,6, сейчас 100
    fp.state.bars.BTC = [
      { t: at() - 120_000, o: 100, h: 100.6, l: 99.8, c: 100.2 },
      { t: at() - 60_000, o: 100.2, h: 100.3, l: 99.6, c: 100 },
    ];
    s = await logic.open('o1', id, { sym: 'BTC', side: 'buy', margin: 100, leverage: 10, px: 99.7 });
    expect(s.accounts[0].positions[0].entry).toBe(99.7);
    // цена в пределах свечей — закрываем по ней
    s = await logic.close('o1', id, s.accounts[0].positions[0].id, 100.45);
    expect(s.accounts[0].history[0]).toMatchObject({ exit: 100.45 });
    s = await logic.open('o1', id, { sym: 'BTC', side: 'buy', margin: 100, leverage: 10, px: 100.4 });
    s = await logic.close('o1', id, s.accounts[0].positions[0].id, 100.9); // выше максимума свечей — по цене сервера
    expect(s.accounts[0].history[0].exit).toBe(100);
    s = await logic.open('o1', id, { sym: 'BTC', side: 'buy', margin: 100, leverage: 10, px: 'abc' });
    expect(s.accounts[0].positions[0].entry).toBe(100);

    // без свечей — допуск 0,2% от текущей цены
    fp.state.bars.BTC = [];
    expect(await logic.screenPrice('BTC', 100.15)).toBe(100.15);
    expect(await logic.screenPrice('BTC', 100.3)).toBeNull();
    // дальше 0,5% — никогда, даже если свечи позволяют
    fp.state.bars.BTC = [{ t: at() - 30_000, o: 100, h: 102, l: 98, c: 100 }];
    expect(await logic.screenPrice('BTC', 101)).toBeNull();
    expect(await logic.screenPrice('NOPE', 100)).toBeNull();

    // «Закрыть все» тоже по ценам с экрана
    fp.state.bars.BTC = [{ t: at() - 30_000, o: 100, h: 100.3, l: 99.9, c: 100 }];
    s = await logic.closeAll('o1', id, { BTC: 100.25 });
    expect(s.accounts[0].positions).toEqual([]);
    expect(s.accounts[0].history[0].exit).toBe(100.25);
  });

  it('будильник закрывает по стоп-лоссу по минутной свече, пока сайт закрыт', async () => {
    const { logic, fp, tick, at } = setup();
    let s = await logic.create('o1', { name: 'A', start: 1000, leverage: 10, spread: 0 });
    const id = s.accounts[0].id;
    await logic.open('o1', id, { sym: 'BTC', side: 'buy', margin: 100, leverage: 10, sl: 95 });
    await logic.place('o1', id, { sym: 'ETH', side: 'buy', price: 9, margin: 100, leverage: 5 });
    tick(120_000);
    // свеча после открытия: минимум 94 — стоп; ETH дошёл до 8,9 — заявка исполнилась
    fp.state.bars.BTC = [{ t: at() - 60_000, o: 99, h: 100, l: 94, c: 99 }];
    fp.state.bars.ETH = [{ t: at() - 60_000, o: 9.5, h: 9.6, l: 8.9, c: 9.4 }];
    fp.state.prices = { BTC: 99, ETH: 9.4 };
    const r = await logic.alarm();
    expect(r).toMatchObject({ checked: 1, events: 1, active: 1 });
    s = await logic.state('o1');
    const a = s.accounts[0];
    expect(a.history[0]).toMatchObject({ reason: 'sl', exit: 95, pnl: -50 });
    expect(a.positions).toHaveLength(1);
    expect(a.positions[0]).toMatchObject({ sym: 'ETH', entry: 9 });
    expect(a.events.map((e: any) => e.type)).toEqual(['close', 'filled']);
  });

  it('переносит счета из браузера только в пустой профиль и чистит лишнее', async () => {
    const { logic } = setup();
    const s = await logic.import('o1', [
      { name: 'Мой', start: 1000, balance: 1200, leverage: 10, spread: 0.1, positions: [{ sym: 'BTC', side: 'buy', qty: 1, entry: 90, margin: 9, leverage: 10, openedAt: 1 }, { sym: 'XXX', side: 'buy', qty: 1, entry: 1, margin: 1, leverage: 1 }], history: [] },
      'мусор',
    ]);
    expect(s.accounts).toHaveLength(1);
    expect(s.accounts[0]).toMatchObject({ name: 'Мой', balance: 1200, spread: 0.1 });
    expect(s.accounts[0].positions.map((p: any) => p.sym)).toEqual(['BTC']);
    const again = await logic.import('o1', [{ name: 'Второй', start: 5, leverage: 1, spread: 0 }]);
    expect(again.accounts.map((a: any) => a.name)).toEqual(['Мой']);
  });

  it('рейтинг недели: только участники с ником и сделками, свои строки помечены', async () => {
    const { logic, fp } = setup();
    const a = (await logic.create('o1', { name: 'A', start: 1000, leverage: 10, spread: 0 })).accounts[0].id;
    const b = (await logic.create('o2', { name: 'B', start: 1000, leverage: 10, spread: 0 })).accounts[0].id;
    await logic.create('o3', { name: 'C', start: 1000, leverage: 10, spread: 0 }); // не участвует
    await expect(logic.settings('o1', a, { public: true })).rejects.toThrow(/ник/);
    await logic.settings('o1', a, { public: true, nick: 'Альфа' });
    await logic.settings('o2', b, { public: true, nick: 'Бета' });
    const pa = (await logic.open('o1', a, { sym: 'BTC', side: 'buy', margin: 100, leverage: 10 })).accounts[0].positions[0].id;
    const pb = (await logic.open('o2', b, { sym: 'BTC', side: 'sell', margin: 100, leverage: 10 })).accounts[0].positions[0].id;
    fp.state.prices = { BTC: 110, ETH: 10 };
    (logic as any).px.t = 0; // цена в памяти живёт 2 с, а часы теста стоят: сбрасываем
    await logic.close('o1', a, pa);
    await logic.close('o2', b, pb);
    const lb = await logic.leaderboard('o2');
    expect(lb.week.rows.map((r: any) => [r.place, r.nick, Math.round(r.ret * 100), r.trades, !!r.me])).toEqual([
      [1, 'Альфа', 10, 1, false],
      [2, 'Бета', -10, 1, true],
    ]);
    expect(lb.week.rows[0]).not.toHaveProperty('owner');
  });

  it('ключ превращается в хэш, короткий ключ не принимается', async () => {
    expect(await ownerOf('short')).toBe(null);
    const h = await ownerOf('a'.repeat(32));
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await ownerOf('a'.repeat(32))).toBe(h);
  });
});

describe('новости Investing', () => {
  it('разбирает RSS: заголовок, ссылка, время по Гринвичу, картинка', () => {
    const xml = `<rss><channel><item>
      <enclosure url="https://content-media.investing.com/news/x.jpg" length="1" type="image/jpeg"/>
      <title>Биткоин &amp; эфир: &quot;рост&quot;</title>
      <pubDate>2026-12-04 14:21:48</pubDate>
      <link>https://ru.investing.com/news/cryptocurrency-news/article-1</link>
    </item><item><title>Чужая ссылка</title><link>https://evil.example/x</link></item></channel></rss>`;
    expect(parseRss(xml)).toEqual([{
      title: 'Биткоин & эфир: "рост"',
      link: 'https://ru.investing.com/news/cryptocurrency-news/article-1',
      t: Date.UTC(2026, 11, 4, 14, 21, 48),
      image: 'https://content-media.investing.com/news/x.jpg',
    }]);
  });
});
