// liveStream — живые цены Binance по WebSocket: обновление несколько раз в секунду вместо опроса раз в 3 секунды.
//   openStream({ syms, focus, onPrice, onState }) → stop()
//     syms — монеты списка: «мини-тикер» раз в секунду (цена и цена суток назад);
//     focus — монета на экране: каждая сделка на бирже (aggTrade), цена без задержки.
//     onPrice({ sym, price, open?, kind: 'mini' | 'trade' }), onState('open' | 'down').
//     Связь рвётся — переподключаемся (по очереди к двум адресам Binance, пауза растёт до 15 с).
//   parseStream(msg), streamUrl(base, syms, focus) — для тестов.
export const WS_URLS = ['wss://data-stream.binance.vision/stream', 'wss://stream.binance.com:9443/stream'];

export function streamUrl(base, syms, focus) {
  const st = syms.map((s) => `${s.toLowerCase()}usdt@miniTicker`);
  if (focus) st.push(`${focus.toLowerCase()}usdt@aggTrade`);
  return `${base}?streams=${st.join('/')}`;
}

export function parseStream(msg) {
  const d = msg?.data;
  if (!d || typeof d.s !== 'string' || !d.s.endsWith('USDT')) return null;
  const sym = d.s.slice(0, -4);
  if (d.e === '24hrMiniTicker') {
    const price = Number(d.c), open = Number(d.o);
    return price > 0 ? { sym, price, open: open > 0 ? open : null, kind: 'mini' } : null;
  }
  if (d.e === 'aggTrade') {
    const price = Number(d.p);
    return price > 0 ? { sym, price, kind: 'trade' } : null;
  }
  return null;
}

export function openStream({ syms, focus, onPrice, onState, WS = globalThis.WebSocket }) {
  if (typeof WS !== 'function' || !syms.length) return null;
  let n = 0, ws = null, stopped = false, timer = null, fails = 0;
  const connect = () => {
    try { ws = new WS(streamUrl(WS_URLS[n % WS_URLS.length], syms, focus)); } catch { onState?.('down'); return; }
    ws.onopen = () => { fails = 0; onState?.('open'); };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      const p = parseStream(m);
      if (p) onPrice(p);
    };
    ws.onerror = () => { try { ws.close(); } catch { /* уже закрыт */ } };
    ws.onclose = () => {
      if (stopped) return;
      onState?.('down');
      n++; fails++;
      timer = setTimeout(connect, Math.min(15000, 1000 * fails));
    };
  };
  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    if (ws) { ws.onclose = null; try { ws.close(); } catch { /* уже закрыт */ } }
  };
}
