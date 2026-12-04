// OrderForm — заявка в терминале: «по рынку» открывает сделку сразу, «по цене» ставит отложенную заявку
// (лимитную или на пробое — тип зависит от цены относительно рынка).
// Внизу две кнопки — «Купить» и «Продать»: нажатие сразу отправляет сделку с параметрами формы.
import { useEffect, useMemo, useState } from 'react';
import {
  MIN_MARGIN, ORDER_TYPES, accountState, liquidationPrice, openPosition, orderPreview, orderType, quote,
} from '../../lib/demoTrading.js';
import { LeverageSelect, priceText, spreadText, usd } from '../DemoSettings.jsx';

const num = (v) => Number(String(v ?? '').replace(',', '.').replace(/\s/g, ''));
const plain = (v) => priceText(v).replace(/\s/g, '');

export default function OrderForm({ acc, sym, mids, onSubmit, suggestLev = null }) {
  const [kind, setKind] = useState('market'); // market | pending
  const [margin, setMargin] = useState('100');
  const [leverage, setLeverage] = useState(Math.min(10, acc.leverage));
  const [price, setPrice] = useState('');
  const [sl, setSl] = useState('');
  const [tp, setTp] = useState('');
  const [msg, setMsg] = useState(null);
  const [sending, setSending] = useState(null); // 'buy' | 'sell' — какая кнопка отправляет
  useEffect(() => { if (leverage > acc.leverage) setLeverage(acc.leverage); }, [acc.leverage, leverage]);
  useEffect(() => { setSl(''); setTp(''); setPrice(''); setMsg(null); }, [sym]);

  const mid = mids[sym];
  const q = mid ? quote(mid, acc.spread) : null;
  const st = accountState(acc, mids);
  const m = num(margin);
  const at = kind === 'pending' ? num(price) : null;
  const typeOf = (side) => (kind === 'pending' && mid && at > 0 ? orderType(side, at, mid, acc.spread) : null);
  const types = { buy: typeOf('buy'), sell: typeOf('sell') };
  const pv = mid && m > 0 ? orderPreview(acc, { sym, side: 'buy', margin: m, leverage }, kind === 'pending' && at > 0 ? at : mid) : null;
  // стоп-аут для покупки и для продажи (только для сделки по рынку)
  const liq = useMemo(() => {
    if (!pv || kind !== 'market') return null;
    const one = (side) => {
      try {
        const r = openPosition(acc, { sym, side, margin: m, leverage }, mids);
        return liquidationPrice(r.acc, r.pos.id, mids);
      } catch { return null; }
    };
    return { buy: one('buy'), sell: one('sell') };
  }, [acc, sym, m, leverage, mids, pv, kind]);

  // быстрые стопы от цены: ниже или выше на заданный процент
  const base = kind === 'pending' && at > 0 ? at : mid;
  const quick = (set, pct) => { if (base) set(plain(base * (1 + pct / 100))); };

  async function trade(side) {
    if (sending) return;
    setSending(side);
    setMsg(null);
    const type = types[side];
    // px — цена на экране в момент нажатия: сервер откроет по ней, если она была на рынке
    const order = { sym, side, margin: m, leverage, sl, tp, ...(kind === 'pending' ? { price: at } : { px: mid }) };
    try {
      await onSubmit(kind === 'pending' ? 'place' : 'open', order);
      setMsg({
        ok: true,
        text: kind === 'pending'
          ? `Заявка поставлена: ${ORDER_TYPES[`${side}-${type}`]} ${sym} по ${priceText(at)}`
          : `${side === 'buy' ? 'Куплено' : 'Продано'}: ${sym} на ${usd(pv.notional)}`,
      });
      setSl(''); setTp(''); setPrice('');
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setSending(null);
    }
  }

  const per1 = pv ? pv.notional / 100 : null;
  const canSend = !sending && mid && m >= MIN_MARGIN;
  const actions = [
    { side: 'buy', verb: 'Купить', quote: q?.ask },
    { side: 'sell', verb: 'Продать', quote: q?.bid },
  ];
  return (
    <form className="order-form" onSubmit={(e) => e.preventDefault()} aria-label="Новая сделка">
      <span className="tabs order-kind" role="group" aria-label="Тип заявки">
        <button type="button" className={kind === 'market' ? 'on' : ''} aria-pressed={kind === 'market'} onClick={() => setKind('market')}>По рынку</button>
        <button type="button" className={kind === 'pending' ? 'on' : ''} aria-pressed={kind === 'pending'} onClick={() => { setKind('pending'); if (!price && mid) setPrice(plain(mid)); }}>По цене</button>
      </span>
      <p className="tool-hint">
        {kind === 'market'
          ? 'Сделка откроется сразу по текущей цене. Покупка (лонг) зарабатывает на росте, продажа (шорт) — на падении.'
          : 'Сделка откроется сама, когда цена дойдёт до указанной. Заявку проверяет сервер — даже когда сайт закрыт.'}
        {q ? ` Спред ${spreadText(acc.spread)} = ${usd(q.ask - q.bid)}.` : ''}
      </p>

      {kind === 'pending' && (
        <>
          <label className="field">
            <span>Цена заявки</span>
            <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Цена заявки" />
          </label>
          <p className="tool-hint order-type">
            {types.buy === 'limit' && `Покупка по лимиту: откроется, когда цена опустится до ${priceText(at)}.`}
            {types.buy === 'stop' && `Покупка на пробое: откроется, когда цена поднимется до ${priceText(at)}.`}
            {types.buy && types.sell && <br />}
            {types.sell === 'limit' && `Продажа по лимиту: откроется, когда цена поднимется до ${priceText(at)}.`}
            {types.sell === 'stop' && `Продажа на пробое: откроется, когда цена опустится до ${priceText(at)}.`}
            {!types.buy && !types.sell && 'Укажите цену выше или ниже рыночной.'}
          </p>
        </>
      )}

      <label className="field">
        <span>Залог, $ <span className="mute">(свободно {usd(Math.max(0, st.free))})</span></span>
        <input inputMode="decimal" value={margin} onChange={(e) => setMargin(e.target.value)} aria-label="Залог в долларах" />
      </label>
      <span className="tabs quick" role="group" aria-label="Доля свободных средств">
        {[10, 25, 50, 100].map((p) => (
          <button type="button" key={p} onClick={() => setMargin(String(Math.floor(Math.max(0, st.free) * p) / 100))}>{p}%</button>
        ))}
      </span>
      <LeverageSelect value={leverage} onChange={setLeverage} max={acc.leverage} label={`Плечо (на счёте до ${acc.leverage}×)`} />
      {suggestLev != null && leverage > suggestLev && (
        <p className="tool-hint warn-text">При текущей волатильности разумное плечо — до {suggestLev}×.</p>
      )}

      <div className="stops">
        <label className="field">
          <span>Стоп-лосс
            <span className="quick-stops"><button type="button" className="link" onClick={() => quick(setSl, -2)} title="На 2% ниже цены — для покупки">−2%</button>
            <button type="button" className="link" onClick={() => quick(setSl, 2)} title="На 2% выше цены — для продажи">+2%</button></span>
          </span>
          <input inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value)} placeholder="не ставить" aria-label="Стоп-лосс, цена" />
        </label>
        <label className="field">
          <span>Тейк-профит
            <span className="quick-stops"><button type="button" className="link" onClick={() => quick(setTp, 4)} title="На 4% выше цены — для покупки">+4%</button>
            <button type="button" className="link" onClick={() => quick(setTp, -4)} title="На 4% ниже цены — для продажи">−4%</button></span>
          </span>
          <input inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value)} placeholder="не ставить" aria-label="Тейк-профит, цена" />
        </label>
      </div>
      {(sl || tp) && <p className="tool-hint">При покупке стоп-лосс ниже цены, тейк-профит выше; при продаже — наоборот.</p>}

      {pv && (
        <dl className="order-preview">
          <dt>Размер позиции</dt><dd>{usd(pv.notional)} · {(pv.notional / (kind === 'pending' && at > 0 ? at : mid)).toLocaleString('ru-RU', { maximumSignificantDigits: 6 })} {sym}</dd>
          <dt>Движение цены на 1%</dt><dd>±{usd(per1)} ({leverage.toLocaleString('ru-RU')}% залога)</dd>
          <dt>Спред стоит</dt><dd>{usd(pv.spreadCost)}</dd>
          {liq && (
            <>
              <dt>Стоп-аут при цене</dt>
              <dd>
                <span className="up">↑ {liq.buy ? `≈ ${priceText(liq.buy)}` : 'не дойдёт'}</span><br />
                <span className="down">↓ {liq.sell ? `≈ ${priceText(liq.sell)}` : 'не дойдёт'}</span>
              </dd>
            </>
          )}
        </dl>
      )}

      <div className="side-switch trade-actions" role="group" aria-label="Открыть сделку">
        {actions.map((a) => {
          const pending = kind === 'pending';
          const label = pending
            ? `Поставить заявку: ${a.verb.toLowerCase()} ${sym}${at > 0 ? ` по ${priceText(at)}` : ''}`
            : `${a.verb} ${sym}${a.quote ? ` по ${priceText(a.quote)}` : ''}`;
          const off = !canSend || (pending && !types[a.side]);
          return (
            <button key={a.side} type="button" className={`${a.side} on`} disabled={off} aria-label={label} title={label} onClick={() => trade(a.side)}>
              {sending === a.side ? 'Отправляем…' : pending ? `${a.verb} по цене` : a.verb}
              <small>
                {pending
                  ? (types[a.side] ? `${types[a.side] === 'limit' ? 'лимит' : 'пробой'} · ${priceText(at)}` : '—')
                  : (a.quote ? priceText(a.quote) : '…')}
              </small>
            </button>
          );
        })}
      </div>
      {msg && <p className={`status${msg.ok ? ' ok' : ' err'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
    </form>
  );
}
