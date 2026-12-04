import { describe, it, expect, vi } from 'vitest';
import { openStream, parseStream, streamUrl, WS_URLS } from './liveStream.js';

describe('живые цены по WebSocket', () => {
  it('собирает адрес потоков и разбирает сообщения', () => {
    expect(streamUrl('wss://x/stream', ['BTC', 'ETH'], 'BTC'))
      .toBe('wss://x/stream?streams=btcusdt@miniTicker/ethusdt@miniTicker/btcusdt@aggTrade');
    expect(parseStream({ data: { e: '24hrMiniTicker', s: 'ETHUSDT', c: '4000.5', o: '3900' } }))
      .toEqual({ sym: 'ETH', price: 4000.5, open: 3900, kind: 'mini' });
    expect(parseStream({ data: { e: 'aggTrade', s: 'BTCUSDT', p: '100001.2' } }))
      .toEqual({ sym: 'BTC', price: 100001.2, kind: 'trade' });
    expect(parseStream({ data: { e: 'aggTrade', s: 'BTCUSDT', p: '0' } })).toBeNull();
    expect(parseStream({ result: null, id: 1 })).toBeNull();
  });

  it('переподключается к запасному адресу и закрывается по stop()', () => {
    vi.useFakeTimers();
    const made = [];
    class FakeWS { constructor(url) { this.url = url; made.push(this); } close() { this.closed = true; } }
    const prices = [], states = [];
    const stop = openStream({ syms: ['BTC'], focus: 'BTC', onPrice: (p) => prices.push(p), onState: (s) => states.push(s), WS: FakeWS });
    expect(made[0].url.startsWith(WS_URLS[0])).toBe(true);
    made[0].onopen();
    made[0].onmessage({ data: JSON.stringify({ data: { e: 'aggTrade', s: 'BTCUSDT', p: '101' } }) });
    expect(prices).toEqual([{ sym: 'BTC', price: 101, kind: 'trade' }]);
    made[0].onclose();
    vi.advanceTimersByTime(1000);
    expect(made[1].url.startsWith(WS_URLS[1])).toBe(true);
    stop();
    expect(made[1].closed).toBe(true);
    vi.advanceTimersByTime(20000);
    expect(made).toHaveLength(2);
    expect(states).toEqual(['open', 'down']);
    vi.useRealTimers();
    expect(openStream({ syms: ['BTC'], onPrice() {}, WS: null })).toBeNull();
  });
});
